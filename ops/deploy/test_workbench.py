import tempfile
import unittest
from pathlib import Path

from common import DeployError
from workbench import target


class WorkbenchTarget(unittest.TestCase):
    def test_static_alias_without_interactive_shell(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory)
            legacy = home / '.bashrc.d/aliases.sh'
            legacy.parent.mkdir()
            legacy.write_text('. "$HOME/.config/shell/aliases"\n')
            config = home / '.config/shell/aliases'
            config.parent.mkdir(parents=True)
            line = "alias sshali='workbench connect --instance-id i-fixture --region cn-test -u owner'"
            config.write_text(line)
            self.assertEqual(target(home), ('i-fixture', 'cn-test', 'owner'))
            for invalid in (line.replace('owner', 'root'), line.replace('owner', '$(date)'),
                            line.replace('owner', 'owner; id'), line + '\n' + line):
                config.write_text(invalid)
                with self.assertRaises(DeployError):
                    target(home)
