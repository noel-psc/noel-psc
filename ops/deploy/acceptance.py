"""Local-only acceptance. Neither the browser driver nor the check list runs on ECS."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import time

from common import DeployError, require
from verify import preview


class Report:
    def __init__(self, root, action):
        parent = root / 'test-results'
        parent.mkdir(mode=0o700, exist_ok=True)
        require(not parent.is_symlink(), '验收报告目录不能是链接')
        self.directory = Path(tempfile.mkdtemp(prefix='acceptance-', dir=parent))
        self.steps = {}
        self.data = {'version': 1, 'action': action, 'status': 'failed', 'steps': self.steps}
        self.started = time.monotonic()

    def plan(self, plan):
        self.data.update(base=plan['base'], modules=plan['modules'], suites=plan['suites'],
                         plan_sha256=hashlib.sha256(json.dumps(plan, sort_keys=True).encode()).hexdigest(),
                         checks=[{'source': source, 'route': check['route'], 'viewports': check['viewports']}
                                 for source, check in zip(plan['check_sources'], plan['checks'], strict=True)])

    def save(self):
        self.data['duration_ms'] = round((time.monotonic() - self.started) * 1000)
        path = self.directory / 'report.json'
        path.write_text(json.dumps(self.data, ensure_ascii=False, indent=2) + '\n')
        print('验收报告：' + str(path), flush=True)

    @contextmanager
    def step(self, name):
        item = self.steps.setdefault(name, {})
        item['status'] = 'failed'
        started = time.monotonic()
        try:
            yield item
        except DeployError as error:
            item['error'] = str(error)
            raise
        except (OSError, subprocess.SubprocessError) as error:
            # Never include subprocess arguments, output or the environment in the report.
            item['error'] = '操作超时' if isinstance(error, subprocess.TimeoutExpired) else '外部程序或文件不可用'
            raise DeployError(f"{name}：{item['error']}") from None
        else:
            item['status'] = 'passed'
        finally:
            item['duration_ms'] = round((time.monotonic() - started) * 1000)

    def batch(self, tasks):
        # Each worker owns a separate entry. Keep the declared order, not completion order.
        def run(name, task):
            with self.step(name) as item:
                task(item)

        self.steps.update((name, {}) for name in tasks)
        failed = []
        with ThreadPoolExecutor(max_workers=len(tasks)) as pool:
            jobs = {name: pool.submit(run, name, task) for name, task in tasks.items()}
            for name, job in jobs.items():
                try:
                    job.result()
                except DeployError as error:
                    failed.append(f'{name}：{error}')
        if failed:
            raise DeployError('；'.join(failed))


def _browser_env():
    # No production passphrase, login session or interactive debugger crosses this boundary.
    return {k: os.environ[k] for k in ('HOME', 'PATH', 'LANG', 'CI', 'PLAYWRIGHT_EXECUTABLE_PATH',
                                      'PLAYWRIGHT_BROWSERS_PATH', 'XDG_CACHE_HOME') if k in os.environ}


def browser(root, origin, checks, output, item):
    expected = [(index, width) for index, check in enumerate(checks) for width in check['viewports']]
    output.mkdir(mode=0o700)
    result = subprocess.run(['node', root / 'web/acceptance.mjs', origin, output], cwd=root,
                            input=json.dumps(checks).encode(), env=_browser_env(), stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, timeout=30 + 20 * len(expected))
    try:
        views = json.loads(result.stdout)
    except (ValueError, UnicodeError):
        raise DeployError('浏览器未返回报告，请检查 Playwright 和 Chromium') from None
    require(result.returncode != 2, '浏览器未能启动，请核对 Playwright、Chromium 和清单')
    require(isinstance(views, list) and views and len(views) == len(expected), '浏览器未完成全部视口检查')
    failures = []
    item['views'] = []
    for (index, width), view in zip(expected, views, strict=True):
        require(isinstance(view, dict) and (view.get('index'), view.get('width')) == (index, width)
                and view.get('status') in ('passed', 'failed') and isinstance(view.get('errors'), list)
                and type(view.get('duration_ms')) is int and view['duration_ms'] >= 0
                and all(isinstance(code, str) and re.fullmatch(r'[a-z_]+(?:\[\d+\])?', code) for code in view['errors']),
                '浏览器回执与验收清单不符')
        entry = {key: view[key] for key in ('index', 'width', 'status', 'errors')}
        entry['duration_ms'] = view['duration_ms']
        item['views'].append(entry)
        if 'screenshot' in view or (entry['status'] == 'passed' and checks[index].get('capture')):
            name = f'check-{index}-{width}.png'
            file = output / name
            if view.get('screenshot') == name and not file.is_symlink() and file.is_file() and file.stat().st_size:
                entry['screenshot'] = f'{output.name}/{name}'
            else:
                entry['status'] = 'failed'
                entry['errors'].append('screenshot')
        if entry['status'] != 'passed' or entry['errors']:
            failures.append(f"#{index} {width}px {','.join(entry['errors'])}")
    require(not failures and result.returncode == 0, '页面检查未通过：' + '；'.join(failures))


def _specs(suites):
    for suite in suites:
        yield from suite['specs']
        yield from _specs(suite.get('suites', []))


def failure_location(spec, test):
    # Report a failing assertion, not just the start of a long scenario. No DOM snippets or stack traces.
    file = Path(spec['file']).name
    for result in test['results']:
        for error in result.get('errors', []):
            location = error.get('location')
            if location and Path(location['file']).name == file:
                return f"{file}:{int(location['line'])}:{int(location['column'])}"
    return f"{file}:{int(spec['line'])}"


def regression(src, work, suites, item):
    # Filters are anchored literal file names from the module map, never shell expressions.
    filters = [r'/e2e/' + re.escape(name) + '$' for name in suites]
    report = work / 'playwright.json'
    env = _browser_env()
    env['PLAYWRIGHT_JSON_OUTPUT_FILE'] = str(report)
    result = subprocess.run(['pnpm', 'exec', 'playwright', 'test', '--forbid-only', '--fail-on-flaky-tests',
                             '--global-timeout=900000', '--reporter=json', '--trace=off',
                             '--output', work / 'playwright', *filters], cwd=src / 'web', env=env,
                            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                            timeout=960)
    require(report.is_file(), 'Playwright 未生成回归报告')
    try:
        data = json.loads(report.read_bytes())
        seen = set()
        failed = []
        passed = 0
        for spec in _specs(data['suites']):
            file = Path(spec['file']).name
            require(file in suites, 'Playwright 执行了计划外的测试文件')
            for test in spec['tests']:
                seen.add(file)
                if test['status'] == 'expected' and test['expectedStatus'] == 'passed':
                    passed += 1
                else:
                    failed.append(failure_location(spec, test))
    except (ValueError, KeyError, TypeError):
        raise DeployError('Playwright 报告格式异常') from None
    missing = sorted(set(suites) - seen)
    item.update(passed=passed, failed=failed, missing=missing)
    require(not missing, '缺少回归结果：' + ', '.join(missing))
    require(not failed and not data.get('errors') and result.returncode == 0,
            '回归失败或跳过：' + (', '.join(failed) or '检查 Playwright 服务启动与测试环境'))


def local_checks(root, src, work, archive, plan, report):
    def smoke(_):
        result = subprocess.run([sys.executable, '-IB', archive, '--local'], cwd=archive.parent,
                                stdin=subprocess.DEVNULL, timeout=120)
        require(result.returncode == 0, '归档内程序未通过本机验收')

    def pages(item):
        folder = work / 'preview'
        folder.mkdir(mode=0o700)
        with preview(src / 'bin/noel-psc', folder) as port:
            browser(root, f'http://127.0.0.1:{port}', plan['checks'], report.directory / 'local', item)

    tasks = {'archive': smoke, 'local_browser': pages}
    if plan['suites']:
        tasks['regression'] = lambda item: regression(src, work, plan['suites'], item)
    report.batch(tasks)
