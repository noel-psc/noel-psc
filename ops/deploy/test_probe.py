from contextlib import redirect_stdout
from functools import partial
from io import StringIO
import json
import runpy
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest.mock import patch

from acceptance import Report
from common import DeployError
from probe import SAMPLE, assets, check_http, request


MAIN = "noel-psc.cn"
FORMS = "q.noel-psc.cn"
OWNER = "/api/v1/workspace/surveys"
PAGE = "/" + SAMPLE
API = "/api/v1/forms/" + SAMPLE
PRIVATE = {
    "Cache-Control": "no-store, no-transform",
    "X-Robots-Tag": "nofollow, noindex",
    "Referrer-Policy": "no-referrer",
}


class Site(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        host = self.headers["Host"]
        if (host == MAIN and self.path == OWNER and self.headers.get("Origin") == f"https://{FORMS}"
                and self.headers.get("Sec-Fetch-Site") == "same-site"):
            status, headers, body = 403, {}, b""
        else:
            status, headers, body = self.server.pages.get((host, self.path), (500, {}, b""))
        self.send_response(status)
        for key, value in headers.items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)


class ProbeTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        dist = Path(tmp.name)
        (dist / "assets").mkdir()
        files = {
            "/theme-init.js": b"theme",
            "/assets/main-new.js": b'const deps=["assets/SurveyPage-red.css","assets/ResponseForm-blue.css",'
                                   b'"assets/other-abc.js"]; import("./SurveyPage-green.js")',
            "/assets/main-new.css": b'url("/assets/font.woff2")',
            "/assets/other-abc.js": b'import "./lazy-other.css"',
            "/assets/lazy-other.css": b'other route styles',
            "/assets/SurveyPage-red.css": b"editor styles",
            "/assets/SurveyPage-green.js": b'import "./ResponseForm-orange.js"',
            "/assets/form-new.js": b'import "./ResponseForm-orange.js"',
            "/assets/ResponseForm-blue.css": b"form styles",
            "/assets/ResponseForm-orange.js": b"form",
        }
        for path, body in files.items():
            (dist / path[1:]).write_bytes(body)
        theme = b'<script src="/theme-init.js"></script>'
        main = (theme + b'<script type="module" src="/assets/main-new.js"></script>'
                        b'<link rel="stylesheet" href="/assets/main-new.css">')
        form = (theme + b'<script type="module" src="/assets/form-new.js"></script>'
                        b'<link rel="modulepreload" href="/assets/ResponseForm-orange.js">'
                        b'<link rel="stylesheet" href="/assets/ResponseForm-blue.css">')
        (dist / "index.html").write_bytes(main)
        (dist / "survey.html").write_bytes(form)
        self.manifest = json.loads(json.dumps(assets(dist)))
        self.pages = {
            (MAIN, "/healthz"): (200, {}, b'{"status":"ok","db":"ok"}'),
            (MAIN, "/"): (200, {}, b"dynamic home"),
            (MAIN, "/tools/survey"): (200, {}, main),
            (MAIN, "/rss.xml"): (200, {}, b""),
            (MAIN, "/sitemap.xml"): (200, {}, b""),
            (MAIN, OWNER): (401, {}, b'{"error":{"code":"WORKSPACE_LOCKED"}}'),
            (FORMS, PAGE): (200, {**PRIVATE, "Content-Type": "text/html; charset=utf-8"}, form),
            (FORMS, API): (404, PRIVATE.copy(), b"{}"),
            ("unknown.invalid", "/"): (421, {}, b""),
            ("camp.noel-psc.cn", "/healthz"): (200, {}, b"ok"),
        }
        for path in ("/", "/workspace", "/tools/survey", OWNER):
            self.pages[FORMS, path] = (404, {}, b"")
        for path, body in files.items():
            for host in (MAIN, FORMS):
                self.pages[host, path] = (200, {}, body)
        server = HTTPServer(("127.0.0.1", 0), Site)
        self.addCleanup(server.server_close)
        self.port = server.server_port
        server.pages = self.pages
        thread = threading.Thread(target=server.serve_forever, args=(0.01,))
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)

    def test_stale_pages_and_lazy_assets(self):
        check_http(self.manifest, port=self.port)
        for key in ((MAIN, "/tools/survey"), (FORMS, PAGE), (MAIN, "/assets/SurveyPage-green.js"),
                    (MAIN, "/assets/other-abc.js"), (MAIN, "/assets/lazy-other.css"),
                    (MAIN, "/assets/ResponseForm-blue.css"), (FORMS, "/assets/ResponseForm-orange.js"),
                    (FORMS, "/theme-init.js")):
            with self.subTest(resource=key):
                status, headers, body = self.pages[key]
                self.pages[key] = status, headers, b"stale"
                with self.assertRaisesRegex(DeployError, "摘要"):
                    check_http(self.manifest, port=self.port)
                self.pages[key] = status, headers, body

    def test_only_an_unrelated_site_failure_is_advisory(self):
        public_http = runpy.run_path(str(Path(__file__).with_name('__main__.py')))['public_http']
        endpoints = {'check_http': partial(check_http, port=self.port), 'request': partial(request, port=self.port)}
        log = StringIO()
        with patch.dict(public_http.__globals__, endpoints), redirect_stdout(log):
            self.pages['camp.noel-psc.cn', '/healthz'] = 503, {}, b'private error page'
            for manifest in (None, self.manifest):
                item = {}
                public_http(item, manifest)
                self.assertIn('邻站', item['warnings'][0])
                self.assertNotIn('.cn', item['warnings'][0])
                self.assertNotIn('private error page', str(item))
            self.assertIn('邻站', log.getvalue())
            self.assertNotIn('.cn', log.getvalue())
            for key in ((MAIN, '/healthz'), (FORMS, PAGE)):
                with self.subTest(site=key[0]):
                    original = self.pages[key]
                    self.pages[key] = 503, {}, b'unavailable'
                    with self.assertRaisesRegex(DeployError, '状态码'):
                        public_http({})
                    self.pages[key] = original

    def test_same_revision_rechecks_stale_assets_without_replacing_the_image(self):
        publish = runpy.run_path(str(Path(__file__).with_name('__main__.py')))['publish']
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        rev = 'a' * 40
        class Running:
            def current(self):
                return rev

        def check_again():
            report = Report(root, 'publish')
            report.data['live'] = rev
            with patch.dict(publish.__globals__, {'check_http': partial(check_http, port=self.port),
                                                   'request': partial(request, port=self.port),
                                                   'browser': lambda *args: None}), redirect_stdout(StringIO()):
                publish(Running(), root, rev, None, self.manifest, {'checks': []}, report)
            return report

        report = check_again()
        self.assertEqual(report.data['server'], 'unchanged')
        self.assertEqual(report.data['public'], 'passed')
        self.assertEqual(report.data['business'], 'manual')
        self.pages[MAIN, '/assets/other-abc.js'] = 200, {}, b'stale'
        with self.assertRaisesRegex(DeployError, '公网验收未通过.*摘要'):
            check_again()

    def test_privacy_headers_required_even_without_manifest(self):
        check_http(port=self.port)
        for path, name, value in ((PAGE, "Cache-Control", "no-cache"), (API, "X-Robots-Tag", "noindex"),
                                  (PAGE, "Referrer-Policy", "origin"), (API, "set-cookie", "sid=private")):
            with self.subTest(header=name):
                status, headers, body = self.pages[FORMS, path]
                self.pages[FORMS, path] = status, {**headers, name: value}, body
                with self.assertRaisesRegex(DeployError, "隐私"):
                    check_http(port=self.port)
                self.pages[FORMS, path] = status, headers, body

    def test_unauthorized_response_must_be_workspace_lock(self):
        self.pages[MAIN, OWNER] = 401, {}, b'{"error":{"code":"OTHER"}}'
        with self.assertRaisesRegex(DeployError, "工作台"):
            check_http(port=self.port)
