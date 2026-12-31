"""Select trusted suites and additive, read-only browser assertions for one Git tree."""

from fnmatch import fnmatchcase
import json
import os
from pathlib import Path
import re
import stat
import subprocess

from common import DeployError, require

CHANGE = 'acceptance/change.json'
MODULES = 'ops/deploy/modules.json'
MAX_BYTES = 16 * 1024
SUITE = re.compile(r'[A-Za-z0-9][A-Za-z0-9_.-]*\.spec\.ts')
ROUTES = ('/', '/works', '/tools', '/guestbook', '/submit', '/workspace',
          '/tools/draw', '/tools/schedule', '/tools/gantt', '/tools/survey')


def _json(data, source, key):
    def unique(pairs):
        obj = dict(pairs)
        require(len(obj) == len(pairs), f'{source} 有重复字段')
        return obj

    require(len(data) <= MAX_BYTES, f'{source} 超过 16 KiB')
    try:
        doc = json.loads(data.decode('utf-8'), object_pairs_hook=unique)
    except (ValueError, RecursionError):
        raise DeployError(f'{source} 不是有效的 UTF-8 JSON') from None
    _fields(doc, source, {'version', key})
    require(type(doc['version']) is int and doc['version'] == 1, f'{source} 仅支持 version 1')
    return doc[key]


def _fields(obj, where, required, optional=frozenset()):
    require(isinstance(obj, dict) and required <= obj.keys() <= required | optional,
            f'{where} 字段缺失、未知或格式不正确')


def _text(value):
    return (isinstance(value, str) and 1 <= len(value) <= 160
            and value.strip() == value and value.isprintable())


def _strings(items, where, limit):
    require(isinstance(items, list) and 1 <= len(items) <= limit and all(map(_text, items))
            and len(set(items)) == len(items), f'{where} 需要 1–{limit} 项不重复的非空短文本')


def _checks(items, source):
    require(isinstance(items, list) and 1 <= len(items) <= 12, f'{source} 需要 1–12 条检查')
    for index, check in enumerate(items):
        where = f'{source}[{index}]'
        _fields(check, where, {'type', 'route', 'viewports', 'expect'}, {'scope', 'capture'})
        require(check['type'] == 'browser' and check['route'] in ROUTES, f'{where} 检查类型或页面不支持')
        widths = check['viewports']
        require(isinstance(widths, list) and 1 <= len(widths) <= 4
                and all(type(w) is int and 320 <= w <= 2560 for w in widths)
                and len(set(widths)) == len(widths), f'{where}.viewports 需要 1–4 个不重复的 320–2560 整数宽度')
        scope = check.get('scope', {'role': 'main'})
        _fields(scope, where + '.scope', {'role'}, {'heading'})
        require(scope['role'] in ('listitem', 'list', 'main', 'region', 'article')
                and ('heading' not in scope or _text(scope['heading'])), f'{where}.scope 角色或标题无效')
        if 'capture' in check:
            _fields(check['capture'], where + '.capture', {'screenshot'})
            require(check['capture']['screenshot'] is True, f'{where}.capture 仅支持截图')

        expect = check['expect']
        where += '.expect'
        _fields(expect, where, set(), {'visible', 'absent', 'links', 'overflow'})
        require(expect, f'{where} 至少需要一条断言')
        for name in ('visible', 'absent'):
            if name in expect:
                _strings(expect[name], f'{where}.{name}', 12)
        require(set(expect.get('visible', ())).isdisjoint(expect.get('absent', ())), f'{where} 文本断言冲突')
        require(expect.get('overflow', False) is False, f'{where}.overflow 只能为 false')
        if 'links' in expect:
            links = expect['links']
            require(type(links) is int and 0 <= links <= 100, f'{where}.links 需要 0–100 的整数')
    return items


def _read(path, source):
    require(stat.S_ISREG(path.lstat().st_mode), f'{source} 必须是普通文件')
    with path.open('rb') as file:
        return file.read(MAX_BYTES + 1)


def _rules():
    # Use the runner's catalog, never a list of commands or suites from the target tree.
    try:
        data = _read(Path(__file__).with_name('modules.json'), MODULES)
    except OSError:
        raise DeployError(f'无法读取 {MODULES}') from None
    rules = _json(data, MODULES, 'modules')
    require(isinstance(rules, dict) and rules, f'{MODULES} 缺少模块')
    for name, rule in rules.items():
        require(re.fullmatch('[a-z][a-z0-9-]{0,31}', name), f'{MODULES} 模块名无效')
        where = f'{MODULES}.modules.{name}'
        _fields(rule, where, {'paths', 'suites'}, {'checks'})
        _strings(rule['paths'], where + '.paths', 64)
        _strings(rule['suites'], where + '.suites', 64)
        require(all(map(SUITE.fullmatch, rule['suites'])), f'{where}.suites 需要 .spec.ts 文件名')
        if 'checks' in rule:
            _checks(rule['checks'], where + '.checks')
    return rules


def _git(root, *args):
    try:
        return subprocess.run(['git', '--no-replace-objects', *args], cwd=root, check=True,
                              capture_output=True, timeout=15).stdout
    except (OSError, subprocess.SubprocessError):
        raise DeployError('无法读取验收计划所需的 Git 对象或差异，请核对提交及完整历史') from None


def _commit(root, sha):
    require(isinstance(sha, str) and re.fullmatch('[0-9a-f]{40}', sha)
            and _git(root, 'cat-file', '-t', sha) == b'commit\n', '验收计划需要完整的 Git 提交号')


