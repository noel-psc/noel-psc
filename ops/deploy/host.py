"""The ECS half of the archive. All runtime secrets stay on the host."""

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import zipfile
from itertools import pairwise

from common import DeployError, PORT, ROOT, SERVICE, VOLUME, digest, require, verify_receipt
from database import DB, compare, snapshot
from probe import check_http
from release import Release, write_private
from verify import audit_logs, smoke

VOLUME_PATH = Path('/var/lib/docker/volumes') / VOLUME / '_data'
CADDY = 'caddy-caddy-1'


def command(*args, env=None, logs=False, timeout=90):
    result = subprocess.run(args, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT if logs else subprocess.DEVNULL, timeout=timeout)
    require(not result.returncode, '服务器操作失败：' + ' '.join(args[:2]))
    return result.stdout


def docker(*args):
    return command('docker', *args).decode().strip()


def compose(*args, env_file='.env'):
    return docker('compose', '--env-file', env_file, '-f', 'compose.yaml', *args)


def image(revision):
    return 'noel-psc:' + revision[:12]


def configuration(env_file):
    config = json.loads(compose('config', '--format', 'json', env_file=env_file))
    require(list(config['services']) == ['noel-psc'], 'Compose 项目不是预期的单服务')
    return config


def running_env(container):
    return dict(item.split('=', 1) for item in container['Config']['Env'])


def caddy_state():
    live = command('sudo', '-n', 'curl', '-q', '--unix-socket', '/srv/caddy/config/admin.sock',
                   '-fsS', '--max-time', '5', 'http://localhost/config/')
    expected = docker('exec', CADDY, 'caddy', 'adapt', '--config', '/etc/caddy/Caddyfile', '--adapter', 'caddyfile')
    require(json.loads(live) == json.loads(expected), 'Caddy 运行配置与磁盘不一致')
    return command('sudo', '-n', 'sha256sum', '/opt/caddy/Caddyfile').split()[0]


