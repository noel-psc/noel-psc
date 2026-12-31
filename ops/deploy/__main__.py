"""Only publish can switch production. Status is a read-only verification."""

import argparse
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from acceptance import Report, browser, local_checks
from build import build, package
from common import DeployError, PHASES, digest, require
from plan import make_plan
from probe import MAIN, check_http, request
from source import check_tools, check_upgrade, commit_id, describe_update, local_head, remote_main, select_revision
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
        warning = f'共享代理邻站健康检查失败，{error}'
        item['warnings'] = [warning]
        announce('警告：' + warning)


def server_state(remote):
    state = remote.status()
    if state.job:
        announce(f'最近任务 {state.job.token}：{state.job.previous[:12]} → {state.job.revision[:12]}')
    announce('服务器 ' + PHASES[state.phase] + ('，运行版本 ' + state.live if state.live else ''))
    if state.phase == 'busy':
        raise DeployError('服务器仍在执行任务，请稍后用 just status 查询，不要重复提交。')
    if state.phase in ('unknown', 'invalid', 'drift'):
        raise DeployError('请人工核对运行容器和恢复点，不要覆盖现库。')
    state.current()
    return state


def status(root):
    remote = Workbench()
    state = server_state(remote)
    try:
        public_http({})
    except DeployError as error:
        raise DeployError(f'公网复验未通过，未改变服务器状态。{error}') from error
    require(remote.status() == state, '公网复验期间服务器任务或版本发生变化')
    announce('主站与问卷站的公网入口、访问限制正常。资源摘要和访客视图另行验收，业务效果需人工确认。')
    # A Git outage must not hide the server's last receipt after a disconnect.
    tip = remote_main(root)
    announce('远端 main ' + tip)
    announce(describe_update(root, state.live, tip))


def acceptance_plan(root, revision, base, report):
    with report.step('plan'):
        development = report.data['action'] == 'accept'
        plan = make_plan(root, None if development else revision, base, public_only=not development)
        report.plan(plan)
    views = sum(len(check['viewports']) for check in plan['checks'])
    announce(f'公开页面 {views} 个视口' + (f'，交互回归 {len(plan["suites"])} 个文件' if development else ''))
    return plan


def candidate(root, revision, work, plan, report):
    with report.step('build'):
        archive, manifest = build(root, revision, work)
        report.data.update(binary_sha256=manifest['binary'], archive_sha256=digest(archive))
    local_checks(root, work / 'src', work, archive, plan, report)
    return archive, manifest['assets']


def verify_public(remote, root, revision, assets, plan, report):
    report.data.update(public='pending', business='manual')
    try:
        report.batch({
            'public_http': lambda item: public_http(item, assets if assets is not None else remote.live_assets()),
            'public_browser': lambda item: browser(root, 'https://' + MAIN, plan['checks'],
                                                   report.directory / 'public', item),
        })
        with report.step('live_revision'):
            require(remote.current() == revision, '公网验收期间线上版本发生变化')
    except DeployError as error:
        report.data['public'] = 'failed'
        raise DeployError(f'公网验收未通过，保留现库和恢复点，不自动降级。{error}') from error
    report.data['public'] = 'passed'
    result = '未重启' if report.data['server'] == 'unchanged' else '恢复点 ' + report.data['recovery']
    announce(f'公网验收通过 {revision[:12]}，{result}。业务效果需人工确认。')


def publish(root, ref, work, report):
    report.data.update(server='untouched', working_tree=False)
    with report.step('revision'):
        tip = remote_main(root)
        revision = select_revision(root, tip, ref)
        report.data.update(main=tip, revision=revision)
        announce(f'远端 main {tip}，目标 {revision}' if tip != revision else f'目标 main {revision}')
        check_tools(root, tip)
    with report.step('production_preflight') as item:
        remote = Workbench()
        remote.check_ingress()
        initial = server_state(remote)
        live = initial.live
        report.data['live'] = live
        if live != revision:
            check_upgrade(root, live, revision)
            public_http(item)
    plan = acceptance_plan(root, revision, live, report)
    if live == revision:
        report.data['server'] = 'unchanged'
        announce('已是目标版本，只复验公网资源与访客视图，不构建、不上传、不重启。')
        verify_public(remote, root, revision, None, plan, report)
        return

    def before_submit():
        # The upload may take minutes. Don't hand control to the server if either end moved.
        require(remote_main(root) == tip, '准备期间远端 main 已变化，未提交切换，请重新核对版本')
        require(remote.status() == initial, '准备期间现网或任务已变化，未提交切换，请用 just status 核对')
        check_tools(root, tip)
        report.data['server'] = 'unconfirmed'
        announce('提交服务器任务：加锁、备份、隔离演练、切换并校验现库')

    archive, assets = candidate(root, revision, work, plan, report)
    with report.step('cutover'):
        report.data['server'] = remote.apply(archive, live, revision, report.data['archive_sha256'],
                                             before_submit=before_submit)
        if report.data['server'] == 'switched':
            report.data['recovery'] = f'/opt/noel-psc/backups/pre-{revision[:12]}'
        else:
            announce('服务器已是目标版本，未重复切换。')
    verify_public(remote, root, revision, assets, plan, report)


def deploy(root, action, ref, work, base_ref=None):
    report = Report(root, action)
    try:
        if action == 'publish':
            publish(root, ref, work, report)
        else:
            with report.step('revision'):
                revision = commit_id(root, ref) if action == 'check' else local_head(root)
                report.data.update(revision=revision, working_tree=action == 'accept')
                base = commit_id(root, base_ref) if base_ref else None
                if base:
                    check_upgrade(root, base, revision)
            announce(('工作区基于 ' if action == 'accept' else '目标提交 ') + revision)
            plan = acceptance_plan(root, revision, base, report)
            if action == 'check':
                candidate(root, revision, work, plan, report)
            else:
                with report.step('build'):
                    if action == 'accept':
                        result = subprocess.run(['just', 'build'], cwd=root, stdin=subprocess.DEVNULL,
                                                stdout=subprocess.DEVNULL)
                        require(result.returncode == 0, '工作区构建失败，请检查 just build')
                    archive, manifest = package(root, revision, work / 'deploy.pyz')
                    report.data['binary_sha256'] = manifest['binary']
                local_checks(root, root, work, archive, plan, report)
            announce('本机验收通过，未连接生产。')
        report.data['status'] = 'passed'
    finally:
        report.save()


def main():
    parser = argparse.ArgumentParser(description='noel-psc 验收与发布')
    parser.add_argument('action', choices=('accept', 'publish', 'check', 'smoke', 'status'))
    parser.add_argument('commit', nargs='?')
    parser.add_argument('base', nargs='?')
    args = parser.parse_args()
    if args.action == 'check' and not args.commit:
        parser.error('check 需要本机提交号')
    if args.action != 'check' and args.base is not None:
        parser.error('只有 check 可以指定基线提交号')
    if args.action not in ('publish', 'check') and args.commit is not None:
        parser.error('只有 publish 和 check 可以指定目标提交号')
    os.umask(0o077)
    root = Path(__file__).resolve().parents[2]
    if args.action == 'status':
        return status(root)
    cache = Path.home() / '.cache/noel-psc'
    cache.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=cache, prefix='deploy-') as scratch:
        deploy(root, args.action, args.commit, Path(scratch), args.base)


if __name__ == '__main__':
    try:
        main()
    except DeployError as error:
        sys.exit(f'停止：{error}')
    except (OSError, subprocess.SubprocessError, KeyboardInterrupt):
        sys.exit('命令中断或外部程序不可用。若已请求切换，请用 just status 核对现网，不要恢复旧库。')
