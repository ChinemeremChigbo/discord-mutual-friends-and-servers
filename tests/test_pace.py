"""Slowing down, stopping and retrying, against a stand-in Discord that refuses requests."""
import asyncio
import inspect
import json
import logging
import tempfile
import unittest
from contextlib import suppress
from pathlib import Path
from unittest.mock import Mock, patch

import aiohttp
import discord
import discord.http

from core import MyClient, run_client
from pace import LIMITED, LimitListener, Pace
from test_account import AccountCase, Fake, member


def refusal(status, message="no", kind=discord.HTTPException):
    return kind(Mock(status=status), {"code": 0, "message": message})


def captcha():
    return discord.CaptchaRequired(Mock(status=400), {"captcha_key": ["captcha-required"]})


class PaceTests(unittest.TestCase):
    def test_doubles_up_to_a_minute_and_eases_back(self):
        pace = Pace(3, 100, 300)
        delays = []
        for _ in range(6):
            pace.slow_down(1)
            delays.append(pace.delay)
        self.assertEqual(delays, [6, 12, 24, 48, 60, 60])
        for _ in range(49):
            pace.answered(0.2)
        self.assertEqual(pace.delay, 60)
        pace.answered(0.2)
        self.assertEqual(pace.delay, 30)
        for _ in range(500):
            pace.answered(0.2)
        self.assertEqual(pace.delay, 3)  # Never faster than the chosen delay.

    def test_respects_unusual_delays(self):
        quick, slow = Pace(0.1, 100, 300), Pace(90, 100, 300)
        quick.slow_down(1)
        slow.slow_down(1)
        self.assertEqual((quick.delay, slow.delay), (3, 90))

    def test_pause_counts_requests(self):
        pace = Pace(3, 2, 300)
        due = []
        for _ in range(5):
            due.append(pace.pause_due)
            pace.answered(0)
        self.assertEqual(due, [False, False, True, False, True])

    def test_rate_leaves_out_waits_discord_asked_for(self):
        pace = Pace(3, 100, 300)
        self.assertIsNone(pace.rate)
        pace.slow_down(600)
        pace.answered(600.2)
        self.assertAlmostEqual(pace.rate, 6.2)

    def test_hears_the_library(self):
        # The library doesn't offer an event for this, so check that its message hasn't changed.
        source = inspect.getsource(discord.http)
        self.assertIn(LIMITED, source)
        message = source[source.index(LIMITED):].split("'")[0].split('"')[0]
        waits = []
        with LimitListener(waits.append):
            logging.getLogger("discord.http").warning(message, "GET", "/users/1/profile", 12.5)
            logging.getLogger("discord.http").warning("Something else")
        logging.getLogger("discord.http").warning(message, "GET", "/users/1/profile", 99)
        self.assertEqual(waits, [12.5])


