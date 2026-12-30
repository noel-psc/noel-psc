"""Only publish may connect to production. A server receipt is not public acceptance."""

import argparse
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from acceptance import Report, browser, local_checks
from build import build, check_upgrade, commit_id, git, package
from common import DeployError, require
from plan import make_plan
from probe import MAIN, check_http, request
from workbench import Workbench


def announce(message):
    print(message, flush=True)


def public_http(item, manifest=None):
    check_http(manifest)
    # A separate site shares the proxy, not our release or recovery boundary.
    peer = 'camp.noel-psc.cn'
    try:
        request(peer, '/healthz')
    except DeployError as error:
        warning = f'{peer}：{error}'
        item['warnings'] = [warning]
        announce('警告：' + warning)


def publish(remote, root, revision, archive, assets, plan, report):
    live = report.data['live']
    if live == revision:
        report.data['server'] = 'unchanged'
        announce('已是该版本，重新核对公网资源和访客视图，不重启。')
    else:
        announce('服务器加锁、备份、隔离演练、切换并校验现库')
        with report.step('cutover'):
            report.data['server'] = 'unconfirmed'
            remote.apply(archive, live, revision)
            report.data['server'] = 'switched'
            report.data['recovery'] = f'/opt/noel-psc/backups/pre-{revision[:12]}'
    try:
        report.batch({
            'public_http': lambda item: public_http(item, assets),
            'public_browser': lambda item: browser(root, 'https://' + MAIN, plan['checks'],
                                                   report.directory / 'public', item),
        })
        with report.step('live_revision'):
            require(remote.current() == revision, '公网验收期间线上版本发生变化')
    except DeployError as error:
        raise DeployError(f'公网验收未通过，保留现库和恢复点，不自动降级。{error}') from error
    announce(f'公网验收通过 {revision[:12]}，' + ('未重启。' if live == revision else '恢复点 ' + report.data['recovery']))


def deploy(root, action, ref, work, base_ref=None):
    report = Report(root, action)
    try:
        pinned = action in ('publish', 'check')
        with report.step('revision'):
            revision = commit_id(root, ref) if pinned else git(root, 'rev-parse', 'HEAD')
            report.data.update(revision=revision, working_tree=action == 'accept')
            base = commit_id(root, base_ref) if base_ref else None
            if base:
                check_upgrade(root, base, revision)
        announce(('工作区基于 ' if action == 'accept' else '目标提交 ') + revision)
        if action == 'publish':
            report.data['server'] = 'untouched'
            with report.step('production_preflight') as item:
                remote = Workbench()
                base = report.data['live'] = remote.current()
                check_upgrade(root, base, revision)
                public_http(item)
            announce(f'现网 {base[:12]} → {revision[:12]}，迁移和容器定义未变')
        elif action == 'smoke':
            # CI tests every public module and runs the full interaction suite separately.
            base = revision
        with report.step('plan'):
            plan = make_plan(root, revision if action != 'accept' else None, base)
            report.plan(plan)
        announce('验收模块：' + ('、'.join(plan['modules']) or '基础检查') +
                 f"；浏览器 {sum(len(c['viewports']) for c in plan['checks'])} 个视口，回归 {len(plan['suites'])} 个文件")
        with report.step('build'):
            if pinned:
                src = work / 'src'
                archive, manifest = build(root, revision, work)
            else:
                src = root
                if action == 'accept':
                    result = subprocess.run(['just', 'build'], cwd=root, stdin=subprocess.DEVNULL,
                                            stdout=subprocess.DEVNULL)
                    require(result.returncode == 0, '工作区构建失败，请检查 just build')
                archive, manifest = package(src, revision, work / 'deploy.pyz')
            report.data['binary_sha256'] = manifest['binary']
        local_checks(root, src, work, archive, plan, report)
        if action == 'publish':
            publish(remote, root, revision, archive, manifest['assets'], plan, report)
        else:
            announce('本机验收通过，未连接生产。')
        report.data['status'] = 'passed'
    finally:
        report.save()


def main():
    parser = argparse.ArgumentParser(description='noel-psc 验收与发布')
    parser.add_argument('action', choices=('accept', 'publish', 'check', 'smoke'))
    parser.add_argument('commit', nargs='?')
    parser.add_argument('base', nargs='?')
    args = parser.parse_args()
    if (args.action in ('publish', 'check')) != (args.commit is not None) or (args.base and args.action != 'check'):
        parser.error('check 和 publish 需要目标提交号；只有 check 可另指定基线提交号')
    os.umask(0o077)
    cache = Path.home() / '.cache/noel-psc'
    cache.mkdir(mode=0o700, parents=True, exist_ok=True)
    root = Path(__file__).resolve().parents[2]
    with tempfile.TemporaryDirectory(dir=cache, prefix='deploy-') as scratch:
        deploy(root, args.action, args.commit, Path(scratch), args.base)


if __name__ == '__main__':
    try:
        main()
    except DeployError as error:
        sys.exit(f'停止：{error}')
    except (OSError, subprocess.SubprocessError, KeyboardInterrupt):
        sys.exit('命令中断或外部工具不可用。若已请求切换，请先核实实际运行状态，不要恢复旧库。')
