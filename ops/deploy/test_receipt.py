"""A release needs its own complete, untampered acceptance receipt."""

import tempfile
import unittest
from pathlib import Path

from common import DeployError, verify_receipt
from release import seal, write_private
from test_database import create_database


REVISION = 'b' * 40
IMAGE = 'sha256:' + '2' * 64


class ReceiptTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.folder = self.root / 'backups' / ('pre-' + REVISION[:12])
        self.folder.mkdir(mode=0o700, parents=True)
        for src, dest, content in (('.env', 'current.env', b'IMAGE=noel-psc:bbbbbbbbbbbb\nOTHER=keep\n'),
                                   ('compose.yaml', 'compose.yaml', b'service')):
            write_private(self.root / src, content)
            write_private(self.folder / dest, content)
        write_private(self.folder / 'current.id', (IMAGE + '\n').encode())
        write_private(self.folder / 'caddy.sha256', b'c' * 64 + b'\n')
        create_database(self.folder / 'after.sqlite3')
        seal(self.folder, 'after', ['current.env', 'current.id', 'compose.yaml', 'caddy.sha256', 'after.sqlite3'])
        self.manifest = self.folder / 'after.sha256'

    def check(self):
        return verify_receipt(self.root, REVISION, IMAGE)

    def test_digest_is_bound_to_the_running_configuration_and_image(self):
        self.assertEqual(self.check(), b'c' * 64)
        with self.assertRaises(DeployError):
            verify_receipt(self.root, REVISION, 'sha256:' + '3' * 64)
        for path in (self.root / '.env', self.root / 'compose.yaml', self.folder / 'after.sqlite3',
                     self.folder / 'current.id', self.folder / 'caddy.sha256'):
            with self.subTest(file=path.name):
                original = path.read_bytes()
                path.write_bytes(original + b'change')
                with self.assertRaises(DeployError):
                    self.check()
                path.write_bytes(original)

    def test_missing_or_linked_release_directory_is_not_accepted(self):
        moved = self.folder.rename(self.folder.with_name('other-release'))
        with self.assertRaises(DeployError):
            self.check()
        self.folder.symlink_to(moved)
        with self.assertRaises(DeployError):
            self.check()

    def test_requires_a_unique_sealed_proxy_digest_and_snapshot(self):
        records = self.manifest.read_bytes().splitlines(keepends=True)
        for exclude in (b'caddy.sha256', b'after.sqlite3'):
            with self.subTest(exclude=exclude):
                self.manifest.write_bytes(b''.join(line for line in records if exclude not in line))
                with self.assertRaises(DeployError):
                    self.check()
        self.manifest.write_bytes(b''.join(records + records[:1]))
        with self.assertRaises(DeployError):
            self.check()
        self.manifest.unlink()
        with self.assertRaises(DeployError):
            self.check()
