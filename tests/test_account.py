"""Account scans run the real core.MyClient against fake servers, never the network."""
import asyncio
import json
import os
import sys
import tempfile
import time
import unittest
from concurrent.futures import CancelledError
from itertools import chain, count, repeat
from pathlib import Path
from threading import Event
from types import SimpleNamespace as Fake
from unittest.mock import Mock, PropertyMock, patch

import discord
from selenium.common.exceptions import NoSuchWindowException, WebDriverException
from selenium.webdriver.common.selenium_manager import SeleniumManager

from account_collection import TokenNeeded, TokenRefused, account_servers, scan_account
from core import MyClient, run_client
from get_token import _open, sign_in_with
from gui import Desktop
from pictures import read_pictures, write_pictures


class FakeMember(Fake):
    __hash__ = object.__hash__


def member(key, name, avatar=None):
    return FakeMember(id=key, name=name, discriminator="0", avatar=avatar)


class FakeGuild:
    def __init__(self, key, name, members, profiles):
        self.id, self.name, self.members, self.profiles = key, name, members, profiles
        self.channels = [Fake(id=1, name="general")]
        self.approximate_member_count = self.member_count = len(members)
        self.chunked = self.asked_again = False
        self.requested = []

    async def fetch_members(self, channels=None, cache=False, force_scraping=False):
        self.requested.append(channels)
        raise discord.ClientException("no usable channels")

    async def chunk(self):
        self.asked_again = True
        return []

    async def fetch_member_profile(self, key, **_):
        profile = self.profiles[key]
        if isinstance(profile, Exception):
            raise profile
        return profile


class AccountCase(unittest.TestCase):
    """A stand-in Discord with two servers and three members."""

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
        return [Fake(id=g.id, name=g.name, icon=getattr(g, "icon", None),
                     approximate_member_count=g.approximate_member_count)
                for g in self.guilds.values()]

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


class PictureTests(AccountCase):
    def test_pictures_are_saved_without_asking_discord_for_more(self):
        sam_id, games_id, ines_id = 10**17 + 2, 10**17 + 10, 10**17 + 9
        look = Fake(key="a" * 32)
        games = self.guilds[10]
        games.id, games.icon = games_id, Fake(key="a_" + "b" * 32)
        self.guilds = {games_id: games}
        ines = member(ines_id, "ines", look)  # A mutual friend who isn't in a scanned server.
        sam = member(sam_id, "sam", look)
        games.members = [sam, member(3, "alex"), member(5, "odd", Fake(key="https://example.com/x"))]
        empty = Fake(mutual_friends=[ines], mutual_guilds=[])
        games.profiles = {sam_id: empty, 3: empty, 5: empty}
        asked = []
        fetch = games.fetch_member_profile

        async def count(key, **options):
            asked.append(key)
            return await fetch(key, **options)

        games.fetch_member_profile = count
        self.connect()
        result = self.wait(self.api.scan_account({**self.options(), "servers": [str(games_id)]}))
        self.assertEqual(result["state"], "complete", result)
        expected = {
            "people": {"sam#0": f"{sam_id}/" + "a" * 32, "ines#0": f"{ines_id}/" + "a" * 32},
            "servers": {"Games": f"{games_id}/a_" + "b" * 32},
        }
        self.assertEqual(result["pictures"], expected)
        self.assertEqual(sorted(asked), [3, 5, sam_id])
        self.assertEqual(json.loads((self.folder / "pictures.json").read_text()), expected)
        # The results keep their format, so older versions still open them.
        self.assertEqual(set(json.loads((self.folder / "server_info.json").read_text())), {"Games"})
        self.assertEqual(self.api.discord_pictures(), expected)

    def test_only_discord_codes_are_read_or_written(self):
        good = "123456789012345678/" + "0" * 32
        write_pictures(self.folder.parent, {
            "people": {"Sam": good, "Bob": "https://example.com/a.png", "Al": 4, "Ann": good + "/../x"},
            "servers": ["Games"], "other": {"x": good},
        })
        self.assertEqual(read_pictures(self.folder.parent), {"people": {"Sam": good}, "servers": {}})
        nothing = {"people": {}, "servers": {}}
        for body in ("not json", "[]", '{"people": 3}'):
            (self.folder.parent / "pictures.json").write_text(body)
            self.assertEqual(read_pictures(self.folder.parent), nothing)
        self.assertEqual(read_pictures(self.folder / "missing"), nothing)