class DockerSite:
    root = ROOT

    def __init__(self, pkg, schema):
        self.pkg, self.schema = pkg, schema
        self.caddy = caddy_state()
        self.container_id = None

    def image_id(self, revision):
        info = json.loads(docker('image', 'inspect', image(revision)))[0]
        require(info['Config']['Labels']['org.opencontainers.image.revision'] == revision
                and info['Config']['User'] == '1000:1000', '镜像提交号或运行用户不符')
        return info['Id']

    def inspect(self, rev, image_id):
        container = json.loads(docker('inspect', SERVICE))[0]
        host = container['HostConfig']
        mounts = container['Mounts']
        service = configuration('.env')['services']['noel-psc']
        env = running_env(container)
        require(service['image'] == container['Config']['Image'] == image(rev)
                and container['Image'] == image_id and container['State']['Health']['Status'] == 'healthy'
                and container['Config']['User'] == '1000:1000' and service['read_only'] and host['ReadonlyRootfs']
                and host['RestartPolicy']['Name'] == 'unless-stopped' and not host['Privileged'],
                '容器版本、身份、健康状态或只读保护不符')
        require(env.get('WORKSPACE_PASSPHRASE_HASH') and env['DATA_DIR'] == '/data'
                and env['LISTEN_ADDR'] == ':8080' and all(env.get(k) == v.replace('$$', '$')
                for k, v in service['environment'].items()), '线上环境或口令与 Compose 配置不符')
        require(len(mounts) == 1 and mounts[0]['Name'] == VOLUME and mounts[0]['Destination'] == '/data'
                and mounts[0]['Source'] == str(VOLUME_PATH) and mounts[0]['RW']
                and docker('ps', '--no-trunc', '-q', '--filter', 'volume=' + VOLUME) == container['Id'],
                '数据卷路径或单写者检查失败')
        ports = {'8080/tcp': [{'HostIp': '127.0.0.1', 'HostPort': str(PORT)}]}
        listeners = [line.split()[3] for line in command('ss', '-ltnH').decode().splitlines()]
        require(host['PortBindings'] == ports and [s for s in listeners if s.endswith(':' + str(PORT))]
                == [f'127.0.0.1:{PORT}'], '后端必须仅绑定回环端口')
        return container

    def preflight(self, old, new, candidate):
        old_id = self.image_id(old)
        receipt = verify_receipt(ROOT, old, old_id)
        for before, after in pairwise(receipt.snapshots):
            compare(before, after, self.schema)
        if receipt.caddy is not None:
            require(receipt.caddy == self.caddy, 'Caddy 配置变化')
        else:
            # The historical proxy backup is only traversable by root. Never copy it out.
            backups = ROOT / 'backups'
            baselines = command('sudo', '-n', 'find', backups, '-mindepth', '2', '-maxdepth', '2', '-type', 'f',
                                '-path', backups / 'q-site-[0-9]*/serving', '-print0').split(b'\0')
            require(len(baselines) == 2 and baselines[0] and not baselines[1], '找不到唯一的原始代理配置恢复点')
            command('sudo', '-n', 'cmp', '-s', '/opt/caddy/Caddyfile', baselines[0])
        current = self.inspect(old, old_id)
        if self.container_id is None:
            self.container_id = current['Id']
            self.env = running_env(current)
        require(self.container_id == current['Id'] and self.caddy == caddy_state(), '演练期间生产实例或代理变化')
        actual = configuration('.env')
        actual['services']['noel-psc']['image'] = image(new)
        require(configuration(candidate) == actual, '候选配置除了镜像还有其他变化')
        require(shutil.disk_usage(ROOT).free > 900 * 1024**2, '服务器可用空间不足')
        return old_id

    def save_image(self, rev, dest):
        plain = dest.with_suffix('')
        docker('image', 'save', '-o', plain, image(rev))
        plain.chmod(0o600)
        with tarfile.open(plain) as archive:
            entries = json.load(archive.extractfile('manifest.json'))
            require(any(image(rev) in item['RepoTags'] for item in entries), '旧镜像备份缺少预期标签')
        command('gzip', '-1', plain)
        command('gzip', '-t', dest)

    def build(self, revision):
        ca = self.pkg / 'ca-certificates.crt'
        docker('cp', f'{self.container_id}:/etc/ssl/certs/ca-certificates.crt', ca)
        require(ca.is_file() and not ca.is_symlink() and ca.stat().st_size, '现网证书存储不可用')
        ca.chmod(0o644)
        iid = self.pkg.parent / 'image.id'
        docker('build', '--network', 'none', '--pull=false', '--iidfile', iid, self.pkg)
        built = iid.read_text().strip()
        require(re.fullmatch(r'sha256:[0-9a-f]{64}', built), '镜像构建未返回有效标识')
        if not docker('images', '-q', image(revision)):
            docker('image', 'tag', built, image(revision))
            self.created_tag = revision
        require(self.image_id(revision) == built, '版本标签已被不同镜像占用')
        return built

    def discard_candidate(self, revision):
        # Only undo a tag created during this attempt, never a pre-existing image.
        if getattr(self, 'created_tag', None) == revision:
            iid = (self.pkg.parent / 'image.id').read_text().strip()
            if self.image_id(revision) == iid:
                docker('image', 'rm', '--no-prune', image(revision))

    def snapshot(self, path, *, stopped=False):
        writer = self.writer()
        require(not stopped or not writer, '停写快照仍有并发写入者')
        snapshot(VOLUME_PATH / DB, path, privileged=True, stopped=not writer)

    def writer(self):
        name = docker('ps', '--format', '{{.Names}}', '--filter', 'volume=' + VOLUME)
        require(name in ('', SERVICE), '数据卷有非预期写入者')
        return name

    def trial(self, image_id, folder, assets):
        # Pass names, not values, on the command line. Never attach the live volume.
        env = {k: v for k, v in self.env.items() if k not in ('PATH', 'HOSTNAME', 'HOME')}
        flags = [part for k in env for part in ('--env', k)]
        cid = command('docker', 'run', '-d', '--pull', 'never', '--network', 'none', '--read-only',
                      '--init', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true',
                      '--pids-limit', '128', '--memory', '256m', '--mount', f'type=bind,source={folder},target=/data',
                      *flags, image_id, env={**os.environ, **env}).decode().strip()
        require(re.fullmatch('[0-9a-f]{64}', cid), '未能识别隔离容器')
        try:
            check = json.loads(docker('inspect', cid))[0]
            require(check['Image'] == image_id and check['HostConfig']['NetworkMode'] == 'none'
                    and check['HostConfig']['ReadonlyRootfs'] and check['Config']['User'] == '1000:1000'
                    and running_env(check)['WORKSPACE_PASSPHRASE_HASH'] == env['WORKSPACE_PASSPHRASE_HASH']
                    and len(check['Mounts']) == 1 and check['Mounts'][0]['Source'] == str(folder), '隔离演练条件不满足')
            deadline = time.monotonic() + 12
            while subprocess.run(['docker', 'exec', cid, '/noel-psc', 'healthcheck'], capture_output=True,
                                 timeout=6).returncode:
                require(time.monotonic() < deadline, '副本健康检查超时')
                time.sleep(0.15)
            check_http(assets, pid=check['State']['Pid'])
        finally:
            docker('stop', '-t', '20', cid)
            code = docker('inspect', '-f', '{{.State.ExitCode}}', cid)
            docker('rm', cid)
            require(code == '0', '演练容器未干净退出')

    def stop(self, *, recovering=False):
        # A failed compose up may have removed the old container without ever
        # creating the replacement. It is safe to restore only with zero writers.
        if recovering and not self.writer():
            return
        compose('stop', '-t', '20', 'noel-psc')
        require(not self.writer(), '数据卷仍有写入者')
        if not recovering:
            state = json.loads(docker('inspect', SERVICE))[0]
            require(state['Id'] == self.container_id and state['State']['ExitCode'] == 0, '旧服务未正常停止')

    def restart_previous(self, old_id):
        container = json.loads(docker('inspect', SERVICE))[0]
        writers = docker('ps', '--no-trunc', '-q', '--filter', 'volume=' + VOLUME)
        require(container['Id'] == self.container_id and container['Image'] == old_id
                and writers in ('', self.container_id), '旧容器或写入者已变化，停止自动恢复')
        if not container['State']['Running']:
            docker('start', self.container_id)
        deadline = time.monotonic() + 20
        while subprocess.run(['docker', 'exec', self.container_id, '/noel-psc', 'healthcheck'],
                             capture_output=True, timeout=6).returncode:
            require(time.monotonic() < deadline, '旧服务恢复超时')
            time.sleep(0.15)

    def start(self, revision, expected_id):
        require(not self.writer(), '切换前检测到并行写入者')
        require(compose('config', '--images') == image(revision) and self.image_id(revision) == expected_id,
                '切换目标与已演练版本不符')
        compose('up', '-d', '--no-deps', '--no-build', '--pull', 'never', '--wait', '--wait-timeout', '68', 'noel-psc')
        self.inspect(revision, expected_id)

    def verify_live(self, assets):
        check_http(assets, port=PORT)
        audit_logs(command('docker', 'logs', '--since', '5m', SERVICE, logs=True),
                   command('docker', 'logs', '--since', '5m', CADDY, logs=True))
        require(caddy_state() == self.caddy, '切换后 Caddy 配置变化')

    def record(self, backup):
        write_private(backup / 'caddy.sha256', self.caddy + b'\n')


