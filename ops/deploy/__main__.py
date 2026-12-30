"""Local entrypoint. Only `publish` can ever instantiate Workbench."""

import argparse
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from build import build, check_upgrade, commit_id, package
from common import DeployError, require
from probe import check_http
from workbench import Workbench


def announce(message):
    print(message, flush=True)


def check_archive(archive):
    result = subprocess.run([sys.executable, '-IB', archive, '--local'], cwd=archive.parent,
                            stdin=subprocess.DEVNULL, timeout=120)
    require(result.returncode == 0, '归档内程序未通过本机验收')


def deploy(root, action, ref, work):
    if action == 'smoke':
        # CI has already built the binary and the web assets in this checkout.
        revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=root, text=True).strip()
        archive, _ = package(root, revision, work / 'deploy.pyz')
        check_archive(archive)
        return
    revision = commit_id(root, ref)
    announce('目标提交 ' + revision)
    if action == 'publish':
        announce('核对 Workbench 目标、入站规则、生产镜像与双域访问')
        remote = Workbench()
        live = remote.current()
        check_upgrade(root, live, revision)
        check_http()
        if live == revision:
            announce('已是该版本，健康与访问校验通过，未重启。')
            return
        announce(f'现网 {live[:12]} → {revision[:12]}，迁移和容器定义未变')
    announce('隔离构建，核对生成契约、类型与归档内的实际站点')
    archive, manifest = build(root, revision, work)
    check_archive(archive)
    if action == 'check':
        announce('本机验收通过，未连接生产。')
        return
    require(action == 'publish', '未知发布动作')
    announce('上传校验包；服务器将加锁、备份、隔离演练、切换并校验现库')
    remote.apply(archive, live, revision)
    announce('服务器已确认切换，正在核对公网资源、隐私响应与运行版本')
    try:
        check_http(manifest['assets'])
        require(remote.current() == revision, '公网验收期间线上版本发生变化')
    except (DeployError, OSError, subprocess.SubprocessError) as exc:
        raise DeployError('已切换但公网验收未通过。保留现库和恢复点，不自动降级；请核对现网。') from exc
    announce(f'上线完成 {revision[:12]}，恢复点 /opt/noel-psc/backups/pre-{revision[:12]}')


def main():
    parser = argparse.ArgumentParser(description='noel-psc 常规发布')
    parser.add_argument('action', choices=('publish', 'check', 'smoke'))
    parser.add_argument('commit', nargs='?')
    args = parser.parse_args()
    if (args.action == 'smoke') != (args.commit is None):
        parser.error('请指定唯一提交号；smoke 仅检查 CI 已构建的站点')
    os.umask(0o077)
    cache = Path.home() / '.cache/noel-psc'
    cache.mkdir(mode=0o700, parents=True, exist_ok=True)
    root = Path(__file__).resolve().parents[2]
    with tempfile.TemporaryDirectory(dir=cache, prefix='deploy-') as scratch:
        deploy(root, args.action, args.commit, Path(scratch))


if __name__ == '__main__':
    try:
        main()
    except DeployError as error:
        sys.exit(f'停止：{error}')
    except (OSError, subprocess.SubprocessError, KeyboardInterrupt):
        sys.exit('命令中断或外部工具不可用。若已请求切换，请先核实实际运行状态，不要恢复旧库。')
