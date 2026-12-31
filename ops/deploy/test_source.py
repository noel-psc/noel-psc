"""Exercise real Git history and object transfer with network transports disabled."""

import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from common import DeployError
from source import describe_update, remote_main, select_revision


HTTPS = 'https://github.com/noel-psc/noel-psc.git'


class SourceFixture(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(os.environ, {
            'PATH': os.environ['PATH'], 'HOME': str(self.root), 'GIT_CONFIG_NOSYSTEM': '1',
            'GIT_ALLOW_PROTOCOL': 'file', 'GIT_AUTHOR_NAME': 'fixture', 'GIT_COMMITTER_NAME': 'fixture',
            'GIT_AUTHOR_EMAIL': 'fixture@example.invalid', 'GIT_COMMITTER_EMAIL': 'fixture@example.invalid',
        }, clear=True))
        self.git('init', '-q', '--initial-branch=main', '--object-format=sha1')
        self.git('remote', 'add', 'origin', HTTPS)
        for name in ('server/sql/migrations/00001.sql', 'Dockerfile', 'docker-compose.yml', '.env.example'):
            file = self.root / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text('base')
            self.git('update-index', '--add', '--', name)
        self.base = self.git('commit-tree', self.git('write-tree'), '-m', 'base')
        self.git('update-ref', 'HEAD', self.base)

    def git(self, *args):
        return subprocess.check_output(['git', *args], cwd=self.root, text=True).strip()

    def commit(self, title, parent, *others):
        parents = [arg for sha in (parent, *others) for arg in ('-p', sha)]
        return self.git('commit-tree', self.git('write-tree'), *parents, '-m', title)

    def offline_origin(self):
        remote = self.root / 'upstream.git'
        self.git('clone', '-q', '--bare', '--no-local', '.', remote)
        run = subprocess.run

        def local_transport(command, **kwargs):
            # Redirect only the actual transport, after checking the real origin config.
            if 'ls-remote' in command or 'fetch' in command:
                kwargs['env'] = dict(kwargs['env'], GIT_CONFIG_COUNT='1',
                                     GIT_CONFIG_KEY_0=f'url.{remote}.insteadOf',
                                     GIT_CONFIG_VALUE_0=self.git('remote', 'get-url', 'origin'))
            return run(command, **kwargs)

        self.enterContext(patch('subprocess.run', local_transport))
        return remote


