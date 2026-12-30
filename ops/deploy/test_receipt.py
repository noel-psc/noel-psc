"""Real receipt files for the handoff from manual to guarded deployments."""

import shutil
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from common import DeployError, digest, verify_receipt
from database import verify_handoff
from release import seal, write_private
from test_database import create_database


PREVIOUS, LIVE = 'a' * 40, 'b' * 40
OLD_ID, LIVE_ID = 'sha256:' + '1' * 64, 'sha256:' + '2' * 64


class HandoffTests(unittest.TestCase):
    def setUp(self):
        sandbox = tempfile.TemporaryDirectory()
        self.addCleanup(sandbox.cleanup)
        self.root = Path(sandbox.name)
        backups = self.root / 'backups'
        backups.mkdir()
        self.previous = backups / ('pre-' + PREVIOUS[:12])
        self.manual = backups / ('night-' + LIVE[:12] + '-AbCd1234')
        self.standard = backups / ('pre-' + LIVE[:12])
        self.previous.mkdir(mode=0o700)
        self.manual.mkdir(mode=0o700)
        old_env = b'IMAGE=noel-psc:aaaaaaaaaaaa\nOTHER=keep\n'
        write_private(self.root / '.env', b'IMAGE=noel-psc:bbbbbbbbbbbb\nOTHER=keep\n')
        write_private(self.root / 'compose.yaml', b'service')
        for folder in (self.previous, self.manual):
            write_private(folder / 'compose.yaml', b'service')
        write_private(self.previous / 'current.env', old_env)
        write_private(self.previous / 'current.id', OLD_ID.encode())
        write_private(self.previous / 'assets.sha256', b'asset manifest')
        create_database(self.previous / 'after.sqlite3')
        seal(self.previous, 'after', ['after.sqlite3', 'current.env', 'compose.yaml', 'current.id', 'assets.sha256'])
        write_private(self.manual / '.env', old_env)
        write_private(self.manual / 'old.id', OLD_ID.encode())
        write_private(self.manual / 'new.id', LIVE_ID.encode())
        write_private(self.manual / 'revision', LIVE.encode())
        write_private(self.manual / 'old-image.tar.gz', b'previous image')
        for name in ('initial', 'final', 'live'):
            shutil.copy2(self.previous / 'after.sqlite3', self.manual / (name + '.sqlite3'))
        seal(self.manual, 'original', ['.env', 'compose.yaml', 'old.id', 'old-image.tar.gz', 'initial.sqlite3'])
        for name in ('final', 'live'):
            seal(self.manual, name, [name + '.sqlite3'])
        self.binary = self.root / 'noel-psc'
        write_private(self.binary, b'deployed executable')
        write_private(self.manual / 'payload.sha256',
                      f'{digest(self.binary)}  noel-psc\n{"f" * 64}  Dockerfile\n'.encode())

    def check(self):
        return verify_receipt(self.root, LIVE, LIVE_ID, lambda: digest(self.binary))

    def test_handoff_uses_the_verified_predecessor_without_creating_an_after_receipt(self):
        proof = self.check()
        self.assertEqual(proof.manual, self.manual)
        self.assertIsNone(proof.caddy)
        self.assertFalse(self.standard.exists())

    def test_writes_before_stop_are_preserved_but_changed_cutover_data_is_rejected(self):
        for phase in ('final', 'live'):
            path = self.manual / (phase + '.sqlite3')
            with closing(sqlite3.connect(path)) as db:
                db.execute("INSERT INTO gantt_boards VALUES ('edited during rehearsal')")
                db.commit()
            (self.manual / (phase + '.sha256')).unlink()
            seal(self.manual, phase, [path.name])
        verify_handoff(self.check().manual, 21)
        with self.assertRaisesRegex(DeployError, '迁移版本'):
            verify_handoff(self.check().manual, 22)
        with closing(sqlite3.connect(self.manual / 'live.sqlite3')) as db:
            db.execute('DELETE FROM gantt_boards')
            db.commit()
        (self.manual / 'live.sha256').unlink()
        seal(self.manual, 'live', ['live.sqlite3'])
        with self.assertRaisesRegex(DeployError, '数据不一致'):
            verify_handoff(self.check().manual, 21)

    def test_missing_or_duplicate_manual_evidence_stops_the_release(self):
        sibling = self.manual.with_name('night-' + LIVE[:12] + '-00000000')
        shutil.copytree(self.manual, sibling)
        with self.assertRaises(DeployError):
            self.check()
        sibling.rename(self.root / 'other')
        self.manual.rename(self.root / 'moved')
        with self.assertRaises(DeployError):
            self.check()

    def test_incomplete_or_symlinked_standard_receipt_never_falls_back_to_manual(self):
        self.standard.mkdir()
        with self.assertRaises(DeployError):
            self.check()
        self.standard.rmdir()
        self.standard.symlink_to(self.root / 'absent')
        with self.assertRaises(DeployError):
            self.check()

    def test_rejects_drift_or_incomplete_manifests_even_with_a_healthy_container(self):
        for path in (self.root / '.env', self.root / 'compose.yaml', self.binary,
                     self.previous / 'after.sqlite3', self.previous / 'current.env', self.manual / 'new.id',
                     self.manual / 'revision', self.manual / 'old-image.tar.gz', self.manual / 'initial.sqlite3',
                     self.manual / 'final.sqlite3', self.manual / 'live.sqlite3', self.manual / 'payload.sha256'):
            with self.subTest(file=path.name):
                original = path.read_bytes()
                path.write_bytes(original + b'change')
                with self.assertRaises(DeployError):
                    self.check()
                path.write_bytes(original)
        seal_file = self.manual / 'original.sha256'
        seal_file.write_bytes(b''.join(seal_file.read_bytes().splitlines(keepends=True)[1:]))
        with self.assertRaises(DeployError):
            self.check()

    def test_a_new_receipt_is_authoritative_even_if_a_manual_record_exists(self):
        self.standard.mkdir(mode=0o700)
        for source, dest in [('new.id', 'current.id'), ('live.sqlite3', 'after.sqlite3')]:
            shutil.copy2(self.manual / source, self.standard / dest)
        shutil.copy2(self.root / '.env', self.standard / 'current.env')
        shutil.copy2(self.root / 'compose.yaml', self.standard / 'compose.yaml')
        write_private(self.standard / 'caddy.sha256', b'c' * 64 + b'\n')
        seal(self.standard, 'after', ['current.env', 'compose.yaml', 'current.id', 'caddy.sha256', 'after.sqlite3'])
        self.binary.unlink()
        self.assertEqual(self.check().caddy, b'c' * 64)
        (self.standard / 'after.sqlite3').write_bytes(b'corrupt')
        with self.assertRaises(DeployError):
            self.check()
