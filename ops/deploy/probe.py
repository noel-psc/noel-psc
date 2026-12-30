"""Use the same release checks for public HTTPS, loopback and an isolated container."""

import hashlib
import json
import re
import subprocess
from email.message import Message
from email.parser import BytesHeaderParser
from html.parser import HTMLParser
from pathlib import Path

from common import DeployError, require, digest

MAIN = "noel-psc.cn"
FORMS = "q.noel-psc.cn"
# The invitation route accepts i, but GenerateCode never emits it.
SAMPLE = "i" * 16
OWNER = "/api/v1/workspace/surveys"
# The homepage contains live journal data. This route serves index.html verbatim.
PAGES = {MAIN: ("/tools/survey", "index.html"), FORMS: ("/" + SAMPLE, "survey.html")}
_BUNDLE = r"[A-Za-z0-9_.-]+\.(?:js|css)"
_REFERENCE = re.compile(rf'''["'`](?:\./|/?assets/)({_BUNDLE})["'`]''')


class _Entry(HTMLParser):
    def __init__(self):
        super().__init__()
        self.files = set()
        self.modules = set()

    def handle_starttag(self, tag, attrs):
        attr = dict(attrs)
        if tag == "script" and attr.get("src"):
            path = attr["src"]
            if attr.get("type") == "module":
                self.modules.add(path)
        elif tag == "link" and attr.get("rel") in ("modulepreload", "stylesheet"):
            path = attr.get("href") or ""
        else:
            return
        require(_asset_path(path), "入口资源路径异常")
        self.files.add(path)


def _asset_path(path: str) -> bool:
    return path == "/theme-init.js" or bool(re.fullmatch(rf"/assets/{_BUNDLE}", path))


def _entry_files(dist: Path, host: str, html: Path) -> set[str]:
    entry = _Entry()
    entry.feed(html.read_text(encoding="utf-8"))
    entry.close()
    require(entry.modules and "/theme-init.js" in entry.files, "页面缺少入口脚本")

    # Vite's main module lists every lazy route. Follow only the survey routes
    # there, then their imports, including CSS named in the preload table.
    pending = {path for path in entry.files if path.endswith(".js")}
    styles = set()
    while pending:
        script = pending.pop()
        source = (dist / script[1:]).read_text(encoding="utf-8")
        for name in _REFERENCE.findall(source):
            path = "/assets/" + name
            if name.endswith(".css"):
                styles.add(path)
            elif host == MAIN and script in entry.modules and not name.startswith(
                ("SurveyPage-", "SurveyListPage-", "ResponseForm-")
            ):
                continue
            elif path not in entry.files:
                entry.files.add(path)
                pending.add(path)
    chunks = {p.partition("-")[0] for p in entry.files if p.endswith(".js")}
    entry.files.update(p for p in styles if p.partition("-")[0] in chunks)
    return entry.files


def _check_manifest(manifest):
    require(isinstance(manifest, dict) and manifest.keys() == PAGES.keys(), "发布清单站点异常")
    for host, (page, _) in PAGES.items():
        files = manifest[host]
        require(isinstance(files, dict) and page in files and "/theme-init.js" in files,
                "发布清单缺少页面或主题脚本")
        require(all(isinstance(p, str) and (p == page or _asset_path(p))
                    and isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value)
                    for p, value in files.items()), "发布清单资源路径或摘要异常")
        for name in (("SurveyPage", "ResponseForm") if host == MAIN else ("ResponseForm",)):
            for suffix in (".js", ".css"):
                require(any(p.startswith(f"/assets/{name}-") and p.endswith(suffix) for p in files),
                        "发布清单缺少问卷资源")


def assets(dist: Path) -> dict[str, dict[str, str]]:
    manifest = {}
    try:
        for host, (page, filename) in PAGES.items():
            html = dist / filename
            files = _entry_files(dist, host, html)
            manifest[host] = {page: digest(html)}
            for path in sorted(files):
                manifest[host][path] = digest(dist / path[1:])
    except (OSError, UnicodeError):
        raise DeployError("读取前端发布资源失败") from None
    _check_manifest(manifest)
    return manifest


