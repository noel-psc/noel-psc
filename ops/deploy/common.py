"""Release evidence shared by the Workbench control command and the ECS archive."""

from contextlib import contextmanager
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import tempfile
import time
from typing import NamedTuple

ROOT = Path('/opt/noel-psc')
SERVICE = 'noel-psc-noel-psc-1'
VOLUME = 'noel-psc_noel-psc-data'
PORT = 18082


class DeployError(Exception):
    """Safe to display: never include command output, URLs, credentials or answers."""


def require(condition, message):
    if not condition:
        raise DeployError(message)


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def read_settings(root):
    path = root / '.env'
    require(path.lstat().st_mode == stat.S_IFREG | 0o600 and stat.S_ISREG((root / 'compose.yaml').lstat().st_mode),
            '配置必须是普通文件，.env 权限必须为 0600')
    return path.read_bytes(), (root / 'compose.yaml').read_bytes()


def next_env(original, previous, target):
    source = f'IMAGE=noel-psc:{previous[:12]}'.encode()
    lines = original.splitlines(keepends=True)
    matches = [i for i, line in enumerate(lines) if line.strip().startswith(b'IMAGE=')]
    require(len(matches) == 1 and lines[matches[0]].rstrip(b'\r\n') == source, '线上 IMAGE 声明不唯一或与运行版本不符')
    i = matches[0]
    lines[i] = f'IMAGE=noel-psc:{target[:12]}'.encode() + lines[i][len(source):]
    return b''.join(lines)


def _read(path):
    require(stat.S_ISREG(path.lstat().st_mode), '恢复点包含非普通文件')
    return path.read_bytes()


def verify_seal(directory, name):
    files = set()
    for line in _read(directory / (name + '.sha256')).decode().splitlines():
        match = re.fullmatch(r'([0-9a-f]{64})  ([a-zA-Z0-9_.-]+)', line)
        require(match and match[2] not in files, '恢复点校验记录格式异常或重复')
        path = directory / match[2]
        require(stat.S_ISREG(path.lstat().st_mode) and digest(path) == match[1], '恢复点校验失败')
        files.add(match[2])
    require(files, '恢复点缺少校验记录')
    return files


RECEIPT_FILES = ('current.env', 'compose.yaml', 'current.id', 'caddy.sha256', 'after.sqlite3')


def verify_receipt(root, revision, image_id) -> bytes:
    """Verify the sealed running release and return its expected Caddy digest."""
    try:
        backups = root / 'backups'
        require(re.fullmatch('[0-9a-f]{40}', revision) and re.fullmatch('sha256:[0-9a-f]{64}', image_id)
                and stat.S_ISDIR(backups.lstat().st_mode), '生产版本或恢复点目录异常')
        folder = backups / ('pre-' + revision[:12])
        require(stat.S_ISDIR(folder.lstat().st_mode), '验收回执目录异常')
        require(verify_seal(folder, 'after') == set(RECEIPT_FILES), '上次发布回执不完整')
        env, compose = read_settings(root)
        require(_read(folder / 'current.id').decode().strip() == image_id and _read(folder / 'current.env') == env
                and _read(folder / 'compose.yaml') == compose, '线上配置或镜像与上次已验收版本不符')
        caddy = _read(folder / 'caddy.sha256').strip()
        require(re.fullmatch(rb'[0-9a-f]{64}', caddy), '代理配置摘要格式异常')
        return caddy
    except (OSError, UnicodeError):
        raise DeployError('无法读取完整的发布验收记录，先核对现网') from None


class Busy(DeployError):
    pass


@contextmanager
def locked(root, *, write=False, wait=False):
    fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
    try:
        try:
            mode = fcntl.LOCK_EX if write else fcntl.LOCK_SH
            fcntl.flock(fd, mode | (0 if wait else fcntl.LOCK_NB))
        except BlockingIOError:
            raise Busy('已有发布任务持锁，请用 just status 查询') from None
        yield
    finally:
        os.close(fd)


def running_image():
    def inspect(*args):
        return subprocess.run(['docker', *args], stdin=subprocess.DEVNULL, capture_output=True,
                              timeout=8, check=True, text=True).stdout.strip()

    info = inspect('inspect', '-f', '{{.Image}} {{.Config.Image}} {{.State.Health.Status}} {{.State.Running}}', SERVICE)
    image, tag, health, running = info.split()
    require(re.fullmatch('sha256:[a-f0-9]{64}', image), '镜像标识不符')
    rev = inspect('image', 'inspect', '-f', '{{index .Config.Labels "org.opencontainers.image.revision"}}', image)
    require(re.fullmatch('[a-f0-9]{40}', rev) and tag == 'noel-psc:' + rev[:12] and running == 'true'
            and health == 'healthy' and inspect('image', 'inspect', '-f', '{{.Id}}', tag) == image,
            '运行版本或健康状态不符')
    return rev, image


RECORD = '.deploy-state.json'
PHASES = {
    'idle': '现网回执有效',
    'queued': '服务器已接收任务',
    'running': '服务器正在执行任务',
    'busy': '已有发布任务持锁或等待执行',
    'switched': '已切换并通过机内检查',
    'unchanged': '已是目标版本，未重复切换',
    'failed': '上次任务在切换前失败',
    'recovered': '上次切换失败，已恢复旧镜像，未覆盖现库',
    'unknown': '任务中断或切换结果不明，保留现库和恢复点，需人工核对',
    'invalid': '运行版本或发布回执无法核实',
    'drift': '线上版本偏离预期，停止发布',
    'artifact': '上传包与已验收制品不一致',
}
UNCONFIRMED = '未收到有效的服务器回执，请用 just status 核对现网，不自动重试'