class SourceTests(SourceFixture):
    def test_queries_live_main_and_fetches_only_the_pinned_history_without_touching_checkout(self):
        remote = self.offline_origin()
        for url in (HTTPS, 'git@github.com:noel-psc/noel-psc.git', 'ssh://git@github.com/noel-psc/noel-psc'):
            self.git('remote', 'set-url', 'origin', url)
            self.assertEqual(remote_main(self.root), self.base)
        first = self.git('-C', remote, 'commit-tree', 'HEAD^{tree}', '-p', self.base, '-m', 'first')
        tip = self.git('-C', remote, 'commit-tree', 'HEAD^{tree}', '-p', first, '-m', 'second')
        self.git('-C', remote, 'update-ref', 'refs/heads/main', tip)
        self.git('-C', remote, 'tag', 'new-tag', tip)
        self.git('update-ref', 'refs/remotes/origin/main', self.base)
        self.git('config', 'fetch.prune', 'true')
        (self.root / 'Dockerfile').write_text('staged')
        self.git('update-index', '--', 'Dockerfile')
        (self.root / 'Dockerfile').write_text('dirty')
        (self.root / '.git/FETCH_HEAD').write_text('previous fetch')

        def snapshot():
            paths = ('.git/HEAD', '.git/index', '.git/FETCH_HEAD', 'Dockerfile')
            return self.git('show-ref'), [(self.root / path).read_bytes() for path in paths]

        before = snapshot()
        self.assertEqual(remote_main(self.root), tip)
        self.assertIn('待取回', describe_update(self.root, self.base, tip))
        self.assertEqual(self.git('rev-parse', '--disambiguate=' + tip), '')
        self.git('-C', remote, 'update-ref', 'refs/heads/main', self.base)
        self.assertEqual(select_revision(self.root, tip, first[:7]), first)
        self.assertEqual(select_revision(self.root, tip, None), tip)
        self.assertEqual(snapshot(), before)

    def test_rejects_wrong_origin_including_instead_of_rewrites_and_duplicate_urls(self):
        self.offline_origin()
        for url in ('/tmp/local', 'https://private-fixture@github.com/noel-psc/noel-psc.git',
                    HTTPS + '.other', HTTPS + '?private-fixture', HTTPS + '\n',
                    'git@github.com:other/noel-psc.git', 'ssh://git@github.com.invalid/noel-psc/noel-psc'):
            self.git('config', 'remote.origin.url', url)
            with self.subTest(url=url), self.assertRaisesRegex(DeployError, 'origin') as error:
                remote_main(self.root)
            self.assertNotIn('private-fixture', str(error.exception))
        self.git('config', 'remote.origin.url', HTTPS)
        self.git('config', 'url.file:///tmp/local.insteadOf', HTTPS)
        with self.assertRaisesRegex(DeployError, 'origin'):
            remote_main(self.root)
        self.git('config', '--unset', 'url.file:///tmp/local.insteadOf')
        self.git('config', '--add', 'remote.origin.url', HTTPS)
        with self.assertRaisesRegex(DeployError, 'origin'):
            select_revision(self.root, 'a' * 40, None)

    def test_ambiguous_or_invalid_advertisements_and_timeout_do_not_echo_output(self):
        line = f'{self.base}\trefs/heads/main\n'.encode()
        run = subprocess.run

        def advertise(command, **kwargs):
            if 'ls-remote' not in command:
                return run(command, **kwargs)
            if output is None:
                raise subprocess.TimeoutExpired(command, 30, stderr=b'private-fixture')
            return subprocess.CompletedProcess(command, 0, output, b'private-fixture')

        with patch('subprocess.run', advertise):
            for output in (None, b'', line * 2, b'private-fixture\n' + line, line.replace(b'main', b'main2'),
                           line[1:], b'0' * 40 + line[40:]):
                with self.subTest(output=output), self.assertRaises(DeployError) as error:
                    remote_main(self.root)
                self.assertNotIn('private-fixture', str(error.exception))

    def test_bad_selection_is_rejected_before_fetch(self):
        self.git('remote', 'remove', 'origin')
        for ref in ('main', 'HEAD', '--help', '', 'abc123', '1' * 41, '0' * 40, self.base + '~'):
            with self.subTest(ref=ref), self.assertRaisesRegex(DeployError, '提交号'):
                select_revision(self.root, 'a' * 40, ref)

    def test_only_first_parent_commits_are_selectable_even_with_local_replace_refs(self):
        first = self.commit('first', self.base)
        side = self.commit('side', self.base)
        tip = self.commit('merge', first, side)
        other = self.commit('not merged', tip)
        self.git('replace', first, other)
        self.assertEqual(select_revision(self.root, tip, self.base), self.base)
        self.assertEqual(select_revision(self.root, tip, first[:8]), first)
        self.assertEqual(select_revision(self.root, tip, tip), tip)
        for ref in (side, side[:8], other, self.git('write-tree'), 'f' * 40):
            with self.subTest(ref=ref), self.assertRaises(DeployError):
                select_revision(self.root, tip, ref)

    def test_status_counts_mainline_only_and_sanitizes_recent_subjects(self):
        first = self.commit('oldest', self.base)
        second = self.commit('second\x1b\u202e', first)
        third = self.commit('third', second)
        tip = self.commit('merge', third, self.commit('side', first))
        summary = describe_update(self.root, self.base, tip)
        self.assertIn('可更新', summary)
        self.assertIn('4 条', summary)
        self.assertIn(tip[:12], summary)
        self.assertLess(summary.index('merge'), summary.index('third'))
        self.assertLess(summary.index('third'), summary.index('second'))
        for hidden in ('side', 'oldest', '\x1b', '\u202e'):
            self.assertNotIn(hidden, summary)

    def test_status_distinguishes_equal_downgrade_fork_and_special_upgrade(self):
        next_rev = self.commit('next', self.base)
        fork = self.commit('other', self.base)
        self.assertIn('一致', describe_update(self.root, next_rev, next_rev))
        self.assertIn('降级', describe_update(self.root, next_rev, self.base))
        self.assertIn('分叉', describe_update(self.root, next_rev, fork))
        (self.root / 'Dockerfile').write_text('new image')
        self.git('update-index', '--', 'Dockerfile')
        changed = self.commit('image', next_rev)
        self.assertIn('专项升级', describe_update(self.root, self.base, changed))
