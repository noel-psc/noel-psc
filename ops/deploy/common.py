"""Read-only release evidence, shared by the Workbench probe and the ECS archive."""

import hashlib
import re
import stat
import subprocess
from pathlib import Path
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


def _manifest(directory, name):
    records = {}
    for line in _read(directory / (name + '.sha256')).decode().splitlines():
        match = re.fullmatch(r'([0-9a-f]{64})  ([a-zA-Z0-9_.-]+)', line)
        require(match and match[2] not in records, '恢复点校验记录格式异常或重复')
        records[match[2]] = match[1]
    require(records, '恢复点缺少校验记录')
    return records


def verify_seal(directory, name):
    records = _manifest(directory, name)
    for file, expected in records.items():
        path = directory / file
        require(stat.S_ISREG(path.lstat().st_mode) and digest(path) == expected, '恢复点校验失败')
    return records.keys()


class Receipt(NamedTuple):
    caddy: bytes | None
    snapshots: tuple[Path, ...] = ()


def _standard(folder, image_id, env, compose):
    require(stat.S_ISDIR(folder.lstat().st_mode), '验收回执目录异常')
    files = verify_seal(folder, 'after')
    required = {'current.env', 'current.id', 'compose.yaml', 'after.sqlite3'}
    require(files == required | {'caddy.sha256'} or files == required | {'assets.sha256'}, '上次发布回执不完整')
    require(_read(folder / 'current.id').decode().strip() == image_id and _read(folder / 'current.env') == env
            and _read(folder / 'compose.yaml') == compose, '线上配置或镜像与上次已验收版本不符')
    if 'caddy.sha256' in files:
        caddy = _read(folder / 'caddy.sha256').strip()
        require(re.fullmatch(rb'[0-9a-f]{64}', caddy), '代理配置摘要格式异常')
        return Receipt(caddy)
    return Receipt(None)


def _running_digest():
    # The upload workspace is gone; compare the actual executable, without extracting it to disk.
    result = subprocess.run(['bash', '-eo', 'pipefail', '-c',
                             f'docker cp {SERVICE}:/noel-psc - | tar -xOf - | sha256sum'],
                            capture_output=True, check=True, timeout=20)
    return result.stdout.decode().split()[0]


def _manual(backups, revision, image_id, env, compose, binary_digest):
    prefix = 'night-' + revision[:12] + '-'
    matches = list(backups.glob(prefix + '*'))
    require(len(matches) == 1, '缺少唯一的上次发布验收记录，先核对现网')
    folder = matches[0]
    require(stat.S_ISDIR(folder.lstat().st_mode) and re.fullmatch(r'[A-Za-z0-9]{8}', folder.name[len(prefix):]),
            '人工发布恢复点目录异常')
    require(_read(folder / 'revision').decode().strip() == revision
            and _read(folder / 'new.id').decode().strip() == image_id, '人工发布版本或镜像不符')
    require(verify_seal(folder, 'original') == {'.env', 'compose.yaml', 'old.id', 'old-image.tar.gz', 'initial.sqlite3'}
            and verify_seal(folder, 'final') == {'final.sqlite3'} and verify_seal(folder, 'live') == {'live.sqlite3'},
            '人工发布恢复点不完整')
    old_env, old_compose = read_settings(folder)
    previous = re.findall(rb'^IMAGE=noel-psc:([0-9a-f]{12})\r?$', old_env, re.M)
    require(len(previous) == 1, '无法识别人工发布的前序镜像')
    tag = previous[0].decode()
    old_id = _read(folder / 'old.id').decode().strip()
    require(re.fullmatch(r'sha256:[0-9a-f]{64}', old_id) and tag != revision[:12]
            and compose == old_compose and env == next_env(old_env, tag, revision), '人工发布配置并非只替换镜像')
    # Only a sealed predecessor can anchor a handoff. Never chain unverified manual releases.
    prior = _standard(backups / ('pre-' + tag), old_id, old_env, old_compose)
    payload = _manifest(folder, 'payload')
    require(payload.keys() == {'noel-psc', 'Dockerfile'} and payload['noel-psc'] == binary_digest(),
            '运行程序与人工发布包不符')
    return Receipt(prior.caddy, tuple(folder / (phase + '.sqlite3') for phase in ('initial', 'final', 'live')))


def verify_receipt(root, revision, image_id, binary_digest=_running_digest):
    try:
        backups = root / 'backups'
        require(re.fullmatch('[0-9a-f]{40}', revision) and re.fullmatch('sha256:[0-9a-f]{64}', image_id)
                and stat.S_ISDIR(backups.lstat().st_mode), '生产版本或恢复点目录异常')
        env, compose = read_settings(root)
        folder = backups / ('pre-' + revision[:12])
        try:
            folder.lstat()
        except FileNotFoundError:
            return _manual(backups, revision, image_id, env, compose, binary_digest)
        return _standard(folder, image_id, env, compose)
    except (OSError, UnicodeError, subprocess.SubprocessError):
        raise DeployError('无法读取完整的发布验收记录，先核对现网') from None
