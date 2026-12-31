from contextlib import redirect_stdout
from functools import partial
from io import StringIO
import json
import runpy
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from unittest.mock import patch

from acceptance import Report
from common import DeployError
from probe import SAMPLE, assets, check_http, request
from workbench import Workbench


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

    def live_assets(self):
        # Exercise the actual isolated command in an empty directory without a release archive.
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (root / 'id').write_text('#!/bin/sh\necho 1000\n')
        (root / 'id').chmod(0o700)
        run = subprocess.run

        def transport(args, **options):
            self.assertEqual(args[:2], ['workbench', 'exec'])
            self.assertLess(len(args[-1].encode()), 8192)
            result = run(['/bin/sh', '-c', args[-1]], cwd=root, env={'PATH': str(root)}, **options)
            self.assertEqual(result.stderr, b'')
            if result.returncode:
                self.assertEqual(result.stdout, b'')
            else:
                self.assertRegex(result.stdout, rb'\APSC-OK: [a-f0-9]{64}\n\Z')
            return result

        remote = object.__new__(Workbench)
        remote.flags = []
        with patch('workbench.ROOT', root), patch('workbench.PORT', self.port), \
                patch('workbench.subprocess.run', transport):
            return remote.live_assets()

    def test_running_site_digest_detects_stale_entries_nested_assets_and_theme(self):
        evidence = self.live_assets()
        check_http(evidence, port=self.port)
        for key in ((MAIN, '/tools/survey'), (FORMS, PAGE), (MAIN, '/assets/other-abc.js'),
                    (MAIN, '/assets/lazy-other.css'), (FORMS, '/assets/ResponseForm-orange.js'),
                    (FORMS, '/theme-init.js')):
            with self.subTest(resource=key):
                status, headers, body = self.pages[key]
                self.pages[key] = status, headers, body + b' stale'
                with self.assertRaisesRegex(DeployError, '摘要'):
                    check_http(evidence, port=self.port)
                self.pages[key] = status, headers, body
        status, headers, body = self.pages[FORMS, PAGE]
        self.pages[FORMS, PAGE] = status, {**headers, 'Set-Cookie': 'sid=private'}, body
        with self.assertRaisesRegex(DeployError, '隐私'):
            check_http(evidence, port=self.port)

    def test_asset_discovery_rejects_unsafe_entries_and_invalid_scripts(self):
        evidence = self.live_assets()
        status, headers, body = self.pages[MAIN, '/tools/survey']
        self.pages[MAIN, '/private.js'] = 200, {}, b'private-fixture'
        self.pages[MAIN, '/tools/survey'] = status, headers, body + b'<script src="/private.js"></script>'
        with self.assertRaisesRegex(DeployError, '路径'):
            check_http(evidence, port=self.port)
        with self.assertRaises(DeployError):
            self.live_assets()
        self.pages[MAIN, '/tools/survey'] = status, headers, body
        self.pages[MAIN, '/assets/other-abc.js'] = 200, {}, b'\xffprivate-fixture'
        with self.assertRaisesRegex(DeployError, '格式'):
            check_http(evidence, port=self.port)
        with self.assertRaises(DeployError):
            self.live_assets()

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

    def test_public_report_rejects_stale_assets_during_reverification(self):
        verify = runpy.run_path(str(Path(__file__).with_name('__main__.py')))['verify_public']
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        rev = 'a' * 40
        class Running:
            def current(self):
                return rev

        def check_again():
            report = Report(root, 'publish')
            report.data['server'] = 'unchanged'
            with patch.dict(verify.__globals__, {'check_http': partial(check_http, port=self.port),
                                                  'request': partial(request, port=self.port),
                                                  'browser': lambda *args: None}), redirect_stdout(StringIO()):
                verify(Running(), root, rev, self.manifest, {'checks': []}, report)
            return report

        report = check_again()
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
