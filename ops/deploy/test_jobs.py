"""A controller can disappear at submission. Exercise the host protocol on disposable WAL data."""

from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import common
import host
from common import DeployError, digest
from test_release import LocalSite, OLD, NEW
from test_status import receipt


class Site(LocalSite):
    def image_id(self, rev):
        return 'sha256:' + rev[0] * 64

    def record(self, backup):
        (backup / 'caddy.sha256').write_bytes(b'c' * 64)


class DetachedRelease(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.object(common, 'ROOT', self.root))
        self.enterContext(patch.object(host, 'ROOT', self.root))
        self.site = Site(self.root)
        receipt(self.root, OLD, self.site.image_id(OLD))
        self.enterContext(patch.object(host, 'DockerSite', return_value=self.site))
        self.enterContext(patch.object(common, 'running_image',
                                      lambda: (self.site.running, self.site.image_id(self.site.running))))
        self.units = []
        self.active = True
        original = subprocess.run
        def manager(args, **kwargs):
            if args[0] == 'sudo':
                self.units.append(args)
                return subprocess.CompletedProcess(args, 0)
            if args[0] == 'systemctl':
                return subprocess.CompletedProcess(args, 0 if self.active else 3)
            return original(args, **kwargs)
        self.enterContext(patch.object(subprocess, 'run', manager))

    def stage(self, revision=NEW, previous=OLD, token='0' * 16):
        folder = self.root / f'.deploy-{revision[:12]}-{token}'
        folder.mkdir(mode=0o700)
        archive = folder / 'deploy.pyz'
        with zipfile.ZipFile(archive, 'x') as files:
            files.writestr('noel-psc', b'binary')
            files.writestr('Dockerfile', 'FROM scratch')
            files.writestr('manifest.json', json.dumps({'revision': revision, 'schema': 21, 'assets': {},
                                                        'binary': hashlib.sha256(b'binary').hexdigest()}))
        return common.Job(previous, revision, digest(archive), token)

    def test_disconnect_after_submission_and_after_switch_is_safe_to_query_from_another_client(self):
        job = self.stage()
        common.submit(job)  # Lose the reply. Only the detached worker and host evidence remain.
        self.assertEqual(len(self.units), 1)
        command, = self.units
        self.assertEqual(command[:3], ['sudo', '-n', 'systemd-run'])
        self.assertIn('--uid=1000', command)
        self.assertIn('--gid=1000', command)
        self.assertNotIn('--scope', command)
        self.assertNotIn('--wait', command)
        self.assertEqual(common.status().job, job)
        self.assertEqual(common.submit(self.stage('c' * 40)).phase, 'busy')
        self.assertEqual(common.submit(self.stage(token='1' * 16)).phase, 'busy')
        self.assertEqual(len(self.units), 1)
        host.run_job(job)
        state = common.status()
        self.assertEqual((state.phase, state.job, state.current()), ('switched', job, NEW))
        self.assertFalse(job.archive.exists())
        self.site.downtime = False
        self.assertEqual(common.submit(self.stage(token='2' * 16)).phase, 'unchanged')
        self.assertEqual(common.submit(self.stage('d' * 40)).phase, 'drift')
        self.assertEqual(len(self.units), 1)
        self.assertFalse(self.site.downtime)

    def test_second_upgrade_keeps_the_first_receipt_and_backs_up_new_writes(self):
        first = self.stage()
        common.submit(first)
        host.run_job(first)
        first_backup = self.root / 'backups' / ('pre-' + NEW[:12])
        first_seal = digest(first_backup / 'after.sha256')
        with closing(sqlite3.connect(self.site.source)) as db:
            db.execute("INSERT INTO notes VALUES (2, 'between upgrades')")
            db.commit()
        second = self.stage('c' * 40, NEW, '1' * 16)
        common.submit(second)
        host.run_job(second)
        self.assertEqual(common.status().current(), second.revision)
        self.assertEqual(digest(first_backup / 'after.sha256'), first_seal)
        backup = self.root / 'backups' / ('pre-' + second.revision[:12])
        for snapshot in ('before.sqlite3', 'stopped.sqlite3', 'after.sqlite3'):
            with closing(sqlite3.connect(backup / snapshot)) as db:
                self.assertEqual(db.execute('SELECT body FROM notes WHERE id=2').fetchone(), ('between upgrades',))

    def test_held_lock_and_abandoned_reservation_cannot_be_stolen(self):
        job = self.stage()
        with common.locked(self.root, write=True):
            self.assertEqual(common.submit(job).phase, 'busy')
        self.assertEqual(self.units, [])
        common.submit(job)
        self.active = False
        with self.assertRaisesRegex(DeployError, '人工'):
            common.status().current()
        self.assertEqual(common.submit(self.stage('c' * 40)).phase, 'unknown')
        self.assertEqual(len(self.units), 1)
        self.assertFalse(self.site.downtime)

    def test_competing_uploads_do_not_delete_the_active_worker_or_leak_their_archive(self):
        job = self.stage()
        common.submit(job)
        other = self.stage('c' * 40)
        with common.locked(self.root, write=True):
            self.assertEqual(common.dispatch(other).phase, 'busy')
            self.assertEqual(common.dispatch(job).phase, 'busy')
        self.assertFalse(other.archive.exists())
        self.assertTrue(job.archive.exists())
        self.assertEqual(common.status().job, job)

    def test_worker_interruption_with_no_lock_is_not_success_even_with_a_valid_previous_receipt(self):
        job = self.stage()
        common.submit(job)
        job.record('running')
        self.assertEqual(common.status().phase, 'unknown')
        self.assertEqual(common.submit(self.stage('c' * 40)).phase, 'unknown')
        self.assertEqual(len(self.units), 1)

    def test_unaccepted_artifact_and_replayed_worker_cannot_enter_cutover(self):
        job = self.stage()
        self.assertEqual(common.submit(job._replace(sha256='0' * 64)).phase, 'artifact')
        self.assertEqual(self.units, [])
        job = self.stage(token='3' * 16)
        common.submit(job)
        with self.assertRaises(DeployError):
            host.run_job(job._replace(previous='f' * 40))
        self.assertEqual(common.status().job, job)
        job.archive.write_bytes(b'changed')
        with self.assertRaises(DeployError):
            host.run_job(job)
        self.assertEqual(common.status().phase, 'failed')
        self.assertFalse(self.site.downtime)

    def test_new_live_write_survives_and_blocks_further_cutover_without_a_receipt(self):
        self.site.fault = 'after'
        job = self.stage()
        common.submit(job)
        with self.assertRaises(DeployError):
            host.run_job(job)
        state = common.status()
        self.assertEqual((state.job, state.live), (job, NEW))
        with self.assertRaises(DeployError):
            state.current()
        self.assertNotEqual(common.submit(self.stage('c' * 40, NEW)).phase, 'queued')
        self.assertEqual(len(self.units), 1)
        with closing(sqlite3.connect(self.site.source)) as db:
            self.assertEqual(db.execute('SELECT body FROM notes WHERE id=2').fetchone(), ('late edit',))

    def test_verified_image_only_recovery_is_distinct_from_a_switch(self):
        self.site.fault = 'startup'
        job = self.stage()
        common.submit(job)
        with self.assertRaises(DeployError):
            host.run_job(job)
        state = common.status()
        self.assertEqual((state.phase, state.current()), ('recovered', OLD))
        self.assertEqual(common.submit(self.stage(token='4' * 16)).phase, 'queued')
