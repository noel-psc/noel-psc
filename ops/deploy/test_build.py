from contextlib import redirect_stdout
from io import StringIO
import json
import os
import runpy
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from build import export_sources
from common import DeployError, State
from source import check_tools, commit_id, check_upgrade


class CommitScope(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.git('init', '-q', '--object-format=sha1')
        for rel in ('server/sql/migrations/00001_init.sql', 'web/index.html',
                    'api/openapi.yaml', 'Dockerfile', 'docker-compose.yml',
                    'justfile', '.env.example', 'data/private.json'):
            path = self.root / rel
            path.parent.mkdir(exist_ok=True, parents=True)
            path.write_text('original')
        self.base = self.record()

    def git(self, *args):
        return subprocess.check_output(['git', '-c', 'user.name=fixture', '-c',
            'user.email=fixture@example.invalid', '-c', 'commit.gpgSign=false',
            '-c', 'core.hooksPath=/dev/null', *args], cwd=self.root, text=True).strip()

    def record(self):
        # Make synthetic objects without staging files or moving a branch.
        parent = ['-p', self.base] if hasattr(self, 'base') else []
        for path in self.root.rglob('*'):
            if path.is_file() and '.git' not in path.parts:
                oid = self.git('hash-object', '-w', path)
                self.git('update-index', '--add', '--cacheinfo', f'100644,{oid},{path.relative_to(self.root)}')
        return self.git('commit-tree', self.git('write-tree'), *parent, '-m', 'fixture')

    def test_subsequent_commits_dirty_files_and_private_data_are_not_released(self):
        (self.root / 'web/index.html').write_text('next')
        new = self.record()
        (self.root / 'web/index.html').write_text('dirty')
        selected = commit_id(self.root, self.base[:10])
        self.assertEqual(selected, self.base)
        check_upgrade(self.root, selected, new)
        with self.assertRaises(DeployError):
            check_upgrade(self.root, new, selected)
        output = self.root / 'out'
        output.mkdir()
        export_sources(self.root, selected, output)
        self.assertEqual((output / 'web/index.html').read_text(), 'original')
        self.assertFalse((output / 'data').exists())
        self.assertFalse((output / '.env.example').exists())

    def test_local_application_edits_are_irrelevant_but_control_code_must_match_main(self):
        (self.root / 'web/index.html').write_text('pending app change')
        check_tools(self.root, self.base)
        script = self.root / 'ops/deploy/host.py'
        script.parent.mkdir(parents=True)
        script.write_text('not the approved host program')
        with self.assertRaisesRegex(DeployError, '部署工具'):
            check_tools(self.root, self.base)
        script.unlink()
        (self.root / 'justfile').write_text('stale deploy commands')
        with self.assertRaisesRegex(DeployError, '部署工具'):
            check_tools(self.root, self.base)

    def test_protected_changes_stop_before_a_release_archive_is_built(self):
        driver = runpy.run_path(str(Path(__file__).with_name('__main__.py')))['deploy']
        (self.root / 'docker-compose.yml').write_text('different mount')
        remote = Mock()
        remote.status.return_value = State('idle', self.base)
        target = self.record()
        with patch.dict(driver.__globals__, {'Workbench': lambda: remote, 'remote_main': lambda _: target}), \
                redirect_stdout(StringIO()):
            with self.assertRaisesRegex(DeployError, '部署配置变化'):
                driver(self.root, 'publish', None, self.root)
        self.assertFalse((self.root / 'deploy.pyz').exists())

    def test_ingress_refusal_prevents_access_to_the_host(self):
        driver = runpy.run_path(str(Path(__file__).with_name('__main__.py')))['deploy']
        remote = Mock()
        remote.status.side_effect = AssertionError('unexpected host access')
        remote.check_ingress.side_effect = DeployError('ingress denied')
        with patch.dict(driver.__globals__, {'Workbench': lambda: remote, 'remote_main': lambda _: self.base}), \
                redirect_stdout(StringIO()):
            with self.assertRaisesRegex(DeployError, 'ingress denied'):
                driver(self.root, 'publish', self.base, self.root)

    def test_check_builds_a_clean_snapshot_without_production_access_or_credentials(self):
        driver = runpy.run_path(str(Path(__file__).with_name('__main__.py')))['deploy']
        (self.root / 'web/index.html').write_text('dirty')
        def build_step(command, **kwargs):
            self.assertFalse({'WORKSPACE_PASSPHRASE_HASH', 'ALIBABA_CLOUD_ACCESS_KEY_SECRET'} & kwargs['env'].keys())
            self.assertEqual((self.root / 'src/web/index.html').read_text(), 'original')
            raise DeployError('isolated build invoked')

        def run(command, **kwargs):
            if command[0] == 'git':
                return original(command, **kwargs)
            self.assertEqual(command[0], 'pnpm')
            return build_step(command, **kwargs)

        original = subprocess.run
        with patch.dict(os.environ, WORKSPACE_PASSPHRASE_HASH='fixture', ALIBABA_CLOUD_ACCESS_KEY_SECRET='fixture'), \
                patch.dict(driver.__globals__, {'Workbench': self.fail}), patch('subprocess.run', run), \
                redirect_stdout(StringIO()):
            with self.assertRaisesRegex(DeployError, 'isolated build invoked'):
                driver(self.root, 'check', self.base[:8], self.root, self.base)

    def test_just_passes_the_entire_revision_as_one_literal_argument(self):
        justfile = Path(__file__).resolve().parents[2] / 'justfile'
        (self.root / 'justfile').write_bytes(justfile.read_bytes())
        driver = self.root / 'ops/deploy/__main__.py'
        driver.parent.mkdir(parents=True)
        driver.write_text('import json, sys\nprint(json.dumps(sys.argv[1:]))\n')
        payload = "abcdef0' $(touch injected) ; echo unexpected '"
        for recipe, args in [('deploy-check', [payload, self.base]), ('deploy', []),
                             ('deploy', [self.base[:7]]), ('deploy', [payload])]:
            with self.subTest(recipe=recipe, args=args):
                result = subprocess.run(['just', recipe, *args], cwd=self.root,
                                        capture_output=True, text=True, check=True)
                action = 'check' if recipe == 'deploy-check' else 'publish'
                self.assertEqual(json.loads(result.stdout), [action, '--', *args])
                self.assertFalse((self.root / 'injected').exists())

    def test_no_symbolic_refs_or_options(self):
        for rev in ('HEAD', '--help', 'ab', '1' * 41, 'ffffffff; id', self.base + '~'):
            with self.subTest(rev=rev), self.assertRaises(DeployError):
                commit_id(self.root, rev)

    def test_even_rewriting_an_existing_migration_or_config_is_not_routine(self):
        for rel in ('server/sql/migrations/00001_init.sql', 'docker-compose.yml', 'Dockerfile', '.env.example'):
            (self.root / rel).write_text('requires review')
            changed = self.record()
            with self.subTest(path=rel), self.assertRaises(DeployError):
                check_upgrade(self.root, self.base, changed)
            self.base = changed
