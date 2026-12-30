import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from common import DeployError, digest
from database import DB, compare, snapshot, validate


def create_database(path):
    path.touch(mode=0o600)
    with closing(sqlite3.connect(path)) as db:
        db.executescript('''
                PRAGMA journal_mode=WAL;
                CREATE TABLE goose_db_version(id INTEGER PRIMARY KEY, version_id INTEGER, is_applied INTEGER);
                INSERT INTO goose_db_version VALUES (1, 0, 1), (2, 21, 1);
                CREATE TABLE draw_rooms(code TEXT PRIMARY KEY);
                CREATE TABLE schedule_polls(code TEXT PRIMARY KEY);
                CREATE TABLE gantt_boards(code TEXT PRIMARY KEY);
                CREATE TABLE item_access(code TEXT PRIMARY KEY);
                CREATE TABLE workspace_sessions(token_hash TEXT PRIMARY KEY);
                CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT);
                CREATE TABLE surveys(code TEXT PRIMARY KEY);
                CREATE TABLE survey_batches(id TEXT PRIMARY KEY);
                CREATE TABLE survey_responses(id INTEGER PRIMARY KEY);
                CREATE TABLE survey_answers(
                    response_id INTEGER REFERENCES survey_responses(id), question_id TEXT, answer TEXT,
                    PRIMARY KEY(response_id, question_id)
                ) WITHOUT ROWID;
                INSERT INTO survey_responses VALUES (1);
                INSERT INTO survey_answers VALUES (1, 'q', 'first');
                CREATE TABLE "odd""name"(value);
                INSERT INTO "odd""name" VALUES (1);
            ''')


class DatabaseTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.source = Path(directory.name) / DB
        self.copy = self.source.with_name('snapshot #1?.sqlite3')
        create_database(self.source)

    def test_stopped_copy_refuses_a_hot_wal(self):
        with closing(sqlite3.connect(self.source)) as writer:
            writer.execute("INSERT INTO notes VALUES (1, 'not checkpointed')")
            writer.commit()
            with self.assertRaises(DeployError):
                snapshot(self.source, self.copy, stopped=True)
        self.assertFalse(self.copy.exists())
        snapshot(self.source, self.copy, stopped=True)
        compare(self.source, self.copy, 21)

    def test_live_backup_includes_committed_wal_only(self):
        before = digest(self.source)
        with closing(sqlite3.connect(self.source)) as writer:
            writer.execute('PRAGMA wal_autocheckpoint=0')
            writer.execute("INSERT INTO notes VALUES (1, 'committed')")
            writer.commit()
            writer.execute("INSERT INTO notes VALUES (2, 'uncommitted')")
            snapshot(self.source, self.copy)
            self.assertEqual(digest(self.source), before)
        self.assertFalse(Path(str(self.copy) + '-wal').exists())
        self.assertEqual(self.copy.stat().st_mode & 0o7777, 0o600)
        validate(self.copy, 21)
        with closing(sqlite3.connect(self.copy)) as result:
            self.assertEqual(result.execute('SELECT body FROM notes').fetchall(), [('committed',)])

    def test_snapshot_refuses_overwrite_and_stale_sidecars(self):
        self.copy.write_bytes(b'keep')
        with self.assertRaises(DeployError):
            snapshot(self.source, self.copy)
        self.assertEqual(self.copy.read_bytes(), b'keep')
        self.copy.unlink()
        wal = Path(str(self.copy) + '-wal')
        wal.write_bytes(b'keep')
        with self.assertRaises(DeployError):
            snapshot(self.source, self.copy)
        self.assertEqual(wal.read_bytes(), b'keep')
        self.assertFalse(self.copy.exists())

    def test_missing_empty_and_invalid_source_never_create_backup(self):
        bad = self.source.with_name('private-path')
        for content in (None, b'', b'invalid'):
            if content is not None:
                bad.write_bytes(content)
            with self.assertRaises(DeployError) as failure:
                snapshot(bad, self.copy)
            self.assertNotIn(bad.name, str(failure.exception))
            self.assertFalse(self.copy.exists())
        bad.write_bytes(b'')
        with closing(sqlite3.connect(bad)) as db:
            db.execute('VACUUM')
        with self.assertRaises(DeployError):
            snapshot(bad, self.copy)

    def test_compare_is_read_only_and_detects_changes(self):
        snapshot(self.source, self.copy)
        before = {p: digest(p) for p in self.source.parent.iterdir()}
        compare(self.source, self.copy, 21)
        self.assertEqual({p: digest(p) for p in self.source.parent.iterdir()}, before)
        for sql in (
            "UPDATE survey_answers SET answer='changed'",
            "INSERT INTO notes VALUES (1, 'new')",
            'DELETE FROM survey_answers',
            'UPDATE "odd""name" SET value=1.0',
            'UPDATE "odd""name" SET rowid=4',
            'CREATE INDEX new_index ON notes(body)',
            'ALTER TABLE notes ADD COLUMN revision INTEGER',
        ):
            with self.subTest(sql=sql):
                self.copy.unlink()
                snapshot(self.source, self.copy)
                with closing(sqlite3.connect(self.copy)) as db:
                    db.executescript(sql)
                with self.assertRaises(DeployError):
                    compare(self.source, self.copy, 21)

    def test_invalid_copies_fail_even_when_equal(self):
        for sql in (
            'UPDATE goose_db_version SET is_applied=0 WHERE version_id=21',
            'INSERT INTO goose_db_version VALUES (3, 21, 0)',
            'DROP TABLE gantt_boards',
            'DELETE FROM survey_responses',
        ):
            with self.subTest(sql=sql):
                snapshot(self.source, self.copy)
                with closing(sqlite3.connect(self.copy)) as db:
                    db.executescript(sql)
                with self.assertRaises(DeployError):
                    compare(self.copy, self.copy, 21)
                self.copy.unlink()

    def test_validate_rejects_wrong_version_mode_and_hot_sidecars(self):
        with self.assertRaises(DeployError):
            validate(self.source, 20)
        self.source.chmod(0o640)
        with self.assertRaises(DeployError):
            validate(self.source, 21)
        self.source.chmod(0o600)
        for suffix in ('-wal', '-journal'):
            sidecar = Path(str(self.source) + suffix)
            sidecar.write_bytes(b'pending')
            with self.assertRaises(DeployError):
                validate(self.source, 21)
            self.assertEqual(sidecar.read_bytes(), b'pending')
            sidecar.unlink()
        with closing(sqlite3.connect(self.source)) as db:
            db.execute('PRAGMA journal_mode=DELETE')
        with self.assertRaises(DeployError):
            validate(self.source, 21)
