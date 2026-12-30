"""Credential-free smoke test, run inside the same archive ECS will execute."""

import json
import secrets
import socket
import subprocess
import time

from common import DeployError, require
from database import DB, snapshot, validate
from probe import OWNER, SAMPLE, check_http


def audit_logs(app, proxy=b''):
    for text in (SAMPLE, OWNER, '/tools/survey'):
        require(text.encode() not in app and text.encode() not in proxy, '日志出现问卷原始路径')
    allowed = {'level', 'msg', 'time', 'method', 'path', 'status', 'duration_ms', 'request_id'}
    expected = {'survey': {401, 403}, 'respondent': {200, 404}}
    for line in app.splitlines():
        if not line.startswith(b'{'):
            continue
        event = json.loads(line)
        require(event.get('level') != 'ERROR', '新容器日志出现错误')
        key = event.get('path')
        if event.get('msg') == 'http_request' and key in expected:
            require(event.keys() <= allowed, '问卷日志出现非预期字段')
            expected[key].discard(event.get('status'))
    require(not any(expected.values()), '缺少问卷管理鉴权或匿名访问日志')


def smoke(pkg, plan):
    # Never read the owner's actual verifier, working DB, alias or cloud profile.
    binary = pkg / 'noel-psc'
    token = subprocess.check_output([binary, 'hash-workspace-passphrase'],
                                    input=secrets.token_hex(20).encode(), stderr=subprocess.DEVNULL)
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    data = pkg / 'data'
    env = {'DATA_DIR': str(data), 'LISTEN_ADDR': f'127.0.0.1:{port}', 'RATE_LIMIT_RPM': '0',
           'WORKSPACE_PASSPHRASE_HASH': token.decode().strip()}
    log = pkg.parent / 'app.log'
    with log.open('xb') as f:
        server = subprocess.Popen([binary], env=env, cwd=data, stdin=subprocess.DEVNULL,
                                  stdout=f, stderr=subprocess.STDOUT)
        try:
            deadline = time.monotonic() + 15
            while subprocess.run([binary, 'healthcheck'], env=env, capture_output=True).returncode:
                require(server.poll() is None and time.monotonic() < deadline, '本机发布包未能启动')
                time.sleep(0.1)
            check_http(plan['assets'], port=port)
            before = pkg.parent / 'snapshot.sqlite3'
            snapshot(data / DB, before)
            validate(before, plan['schema'])
        finally:
            server.terminate()
            try:
                server.wait(timeout=15)
            except subprocess.TimeoutExpired:
                server.kill()
                server.wait()
                raise DeployError('本机发布包未能正常关闭') from None
    require(server.returncode == 0, '本机发布包异常退出')
    audit_logs(log.read_bytes())
