"""Pin the GitHub main tip without updating the operator's checkout."""

import os
import re
import subprocess

from common import DeployError, require


_MAIN = 'refs/heads/main'
_ORIGIN = (r'(?:https://github\.com(?::443)?/|git@github\.com:|ssh://git@github\.com(?::22)?/'
           r'|ssh://git@ssh\.github\.com:443/)noel-psc/noel-psc(?:\.git)?/?')
_PROTECTED = ('server/sql/migrations', 'docker-compose.yml', 'Dockerfile', '.env.example')
# The runner supplies both the remote program and the browser checks, even for older app revisions.
_TOOLS = ('justfile', 'ops/deploy/*.py', 'ops/deploy/modules.json', 'ops/deploy/ingress',
          'web/acceptance.mjs', 'web/playwright-executable.ts')
_MISSING = '本机缺少 Git 对象或历史不完整，待取回后再核对更新条件'


def _git(root, *args, error='无法核实本机 Git 历史', timeout=15):
    env = dict(os.environ, GIT_NO_LAZY_FETCH='1', GIT_GRAFT_FILE=os.devnull,
               GIT_TERMINAL_PROMPT='0', GIT_ASKPASS='', SSH_ASKPASS='', GCM_INTERACTIVE='never',
               GIT_SSH_COMMAND='ssh -o BatchMode=yes -o UpdateHostKeys=no')
    try:
        result = subprocess.run(['git', '--no-replace-objects', '-c', 'core.hooksPath=/dev/null',
                                 '-c', 'http.followRedirects=false', *args],
                                cwd=root, env=env, stdin=subprocess.DEVNULL, capture_output=True,
                                timeout=timeout, check=True)
    except (OSError, subprocess.SubprocessError):
        raise DeployError(error) from None
    return result.stdout.decode(errors='replace')


def _check_origin(root):
    # Check both the configured URL and Git's effective URL after insteadOf rewriting.
    error = 'origin 必须唯一指向 GitHub 的 noel-psc/noel-psc 仓库，不能在地址中携带凭据'
    configured = _git(root, 'config', '--null', '--get-all', 'remote.origin.url', error=error)
    require(re.fullmatch(_ORIGIN + '\0', configured), error)
    effective = _git(root, 'remote', 'get-url', '--all', 'origin', error=error)
    require(re.fullmatch(_ORIGIN + '\n', effective), error)


def _full_sha(value):
    return re.fullmatch('[0-9a-f]{40}', value) and value != '0' * 40


def remote_main(root) -> str:
    _check_origin(root)
    error = '无法确认 GitHub 上唯一的 main 提交，请检查远端、网络和 Git 访问权限'
    line = _git(root, 'ls-remote', '--refs', '--exit-code', 'origin', _MAIN, error=error, timeout=30)
    sha, _, ref = line.partition('\t')
    require(_full_sha(sha) and ref == _MAIN + '\n', error)
    return sha


def local_head(root):
    return _git(root, 'rev-parse', '--verify', 'HEAD').strip()


def validate_ref(ref):
    require(re.fullmatch('[0-9a-fA-F]{7,40}', ref) and ref != '0' * 40,
            '请明确给出 7–40 位 Git 提交号，不能用分支或 HEAD')


def commit_id(root, ref):
    validate_ref(ref)
    target = _git(root, 'rev-parse', '--disambiguate=' + ref.lower()).removesuffix('\n')
    require(_full_sha(target) and _git(root, 'cat-file', '-t', target) == 'commit\n',
            '提交号不存在、不唯一或不是 commit')
    return target


def select_revision(root, tip, ref) -> str:
    require(_full_sha(tip), '远端 main 提交号无效')
    if ref is not None:
        validate_ref(ref)
    if not _git(root, 'rev-parse', '--disambiguate=' + tip):
        _check_origin(root)
        _git(root, 'fetch', '--no-tags', '--no-prune', '--no-write-fetch-head', '--no-recurse-submodules',
             '--no-auto-maintenance', '--refmap=', 'origin', tip, timeout=120,
             error='无法取回已确认的远端 main 提交，请重新核对远端和网络')
    require(_git(root, 'cat-file', '-t', tip) == 'commit\n', '远端 main 目标不是提交')
    if ref is None:
        return tip
    target = commit_id(root, ref)
    require(target == tip or target in _git(root, 'rev-list', '--first-parent', tip, '--'),
            '目标不在远端 main 主线上。请选择主线提交或合并结果，不要选分支中间稿')
    return target


def check_tools(root, tip):
    changed = _git(root, 'diff', '--no-ext-diff', '--no-textconv', '--name-only', '-z', tip, '--', *_TOOLS)
    require(not changed and not _git(root, 'ls-files', '--others', '-z', '--', *_TOOLS),
            '本机部署工具与远端 main 不一致，请先同步部署工具；业务文件无需切换')


def check_upgrade(root, live, target):
    left, right = _git(root, 'rev-list', '--left-right', '--count', f'{live}...{target}', '--').split()
    require(left == '0' or right != '0', '目标早于线上版本，拒绝降级。如需回滚，请走独立回滚流程')
    require(left == '0', '目标与线上版本已分叉，不能跨分支覆盖')
    old, new = (_git(root, 'ls-tree', rev, '--', *_PROTECTED).splitlines() for rev in (live, target))
    require(len(old) == len(_PROTECTED) and old == new, '存在迁移、镜像定义或部署配置变化，须专项升级')


def describe_update(root, live, tip) -> str:
    require(_full_sha(live) and _full_sha(tip), '线上或远端 main 提交号无效')
    if live == tip:
        return '线上版本与远端 main 一致'
    try:
        if _git(root, 'rev-parse', '--is-shallow-repository') == 'true\n':
            return _MISSING
        for sha in (live, tip):
            if not _git(root, 'rev-parse', '--disambiguate=' + sha):
                return _MISSING
        check_upgrade(root, live, tip)
        check_tools(root, tip)
        span = f'{live}..{tip}'
        count = _git(root, 'rev-list', '--first-parent', '--count', span).strip()
        log = _git(root, 'log', '--first-parent', '-3', '--no-show-signature', '--no-decorate',
                   '--no-notes', '--format=%H %s', span)
    except DeployError as error:
        return str(error)
    lines = [f'可更新，远端 main 有 {count} 条主线新提交']
    for entry in log.rstrip('\n').split('\n'):
        title = ''.join(char for char in entry[41:] if char.isprintable())
        lines.append(f'  {entry[:12]} {title[:80]}')
    return '\n'.join(lines)