def _private(headers: Message):
    def tokens(name):
        return {item.strip().lower() for value in headers.get_all(name, []) for item in str(value).split(",")}

    require("no-store" in tokens("Cache-Control")
            and {"noindex", "nofollow"} <= tokens("X-Robots-Tag")
            and tokens("Referrer-Policy") == {"no-referrer"}
            and "Set-Cookie" not in headers, "匿名问卷隐私响应头异常")


def _json(body: bytes) -> dict:
    try:
        value = json.loads(body)
    except (ValueError, RecursionError):
        raise DeployError("探测响应格式异常") from None
    require(isinstance(value, dict), "探测响应格式异常")
    return value


def check_http(manifest=None, *, port=None, pid=None) -> None:
    require(port is None or pid is None, "探测目标冲突")
    prefix = []
    if pid is not None:
        require(type(pid) is int and pid > 0, "容器进程号异常")
        prefix = ["sudo", "-n", "nsenter", "-t", str(pid), "-n"]
        port = 8080
    if port is not None:
        require(type(port) is int and 0 < port <= 65535, "探测端口异常")
    if manifest is not None:
        _check_manifest(manifest)

    def get(host, path, status=200, *, cross=False, private=False):
        # -q must be curl's first argument. Never follow redirects or reuse cookies.
        command = [*prefix, "/usr/bin/curl", "-q", "--silent", "--include", "--noproxy", "*",
                   "--connect-timeout", "4", "--max-time", "10"]
        if cross:
            command.extend(["-H", f"Origin: https://{FORMS}", "-H", "Sec-Fetch-Site: same-site"])
        if port is None:
            command.append(f"https://{host}{path}")
        else:
            command.extend(["-H", f"Host: {host}", f"http://127.0.0.1:{port}{path}"])
        try:
            response = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                      stderr=subprocess.DEVNULL, timeout=15, env={"PATH": "/usr/bin:/bin"})
        except (OSError, subprocess.TimeoutExpired):
            raise DeployError("HTTP 探测连接失败或超时") from None
        require(response.returncode == 0, "HTTP 探测传输失败")
        head, separator, body = response.stdout.partition(b"\r\n\r\n")
        line, _, raw_headers = head.partition(b"\r\n")
        require(separator and line.split()[1:2] == [str(status).encode()], "HTTP 探测状态码异常")
        if private:
            headers = BytesHeaderParser().parsebytes(raw_headers)
            require(not headers.defects, "匿名问卷响应头格式异常")
            _private(headers)
            if status == 200:
                require(headers.get_content_type() == "text/html", "匿名问卷页面类型异常")
        if manifest is not None and path in manifest.get(host, {}):
            require(hashlib.sha256(body).hexdigest() == manifest[host][path], "发布页面或资源摘要不符")
        return body

    health = _json(get(MAIN, "/healthz"))
    require(health.get("db") == health.get("status") == "ok", "主站或数据库健康检查失败")
    for path in ("/", PAGES[MAIN][0], "/rss.xml", "/sitemap.xml"):
        get(MAIN, path)
    error = _json(get(MAIN, OWNER, 401)).get("error")
    require(isinstance(error, dict) and error.get("code") == "WORKSPACE_LOCKED", "工作台未锁定")
    get(MAIN, OWNER, 403, cross=True)
    for path in ("/", "/workspace", "/tools/survey", OWNER):
        get(FORMS, path, 404)
    get(FORMS, PAGES[FORMS][0], private=True)
    get(FORMS, "/api/v1/forms/" + SAMPLE, 404, private=True)
    if port is None:
        get("camp.noel-psc.cn", "/healthz")
    else:
        get("unknown.invalid", "/", 421)
    if manifest is not None:
        for host, files in manifest.items():
            for path in files:
                if path != PAGES[host][0]:
                    get(host, path)
