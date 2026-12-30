"""One writer, one image substitution. Recovery never copies a DB over live data."""

from contextlib import contextmanager
import fcntl
import os
from pathlib import Path
import shutil

from common import RECEIPT_FILES, DeployError, digest, next_env, read_settings, require, verify_seal
from database import DB, compare, validate


@contextmanager
def exclusive(root):
    fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise DeployError('已有发布任务持锁') from None
        yield
    finally:
        os.close(fd)


def write_private(path, data):
    with path.open('xb') as f:
        os.fchmod(f.fileno(), 0o600)
        f.write(data)
        f.flush()
        os.fsync(f.fileno())


def seal(directory, name, files):
    records = [(digest(directory / f), f) for f in files]
    write_private(directory / (name + '.sha256'), ''.join(f'{h}  {f}\n' for h, f in records).encode())
    verify_seal(directory, name)


class Release:
    def __init__(self, site, previous, plan, work):
        self.site, self.root, self.work = site, site.root, work
        self.old, self.new = previous, plan['revision']
        self.schema, self.assets = plan['schema'], plan['assets']
        self.backup = self.root / 'backups' / ('pre-' + self.new[:12])
        self.before = self.backup / 'before.sqlite3'
        self.stopped = self.backup / 'stopped.sqlite3'
        self.after = self.backup / 'after.sqlite3'
        self.next = work / 'next.env'
        self.safe_to_retry = True
        self.recovered = False

    def run(self):
        with exclusive(self.root):
            self.original, self.compose = read_settings(self.root)
            self.desired = next_env(self.original, self.old, self.new)
            write_private(self.next, self.desired)
            self.old_id = self.site.preflight(self.old, self.new, self.next)
            require(not self.backup.exists(), '目标版本已有恢复点，不能覆盖')
            self.backup.mkdir(mode=0o700)
            complete = False
            try:
                structure = self.prepare()
                self.switch(structure)
                complete = True
            finally:
                if not complete and self.safe_to_retry:
                    # Keep the evidence, but a safe preflight failure or a
                    # verified rollback must not block a retry of this commit.
                    self.backup.rename(self.backup.with_suffix('.failed-' + self.work.name))
                    self.site.discard_candidate(self.new)

    def prepare(self):
        b = self.backup
        write_private(b / '.env', self.original)
        write_private(b / 'compose.yaml', self.compose)
        write_private(b / 'previous.id', (self.old_id + '\n').encode())
        self.site.snapshot(self.before)
        structure = validate(self.before, self.schema)
        self.site.save_image(self.old, b / 'previous.image.tar.gz')
        seal(b, 'baseline', ['.env', 'compose.yaml', 'previous.id', 'previous.image.tar.gz', self.before.name])
        self.new_id = self.site.build(self.new)
        write_private(b / 'current.id', (self.new_id + '\n').encode())

        for case, image in [('simulation', self.new_id), ('simulation', self.old_id), ('recovery', self.old_id)]:
            folder = self.work / case
            if not folder.exists():
                folder.mkdir(mode=0o700)
                shutil.copy2(self.before, folder / DB)
            self.site.trial(image, folder, self.assets if image == self.new_id else None)
            compare(self.before, folder / DB, self.schema)
        verify_seal(b, 'baseline')
        require(self.site.preflight(self.old, self.new, self.next) == self.old_id,
                '演练期间现网镜像发生变化')
        require(self.site.image_id(self.new) == self.new_id and self.next.read_bytes() == self.desired,
                '演练后候选镜像或配置发生变化')
        self.guard(self.original)
        return structure

    def guard(self, env):
        require(read_settings(self.root) == (env, self.compose), '发布期间线上配置发生变化')

    def switch(self, structure):
        b = self.backup
        self.safe_to_retry = False
        replaced = success = False
        try:
            self.site.stop()
            self.site.snapshot(self.stopped, stopped=True)
            # The live volume accepted edits during rehearsal. Only now do we have the cutover baseline.
            require(validate(self.stopped, self.schema) == structure, '演练期间数据库结构或迁移记录变化')
            seal(b, 'stopped', ['.env', 'compose.yaml', self.stopped.name])
            self.guard(self.original)
            os.replace(self.next, self.root / '.env')
            replaced = True
            self.site.start(self.new, self.new_id)
            self.site.verify_live(self.assets)
            self.guard(self.desired)
            self.site.snapshot(self.after)
            compare(self.stopped, self.after, self.schema)
            write_private(b / 'current.env', self.desired)
            self.site.record(b)
            # A subsequent invocation treats after.sha256 as the release receipt.
            # Never expose one for an interrupted or unverified cutover.
            seal(b, 'verified', RECEIPT_FILES)
            os.replace(b / 'verified.sha256', b / 'after.sha256')
            success = True
        finally:
            if not success:
                self.restore(replaced)

    def restore(self, replaced):
        # While the candidate is public a recent user write must survive even a
        # failed health check. Inspect live data again after stopping to close the race.
        if replaced:
            self.guard(self.desired)
            try:
                self.unchanged('failure')
            except DeployError as error:
                raise DeployError('已尝试切换，现库有变化或无法确认，保留现状和快照，禁止覆盖现库') from error
            try:
                self.site.stop(recovering=True)
                self.unchanged('quiesced')
            except (DeployError, OSError) as error:
                self.site.start(self.new, self.new_id)
                raise DeployError('停写前出现变化，已重启新版，未覆盖现库，需人工核对') from error
            self.guard(self.desired)
            restore = self.work / 'restore.env'
            write_private(restore, self.original)
            os.replace(restore, self.root / '.env')
            self.site.start(self.old, self.old_id)
        else:
            # Restart the existing container by immutable ID even if a late
            # settings edit made Compose unsafe to use for recovery.
            self.site.restart_previous(self.old_id)
        self.safe_to_retry = True
        self.recovered = True

    def unchanged(self, name):
        path = self.backup / (name + '.sqlite3')
        self.site.snapshot(path, stopped=name == 'quiesced')
        compare(self.stopped, path, self.schema)
