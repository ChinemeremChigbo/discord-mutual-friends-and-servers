import argparse
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from gui import Desktop, dock_icon, startup_files
from main import main


class BridgeTests(unittest.TestCase):
    def test_every_function_the_page_calls_exists(self):
        source = Path(__file__).resolve().parent.parent / "graph_ui/storage.ts"
        listed = source.read_text(encoding="utf-8").split("export interface Desktop {")[1].split("\n}")[0]
        called = set(re.findall(r"^  (\w+)\??\(", listed, re.M))
        offered = {name for name in vars(Desktop) if not name.startswith("_")}
        self.assertGreater(len(called), 10)
        self.assertEqual(called - offered, set())


class StorageTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.api = Desktop(self.folder / "app")

    def test_explicit_save_restore_and_delete(self):
        self.assertIsNone(self.api.initial_file())
        self.assertFalse((self.folder / "app").exists())
        key = self.api.save_snapshot("One 🐳", '{"data":{}}')
        self.api.save_snapshot("Two", '{"data":{"version":1}}')
        reopened = Desktop(self.folder / "app")
        self.assertEqual([r["name"] for r in reopened.list_snapshots()], ["Two", "One 🐳"])
        self.assertEqual(reopened.load_snapshot(key), '{"data":{}}')
        reopened.delete_snapshot(key)
        with self.assertRaises(ValueError):
            reopened.load_snapshot(key)
        self.assertEqual(len(reopened.list_snapshots()), 1)

    def test_explicit_startup_file(self):
        path = self.folder / "test.json"
        path.write_text('{"version":1}', encoding="utf-8-sig")
        self.assertEqual(Desktop(self.folder, path).initial_file(), '{"version":1}')

    def test_default_discord_output_and_setup_fallback(self):
        args = argparse.Namespace(output_path=None, file=None, demo=False)
        path = self.folder / "server_info.json"
        with patch("gui.default_output_path", return_value=str(self.folder)):
            self.assertEqual(startup_files(args), (None, self.folder))
            path.write_text('{"Guild": {}}')
            self.assertEqual(startup_files(args), (path, self.folder))
            with (
                patch.object(sys, "frozen", True, create=True),
                patch("gui.app_directory", return_value=self.folder / "app"),
            ):
                results = self.folder / "app" / "results"
                self.assertEqual(startup_files(args), (None, results))
                results.mkdir(parents=True)
                (results / "server_info.json").write_text('{"Guild": {}}')
                self.assertEqual(startup_files(args), (results / "server_info.json", results))
            args.demo = True
            self.assertEqual(startup_files(args), (None, self.folder))
            args.demo = False
            args.file = self.folder / "example.json"
            self.assertEqual(startup_files(args), (args.file, self.folder))

    def test_custom_output_is_reread_and_size_limited(self):
        args = argparse.Namespace(output_path=str(self.folder), file=None, demo=False)
        api = Desktop(self.folder / "app", *startup_files(args))
        path = self.folder / "server_info.json"
        with self.assertRaisesRegex(ValueError, "server_info.json"):
            api.initial_file()
        path.write_text('{"First": {}}', encoding="utf-8-sig")
        self.assertEqual(api.initial_file(), '{"First": {}}')
        path.write_text('{"Second": {}}')
        self.assertEqual(api.discord_output(), '{"Second": {}}')
        with patch("gui.MAX_BYTES", 5), self.assertRaises(ValueError):
            api.discord_output()

    def test_native_folder_selection_and_cancel(self):
        webview = Mock()
        window = Mock()
        webview.windows = [window]
        window.create_file_dialog.side_effect = [(str(self.folder),), None]
        (self.folder / "server_info.json").write_text('{"Club": {}}')
        pictures = {"people": {"Sam": "123456789012345678/" + "0" * 32}, "servers": {}}
        (self.folder / "pictures.json").write_text(json.dumps(pictures))
        with patch.dict(sys.modules, webview=webview):
            self.assertIsNone(self.api.discord_folder())
            self.assertEqual(self.api.discord_folder(True), self.folder.name)
            self.assertIsNone(self.api.discord_folder(True))
            self.assertEqual(self.api.discord_output(), '{"Club": {}}')
            self.assertEqual(self.api.discord_pictures(), pictures)

    def test_results_opened_from_setup_are_kept_once(self):
        folder = self.folder / "app" / "results"
        api = Desktop(self.folder / "app", output=folder)
        with self.assertRaises(ValueError):
            api.keep_results('{"Games": {"Sam": {}}}')
        self.assertFalse(folder.exists())
        body = '{"Games": {"Sam": {"is_friend": true, "mutual_friends": [], "mutual_servers": []}}}'
        api.keep_results(body)
        self.assertEqual((folder / "server_info.json").read_text(), body)
        if sys.platform != "win32":  # Windows has no such permissions.
            self.assertEqual(folder.parent.stat().st_mode & 0o077, 0)
        api.keep_results('{"Other": {}}')
        self.assertEqual((folder / "server_info.json").read_text(), body)

    def test_view_command_skips_discord_and_credentials(self):
        with (
            patch.dict(sys.modules, core=None, get_token=None, dotenv=None),
            patch.object(sys, "argv", ["main.py", "--view", "-o", str(self.folder)]),
            patch("gui.main") as viewer,
        ):
            main()
            viewer.assert_called_once_with(["-o", str(self.folder)])

    def test_dock_icon_is_only_for_mac_source_runs(self):
        with patch.object(sys, "platform", "darwin"), patch.object(Path, "is_file", return_value=True):
            self.assertTrue(dock_icon().endswith("mutuals-dock.png"))
            with patch.object(sys, "frozen", True, create=True):
                self.assertIsNone(dock_icon())
            with patch.object(sys, "platform", "win32"):
                self.assertIsNone(dock_icon())
        with patch.object(Path, "is_file", return_value=False):
            self.assertIsNone(dock_icon())

    def test_invalid_payload(self):
        with self.assertRaises(ValueError):
            self.api.save_snapshot("", "{}")
        with self.assertRaises(ValueError):
            self.api.save_snapshot("name", "null")
        with self.assertRaises(ValueError):
            self.api.save_snapshot("name", "no JSON")