def _paths(root, *args):
    return {os.fsdecode(name) for name in _git(root, *args).split(b'\0') if name}


def _diff(root, *revisions):
    return _paths(root, 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z', *revisions, '--')


def _changes(root, revision, base):
    head = revision if revision is not None else os.fsdecode(_git(root, 'rev-parse', '--verify', 'HEAD').strip())
    _commit(root, head)
    dirty = set()
    if revision is None:
        dirty = _diff(root, '--cached', head) | _diff(root) | _paths(root, 'ls-files', '-zo', '--exclude-standard')
    if base == head or (base is None and dirty):
        return head, dirty
    if base is not None:
        _commit(root, base)
    else:
        # Read the actual parent header. A shallow boundary must not masquerade as a root commit.
        headers = _git(root, 'cat-file', 'commit', head).partition(b'\n\n')[0]
        parent = re.search(rb'^parent (.+)$', headers, re.M)
        if not parent:
            return None, None  # An initial revision covers every module and suite.
        base = os.fsdecode(parent[1])
        _commit(root, base)
    return base, dirty | _diff(root, base, head)


def _pinned(root, revision, public_only):
    data = None
    suites = set()
    paths = ('acceptance',) if public_only else ('acceptance', 'web/e2e')
    entries = _git(root, 'ls-tree', '-rzlt', revision, '--', *paths)
    for record in entries.split(b'\0'):
        if not record:
            continue
        info, name = record.split(b'\t', 1)
        mode, _, oid, size = info.split()
        path = os.fsdecode(name)
        regular = mode in (b'100644', b'100755')
        if path == 'acceptance':
            require(mode == b'040000', f'{CHANGE} 的上级必须是目录')
        elif path == CHANGE:
            require(regular and size.isdigit(), f'{CHANGE} 必须是可读取的普通文件')
            require(int(size) <= MAX_BYTES, f'{CHANGE} 超过 16 KiB')
            data = _git(root, 'cat-file', 'blob', oid)
        elif path.startswith('web/e2e/') and path.endswith('.spec.ts'):
            require(regular, 'web/e2e 下的测试必须是普通文件')
            suites.add(path.removeprefix('web/e2e/'))
    return data, suites


def _worktree(root):
    try:
        try:
            require(stat.S_ISDIR((root / 'acceptance').lstat().st_mode), f'{CHANGE} 的上级必须是目录')
            data = _read(root / CHANGE, CHANGE)
        except FileNotFoundError:
            data = None
        files = _paths(root, 'ls-files', '-zco', '--exclude-standard', '--', 'web/e2e')
        suites = set()
        for path in files:
            if path.endswith('.spec.ts'):
                try:
                    mode = (root / path).lstat().st_mode
                except FileNotFoundError:  # Deleted in the worktree but still in the index.
                    continue
                require(stat.S_ISREG(mode), 'web/e2e 下的测试必须是普通文件')
                suites.add(path.removeprefix('web/e2e/'))
        return data, suites
    except OSError:
        raise DeployError(f'无法读取工作区的 {CHANGE} 或 web/e2e') from None


def _select(rules, paths, available):
    selected, suites = set(), set()
    if paths is None:
        return set(rules), available.copy()
    for path in paths:
        if path.startswith('web/e2e/') and path.endswith('.spec.ts'):
            suites.add(path.removeprefix('web/e2e/'))
            continue
        if not path.startswith(('web/', 'server/', 'api/')):
            continue
        matches = {name for name, rule in rules.items() if any(fnmatchcase(path, p) for p in rule['paths'])}
        if not matches:  # Shared code and newly introduced source paths receive full coverage.
            return set(rules), available.copy()
        selected.update(matches)
    return selected, suites


def make_plan(root: Path, revision: str | None, base: str | None = None, *, public_only=False) -> dict:
    """Release probes cover public routes without loading the development test suite."""
    rules = _rules()
    public_only = public_only or (revision is not None and revision == base)
    if public_only:
        _commit(root, revision)
        data, available = _pinned(root, revision, True)
        selected = {name for name, rule in rules.items() if 'checks' in rule}
        suites = set()
    else:
        base, paths = _changes(root, revision, base)
        data, available = _worktree(root) if revision is None else _pinned(root, revision, False)
        require(all(map(SUITE.fullmatch, available)), 'web/e2e 仅支持不含路径的 .spec.ts 测试文件名')
        selected, suites = _select(rules, paths, available)

    checks = [{'type': 'browser', 'route': '/tools', 'viewports': [390, 1280],
               'expect': {'visible': ['工具箱', '团队抽签', '约时间', '项目进度'], 'overflow': False}}]
    sources = ['baseline']
    modules = [name for name in rules if name in selected]
    for name in modules:
        if not public_only:
            suites.update(rules[name]['suites'])
        for check in rules[name].get('checks', ()):
            checks.append(check)
            sources.append('module:' + name)
    if data is not None:
        for check in _checks(_json(data, CHANGE, 'checks'), CHANGE + '.checks'):
            checks.append(check)
            sources.append('change')
    require(len(checks) <= 32, f'{MODULES} 和 {CHANGE} 合计检查数超过上限')
    require(suites <= available, f'{MODULES} 或本次变更指定的测试在目标 web/e2e 中不存在')
    return {'base': base, 'modules': modules, 'suites': sorted(suites), 'checks': checks, 'check_sources': sources}
