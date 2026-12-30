import json
import tempfile
import threading
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path

from acceptance import Report, failure_location
from common import DeployError


class AcceptanceTests(unittest.TestCase):
    def test_independent_failures_are_reported_together_without_command_output(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        report = Report(root, 'check')
        workers = threading.Barrier(3, timeout=5)

        def archive(_):
            workers.wait()
            raise DeployError('归档校验失败')

        def browser(_):
            workers.wait()
            raise OSError('sensitive subprocess details')

        def local(item):
            workers.wait()
            item['passed'] = 4

        with self.assertRaisesRegex(DeployError, '归档校验失败.*外部程序或文件不可用'):
            report.batch({'archive': archive, 'local_browser': browser, 'regression': local})
        with redirect_stdout(StringIO()):
            report.save()
        text = (report.directory / 'report.json').read_text()
        self.assertNotIn('sensitive', text)
        data = json.loads(text)
        self.assertEqual(data['status'], 'failed')
        self.assertEqual([step['status'] for step in data['steps'].values()], ['failed', 'failed', 'passed'])
        self.assertEqual(data['steps']['regression']['passed'], 4)
        self.assertEqual(report.directory.stat().st_mode & 0o777, 0o700)

    def test_failure_identifies_the_assertion_without_exposing_the_dom_or_host_path(self):
        spec = {'file': 'app.spec.ts', 'line': 193}
        error = {'message': 'private data', 'location': {'file': '/private/app.spec.ts', 'line': 200, 'column': 29}}
        self.assertEqual(failure_location(spec, {'results': [{'errors': [error]}]}), 'app.spec.ts:200:29')
        self.assertEqual(failure_location(spec, {'results': []}), 'app.spec.ts:193')

    def test_screenshots_cannot_be_redirected_through_a_link(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        target = root / 'private'
        target.mkdir()
        (root / 'test-results').symlink_to(target)
        with self.assertRaises(DeployError):
            Report(root, 'check')
        self.assertEqual(list(target.iterdir()), [])