class Job(NamedTuple):
    previous: str
    revision: str
    sha256: str
    token: str

    def validate(self):
        require(self.previous != self.revision and all(
            isinstance(value, str) and len(value) == size and re.fullmatch('[0-9a-f]+', value)
            for value, size in zip(self, (40, 40, 64, 16), strict=True)), UNCONFIRMED)

    @property
    def archive(self):
        return ROOT / f'.deploy-{self.revision[:12]}-{self.token}' / 'deploy.pyz'

    @property
    def unit(self):
        return f'noel-psc-deploy-{self.token}.service'

    def cleanup(self):
        folder = self.archive.parent
        if not folder.is_symlink() and folder.is_dir():
            self.archive.unlink(missing_ok=True)
            folder.rmdir()

    def record(self, phase):
        # Publish a complete private record before handing off or changing the live service.
        with tempfile.NamedTemporaryFile(dir=ROOT, delete=False) as temp:
            temp.write(json.dumps(State(phase, None, self)).encode())
            temp.flush()
            os.fsync(temp.fileno())
        os.replace(temp.name, ROOT / RECORD)
        directory = os.open(ROOT, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)


class State(NamedTuple):
    phase: str
    live: str | None = None
    job: Job | None = None

    @classmethod
    def parse(cls, value):
        try:
            row = json.loads(value)
            require(isinstance(row, list), UNCONFIRMED)
            phase, live, fields = row
            require(phase in PHASES and (live is None or re.fullmatch('[0-9a-f]{40}', live))
                    and (fields is None or isinstance(fields, list)), UNCONFIRMED)
            job = Job(*fields) if fields is not None else None
            if job:
                job.validate()
            return cls(phase, live, job)
        except (TypeError, ValueError, RecursionError):
            raise DeployError(UNCONFIRMED) from None

    def current(self):
        require(self.phase in ('idle', 'switched', 'unchanged', 'failed', 'recovered') and self.live,
                PHASES[self.phase] + '，请用 just status 核对现网')
        if self.phase == 'idle':
            require(not self.job, UNCONFIRMED)
        else:
            require(self.job and self.live == (self.job.previous if self.phase in ('failed', 'recovered')
                                               else self.job.revision), UNCONFIRMED)
        return self.live


def recorded():
    path = ROOT / RECORD
    try:
        mode = path.lstat().st_mode
    except FileNotFoundError:
        return State('idle')  # Existing installations have only the sealed release receipt.
    try:
        require(mode == stat.S_IFREG | 0o600, UNCONFIRMED)
        state = State.parse(path.read_bytes())
        require(state.job and not state.live and state.phase in
                ('queued', 'running', 'switched', 'failed', 'recovered', 'unknown'), UNCONFIRMED)
        return state
    except (DeployError, OSError):
        return State('unknown')


def _observe():
    state = recorded()
    if state.phase == 'queued':
        active = subprocess.run(['systemctl', 'is-active', '--quiet', state.job.unit], capture_output=True, timeout=5)
        if not active.returncode:
            return State('busy', job=state.job)
    live = None
    try:
        live, image = running_image()
        verify_receipt(ROOT, live, image)
    except (DeployError, OSError, ValueError, subprocess.SubprocessError):
        return State('unknown' if state.phase in ('running', 'unknown') else 'invalid', live, state.job)
    if state.phase in ('queued', 'running', 'unknown'):
        # No worker holds the lock. A stale reservation cannot be stolen or retried.
        return State('unknown', live, state.job)
    if state.job and live != (state.job.revision if state.phase == 'switched' else state.job.previous):
        return State('drift', live, state.job)
    return state._replace(live=live)


def _busy():
    state = recorded()
    return State('busy', job=state.job if state.phase in ('queued', 'running') else None)


def status():
    try:
        with locked(ROOT):
            return _observe()
    except Busy:
        return _busy()


def submit(job):
    job.validate()
    try:
        with locked(ROOT, write=True):
            state = _observe()
            if state.phase not in ('idle', 'switched', 'failed', 'recovered'):
                return state
            if state.live != job.previous:
                return State('unchanged' if state.live == job.revision else 'drift', state.live, job)
            archive = job.archive
            if (archive.parent.lstat().st_mode != stat.S_IFDIR | 0o700
                    or not stat.S_ISREG(archive.lstat().st_mode) or digest(archive) != job.sha256):
                return State('artifact', state.live, job)
            archive.chmod(0o600)
            job.record('queued')
            # The service starts as the existing deployment user. Only the service manager is privileged.
            subprocess.run(['sudo', '-n', 'systemd-run', '--quiet', '--collect', '--service-type=exec',
                            '--unit=' + job.unit, '--uid=1000', '--gid=1000', '--property=UMask=0077',
                            '--property=StandardOutput=null', '--property=StandardError=null',
                            '/usr/bin/python3', '-IB', str(archive), *job],
                           stdin=subprocess.DEVNULL, capture_output=True, timeout=15, check=True)
            return State('queued', job=job)
    except Busy:
        return _busy()


def dispatch(job):
    state = submit(job)
    if state.phase != 'queued':
        # A duplicate request must never remove a running worker's archive.
        if state.phase in ('artifact', 'drift', 'unchanged') or (state.job and state.job.archive != job.archive):
            job.cleanup()
        return state
    # This observer may disappear at any time. The system service owns the transaction.
    deadline = time.monotonic() + 420
    while time.monotonic() < deadline:
        time.sleep(1)
        state = status()
        if state.phase != 'busy' or (state.job and state.job != job):
            break
    return state
