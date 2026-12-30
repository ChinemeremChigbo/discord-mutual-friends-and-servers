import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from main import main
from member_reports import summaries


class ReportTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.info = {
            "Games": {
                "Sam": {"is_friend": True, "mutual_friends": [], "mutual_servers": []},
                "Pat": {"is_friend": False, "mutual_friends": ["Max", "Sam"], "mutual_servers": ["Music"]},
                "Ada": {"is_friend": False, "mutual_friends": [], "mutual_servers": ["Music"]},
            },
            "Music": {
                "Pat": {"is_friend": False, "mutual_friends": ["Max", "Sam"], "mutual_servers": ["Games"]},
            },
        }
        (self.folder / "server_info.json").write_text(json.dumps(self.info))

    def run_command(self, *args):
        with (
            patch.object(sys, "argv", ["main.py", "-o", str(self.folder), *args]),
            patch.dict(sys.modules, core=None, dotenv=None, get_token=None),
            redirect_stdout(io.StringIO()) as stdout,
        ):
            main()
            return stdout.getvalue()

    def test_offline_reports(self):
        def read(name):
            return json.loads((self.folder / (name + ".json")).read_text())
        output = self.run_command("--report", "-i", "Games", "-v", "1")
        self.assertIn("Pat", output)
        self.assertNotIn("Music", output)
        self.assertFalse((self.folder / "friends.json").exists())
        self.assertEqual(self.run_command("--report", "-p", "False", "-j", "True"), "")
        self.assertEqual(read("friends"), {"Games": ["Sam"], "Music": []})
        self.assertEqual(read("mutual_friends")["Games"], [["Pat", 2]])
        self.assertEqual(read("mutual_servers")["Games"], [["Ada", 1], ["Pat", 1]])
        self.run_command("--report", "-v", "3", "-j", "True")
        self.assertEqual(read("mutual_friends")["Games"], [["Pat", 2, ["Max", "Sam"]]])
        self.assertEqual(read("server_info"), self.info)

    def test_saved_rows_are_deduplicated_and_ranked(self):
        info = {"One": {
            "A": {"is_friend": True, "mutual_friends": ["P", "P"], "mutual_servers": ["One"]},
            "B": {"is_friend": False, "mutual_friends": ["P", "Q"], "mutual_servers": ["Two"]},
        }}
        self.assertEqual(summaries(info, 1)["mutual_friends"]["One"], ["B", "A"])
        self.assertEqual(summaries(info)["mutual_friends"]["One"], [["B", 2], ["A", 1]])
        self.assertEqual(summaries(info)["mutual_servers"]["One"], [["B", 1]])
        with self.assertRaises(ValueError):
            summaries({"One": {"A": {}}})