class AccountTests(AccountCase):
    def test_connect_scan_and_save(self):
        self.guilds[20].approximate_member_count = None
        ready = self.connect()
        self.assertEqual(ready["servers"], [{"id": "10", "name": "Games", "members": 3},
                                            {"id": "20", "name": "Music", "members": None}])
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
        self.assertEqual(json.loads(self.api.discord_output()), info)

    def test_sign_in_is_remembered_until_the_app_quits(self):
        self.assertIs(self.api.collection_options()["signedIn"], False)
        for ask in (self.api.reconnect_account, lambda: self.api.scan_account(self.options())):
            with self.assertRaisesRegex(ValueError, "Connect"):
                ask()
        servers = self.connect()["servers"]
        self.assertEqual(self.wait(self.api.scan_account(self.options()))["state"], "complete")

        options = self.api.collection_options()
        self.assertIs(options["signedIn"], True)
        again = self.wait(self.api.reconnect_account())
        self.assertEqual(again, {"state": "ready", "servers": servers})
        self.assertNotIn("fake-account", str((options, again)))
        self.assertEqual(self.wait(self.api.scan_account(self.options()))["state"], "complete")
        for file in self.folder.parent.rglob("*"):
            if file.is_file():
                self.assertNotIn(b"fake-account", file.read_bytes())
        # Opening the app again starts without it.
        self.assertIs(Desktop(self.folder, output=self.folder).collection_options()["signedIn"], False)

        self.api.forget_account()
        self.assertIs(self.api.collection_options()["signedIn"], False)
        with self.assertRaisesRegex(ValueError, "Connect"):
            self.api.reconnect_account()

    def test_only_a_refusal_forgets_the_sign_in(self):
        refused = discord.LoginFailure("Improper token has been passed.")
        for name, ask in (("login", self.api.reconnect_account),
                          ("start", lambda: self.api.scan_account(self.options()))):
            with self.subTest(name):
                self.connect()
                with patch.object(discord.Client, name, side_effect=TimeoutError()):
                    self.assertIn("Could not reach", self.wait(ask())["message"])
                self.assertIs(self.api.collection_options()["signedIn"], True)
                with patch.object(discord.Client, name, side_effect=refused):
                    state = self.wait(ask())
                self.assertIs(state["token"], True)
                self.assertIn("ended your session", state["message"])
                self.assertIs(self.api.collection_options()["signedIn"], False)

    def test_forgetting_while_connecting_stays_forgotten(self):
        started, release = Event(), Event()

        def slow(token, check_cancel):
            started.set()
            release.wait(5)
            return []

        with patch("desktop_collection.account_servers", side_effect=slow):
            self.api.connect_account("fake-account")
            started.wait(5)
            self.api.forget_account()
            release.set()
            self.api._collection._thread.join(5)
        self.assertIs(self.api.collection_options()["signedIn"], False)

    def list_games(self, *answers):
        """Scan Games while its list requests behave as given, and return (result, requests, statuses)."""
        games, requests = self.guilds[10], []
        everyone, games.members = games.members, games.members[:1]

        async def fetch_members(channels=None, cache=False, force_scraping=False):
            requests.append("sidebar" if force_scraping else "list")
            return await answers[len(requests) - 1](games, everyone)

        games.fetch_members = fetch_members
        self.connect()
        statuses = []
        with patch.object(MyClient, "STALL", 0.3), patch.object(MyClient, "TICK", 0.02):
            job = self.api.scan_account({**self.options(), "servers": ["10"]})
            for _ in range(500):
                statuses.append(self.api.collection_status(job))
                if statuses[-1]["state"] != "running":
                    return statuses[-1], requests, statuses
                time.sleep(0.01)
        self.fail("The scan is stuck on the member list")

    def test_silent_member_list_does_not_hang(self):
        async def silent(games, everyone):
            await asyncio.Event().wait()

        async def part(games, everyone):
            games.members = everyone[:2]
            await asyncio.Event().wait()

        async def whole(games, everyone):
            return everyone

        # Discord ignores the first request, so the sidebar is read instead.
        result, requests, statuses = self.list_games(silent, whole)
        self.assertEqual(requests, ["list", "sidebar"])
        self.assertTrue(result["clean"], result)
        self.assertEqual(set(json.loads(result["body"])["Games"]), {"sam#0", "alex#0"})
        # Asking for the list again would join the request that got no answer.
        self.assertFalse(self.guilds[10].asked_again)
        self.assertTrue(any(s.get("quiet", 0) > 0.1 for s in statuses))

        # Neither works. Keep the members who did arrive, and say that some are missing.
        self.setUp()
        result, requests, statuses = self.list_games(silent, part)
        self.assertEqual(result["state"], "complete", result)
        self.assertEqual(set(json.loads(result["body"])["Games"]), {"sam#0"})
        self.assertFalse(result["clean"])
        self.assertIn("full member list for Games", result["message"])
        self.assertTrue(any(s.get("retry") and s.get("found") == 2 for s in statuses), statuses)

    def test_measured_speed_carries_over_to_the_next_server(self):
        reports = []
        scan_account("fake-account", self.options(), None,
                     lambda *args, **details: reports.append((args[0], details.get("rate"))), lambda: None)
        self.assertEqual(reports[0], ("Games", None))
        self.assertGreater(next(rate for server, rate in reports if server == "Music"), 0)

    def test_limited_list_request_waits_and_tries_again(self):
        answer = Mock(status=429, headers={"Retry-After": "7"})

        async def limited(games, everyone):
            raise discord.HTTPException(answer, {"code": 0, "message": "slow down"})

        async def whole(games, everyone):
            return everyone

        waits = []

        async def sleep(seconds, real=asyncio.sleep):
            waits.append(seconds)
            await real(0)

        with patch("core.asyncio.sleep", sleep):
            result, requests, _ = self.list_games(limited, whole)
        self.assertIn(7, waits)
        self.assertEqual(requests, ["list", "list"])
        self.assertTrue(result["clean"], result)
        self.assertEqual(set(json.loads(result["body"])["Games"]), {"sam#0", "alex#0"})

    def test_missing_people_are_asked_for_again(self):
        games = self.guilds[10]
        everyone, games.members = games.members, games.members[:2]

        async def chunk():
            return everyone

        games.chunk = chunk
        self.connect()
        result = self.wait(self.api.scan_account({**self.options(), "servers": ["10"]}))
        self.assertEqual(set(json.loads(result["body"])["Games"]), {"sam#0", "alex#0"})

    def test_known_member_list_is_not_requested_again(self):
        # As in a real server of 16: listed while connecting, and a second request gets no list.
        self.guilds[10].chunked = True
        self.connect()
        result = self.wait(self.api.scan_account({**self.options(), "servers": ["10"]}))
        self.assertTrue(result["clean"], result)
        self.assertEqual(set(json.loads(result["body"])["Games"]), {"sam#0", "alex#0"})
        self.assertEqual(self.guilds[10].requested, [])
        self.assertFalse(self.guilds[10].asked_again)

    def test_refused_member_list_moves_on_quickly(self):
        clients = []
        start = MyClient.scan

        async def scan(client):
            clients.append(client)
            await start(client)

        async def refused(games, everyone):
            await clients[0].on_socket_event_type("RATE_LIMITED")
            await asyncio.Event().wait()

        async def whole(games, everyone):
            return everyone

        with patch.object(MyClient, "scan", scan), patch.object(MyClient, "REFUSED", 0.05):
            result, requests, statuses = self.list_games(refused, whole)
        self.assertEqual(requests, ["list", "sidebar"])
        self.assertTrue(result["clean"], result)
        self.assertLess(max(s.get("quiet", 0) for s in statuses), 0.25)

    def test_slow_member_list_is_not_cut_off(self):
        async def slow(games, everyone):
            strangers = [member(key, f"stranger{key}") for key in range(100, 110)]
            games.profiles.update({m.id: Fake(mutual_friends=[], mutual_guilds=[]) for m in strangers})
            for stranger in strangers:
                await asyncio.sleep(0.1)
                games.members = [*games.members, stranger]
            return everyone + strangers

        # This takes far longer than the limit for silence, but someone new keeps arriving.
        result, requests, _ = self.list_games(slow)
        self.assertEqual(requests, ["list"])
        self.assertTrue(result["clean"], result)
        self.assertEqual(len(json.loads(result["body"])["Games"]), 12)
        self.assertFalse(self.guilds[10].asked_again)

    def test_limited_scan_reads_friends_first(self):
        # The friend is in a crowd, and the scanner's member list has no fixed order.
        games = self.guilds[10]
        crowd = [member(key, f"stranger{key}") for key in range(100, 160)]
        games.members = crowd + games.members
        games.profiles.update({m.id: Fake(mutual_friends=[], mutual_guilds=[]) for m in crowd})
        self.connect()
        options = {**self.options(), "servers": ["10"], "maxMembers": 5}
        info = json.loads(self.wait(self.api.scan_account(options))["body"])
        self.assertIn("sam#0", info["Games"])
        self.assertTrue(info["Games"]["sam#0"]["is_friend"])
        self.assertLessEqual(len(info["Games"]), 5)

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
        pictures = {"people": {"Alex": "123456789012345678/" + "0" * 32}, "servers": {}}
        parent = self.folder.parent
        (parent / "friends.json").write_text("original")
        window = Mock()
        window.create_file_dialog.side_effect = [None, (str(parent),)]
        with patch.dict(sys.modules, webview=Mock(windows=[window])):
            self.assertIsNone(self.api.export_reports(body))
            folder = parent / self.api.export_reports(body, pictures)
        self.assertEqual(len(list(folder.glob("*.json"))), 5)
        self.assertEqual(self.api.discord_output(), body)
        self.assertEqual(self.api.discord_pictures(), pictures)
        self.assertEqual((parent / "friends.json").read_text(), "original")
        # A later scan must not replace the files that were just exported.
        self.connect()
        self.wait(self.api.scan_account(self.options()))
        self.assertEqual((folder / "server_info.json").read_text(), body)
        self.assertTrue((self.folder / "server_info.json").exists())
        self.assertEqual(json.loads((folder / "mutual_servers.json").read_text())["Games"],
                         [["Alex", 1, ["Music"]]])

    def test_startup_options_and_connection_errors(self):
        self.assertEqual(self.api.collection_options()["output"], "output")
        self.assertFalse(self.api.collection_options()["demo"])
        self.assertTrue(Desktop(self.folder, demo=True).collection_options()["demo"])
        with patch("gui.saved_token", return_value="fake-account"):
            options = self.api.collection_options()
        self.assertIs(options["savedToken"], True)
        self.assertNotIn("fake-account", str(options))
        with patch.object(discord.Client, "login", side_effect=TimeoutError()):
            self.assertIn("connection", self.wait(self.api.connect_account("fake-account"))["message"])

    def sign_in(self, answers, check_cancel=lambda: None, use=lambda token: "servers"):
        def answer(script):
            value = next(answers)
            if isinstance(value, Exception):
                raise value
            return value

        chrome = Mock(window_handles=["tab"])
        chrome.execute_script.side_effect = answer
        clock = Mock(monotonic=Mock(side_effect=count()))
        with patch("get_token._open", return_value=chrome), patch("get_token.time", clock):
            try:
                return sign_in_with(use, check_cancel), chrome
            except Exception as error:
                return error, chrome
            finally:
                chrome.quit.assert_called_once()

    def test_sign_in_with_chrome(self):
        busy, gone = WebDriverException("page is navigating"), NoSuchWindowException()
        signed_in = {"signedIn": True, "token": "abc"}
        result, _ = self.sign_in(chain([None, busy, {"signedIn": False}], repeat(signed_in)))
        self.assertEqual(result, ("abc", "servers"))

        error, _ = self.sign_in(repeat({"signedIn": True}))
        self.assertIsInstance(error, TokenNeeded)
        self.assertIn("could not read", str(error))

        error, _ = self.sign_in(chain([{}], repeat(gone)))
        self.assertIn("closed before", str(error))
        self.assertNotIsInstance(error, TokenNeeded)

        error, _ = self.sign_in(chain([{"signedIn": False}], repeat(busy)),
                                check_cancel=Mock(side_effect=[None, None, None, CancelledError()]))
        self.assertIsInstance(error, CancelledError)

    def test_missing_chrome_offers_a_download(self):
        def missing(options, service):
            # Otherwise Selenium downloads a copy of Chrome without asking.
            self.assertEqual(os.environ["SE_AVOID_BROWSER_DOWNLOAD"], "true")
            raise WebDriverException("no Chrome")

        with patch("selenium.webdriver.chrome.webdriver.WebDriver", missing), \
                patch("get_token._download") as download:
            result = self.wait(self.api.connect_account("", True))
            download.assert_not_called()
            self.assertTrue(result["download"])
            self.assertFalse(result["token"])
            # If the copy can't open either, only a token is left.
            download.return_value = "/copy/chrome", "/copy/driver"
            result = self.wait(self.api.connect_account("", True, True))
            self.assertFalse(result["download"])
            self.assertTrue(result["token"])
        # Discord's page didn't load, so Chrome closes and trying again makes sense.
        chrome = Mock()
        chrome.get.side_effect = WebDriverException("offline")
        with patch("selenium.webdriver.chrome.webdriver.WebDriver", return_value=chrome):
            result = self.wait(self.api.connect_account("", True))
        self.assertIn("network", result["message"])
        self.assertFalse(result["token"])
        chrome.quit.assert_called_once()

    def test_blank_page_is_opened_again(self):
        def chrome(*pages):
            driver = Mock()
            type(driver).current_url = PropertyMock(side_effect=pages)
            return driver, patch("selenium.webdriver.chrome.webdriver.WebDriver", return_value=driver)

        with patch("get_token.time"):
            driver, start = chrome("data:,", "data:,", "https://discord.com/login")
            with start:
                self.assertIs(_open(), driver)
            self.assertEqual(driver.get.call_count, 3)
            driver.quit.assert_not_called()

            driver, start = chrome(*["data:,"] * 5)
            with start, self.assertRaisesRegex(ValueError, "Could not open Discord"):
                _open()
            driver.quit.assert_called_once()

    @unittest.skipIf(sys.platform == "win32", "scripts/check_sign_in.py downloads the real one there")
    def test_downloaded_chrome_is_temporary(self):
        """Uses a stand-in for Selenium's downloader."""
        folder = Path(self.folder.parent)
        tool = folder / "downloader"
        script = """#!%s
import json, os, sys, time, pathlib
assert "SE_AVOID_BROWSER_DOWNLOAD" not in os.environ
copy = pathlib.Path(sys.argv[sys.argv.index("--cache-path") + 1])
(copy / "chrome").write_text("x")
%s
print(json.dumps({"result": {"browser_path": str(copy / "chrome"), "driver_path": str(copy / "driver")}}))
"""
        copies = []

        def open_copy(browser, driver):
            self.assertTrue(Path(browser).exists())
            copies.append(Path(browser).parent)
            return chrome

        chrome = Mock()
        chrome.execute_script.return_value = {"signedIn": True, "token": "abc"}
        find = "_get_binary" if hasattr(SeleniumManager, "_get_binary") else "get_binary"
        with patch.object(SeleniumManager, find, return_value=tool), patch("get_token._open", open_copy), \
                patch("tempfile.tempdir", str(folder)), \
                patch.dict(os.environ, SE_AVOID_BROWSER_DOWNLOAD="true"):  # Left by the first attempt.
            def left():
                return list(folder.glob("mutuals-chrome-*"))

            tool.write_text(script % (sys.executable, ""))
            tool.chmod(0o755)
            with patch("get_token.time", Mock(monotonic=Mock(side_effect=count()), sleep=time.sleep)):
                self.assertEqual(sign_in_with(lambda token: "ok", download=True), ("abc", "ok"))
            chrome.quit.assert_called_once()
            self.assertEqual((len(copies), left()), (1, []))

            tool.write_text(script % (sys.executable, "sys.exit(1)"))
            with self.assertRaisesRegex(ValueError, "Could not download"):
                sign_in_with(lambda token: "ok", download=True)
            self.assertEqual(left(), [])

            # Cancel stops the download right away.
            tool.write_text(script % (sys.executable, "time.sleep(60)"))
            started = time.monotonic()
            with self.assertRaises(CancelledError):
                sign_in_with(lambda token: "ok", Mock(side_effect=[None, None, CancelledError()]), True)
            self.assertLess(time.monotonic() - started, 5)
            self.assertEqual((len(copies), left()), (1, []))

    def test_sign_in_waits_for_a_replaced_token(self):
        def page(token):
            return {"signedIn": True, "token": token}

        # Discord replaces the token while its page is still signing in.
        use = Mock(return_value="servers")
        result, _ = self.sign_in(chain([page("first")], repeat(page("second"))), use=use)
        self.assertEqual(result, ("second", "servers"))
        use.assert_called_once_with("second")

        # Or later, once the first was already in use. The page is still open to read it again.
        def refuse_first(token):
            if token == "first":
                raise TokenRefused("refused")
            return "servers"

        answers = chain(repeat(page("first"), 4), repeat(page("second")))
        self.assertEqual(self.sign_in(answers, use=refuse_first)[0], ("second", "servers"))

        # The same token isn't tried twice.
        use = Mock(side_effect=TokenRefused("refused"))
        error, _ = self.sign_in(repeat(page("only")), use=use)
        self.assertIsInstance(error, TokenRefused)
        use.assert_called_once_with("only")

    def test_closing_the_app_cancels_sign_in(self):
        cancelled = Event()

        def waiting(use, check_cancel, download):
            try:
                while True:
                    check_cancel()
                    time.sleep(0.01)
            finally:
                time.sleep(0.05)  # Chrome takes a moment to close.
                cancelled.set()

        with patch("get_token.sign_in_with", side_effect=waiting):
            self.api.connect_account("", True)
            time.sleep(0.05)
            self.api._collection.shutdown()
            self.assertTrue(cancelled.is_set())

    def test_tokens(self):
        with self.assertRaisesRegex(ValueError, "token"):
            self.api.connect_account("")
        self.assertIn("rejected", self.wait(self.api.connect_account("wrong"))["message"])
        blocked = discord.Forbidden(Mock(status=403), {"code": 40333, "message": "Cloudflare access denied"})
        with patch.object(discord.Client, "login", side_effect=blocked):
            self.assertIn("Cloudflare", self.wait(self.api.connect_account("fake-account"))["message"])
        ended = discord.HTTPException(Mock(status=401), {"code": 0, "message": "401: Unauthorized"})
        with patch.object(discord.Client, "fetch_guilds", side_effect=ended):
            self.assertIn("ended your session", self.wait(self.api.connect_account("fake-account"))["message"])
        with self.assertRaisesRegex(ValueError, "spaces"):
            account_servers("two words")
        self.saved_token.return_value = "fake-account"
        self.assertEqual(self.wait(self.api.connect_account(""))["state"], "ready")
        browser = Mock(sign_in_with=lambda use, check_cancel, download: ("fake-account", use("fake-account")))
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
