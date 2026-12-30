import sqlite3
import stat
import subprocess
import sys
from contextlib import closing, contextmanager
from itertools import zip_longest
from pathlib import Path

from common import DeployError, require

DB = 'noel-psc.sqlite3'
_VOLUME = Path('/var/lib/docker/volumes/noel-psc_noel-psc-data/_data')
_CORE = {
    'goose_db_version', 'draw_rooms', 'schedule_polls', 'gantt_boards', 'item_access',
    'workspace_sessions', 'notes', 'surveys', 'survey_batches', 'survey_responses', 'survey_answers',
}

# -I -S imports only system modules. The elevated command has no source path argument.
_BACKUP = r'''
import os, sqlite3, stat, sys, tempfile
from contextlib import closing
from pathlib import Path

source = Path(volume if volume else sys.argv[2])
info = source.lstat()
if not stat.S_ISREG(info.st_mode) or not info.st_size:
    sys.exit(1)
with source.open('rb') as src:
    src.seek(18)
    if src.read(2) != b'\x02\x02':
        sys.exit(1)
if volume:
    if info.st_uid != 1000 or info.st_gid != 1000 or stat.S_IMODE(info.st_mode) != 0o600:
        sys.exit(1)
    for suffix in ('-wal', '-shm', '-journal'):
        try:
            sidecar = Path(volume + suffix).lstat()
        except FileNotFoundError:
            continue
        if not stat.S_ISREG(sidecar.st_mode) or sidecar.st_uid != 1000:
            sys.exit(1)

# Only after the external single-writer guard has stopped the container. A
# read-only WAL open could otherwise create root-owned -shm/-wal sidecars.
if stopped:
    for suffix in ('-wal', '-journal'):
        sidecar = Path(str(source) + suffix)
        if sidecar.is_symlink() or (sidecar.exists() and sidecar.stat().st_size):
            sys.exit(1)
uri = source.as_uri() + ('?mode=ro&immutable=1' if stopped else '?mode=ro')
with closing(sqlite3.connect(uri, uri=True)) as db:
    db.execute('PRAGMA query_only=ON')
    db.execute('BEGIN')
    if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*' LIMIT 1").fetchone() is None:
        sys.exit(1)
    # Pin the WAL read transaction before losing access to the volume ancestors.
    if volume:
        os.setgroups([])
        os.setgid(1000)
        os.setuid(1000)
    dest = Path(sys.argv[1])
    if volume:
        parent = dest.parent.lstat()
        if (os.getuid() != 1000 or os.getgid() != 1000 or dest.parent.resolve(strict=True) != dest.parent
                or parent.st_uid != 1000 or stat.S_IMODE(parent.st_mode) != 0o700):
            sys.exit(1)
    if any(os.path.lexists(str(dest) + suffix) for suffix in ('', '-wal', '-shm', '-journal')):
        sys.exit(1)
    # Publish only a closed, durable database. link fails if the target appeared meanwhile.
    with tempfile.NamedTemporaryFile(dir=dest.parent) as stage:
        os.fchmod(stage.fileno(), 0o600)
        with closing(sqlite3.connect(stage.name)) as out:
            out.execute('PRAGMA journal_mode=WAL')
            db.backup(out, pages=256)
        if any(os.path.exists(stage.name + suffix) and os.stat(stage.name + suffix).st_size
               for suffix in ('-wal', '-journal')):
            sys.exit(1)
        os.fsync(stage.fileno())
        os.link(stage.name, dest)
    directory = os.open(dest.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)
'''


def snapshot(source: Path, destination: Path, *, privileged=False, stopped=False) -> None:
    program = 'stopped = ' + ('True' if stopped else 'False') + '\n' + _BACKUP
    try:
        if privileged:
            require(source == _VOLUME / DB and Path('/opt/noel-psc/backups') in destination.parents
                    and '..' not in destination.parts, 'SQLite 备份路径不符合要求')
            script = f'volume = {str(_VOLUME / DB)!r}\n' + program
            command = ['sudo', '-n', '/usr/bin/python3', '-I', '-S', '-c', script, str(destination)]
        else:
            command = [sys.executable, '-I', '-S', '-c', 'volume = None\n' + program,
                       str(destination.absolute()), str(source.absolute())]
        subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, check=True, timeout=120)
    except (OSError, ValueError, subprocess.SubprocessError):
        raise DeployError('SQLite 快照生成失败') from None


@contextmanager
def _validated(path: Path, version: int):
    try:
        info = path.lstat()
        require(stat.S_ISREG(info.st_mode) and stat.S_IMODE(info.st_mode) == 0o600,
                'SQLite 副本必须是权限为 0600 的普通文件')
        for suffix in ('-wal', '-journal'):
            try:
                sidecar = Path(str(path) + suffix).lstat()
            except FileNotFoundError:
                continue
            require(stat.S_ISREG(sidecar.st_mode) and sidecar.st_size == 0, 'SQLite 副本有未合并日志')
        # immutable skips journaling, so check the persisted read/write format bytes directly.
        with path.open('rb') as file:
            file.seek(18)
            require(file.read(2) == b'\x02\x02', 'SQLite 副本未启用 WAL')
        uri = path.absolute().as_uri() + '?mode=ro&immutable=1'
        with closing(sqlite3.connect(uri, uri=True)) as db:
            require(db.execute('PRAGMA integrity_check').fetchone() == ('ok',), 'SQLite 完整性检查失败')
            require(db.execute('PRAGMA foreign_key_check').fetchone() is None, 'SQLite 外键检查失败')
            tables = {name for name, in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            require(_CORE <= tables, 'SQLite 缺少核心表')
            applied = db.execute('''
                SELECT max(version_id) FROM goose_db_version WHERE is_applied=1
                AND rowid IN (SELECT max(rowid) FROM goose_db_version GROUP BY version_id)
            ''').fetchone()
            require(applied == (version,), 'SQLite 迁移版本不符')
            yield db
    except (OSError, ValueError, sqlite3.Error):
        raise DeployError('SQLite 副本读取失败') from None


def validate(path: Path, version: int) -> None:
    with _validated(path, version):
        pass


def verify_handoff(directory: Path, version: int) -> None:
    # The old service kept accepting edits during rehearsal. Only final was taken after stop.
    validate(directory / 'initial.sqlite3', version)
    compare(directory / 'final.sqlite3', directory / 'live.sqlite3', version)


def _quote(name):
    return '"' + name.replace('"', '""') + '"'


def _rows(db, name):
    columns = db.execute('SELECT name, pk FROM pragma_table_info(?) ORDER BY pk', (name,)).fetchall()
    keys = [_quote(col) for col, pk in columns if pk]
    if keys:
        return db.execute(f'SELECT * FROM {_quote(name)} ORDER BY {", ".join(keys)}')
    names = {col.lower() for col, _ in columns}
    for alias in ('rowid', '_rowid_', 'oid'):
        if alias not in names:
            return db.execute(f'SELECT {alias}, * FROM {_quote(name)} ORDER BY {alias}')
    raise DeployError('SQLite 表缺少可比较的行标识')


def compare(left: Path, right: Path, version: int) -> None:
    schema = 'SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name'
    with _validated(left, version) as a, _validated(right, version) as b:
        for first, second in zip_longest(a.execute(schema), b.execute(schema)):
            require(first == second, 'SQLite 结构不一致')
            if first[0] == 'table':
                for x, y in zip_longest(_rows(a, first[1]), _rows(b, first[1])):
                    require(x == y and all(type(u) is type(v) for u, v in zip(x, y)),
                            'SQLite 数据不一致')
