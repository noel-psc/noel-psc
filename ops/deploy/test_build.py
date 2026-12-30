from contextlib import redirect_stdout
from io import StringIO
import runpy
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from build import commit_id, check_upgrade, export_sources
from common import DeployError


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

    def test_same_revision_checks_only_and_rejects_a_divergent_release(self):
        # Replace only the two network endpoints, not Git, the CLI decision or the build.
        driver = runpy.run_path(str(Path(__file__).with_name('__main__.py')))['deploy']
        output = StringIO()
        with patch.dict(driver.__globals__, {'Workbench': lambda: self, 'check_http': self.public_probe}), \
                redirect_stdout(output):
            driver(self.root, 'publish', self.base, self.root)
            self.assertIn('未重启', output.getvalue())
            self.assertTrue(self.healthy)
            (self.root / 'docker-compose.yml').write_text('different mount')
            with self.assertRaisesRegex(DeployError, '部署配置变化'):
                driver(self.root, 'publish', self.record(), self.root)
        self.assertFalse((self.root / 'deploy.pyz').exists())

    def current(self):
        return self.base

    def public_probe(self):
        self.healthy = True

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
