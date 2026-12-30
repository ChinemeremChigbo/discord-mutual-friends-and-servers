"""Account scans run the real core.MyClient against fake servers, never the network."""
import asyncio
import json
import sys
import tempfile
import time
import unittest
from pathlib import Path
from threading import Event
from types import SimpleNamespace as Fake
from unittest.mock import Mock, patch

import discord

from account_collection import account_servers
from core import MyClient, run_client
from gui import Desktop


class FakeMember(Fake):
    __hash__ = object.__hash__


def member(key, name):
    return FakeMember(id=key, name=name, discriminator="0")


class FakeGuild:
    def __init__(self, key, name, members, profiles):
        self.id, self.name, self.members, self.profiles = key, name, members, profiles
        self.channels = [Fake(id=1, name="general")]
        self.requested = []

    async def fetch_members(self, channels=None):
        self.requested.append(channels)
        raise discord.ClientException("no usable channels")

    async def chunk(self):
        return []

    async def fetch_member_profile(self, key, **_):
        profile = self.profiles[key]
        if isinstance(profile, Exception):
            raise profile
        return profile


class AccountTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name) / "output"
        self.api = Desktop(Path(temp.name) / "app", output=self.folder)

        sam, alex, bob = member(2, "sam"), member(3, "alex"), member(4, "bob")
        both = [Fake(id=10), Fake(id=20)]
        profiles = {
            2: Fake(mutual_friends=[], mutual_guilds=[Fake(id=10)]),
            3: Fake(mutual_friends=[sam], mutual_guilds=both),
            4: Fake(mutual_friends=None, mutual_guilds=[Fake(id=20)]),
        }
        me = member(1, "me")
        self.guilds = {
            10: FakeGuild(10, "Games", [me, sam, alex], profiles),
            20: FakeGuild(20, "Music", [alex, bob], profiles),
        }

        async def start(client, token):
            self.assertEqual(token, "fake-account")
            await client._run_event(client.on_ready, "ready")

        for name, value in dict(
            start=start,
            login=self.login,
            fetch_guilds=self.fetch_guilds,
            get_guild=lambda client, key: self.guilds.get(key),
            friends=property(lambda client: [Fake(user=sam)]),
            user=property(lambda client: me),
        ).items():
            patcher = patch.object(discord.Client, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        saved = patch("desktop_collection.saved_token", return_value="")
        self.saved_token = saved.start()
        self.addCleanup(saved.stop)

    @staticmethod
    async def login(client, token):
        if token != "fake-account":
            raise discord.LoginFailure("Improper token has been passed.")

    async def fetch_guilds(self, client=None):
        return [Fake(id=g.id, name=g.name) for g in self.guilds.values()]

    def wait(self, job):
        for _ in range(500):
            state = self.api.collection_status(job)
            if state["state"] != "running":
                return state
            time.sleep(0.01)
        self.fail("Scan did not finish")

    def connect(self):
        return self.wait(self.api.connect_account("fake-account"))

    def options(self, **changes):
        return dict(servers=["10", "20"], channels=[], sleep=0.001, timeout=0, maxMembers=None,
                    save=True, **changes)

    def test_connect_scan_and_save(self):
        ready = self.connect()
        self.assertEqual(ready["servers"], [{"id": "10", "name": "Games"}, {"id": "20", "name": "Music"}])
        result = self.wait(self.api.scan_account(self.options()))
        self.assertEqual(result["state"], "complete", result)
        self.assertTrue(result["clean"])
        self.assertIn("output", result["message"])
        self.assertNotIn("fake-account", str(result))
        info = json.loads(result["body"])
        self.assertNotIn("me#0", info["Games"])
        self.assertTrue(info["Games"]["sam#0"]["is_friend"])
        self.assertEqual(info["Games"]["alex#0"], {
            "is_friend": False, "mutual_friends": ["sam#0"], "mutual_servers": ["Music"]})
        # The original copied Games' list here, so Alex's shared server went missing in Music.
        self.assertEqual(info["Music"]["alex#0"]["mutual_servers"], ["Games"])
        self.assertEqual(info["Music"]["bob#0"]["mutual_friends"], [])
        self.assertEqual(json.loads((self.folder / "server_info.json").read_text()), info)
        self.assertEqual(json.loads((self.folder / "mutual_friends.json").read_text())["Games"],
                         [["alex#0", 1]])
        self.assertEqual(self.api.discord_output(), (self.folder / "server_info.json").read_text())
        with self.assertRaisesRegex(ValueError, "Connect"):
            self.api.scan_account(self.options())

    def test_failed_profile_is_counted_and_does_not_break_later_servers(self):
        games = self.guilds[10]
        games.profiles = {**games.profiles, 3: discord.InvalidData("bad")}
        self.connect()
        result = self.wait(self.api.scan_account({**self.options(), "save": False}))
        info = json.loads(result["body"])
        self.assertNotIn("alex#0", info["Games"])
        self.assertIn("alex#0", info["Music"])
        self.assertFalse(result["clean"])
        self.assertIn("1 profile could not be read", result["message"])
        self.assertFalse(self.folder.exists())

    def test_channels_and_missing_channels(self):
        self.guilds[20].channels = []
        self.connect()
        self.wait(self.api.scan_account({**self.options(), "channels": ["general"]}))
        self.assertEqual(self.guilds[10].requested, [self.guilds[10].channels])
        self.assertEqual(self.guilds[20].requested, [None])

    def test_empty_scan_keeps_saved_files(self):
        self.folder.mkdir()
        path = self.folder / "server_info.json"
        path.write_text("previous")
        for guild in self.guilds.values():
            guild.members = []
        self.connect()
        result = self.wait(self.api.scan_account(self.options()))
        self.assertEqual(result["state"], "error")
        self.assertEqual(path.read_text(), "previous")

    def test_unwritable_folder_keeps_results(self):
        self.folder.write_text("a file, not a folder")
        self.connect()
        result = self.wait(self.api.scan_account(self.options()))
        self.assertEqual(result["state"], "complete")
        self.assertFalse(result["clean"])
        self.assertIn("Could not write", result["message"])

    def test_cancel_during_delay_disconnects(self):
        self.connect()
        job = self.api.scan_account({**self.options(), "sleep": 60})
        for _ in range(200):
            if self.api.collection_status(job).get("of"):
                break
            time.sleep(0.01)
        with patch.object(MyClient, "close", autospec=True, side_effect=MyClient.close) as close:
            self.api.cancel_collection(job)
            self.assertEqual(self.api.collection_status(job), {"state": "cancelled"})
            for _ in range(200):
                if close.called:
                    break
                time.sleep(0.01)
            self.assertTrue(close.called)
        self.assertFalse(self.folder.exists())

    def test_cancelled_request_is_discarded_and_allows_retry(self):
        started, release, finished = Event(), Event(), Event()

        def blocked(*_):
            started.set()
            release.wait(2)
            finished.set()
            return [{"id": "1", "name": "Late"}]

        with patch("desktop_collection.account_servers", side_effect=blocked):
            job = self.api.connect_account("fake-account")
            self.assertTrue(started.wait(1))
            with self.assertRaisesRegex(ValueError, "already running"):
                self.api.connect_account("fake-account")
            self.api.cancel_collection(job)
        new = self.api.connect_account("fake-account")
        release.set()
        self.assertTrue(finished.wait(1))
        self.assertEqual(len(self.wait(new)["servers"]), 2)
        self.assertEqual(self.api.collection_status(job), {"state": "cancelled"})

    def test_export_creates_a_new_folder(self):
        body = json.dumps({"Games": {"Alex": {
            "is_friend": False, "mutual_friends": ["Sam"], "mutual_servers": ["Music"]}}})
        parent = self.folder.parent
        (parent / "friends.json").write_text("original")
        window = Mock()
        window.create_file_dialog.side_effect = [None, (str(parent),)]
        with patch.dict(sys.modules, webview=Mock(windows=[window])):
            self.assertIsNone(self.api.export_reports(body))
            folder = parent / self.api.export_reports(body)
        self.assertEqual(len(list(folder.glob("*.json"))), 4)
        self.assertEqual(self.api.discord_output(), body)
        self.assertEqual((parent / "friends.json").read_text(), "original")
        self.assertEqual(json.loads((folder / "mutual_servers.json").read_text())["Games"],
                         [["Alex", 1, ["Music"]]])

    def test_startup_options_and_connection_errors(self):
        self.assertEqual(self.api.collection_options()["output"], "output")
        self.assertTrue(self.api.collection_options()["welcome"])
        for flag in ("demo", "graph"):
            self.assertFalse(Desktop(self.folder, **{flag: True}).collection_options()["welcome"])
        with patch("gui.saved_token", return_value="fake-account"):
            options = self.api.collection_options()
        self.assertIs(options["savedToken"], True)
        self.assertNotIn("fake-account", str(options))
        with patch.object(discord.Client, "login", side_effect=TimeoutError()):
            self.assertIn("connection", self.wait(self.api.connect_account("fake-account"))["message"])

    def test_tokens(self):
        with self.assertRaisesRegex(ValueError, "token"):
            self.api.connect_account("")
        self.assertIn("rejected", self.wait(self.api.connect_account("wrong"))["message"])
        blocked = discord.Forbidden(Mock(status=403), {"code": 40333, "message": "Cloudflare access denied"})
        with patch.object(discord.Client, "login", side_effect=blocked):
            self.assertIn("Cloudflare", self.wait(self.api.connect_account("fake-account"))["message"])
        with self.assertRaisesRegex(ValueError, "spaces"):
            account_servers("two words")
        self.saved_token.return_value = "fake-account"
        self.assertEqual(self.wait(self.api.connect_account(""))["state"], "ready")
        browser = Mock(sign_in_token=Mock(return_value="fake-account"))
        with patch.dict(sys.modules, get_token=browser):
            self.assertEqual(self.wait(self.api.connect_account("", True))["state"], "ready")

    def test_invalid_options(self):
        self.connect()
        for change in ({"sleep": 0}, {"timeout": -1}, {"maxMembers": 0}, {"servers": []}):
            result = self.wait(self.api.scan_account({**self.options(), **change}))
            self.assertEqual(result["state"], "error", change)

    def test_same_named_servers_stay_separate_and_ready_runs_once(self):
        self.guilds[20].name = "Games"
        client = self.client()

        async def ready_twice():
            await client.on_ready()
            await client.on_ready()

        asyncio.run(ready_twice())
        self.assertEqual(set(client.server_info), {"Games (10)", "Games (20)"})
        self.assertEqual(len(self.guilds[10].requested), 1)

    def test_command_line_reports_scan_errors(self):
        def run(client, token):
            asyncio.run(client.start(token))

        self.guilds[10].members = None
        with patch.object(discord.Client, "run", run), self.assertRaises(TypeError):
            run_client(token="fake-account", **self.settings())

    def settings(self):
        return dict(sleep_time=0.001, output_verbosity=2, print_info=False, write_to_json=False,
                    output_path="", include_servers=[], include_channels=[], max_members=10,
                    period_max_members=100, pause_duration=0)

    def client(self):
        return MyClient(**self.settings())
