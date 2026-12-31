"""Run the release controller against disposable local Git history, never a real site."""

from contextlib import redirect_stdout
from io import StringIO
import json
from pathlib import Path
import runpy
from unittest.mock import Mock, patch

from common import DeployError, Job, State, digest
from test_source import SourceFixture
from workbench import Workbench


class PublishTests(SourceFixture):
    def setUp(self):
        super().setUp()
        self.remote = self.offline_origin()
        self.first = self.next_main(self.base, 'first')
        self.tip = self.next_main(self.first, 'latest')
        self.host = Mock(spec_set=Workbench)
        self.host.status.return_value = State('idle', self.base)
        self.host.apply.side_effect = self.submit
        self.host.live_assets.return_value = '1' * 64
        self.http = Mock()
        self.built = []
        self.submitted = []
        self.driver = runpy.run_path(str(Path(__file__).with_name('__main__.py')))['deploy']
        self.enterContext(patch.dict(self.driver.__globals__, {
            'Workbench': lambda: self.host, 'public_http': self.http, 'build': self.build,
            'local_checks': self.inspect_candidate, 'browser': Mock(),
        }))
        self.enterContext(redirect_stdout(StringIO()))

    def next_main(self, parent, subject):
        rev = self.git('-C', self.remote, 'commit-tree', 'HEAD^{tree}', '-p', parent, '-m', subject)
        self.git('-C', self.remote, 'update-ref', 'refs/heads/main', rev)
        return rev

    def build(self, root, revision, work):
        self.built.append(revision)
        path = work / 'deploy.pyz'
        path.write_bytes(revision.encode())
        return path, {'binary': digest(path), 'assets': {'release': revision}}

    def inspect_candidate(self, root, src, work, archive, plan, report):
        self.assertEqual(plan['suites'], [])
        self.assertIn('module:gantt', plan['check_sources'])
        self.assertEqual(archive.read_bytes(), report.data['revision'].encode())

    def submit(self, archive, previous, revision, accepted, *, before_submit):
        before_submit()
        self.assertEqual(digest(archive), accepted)
        self.submitted.append((previous, archive.read_text()))
        self.host.current.return_value = revision
        return 'switched'

    def run_release(self, ref=None):
        self.driver(self.root, 'publish', ref, self.root)

    def report(self):
        path, = (self.root / 'test-results').glob('acceptance-*/report.json')
        return json.loads(path.read_bytes())

    def test_default_publishes_remote_main_not_local_head(self):
        self.run_release()
        self.assertEqual(self.submitted, [(self.base, self.tip)])
        self.assertEqual(self.git('rev-parse', 'HEAD'), self.base)
        result = self.report()
        self.assertEqual(result['revision'], self.tip)
        self.assertEqual(result['server'], 'switched')
        self.assertEqual(result['public'], 'passed')
        self.assertEqual(self.http.call_args.args[1], {'release': self.tip})

    def test_an_earlier_main_commit_stays_pinned_through_cutover(self):
        self.run_release(self.first[:9])
        self.assertEqual(self.submitted, [(self.base, self.first)])
        self.assertEqual(self.report()['main'], self.tip)
        self.assertEqual(self.http.call_args.args[1], {'release': self.first})

    def test_same_version_replays_public_acceptance_even_after_main_moves_on(self):
        self.host.status.return_value = State('idle', self.first)
        self.host.current.return_value = self.first
        self.run_release(self.first)
        self.assertEqual(self.built, [])
        self.host.apply.assert_not_called()
        self.assertEqual(self.http.call_args.args[1], self.host.live_assets.return_value)
        self.assertEqual(self.report()['server'], 'unchanged')
        self.assertEqual(self.report()['public'], 'passed')

    def test_a_rollback_does_not_start_a_build(self):
        self.host.status.return_value = State('idle', self.tip)
        with self.assertRaisesRegex(DeployError, '回滚'):
            self.run_release(self.first)
        self.assertEqual(self.built, [])
        self.assertEqual(self.report()['server'], 'untouched')

    def test_busy_job_reports_its_identity_instead_of_submitting_again(self):
        existing = Job(self.base, self.first, 'c' * 64, 'd' * 16)
        self.host.status.return_value = State('busy', job=existing)
        with redirect_stdout(StringIO()) as output, self.assertRaisesRegex(DeployError, 'just status'):
            self.run_release()
        self.assertIn(existing.token, output.getvalue())
        self.assertEqual(self.built, [])
        self.host.apply.assert_not_called()

    def test_main_changes_during_upload_do_not_publish_even_an_explicit_target(self):
        def upload(*args, **kwargs):
            self.next_main(self.tip, 'another merge')
            return self.submit(*args, **kwargs)
        self.host.apply.side_effect = upload
        with self.assertRaisesRegex(DeployError, 'main 已变化'):
            self.run_release(self.first[:8])
        self.assertEqual(self.submitted, [])
        self.assertEqual(self.report()['server'], 'untouched')

    def test_different_job_even_with_the_same_live_sha_blocks_cutover(self):
        job = Job(self.base, self.first, 'e' * 64, 'f' * 16)
        self.host.status.side_effect = [State('idle', self.base), State('failed', self.base, job)]
        with self.assertRaisesRegex(DeployError, '任务已变化'):
            self.run_release()
        self.assertEqual(self.submitted, [])
        self.assertEqual(self.report()['server'], 'untouched')

    def test_interrupted_handoff_is_never_reported_as_untouched_or_resubmitted(self):
        def disconnect(*args, **kwargs):
            self.submit(*args, **kwargs)
            raise DeployError('未收到回执，请用 just status 查询')
        self.host.apply.side_effect = disconnect
        with self.assertRaisesRegex(DeployError, 'just status'):
            self.run_release()
        self.assertEqual(self.report()['server'], 'unconfirmed')
        self.assertEqual(self.submitted, [(self.base, self.tip)])

    def test_public_failure_does_not_erase_the_successful_switch_or_repeat_it(self):
        self.http.side_effect = [None, DeployError('资源摘要不符')]
        with self.assertRaisesRegex(DeployError, '公网验收未通过'):
            self.run_release()
        report = self.report()
        self.assertEqual((report['server'], report['public'], report['status']), ('switched', 'failed', 'failed'))
        self.assertEqual(self.submitted, [(self.base, self.tip)])
