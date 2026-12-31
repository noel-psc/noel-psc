"""Use the same release checks for public HTTPS, loopback and an isolated container."""

import hashlib
import json
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from email.message import Message
from email.parser import BytesHeaderParser
from html.parser import HTMLParser
from pathlib import Path

if __name__ == "__main__":
    # Workbench sends this module alone. Only a successful digest leaves the host.
    DeployError = SystemExit

    def require(condition, message):
        if not condition:
            raise DeployError(message)
else:
    from common import DeployError, require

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


def _discover(pages, get):
    def read(item):
        host, path = item
        body = get(host, path)
        # Follow Vite's imports and preload table for every route.
        names = _REFERENCE.findall(body.decode()) if path.endswith(".js") else ()
        return host, path, hashlib.sha256(body).hexdigest(), names

    manifest = {}
    pending = set()
    try:
        for host, (page, _) in PAGES.items():
            html = pages[host]
            entry = _Entry()
            entry.feed(html.decode())
            entry.close()
            require(entry.modules and "/theme-init.js" in entry.files, "页面缺少入口脚本")
            manifest[host] = {page: hashlib.sha256(html).hexdigest()}
            pending.update((host, path) for path in entry.files)

        with ThreadPoolExecutor(max_workers=4) as pool:
            while pending:
                referenced = set()
                for host, path, value, names in pool.map(read, pending):
                    manifest[host][path] = value
                    referenced.update((host, "/assets/" + name) for name in names)
                pending = {(host, path) for host, path in referenced if path not in manifest[host]}
    except (UnicodeError, AssertionError):
        raise DeployError("前端页面或脚本格式异常") from None
    _check_manifest(manifest)
    return manifest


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
    try:
        pages = {host: (dist / filename).read_bytes() for host, (_, filename) in PAGES.items()}
        return _discover(pages, lambda host, path: (dist / path[1:]).read_bytes())
    except OSError:
        raise DeployError("读取前端发布资源失败") from None


def _summary(pages, get):
    # Bind each digest to its virtual host and path, independent of traversal order.
    data = json.dumps(_discover(pages, get), sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(data.encode()).hexdigest()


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


def request(host, path, status=200, *, port=None, prefix=(), cross=False):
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
    return raw_headers, body


def check_http(manifest=None, *, port=None, pid=None) -> None:
    require(port is None or pid is None, "探测目标冲突")
    prefix = []
    if pid is not None:
        require(type(pid) is int and pid > 0, "容器进程号异常")
        prefix = ["sudo", "-n", "nsenter", "-t", str(pid), "-n"]
        port = 8080
    if port is not None:
        require(type(port) is int and 0 < port <= 65535, "探测端口异常")
    if isinstance(manifest, str):
        require(re.fullmatch(r"[a-f0-9]{64}", manifest), "机内资源摘要格式异常")
    elif manifest is not None:
        _check_manifest(manifest)

    def get(host, path, status=200, *, cross=False, private=False):
        raw_headers, body = request(host, path, status, port=port, prefix=prefix, cross=cross)
        if private:
            headers = BytesHeaderParser().parsebytes(raw_headers)
            require(not headers.defects, "匿名问卷响应头格式异常")
            _private(headers)
            if status == 200:
                require(headers.get_content_type() == "text/html", "匿名问卷页面类型异常")
        if isinstance(manifest, dict) and path in manifest.get(host, {}):
            require(hashlib.sha256(body).hexdigest() == manifest[host][path], "发布页面或资源摘要不符")
        return body

    health = _json(get(MAIN, "/healthz"))
    require(health.get("db") == health.get("status") == "ok", "主站或数据库健康检查失败")
    for path in ("/", "/rss.xml", "/sitemap.xml"):
        get(MAIN, path)
    main = get(MAIN, PAGES[MAIN][0])
    error = _json(get(MAIN, OWNER, 401)).get("error")
    require(isinstance(error, dict) and error.get("code") == "WORKSPACE_LOCKED", "工作台未锁定")
    get(MAIN, OWNER, 403, cross=True)
    for path in ("/", "/workspace", "/tools/survey", OWNER):
        get(FORMS, path, 404)
    forms = get(FORMS, PAGES[FORMS][0], private=True)
    get(FORMS, "/api/v1/forms/" + SAMPLE, 404, private=True)
    if port is not None:
        get("unknown.invalid", "/", 421)
    if isinstance(manifest, str):
        require(_summary({MAIN: main, FORMS: forms}, get) == manifest, "发布页面或资源摘要不符")
    elif manifest is not None:
        with ThreadPoolExecutor(max_workers=4) as pool:
            jobs = [pool.submit(get, host, path) for host, files in manifest.items()
                    for path in files if path != PAGES[host][0]]
            for job in jobs:
                job.result()


if __name__ == "__main__":
    port = int(sys.argv[1])

    def loopback(host, path):
        return request(host, path, port=port)[1]

    pages = {host: loopback(host, page) for host, (page, _) in PAGES.items()}
    print("PSC-OK: " + _summary(pages, loopback))
