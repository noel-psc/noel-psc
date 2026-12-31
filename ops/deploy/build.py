"""Build only committed application sources. Nothing from the working data directory."""

import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import zipfile

from common import DeployError, digest, require
from probe import assets

HERE = Path(__file__).resolve().parent
SOURCES = ('api', 'server', 'web', 'Dockerfile', 'justfile')
PROTECTED = ('server/sql/migrations', 'docker-compose.yml', 'Dockerfile', '.env.example')


def git(root, *args):
    result = subprocess.run(['git', '--no-replace-objects', *args], cwd=root,
                            capture_output=True, text=True, check=False)
    require(result.returncode == 0, '无法核实提交历史；请先取得相应提交及完整历史')
    return result.stdout.strip()


def commit_id(root, rev):
    require(re.fullmatch('[0-9a-f]{7,40}', rev), '请明确给出 7–40 位 Git 提交号，不能用分支或 HEAD')
    ids = git(root, 'rev-parse', '--disambiguate=' + rev).splitlines()
    require(len(ids) == 1 and git(root, 'cat-file', '-t', ids[0]) == 'commit', '提交号不存在、不唯一或不是 commit')
    return ids[0]


def check_upgrade(root, live, target):
    require(subprocess.run(['git', '--no-replace-objects', 'merge-base', '--is-ancestor', live, target],
                           cwd=root, capture_output=True).returncode == 0,
            '目标不是线上提交的后继，拒绝降级或跨分支覆盖')
    old, new = (git(root, 'ls-tree', rev, '--', *PROTECTED).splitlines() for rev in (live, target))
    require(len(old) == len(PROTECTED) and old == new, '存在迁移、镜像定义或部署配置变化，不能按常规发布')


def export_sources(root, sha, dest):
    # Keep the archive outside both the checkout and the extracted tree.
    archive = dest.parent / 'sources.tar'
    with archive.open('xb') as stream:
        result = subprocess.run(['git', '--no-replace-objects', 'archive', '--format=tar', sha, '--', *SOURCES],
                                cwd=root, stdout=stream, stderr=subprocess.DEVNULL)
    require(result.returncode == 0, '无法导出指定提交')
    with tarfile.open(archive) as files:
        for entry in files:
            require((entry.isfile() or entry.isdir()) and not entry.name.startswith('/')
                    and '..' not in Path(entry.name).parts, '源码包含链接或非法路径')
            files.extract(entry, dest, filter='data')
    archive.unlink()


def schema_version(src):
    migrations = list((src / 'server/sql/migrations').glob('*.sql'))
    require(migrations and all(re.match(r'^\d+_', f.name) for f in migrations), '迁移文件编号异常')
    return max(int(f.name.split('_')[0]) for f in migrations)


def _contracts(src):
    files = [src / 'web/src/lib/api-schema.d.ts', *(src / 'server/internal/store').glob('*.go')]
    return {file: digest(file) for file in files}


def local_env():
    # Only tool locations and cache settings cross into the isolated build and acceptance processes.
    keys = ('HOME', 'PATH', 'LANG', 'CI', 'TMPDIR', 'GOMAXPROCS', 'GOPATH', 'GOCACHE', 'GOMODCACHE',
            'PNPM_HOME', 'PLAYWRIGHT_EXECUTABLE_PATH', 'PLAYWRIGHT_BROWSERS_PATH', 'XDG_CACHE_HOME')
    return {key: os.environ[key] for key in keys if key in os.environ}


def build(root, rev, work):
    src = work / 'src'
    src.mkdir()
    export_sources(root, rev, src)

    def run(*command, cwd=src, **settings):
        result = subprocess.run(command, cwd=cwd, env=local_env() | settings, stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL)
        if result.returncode:
            raise DeployError('隔离构建失败，请检查目标提交的依赖、契约与构建环境')

    # Share pnpm's content store, never the live project's node_modules links.
    run('pnpm', 'install', '--frozen-lockfile', '--prefer-offline', cwd=src / 'web')
    original = _contracts(src)
    run('just', 'generate')
    require(_contracts(src) == original, '生成契约与提交不一致，请先运行 just generate 并提交')
    run('pnpm', 'run', 'typecheck', cwd=src / 'web')
    run('just', 'build', GOOS='linux', GOARCH='amd64', GOFLAGS='-buildvcs=false')
    return package(src, rev, work / 'deploy.pyz')


def package(src, rev, archive):
    binary = src / 'bin/noel-psc'
    manifest = {'revision': rev, 'schema': schema_version(src), 'binary': digest(binary),
                'assets': assets(src / 'server/web/dist')}
    # Keep the actual runtime stage authoritative. ECS supplies the current CA
    # bundle, so the remote build needs neither a registry nor the source tree.
    runtime = (src / 'Dockerfile').read_text().split('\nFROM scratch\n')
    require(len(runtime) == 2, '无法识别现有 Dockerfile 的最终阶段')
    recipe = ('FROM scratch AS backend\nCOPY noel-psc /out/noel-psc\n'
              'COPY ca-certificates.crt /etc/ssl/certs/ca-certificates.crt\n'
              'COPY --chown=1000:1000 data/ /out/data/\nFROM scratch\n' + runtime[1]
              + f'\nLABEL org.opencontainers.image.revision="{rev}"\n')
    with zipfile.ZipFile(archive, 'x', zipfile.ZIP_DEFLATED, compresslevel=2) as out:
        for module in ('common', 'probe', 'database', 'release', 'host', 'verify'):
            out.write(HERE / (module + '.py'), module + '.py')
        out.writestr('__main__.py', 'from host import main\nmain()\n')
        out.writestr('manifest.json', json.dumps(manifest, sort_keys=True))
        out.writestr('Dockerfile', recipe)
        out.write(binary, 'noel-psc')
    return archive, manifest
