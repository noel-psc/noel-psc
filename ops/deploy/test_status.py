"""Exercise the read-only command with local release receipts and no cloud credentials."""

from contextlib import redirect_stdout
from io import StringIO
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import common
from common import DeployError
from release import seal, write_private
from workbench import Workbench


OLD, NEW = 'a' * 40, 'b' * 40
IMAGE = 'sha256:' + '1' * 64


def receipt(root, rev, image=IMAGE):
    backup = root / 'backups' / ('pre-' + rev[:12])
    backup.mkdir(mode=0o700, parents=True)
    for source, name in (('.env', 'current.env'), ('compose.yaml', 'compose.yaml')):
        write_private(backup / name, (root / source).read_bytes())
    write_private(backup / 'current.id', image.encode())
    write_private(backup / 'caddy.sha256', b'c' * 64)
    write_private(backup / 'after.sqlite3', b'fixture')
    seal(backup, 'after', common.RECEIPT_FILES)
    return backup


class StatusTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        write_private(self.root / '.env', b'IMAGE=noel-psc:aaaaaaaaaaaa\n')
        write_private(self.root / 'compose.yaml', b'config')
        self.folder = receipt(self.root, OLD)
        self.enterContext(patch.object(common, 'ROOT', self.root))
        self.enterContext(patch.object(common, 'running_image', return_value=(OLD, IMAGE)))

    def test_status_rechecks_public_endpoints_without_changing_the_server(self):
        def snapshot():
            return {f: f.stat().st_mtime_ns for f in self.root.rglob('*')}

        before = snapshot()
        main = runpy.run_path(str(Path(__file__).with_name('__main__.py')))['main']
        probes = []
        class Remote:
            def status(self):
                return common.status()

        output = StringIO()
        self.addCleanup(os.umask, os.umask(0o077))
        with patch.dict(main.__globals__, {'Workbench': Remote, 'check_http': lambda _: probes.append('both'),
                                          'request': lambda *args: probes.append('peer'),
                                          'remote_main': lambda root: OLD}), \
                patch.object(sys, 'argv', ['deploy', 'status']), redirect_stdout(output):
            main()
        self.assertEqual(probes, ['both', 'peer'])
        self.assertIn(OLD[:12], output.getvalue())
        self.assertIn('远端 main ' + OLD, output.getvalue())
        self.assertIn('公网', output.getvalue())
        self.assertIn('人工', output.getvalue())
        self.assertEqual(snapshot(), before)

    def test_unavailable_origin_does_not_hide_the_verified_live_version(self):
        status = runpy.run_path(str(Path(__file__).with_name('__main__.py')))['status']
        class Remote:
            def status(self):
                return common.status()

        def offline(_):
            raise DeployError('无法确认远端 main')

        output = StringIO()
        with patch.dict(status.__globals__, {'Workbench': Remote, 'public_http': lambda _: None,
                                             'remote_main': offline}), redirect_stdout(output):
            with self.assertRaisesRegex(DeployError, '远端 main'):
                status(self.root)
        self.assertIn(OLD, output.getvalue())
        self.assertIn('公网入口', output.getvalue())

    def test_missing_receipt_blocks_deployment_even_when_the_running_image_is_healthy(self):
        (self.folder / 'after.sha256').unlink()
        state = common.status()
        self.assertEqual(state.live, OLD)
        with self.assertRaisesRegex(DeployError, '回执'):
            state.current()

    def test_corrupt_job_record_cannot_be_mistaken_for_a_legacy_install(self):
        record = self.root / common.RECORD
        record.write_text('private-fixture')
        state = common.status()
        with self.assertRaisesRegex(DeployError, '人工'):
            state.current()
        job = common.Job(OLD, NEW, '1' * 64, '2' * 16)
        self.assertEqual(common.submit(job).phase, 'unknown')
        self.assertEqual(record.read_text(), 'private-fixture')

    def test_workbench_control_commands_fit_and_run_in_an_isolated_remote_shell(self):
        tools = self.root / 'bin'
        tools.mkdir()
        (tools / 'mkdir').symlink_to('/usr/bin/mkdir')
        (tools / 'id').write_text('#!/bin/sh\necho 1000\n')
        (tools / 'docker').write_text(f'''#!/bin/sh
case "$1:$5" in
    inspect:*) echo '{IMAGE} noel-psc:{OLD[:12]} healthy true' ;;
    image:sha256:*) echo '{OLD}' ;;
    image:noel-psc:*) echo '{IMAGE}' ;;
    *) exit 1 ;;
esac
''')
        for name in ('id', 'docker'):
            (tools / name).chmod(0o700)
        run = subprocess.run

        def transport(args, **options):
            if args[:2] == ['workbench', 'upload']:
                (Path(args[3]) / 'deploy.pyz').write_bytes(Path(args[2]).read_bytes())
                return subprocess.CompletedProcess([], 0)
            self.assertEqual(args[:2], ['workbench', 'exec'])
            script = args[-1]
            self.assertLess(len(script.encode()), 8192)
            return run(['/bin/sh', '-c', script], cwd=self.root, env={'PATH': str(tools)}, **options)

        remote = object.__new__(Workbench)
        remote.flags = []
        archive = self.root / 'deploy.pyz'
        archive.write_bytes(b'local fixture')
        with patch('workbench.ROOT', self.root), patch('workbench.subprocess.run', transport):
            before = set(self.root.rglob('*'))
            self.assertEqual(remote.status().current(), OLD)
            self.assertEqual(set(self.root.rglob('*')), before)
            # Another controller already switched. Execute the full submit command without starting a service.
            self.assertEqual(remote.apply(archive, NEW, OLD, common.digest(archive),
                                          before_submit=lambda: remote.status().current()), 'unchanged')
            self.assertEqual(set(self.root.rglob('*')), before)

    def test_untrusted_transport_output_is_never_displayed(self):
        remote = object.__new__(Workbench)
        remote.flags = []
        for line in (b'PSC-ERROR: private-fixture', b'PSC-OK: ["private-fixture",null,null]', b''):
            result = subprocess.CompletedProcess([], 0, line, b'private-fixture')
            with patch('workbench.subprocess.run', return_value=result), self.assertRaises(DeployError) as error:
                remote.status()
            self.assertNotIn('private-fixture', str(error.exception))
            self.assertIn('just status', str(error.exception))
