"""Exercise the release transaction against real files and WAL snapshots, never ECS."""

import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from common import DeployError, digest, require, verify_seal
from database import DB, compare, snapshot, validate
from release import Release, exclusive, write_private
from test_database import create_database

OLD, NEW = 'a' * 40, 'b' * 40
ORIGINAL = b'IMAGE=noel-psc:aaaaaaaaaaaa\nSOME_SETTING=leave-me-alone\n'


def edit_db(db):
    with closing(sqlite3.connect(db)) as writer:
        writer.execute("INSERT INTO notes VALUES (2, 'late edit')")
        writer.commit()


class LocalSite:
    """Only container and proxy operations are substituted. The release owns all copies."""
    def __init__(self, root):
        self.root = root
        self.running = OLD
        self.fault = None
        self.downtime = False
        self.candidates = set()
        self.source = root / DB
        create_database(self.source)
        (root / 'backups').mkdir()
        write_private(root / '.env', ORIGINAL)
        write_private(root / 'compose.yaml', b'test configuration')

    def preflight(self, old, new, candidate):
        require(self.running == old and new[:12].encode() in candidate.read_bytes(), 'wrong image')
        return self.image_id(old)

    def image_id(self, rev):
        return 'image-' + rev

    def snapshot(self, path, *, stopped=False):
        if self.fault == 'backup' and path.name == 'before.sqlite3':
            raise DeployError('backup failed')
        snapshot(self.source, path, stopped=stopped)

    def save_image(self, rev, dest):
        write_private(dest, self.image_id(rev).encode())

    def build(self, rev):
        require(rev not in self.candidates, 'tag conflict')
        self.candidates.add(rev)
        return self.image_id(rev)

    def discard_candidate(self, rev):
        self.candidates.discard(rev)

    def trial(self, image, folder, assets):
        validate(folder / DB, 21)
        if self.fault == 'drift':
            (self.root / 'compose.yaml').write_text('external change')
        if self.fault == 'damage' and image == self.image_id(NEW):
            edit_db(folder / DB)
        if self.fault == 'rollback' and image == self.image_id(OLD):
            raise DeployError('restore rehearsal failed')
        if folder.name == 'recovery':
            if self.fault in ('before', 'before-unhealthy'):
                edit_db(self.source)
            elif self.fault in ('ddl', 'history'):
                with closing(sqlite3.connect(self.source)) as writer:
                    writer.execute('ALTER TABLE notes ADD COLUMN editor TEXT' if self.fault == 'ddl'
                                   else 'DELETE FROM goose_db_version WHERE version_id=0')
                    writer.commit()

    def stop(self, *, recovering=False):
        if recovering and self.running is None:
            return
        if self.running == NEW and self.fault == 'race':
            edit_db(self.source)
        self.downtime = True
        self.running = None

    def restart_previous(self, image):
        require(image == self.image_id(OLD), 'wrong rollback')
        self.running = OLD

    def start(self, revision, expected):
        env = (self.root / '.env').read_bytes()
        require(self.running is None and revision[:12].encode() in env and expected == self.image_id(revision),
                'wrong image or concurrent writer')
        if self.fault == 'startup' and revision == NEW:
            raise DeployError('candidate failed to start')
        self.running = revision

    def verify_live(self, assets):
        if self.fault == 'after':
            edit_db(self.source)
        if self.fault in ('unhealthy', 'before-unhealthy', 'race'):
            raise DeployError('no health')

    def record(self, backup):
        write_private(backup / 'caddy.sha256', b'test')


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        sandbox = tempfile.TemporaryDirectory()
        self.addCleanup(sandbox.cleanup)
        self.root = Path(sandbox.name)
        self.site = LocalSite(self.root)
        self.plan = {'revision': NEW, 'schema': 21, 'assets': {}}
        self.original = digest(self.site.source)

    def release(self):
        work = Path(tempfile.mkdtemp(dir=self.root))
        return Release(self.site, OLD, self.plan, work)

    def test_live_volume_preserved_and_snapshots_recoverable(self):
        release = self.release()
        release.run()
        self.assertEqual(self.site.running, NEW)
        self.assertEqual((self.root / '.env').read_bytes(), ORIGINAL.replace(b'a' * 12, b'b' * 12))
        for phase in ('baseline', 'stopped', 'after'):
            verify_seal(release.backup, phase)
        for path in (release.before, release.after, release.stopped):
            compare(self.site.source, path, 21)
        self.assertEqual((release.backup / '.env').read_bytes(), ORIGINAL)
        (release.backup / 'previous.image.tar.gz').write_bytes(b'corruption')
        with self.assertRaises(DeployError):
            verify_seal(release.backup, 'baseline')

    def test_concurrent_and_stale_runs_cannot_replace_the_live_release(self):
        with exclusive(self.root), self.assertRaises(DeployError):
            self.release().run()
        self.assertFalse(self.site.downtime)
        self.release().run()
        with self.assertRaises(DeployError):
            self.release().run()
        self.assertEqual(self.site.running, NEW)

    def test_declines_wrong_schema_before_stop(self):
        self.plan['schema'] = 22
        with self.assertRaises(DeployError):
            self.release().run()
        self.assertFalse(self.site.downtime)
        self.assertEqual(self.site.running, OLD)

    def test_abort_before_stop(self):
        for fault in ('backup', 'damage', 'rollback', 'drift'):
            with self.subTest(fault=fault):
                self.site.fault = fault
                with self.assertRaises(DeployError):
                    self.release().run()
                self.assertFalse(self.site.downtime)
                self.assertEqual(self.site.running, OLD)
                self.assertEqual(digest(self.site.source), self.original)
        self.assertEqual((self.root / 'compose.yaml').read_text(), 'external change')

    def test_no_new_writes_permits_image_only_rollback_and_retry(self):
        for fault in ('startup', 'unhealthy'):
            self.site.fault = fault
            with self.assertRaises(DeployError):
                self.release().run()
            self.assertEqual(self.site.running, OLD)
            self.assertEqual((self.root / '.env').read_bytes(), ORIGINAL)
            self.assertEqual(digest(self.site.source), self.original)
        self.site.fault = None
        self.release().run()
        self.assertEqual(self.site.running, NEW)

    def expect_preserved_edit(self, fault, expected):
        self.site.fault = fault
        release = self.release()
        with self.assertRaises(DeployError):
            release.run()
        self.assertEqual(self.site.running, expected)
        self.assertFalse((release.backup / 'after.sha256').exists())
        with closing(sqlite3.connect(self.site.source)) as db:
            self.assertEqual(db.execute('SELECT body FROM notes WHERE id=2').fetchone(), ('late edit',))

    def test_rehearsal_writes_are_in_the_cutover_baseline_and_the_published_database(self):
        self.site.fault = 'before'
        release = self.release()
        release.run()
        self.assertEqual(self.site.running, NEW)
        for path, expected in ((release.before, None), (release.stopped, ('late edit',)),
                               (release.after, ('late edit',)), (self.site.source, ('late edit',))):
            with self.subTest(database=path.name), closing(sqlite3.connect(path)) as db:
                self.assertEqual(db.execute('SELECT body FROM notes WHERE id=2').fetchone(), expected)
        verify_seal(release.backup, 'after')

    def test_failed_candidate_rolls_back_the_image_without_losing_rehearsal_writes(self):
        self.expect_preserved_edit('before-unhealthy', OLD)
        self.assertEqual((self.root / '.env').read_bytes(), ORIGINAL)

    def test_schema_drift_with_the_same_version_stops_before_replacing_the_image(self):
        for fault in ('ddl', 'history'):
            with self.subTest(change=fault):
                self.site.fault = fault
                with self.assertRaisesRegex(DeployError, '结构或迁移记录变化'):
                    self.release().run()
                self.assertEqual(self.site.running, OLD)
                self.assertEqual((self.root / '.env').read_bytes(), ORIGINAL)

    def test_edit_after_cutover_never_restores_stale_database(self):
        self.expect_preserved_edit('after', NEW)

    def test_edit_between_decision_and_stop_is_preserved(self):
        self.expect_preserved_edit('race', NEW)
