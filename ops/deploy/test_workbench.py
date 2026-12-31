import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from common import DeployError, Job, State, digest
from workbench import Workbench, target


class WorkbenchTarget(unittest.TestCase):
    def test_static_alias_without_interactive_shell(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory)
            legacy = home / '.bashrc.d/aliases.sh'
            legacy.parent.mkdir()
            legacy.write_text('. "$HOME/.config/shell/aliases"\n')
            config = home / '.config/shell/aliases'
            config.parent.mkdir(parents=True)
            line = "alias sshali='workbench connect --instance-id i-fixture --region cn-test -u owner'"
            config.write_text(line)
            self.assertEqual(target(home), ('i-fixture', 'cn-test', 'owner'))
            for invalid in (line.replace('owner', 'root'), line.replace('owner', '$(date)'),
                            line.replace('owner', 'owner; id'), line + '\n' + line):
                config.write_text(invalid)
                with self.assertRaises(DeployError):
                    target(home)


class WorkbenchTransport(unittest.TestCase):
    def setUp(self):
        self.archive = Path(self.enterContext(tempfile.TemporaryDirectory())) / 'deploy.pyz'
        self.archive.write_bytes(b'accepted')
        self.job = Job('a' * 40, 'b' * 40, digest(self.archive), '0' * 16)
        self.remote = object.__new__(Workbench)
        self.remote.flags = []
        self.enterContext(patch('workbench.secrets.token_hex', return_value=self.job.token))

    def apply(self, response):
        ready = subprocess.CompletedProcess([], 0, b'PSC-OK: ready')
        uploaded = subprocess.CompletedProcess([], 0)
        with patch('workbench.subprocess.run', side_effect=[ready, uploaded, response]):
            return self.remote.apply(self.archive, self.job.previous, self.job.revision, self.job.sha256)

    def test_disconnect_is_not_retried_and_another_tasks_receipt_is_not_accepted(self):
        for result in (subprocess.TimeoutExpired('private-fixture', 1), subprocess.CompletedProcess([], 0, b'')):
            with self.assertRaisesRegex(DeployError, 'just status'):
                self.apply(result)
        for job in (self.job._replace(token='f' * 16), self.job._replace(sha256='1' * 64), self.job):
            receipt = State('switched', job.revision, job)
            result = subprocess.CompletedProcess([], 0, b'PSC-OK: ' + json.dumps(receipt).encode())
            if job == self.job:
                self.assertEqual(self.apply(result), 'switched')
            else:
                with self.assertRaisesRegex(DeployError, 'just status'):
                    self.apply(result)

    def test_changed_local_archive_is_not_uploaded(self):
        self.archive.write_bytes(b'changed')
        with patch('workbench.subprocess.run', side_effect=AssertionError('upload attempted')):
            with self.assertRaisesRegex(DeployError, '制品'):
                self.remote.apply(self.archive, self.job.previous, self.job.revision, self.job.sha256)