def extract(archive, pkg):
    pkg.mkdir()
    (pkg / 'data').mkdir()
    (pkg / 'data').chmod(0o755)
    with zipfile.ZipFile(archive) as files:
        plan = json.loads(files.read('manifest.json'))
        require(re.fullmatch('[a-f0-9]{40}', plan['revision']) and type(plan['schema']) is int,
                '发布包版本信息无效')
        for name in ('Dockerfile', 'noel-psc'):
            with files.open(name) as source, (pkg / name).open('xb') as dest:
                shutil.copyfileobj(source, dest)
    require(digest(pkg / 'noel-psc') == plan['binary'], '二进制摘要不一致')
    (pkg / 'noel-psc').chmod(0o755)
    return plan


def main():
    os.umask(0o077)
    args = sys.argv[1:]
    local = args == ['--local']
    release = None
    try:
        archive = Path(sys.argv[0]).resolve()
        if not local:
            require(len(args) == 2 and all(re.fullmatch('[a-f0-9]{40}', v) for v in args)
                    and args[0] != args[1] and os.getuid() == 1000 and archive.parent.parent == ROOT
                    and re.fullmatch(r'\.deploy-' + args[1][:12] + '-[a-f0-9]{16}', archive.parent.name)
                    and (ROOT / 'backups').resolve(strict=True) == ROOT / 'backups', '不是受控的 ECS 发布目录')
            os.chdir(ROOT)
        with tempfile.TemporaryDirectory(dir=archive.parent) as temp:
            pkg = Path(temp) / 'pkg'
            plan = extract(archive, pkg)
            if local:
                smoke(pkg, plan)
                print('实包双域、权限、资源、日志与 WAL 快照检查通过')
                return
            require(plan['revision'] == args[1], '上传包与授权版本不符')
            release = Release(DockerSite(pkg, plan['schema']), args[0], plan, Path(temp))
            release.run()
        print('PSC-OK: ' + plan['revision'])
    except (DeployError, OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError,
            zipfile.BadZipFile, tarfile.TarError) as error:
        detail = str(error) if isinstance(error, DeployError) else '环境、备份或容器检查失败'
        if release and release.recovered:
            detail += '；旧版已恢复，未覆盖数据库'
        if release and not release.safe_to_retry:
            detail += '；未确认回退，保留生产卷和恢复点'
        print('PSC-ERROR: ' + detail)
        sys.exit(1)