class ScanPaceTests(AccountCase):
    def crowd(self, size, profile):
        """Fill Games with this many strangers whose profiles come from profile(id, attempt)."""
        games, tries = self.guilds[10], []
        games.members = [member(key, f"p{key}") for key in range(100, 100 + size)]
        games.chunked = True

        async def fetch(key, **_):
            tries.append(key)
            result = profile(key, tries.count(key))
            if isinstance(result, Exception):
                raise result
            return Fake(mutual_friends=[], mutual_guilds=[])

        games.fetch_member_profile = fetch
        return tries

    def scan(self, **changes):
        self.connect()
        return self.wait(self.api.scan_account({**self.options(), "servers": ["10"], **changes}))

    def test_brief_failure_is_tried_again_at_the_end(self):
        tries = self.crowd(4, lambda key, attempt: refusal(500) if key == 101 and attempt == 1 else None)
        result = self.scan()
        self.assertEqual(len(tries), 5)
        self.assertEqual(tries[-1], 101)
        self.assertTrue(result["clean"], result)
        self.assertEqual(len(json.loads(result["body"])["Games"]), 4)

        tries = self.crowd(4, lambda key, attempt: refusal(500) if key == 101 else None)
        result = self.scan()
        self.assertEqual(tries.count(101), 2)
        self.assertIn("1 profile could not be read", result["message"])

    def test_missing_member_is_not_tried_again(self):
        tries = self.crowd(3, lambda key, _: refusal(404, kind=discord.NotFound) if key == 101 else None)
        self.assertIn("1 profile could not be read", self.scan()["message"])
        self.assertEqual(tries.count(101), 1)

    def test_stops_at_signs_of_trouble(self):
        for sign, reason, asked in (
            (lambda: refusal(401), "ended your session", 4),
            (lambda: refusal(429), "keeps asking to slow down", 4),
            (captcha, "captcha", 4),
            (lambda: refusal(403, kind=discord.Forbidden), "refused 5 profiles in a row", 8),
        ):
            with self.subTest(reason):
                tries = self.crowd(20, lambda key, _: sign() if len(tries) > 3 else None)
                self.folder.mkdir(exist_ok=True)
                (self.folder / "server_info.json").write_text("complete results")
                result = self.scan()
                # Nobody else is requested, and what was read is kept without replacing saved results.
                self.assertEqual(len(tries), asked)
                self.assertEqual(result["state"], "complete", result)
                self.assertFalse(result["clean"])
                self.assertIn(reason, result["message"])
                self.assertIn("Kept the 3 members", result["message"])
                self.assertEqual(len(json.loads(result["body"])["Games"]), 3)
                self.assertEqual((self.folder / "server_info.json").read_text(), "complete results")

    def test_partial_results_are_saved_if_there_are_no_others(self):
        tries = self.crowd(9, lambda *_: refusal(401) if len(tries) > 2 else None)
        result = self.scan()
        self.assertIn("Saved four JSON files", result["message"])
        self.assertEqual(len(json.loads((self.folder / "server_info.json").read_text())["Games"]), 2)

    def test_scattered_failures_do_not_stop_the_scan(self):
        tries = self.crowd(20, lambda key, attempt: refusal(500) if len(tries) % 2 and attempt == 1 else None)
        self.assertTrue(self.scan()["clean"])

    def test_profiles_that_never_load_do_not_undo_the_scan(self):
        # They come up one after another in the second round, which isn't Discord refusing everything.
        lost = set()

        def profile(key, _):
            if len(tries) <= 20 and len(tries) % 2:
                lost.add(key)
            return refusal(500) if key in lost else None

        tries = self.crowd(20, profile)
        result = self.scan()
        self.assertIn("Scan complete. Saved", result["message"])
        self.assertIn("10 profiles could not be read", result["message"])
        self.assertEqual(len(tries), 24)

    def test_lost_connection_keeps_what_was_read(self):
        error = aiohttp.ClientError("gone")

        async def start(client, token):
            with suppress(asyncio.TimeoutError):
                await asyncio.wait_for(client._run_event(client.on_ready, "ready"), 0.2)
            raise error

        async def hang(key, **_):
            hung.append(key)
            if len(hung) > 3:
                await asyncio.sleep(60)
            return Fake(mutual_friends=[], mutual_guilds=[])

        hung = []
        self.crowd(9, None)
        self.guilds[10].fetch_member_profile = hang
        with patch.object(discord.Client, "start", start):
            result = self.scan()
        self.assertIn("Lost the connection", result["message"])
        self.assertEqual(len(json.loads(result["body"])["Games"]), 3)

    def test_slows_down_when_asked_and_shows_the_wait(self):
        delays, reports = [], []

        async def sleep(seconds, real=asyncio.sleep):
            delays.append(seconds)
            await real(0)

        def profile(key, _):
            if len(tries) == 2:
                logging.getLogger("discord.http").warning(
                    LIMITED + " %.2f seconds.", "GET", "/profile", 130.0)

        tries = self.crowd(4, profile)
        original = MyClient.__init__

        def init(client, **kwargs):
            report = kwargs["report_progress"]
            kwargs["report_progress"] = lambda *a, **k: (reports.append(k), report(*a, **k))
            original(client, **kwargs)

        with patch.object(MyClient, "__init__", init), patch("core.asyncio.sleep", sleep):
            result = self.scan(sleep=3)
        self.assertEqual([d for d in delays if d >= 1], [3, 6, 6, 6])
        self.assertIn(130.0, [r.get("wait") for r in reports])
        self.assertIsNone(reports[-1].get("wait"))
        self.assertTrue(result["clean"])
        self.assertIn("asked us to slow down once", result["message"])

    def test_pause_spans_servers_and_skips_known_members(self):
        # Alex is in both servers but is asked about once, so three people need three requests.
        pauses = []

        async def sleep(seconds, real=asyncio.sleep):
            if seconds == 300:
                pauses.append(seconds)
            await real(0)

        with patch("account_collection.PERIOD_MAX_MEMBERS", 2), patch("core.asyncio.sleep", sleep):
            self.connect()
            self.wait(self.api.scan_account(self.options()))
        self.assertEqual(len(pauses), 1)

    def test_ended_session_is_named_even_at_the_start(self):
        # Discord closes the connection with a code instead of answering 401 here.
        async def start(client, token):
            # Its arguments differ between library versions.
            error = discord.ConnectionClosed.__new__(discord.ConnectionClosed)
            error.code = code
            raise error

        for code, message in ((4004, "ended your session"), (4010, "closed with code 4010")):
            with self.subTest(code), patch.object(discord.Client, "start", start):
                result = self.scan()
                self.assertEqual(result["state"], "error")
                self.assertIn(message, result["message"])

    def test_command_line_keeps_partial_results_apart(self):
        tries = self.crowd(9, lambda *_: refusal(401) if len(tries) > 2 else None)

        def run(client, token):
            asyncio.run(client.start(token))

        with tempfile.TemporaryDirectory() as folder, patch.object(discord.Client, "run", run):
            (Path(folder) / "server_info.json").write_text("complete results")
            settings = dict(sleep_time=0.001, output_verbosity=2, print_info=False, write_to_json=True,
                            output_path=folder, include_servers=["10"], include_channels=[],
                            max_members=99, period_max_members=100, pause_duration=0)
            with self.assertRaisesRegex(SystemExit, "ended your session"):
                run_client(token="fake-account", **settings)
            self.assertEqual((Path(folder) / "server_info.json").read_text(), "complete results")
            self.assertEqual(len(json.loads((Path(folder) / "partial/server_info.json").read_text())["Games"]), 2)
