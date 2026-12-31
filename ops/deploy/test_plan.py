import json
from pathlib import Path
import subprocess
import tempfile
import unittest

from common import DeployError
from plan import make_plan


CHANGE = 'acceptance/change.json'
WORKS = 'web/src/data/projects.ts'
GANTT = 'web/src/tools/gantt/Board.tsx'
CHECK = {'type': 'browser', 'route': '/works', 'viewports': [390, 1280],
         'scope': {'role': 'listitem', 'heading': '项目'}, 'expect': {'visible': ['说明'], 'links': 0},
         'capture': {'screenshot': True}}


class AcceptancePlan(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.git('init', '-q', '--object-format=sha1')
        self.suites = sorted(p.name for p in (Path(__file__).resolve().parents[2] / 'web/e2e').glob('*.spec.ts'))
        initial = {'.gitignore': 'web/src/ignored/\nweb/e2e/ignored.spec.ts\n', WORKS: 'original', GANTT: 'board'}
        initial.update({'web/e2e/' + name: 'fixture' for name in self.suites})
        for path, value in initial.items():
            self.write(path, value)
        self.initial = self.record(*initial)

    def git(self, *args):
        return subprocess.check_output(['git', '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid',
                                        '-c', 'commit.gpgSign=false', '-c', 'core.hooksPath=/dev/null', *args],
                                       cwd=self.root, text=True).strip()

    def write(self, relative, value):
        path = self.root / relative
        path.parent.mkdir(exist_ok=True, parents=True)
        if isinstance(value, bytes):
            path.write_bytes(value)
        else:
            path.write_text(value if isinstance(value, str) else json.dumps(value))

    def record(self, *paths, second_parent=None):
        self.git('update-index', '--add', '--remove', '--', *paths)
        parents = ['-p', 'HEAD'] if hasattr(self, 'initial') else []
        if second_parent:
            parents.extend(['-p', second_parent])
        revision = self.git('commit-tree', self.git('write-tree'), *parents, '-m', 'fixture')
        self.git('update-ref', 'HEAD', revision)
        return revision

    def test_initial_revision_shared_code_and_unknown_sources_cover_every_suite(self):
        initial = make_plan(self.root, self.initial)
        self.assertIsNone(initial['base'])
        self.assertEqual(initial['suites'], self.suites)
        for path in ('web/src/components/AppShell.tsx', 'server/internal/future/new.go', 'api/openapi.yaml'):
            self.write(path, 'new')
            plan = make_plan(self.root, self.record(path))
            self.assertEqual(plan['suites'], self.suites)
            self.assertIn('survey', plan['modules'])
            self.assertIn('works', plan['modules'])

    def test_live_diff_and_first_parent_ignore_replacements_and_dirty_files(self):
        self.write(GANTT, 'edited board')
        first = self.record(GANTT)
        self.write(WORKS, 'new project')
        self.write(CHANGE, {'version': 1, 'checks': [CHECK]})
        target = self.record(WORKS, CHANGE, second_parent=self.initial)
        self.write(CHANGE, 'invalid')
        self.write('api/openapi.yaml', 'different')
        other = self.record(CHANGE, 'api/openapi.yaml')
        self.git('update-ref', 'refs/replace/' + target, other)
        self.write('web/src/tools/survey/draft.tsx', 'dirty')
        (self.root / 'web/e2e/app.spec.ts').unlink()

        local = make_plan(self.root, target)
        self.assertEqual(local['base'], first)
        self.assertEqual(local['modules'], ['works'])
        self.assertEqual(local['suites'], ['app.spec.ts'])
        self.assertEqual(local['checks'][-1], CHECK)
        live = make_plan(self.root, target, self.initial)
        self.assertEqual(live['modules'], ['works', 'gantt'])
        self.assertIn('gantt.spec.ts', live['suites'])
        self.assertEqual(live['suites'].count('app.spec.ts'), 1)
        self.assertNotIn('survey.spec.ts', live['suites'])

    def test_works_and_ci_keep_public_checks_without_a_checklist_directory(self):
        self.write(WORKS, 'new project')
        local = make_plan(self.root, None)
        self.assertEqual(local['check_sources'], ['baseline', 'module:works'])
        target = self.record(WORKS)
        ci = make_plan(self.root, target, target)
        self.assertNotIn('change', ci['check_sources'])
        works = [check for check in ci['checks'] if check['route'] == '/works']
        self.assertEqual(works, local['checks'][1:])
        self.assertEqual(works[0]['viewports'], [390, 1280])
        self.assertIs(works[0]['capture']['screenshot'], True)

    def test_release_uses_pinned_public_assertions_without_requiring_dev_suites(self):
        self.write(GANTT, 'new')
        self.write(CHANGE, {'version': 1, 'checks': [CHECK]})
        (self.root / 'web/e2e/gantt.spec.ts').unlink()
        target = self.record(GANTT, CHANGE, 'web/e2e/gantt.spec.ts')
        self.write(CHANGE, 'local edits')
        plan = make_plan(self.root, target, self.initial, public_only=True)
        self.assertEqual(plan['base'], self.initial)
        self.assertEqual(plan['suites'], [])
        self.assertIn('module:gantt', plan['check_sources'])
        self.assertEqual(plan['checks'][-1], CHECK)
        with self.assertRaisesRegex(DeployError, '不存在'):
            make_plan(self.root, target, self.initial)

    def test_same_version_keeps_public_coverage_and_all_additive_assertions(self):
        self.write(CHANGE, {'version': 1, 'checks': [CHECK]})
        target = self.record(CHANGE)
        plan = make_plan(self.root, target, target)
        self.assertEqual(plan['suites'], [])
        self.assertEqual(plan['checks'][-1], CHECK)
        self.assertEqual(plan['check_sources'][-1], 'change')
        self.assertEqual(len(plan['check_sources']), len(plan['checks']))
        self.assertEqual({check['route'] for check in plan['checks']}, {
            '/', '/works', '/tools', '/guestbook', '/submit', '/workspace',
            '/tools/draw', '/tools/schedule', '/tools/gantt', '/tools/survey',
        })

    def test_clean_worktree_uses_previous_commit_and_existing_manifest_until_removed(self):
        self.write(CHANGE, {'version': 1, 'checks': [CHECK]})
        previous = self.record(CHANGE)
        self.write('docs/guide.md', 'docs')
        self.write('ops/deploy/modules.json', {'command': 'ignored'})
        self.write('acceptance/other.json', 'ignored')
        current = self.record('docs/guide.md', 'ops/deploy/modules.json', 'acceptance/other.json')
        self.write('web/src/ignored/next.ts', 'ignored')
        self.write('web/e2e/ignored.spec.ts', 'ignored')
        plan = make_plan(self.root, None)
        self.assertEqual(plan['base'], previous)
        self.assertEqual(plan['suites'], [])
        self.assertEqual(plan['check_sources'], ['baseline', 'change'])
        self.assertEqual(plan['checks'][-1], CHECK)
        (self.root / CHANGE).unlink()
        dirty = make_plan(self.root, None)
        self.assertEqual(dirty['base'], current)
        self.assertEqual(dirty['check_sources'], ['baseline'])
        self.assertIs(dirty['checks'][0]['expect']['overflow'], False)
        self.assertEqual(make_plan(self.root, current)['checks'][-1], CHECK)

    def test_worktree_includes_staged_unstaged_and_untracked_paths(self):
        self.write(GANTT, 'staged')
        self.git('update-index', '--', GANTT)
        self.write(GANTT, 'board')  # Net diff to HEAD is empty for this file.
        self.write(WORKS, 'unstaged')
        self.write('web/src/tools/survey/new\ncomponent.tsx', 'untracked')
        self.write('web/src/ignored/next.ts', 'ignored')
        self.write(CHANGE, {'version': 1, 'checks': [CHECK]})
        plan = make_plan(self.root, None)
        self.assertEqual(plan['base'], self.initial)
        self.assertEqual(plan['modules'], ['works', 'gantt', 'survey'])
        self.assertIn('survey-study.spec.ts', plan['suites'])
        self.assertEqual(plan['checks'][-1], CHECK)

    def test_both_sides_of_rename_trigger_suites(self):
        destination = 'web/src/tools/survey/Board.tsx'
        (self.root / destination).parent.mkdir(parents=True)
        (self.root / GANTT).rename(self.root / destination)
        moved = self.record(GANTT, destination)
        plan = make_plan(self.root, moved)
        self.assertIn('gantt.spec.ts', plan['suites'])
        self.assertIn('survey.spec.ts', plan['suites'])
        self.assertNotIn('notes.spec.ts', plan['suites'])

    def test_runner_and_new_test_files_select_only_literal_available_suites(self):
        self.write('web/playwright.config.ts', 'config')
        self.write('web/acceptance.mjs', 'runner')
        self.write('web/e2e/extra.spec.ts', 'new')
        target = self.record('web/playwright.config.ts', 'web/acceptance.mjs', 'web/e2e/extra.spec.ts')
        self.assertEqual(make_plan(self.root, target)['suites'], ['app.spec.ts', 'extra.spec.ts'])
        self.write('web/e2e/.*.spec.ts', 'invalid')
        with self.assertRaisesRegex(DeployError, 'web/e2e'):
            make_plan(self.root, None)
        (self.root / 'web/e2e/.*.spec.ts').unlink()
        (self.root / 'web/e2e/app.spec.ts').unlink()
        self.write('web/src/App.tsx', 'shared')
        unavailable = self.record('web/e2e/app.spec.ts', 'web/src/App.tsx')
        with self.assertRaisesRegex(DeployError, 'web/e2e'):
            make_plan(self.root, unavailable)

    def test_unresolved_or_non_commit_selectors_fail_closed(self):
        tree = self.git('write-tree')
        for selector in ('HEAD', '--help', self.initial[:10], self.initial + '^', 'f' * 40, tree):
            with self.subTest(selector=selector):
                with self.assertRaises(DeployError):
                    make_plan(self.root, selector)
                with self.assertRaises(DeployError):
                    make_plan(self.root, self.initial, selector)

    def test_symlinks_are_rejected_in_worktree_and_pinned_objects(self):
        self.write('other/change.json', {'version': 1, 'checks': [CHECK]})
        folder = self.root / 'acceptance'
        folder.mkdir()
        (self.root / CHANGE).symlink_to('../other/change.json')
        linked_file = self.record(CHANGE, 'other/change.json')
        for revision in (None, linked_file):
            with self.assertRaisesRegex(DeployError, CHANGE):
                make_plan(self.root, revision)
        (self.root / CHANGE).unlink()
        self.git('update-index', '--remove', '--', CHANGE)
        folder.rmdir()
        folder.symlink_to('other', target_is_directory=True)
        linked_folder = self.record('acceptance')
        for revision in (None, linked_folder):
            with self.assertRaisesRegex(DeployError, CHANGE):
                make_plan(self.root, revision)

    def test_invalid_declarations_never_run_or_echo_payloads(self):
        secret = 'sensitive-fixture'
        valid = json.dumps({'version': 1, 'checks': [CHECK]})
        invalid = [
            b'\xff', '{', ' ' * 16385, valid.replace('"version": 1', '"version": 2, "version": 1'),
            valid.replace('"links": 0', '"links": 1, "links": 0'),
            {'version': True, 'checks': [CHECK]}, {'version': 1, 'checks': []},
            {'version': 1, 'checks': [CHECK] * 13}, {'version': 1, 'checks': [CHECK], secret: 'extra'},
        ]
        invalid.extend({'version': 1, 'checks': [CHECK | fields]} for fields in [
            {'type': 'shell'}, {'command': secret}, {'route': 'https://' + secret}, {'route': '/works?x=1'},
            {'viewports': []}, {'viewports': [True]}, {'viewports': [320, 320]}, {'viewports': [2561]},
            {'scope': {'role': 'link'}}, {'scope': {'role': 'main', 'heading': ' '}},
            {'scope': {'role': 'main', 'selector': secret}}, {'capture': {'screenshot': 1}},
            {'capture': {'screenshot': True, 'path': secret}}, {'expect': {}}, {'expect': {'anything': True}},
            {'expect': {'visible': []}}, {'expect': {'absent': ['\n']}}, {'expect': {'visible': ['x' * 161]}},
            {'expect': {'visible': ['x'], 'absent': ['x']}}, {'expect': {'links': False}},
            {'expect': {'links': -1}}, {'expect': {'links': 101}}, {'expect': {'links': 0.5}},
            {'expect': {'overflow': 0}}, {'expect': {'overflow': True}},
        ])
        for index, data in enumerate(invalid):
            self.write(CHANGE, data)
            with self.subTest(index=index):
                with self.assertRaisesRegex(DeployError, CHANGE) as raised:
                    make_plan(self.root, None)
                self.assertNotIn(secret, str(raised.exception))
        self.write(CHANGE, ' ' * 16385)
        target = self.record(CHANGE)
        (self.root / CHANGE).unlink()
        with self.assertRaisesRegex(DeployError, '16 KiB'):
            make_plan(self.root, target)
