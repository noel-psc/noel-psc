"""Read-only release evidence, shared by the Workbench probe and the ECS archive."""

import hashlib
import re
import stat
from pathlib import Path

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
