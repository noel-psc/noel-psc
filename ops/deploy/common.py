"""Shared by the local driver and the self-contained ECS release archive."""

import hashlib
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
    h = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()
