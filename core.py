"""Reads the members of Discord servers, and what you share with each of them."""
from __future__ import annotations

import asyncio
import logging
import time
from collections import Counter
from typing import Callable, Iterable, Optional

import discord

from pace import LimitListener, Pace
from results import code


class MembersStalled(Exception):
    """Discord stopped sending the members of a server."""


# Why a scan ended early when the connection closed for good.
LOST = "Lost the connection to Discord."
ENDED = ("Discord ended your session. Check your email and Discord for a security notice, "
         "then get a new token from your browser.")


def why_lost(error) -> str:
    # Discord closes the connection with 4004 when the session is no longer valid.
    return ENDED if getattr(error, "code", None) == 4004 else LOST


class ScanStopped(Exception):
    """Discord gave a sign that going on could harm the account."""


class MyClient(discord.Client):
    # Stop waiting for a member list once nobody new has arrived for this many seconds.
    STALL = 60
    # The same, once Discord has said that we ask for member lists too often.
    REFUSED = 5
    TICK = 1
    # Stop the scan after this many failed profiles in a row.
    FAILURES = 5

    def __init__(self, servers: Iterable[str], max_members: Optional[int], pace: Pace,
                 report_progress: Callable[..., None]) -> None:
        super().__init__()
        self.servers = set(servers)
        self.max_members = max_members
        self.pace = pace
        self.report_progress = report_progress
        self.scan_started = False
        self.scan_error: Optional[Exception] = None
        # Filled in as we go, so nothing is lost if the scan stops early.
        self.server_info: dict = {}
        self.pictures: dict = {"people": {}, "servers": {}}
        self.skipped_profiles = 0
        self.incomplete_servers: list = []
        self.refused_at = float("-inf")
        # Why the scan ended early, if it did. server_info then holds everyone read until then.
        self.stopped: Optional[str] = None
        self.failures = 0

    async def on_ready(self) -> None:
        # Discord sends READY again when a dropped session can't resume. Scan only once.
        if self.scan_started:
            return
        self.scan_started = True
        try:
            await self.scan()
        except ScanStopped as reason:
            self.stopped = str(reason)
        except Exception as error:
            # The library only logs event errors, which would leave the client connected forever.
            self.scan_error = error
        finally:
            await self.close()

    async def on_socket_event_type(self, event: str) -> None:
        # The library ignores this reply, and would wait forever for the list it asked for.
        if event == "RATE_LIMITED":
            self.refused_at = time.monotonic()

    async def wait_for_members(self, request, server, report):
        """Wait for a member list for as long as new members keep arriving."""
        started = arrived = time.monotonic()
        found = 0
        # The library itself may wait this long for one answer about a huge server.
        patience = max(self.STALL, (server.member_count or 0) / 5000)
        task = asyncio.ensure_future(request)
        try:
            found = len(server.members)
            while not (await asyncio.wait({task}, timeout=self.TICK))[0]:
                now = time.monotonic()
                if len(server.members) > found:
                    found, arrived = len(server.members), now
                if self.refused_at >= started:
                    patience = min(patience, self.REFUSED)
                if now - arrived > patience:
                    raise MembersStalled(f"no new members for {now - arrived:.0f}s, {found} so far")
                report(found=found, quiet=now - arrived)
            return task.result()
        finally:
            if not task.cancel() and not task.cancelled():
                task.exception()  # Mark it as seen, or asyncio logs it as forgotten.

    async def list_members(self, server, label: str, report) -> set:
        """Everyone Discord will list in a server. Never waits forever, unlike the library."""
        members = set()
        scrape = False
        # The library lists many servers while it connects. Discord refuses to send a list twice in a row.
        while not server.chunked:
            try:
                request = server.fetch_members(cache=True, force_scraping=scrape)
                members = set(await self.wait_for_members(
                    request, server, lambda **details: report(retry=scrape, **details)))
                break
            except MembersStalled as e:
                logging.warning("Discord stopped sending members of %s: %s", label, e)
                if scrape:
                    self.incomplete_servers.append(label)
                    break
                # Discord can ignore a request for the whole list, so read it like the member sidebar.
                scrape = True
            except discord.HTTPException as e:
                if e.status != 429:
                    logging.error("Failed to fetch members: %s", e)
                    break
                retry_after = int(e.response.headers.get("Retry-After", 1))
                logging.warning("Rate limited. Retrying after %s seconds.", retry_after)
                await asyncio.sleep(retry_after)
            except (RuntimeError, discord.ClientException) as e:
                logging.warning("Cannot fetch members for %s: %s", label, e)
                if isinstance(e, discord.InvalidData):
                    self.incomplete_servers.append(label)
                break
        members |= set(server.members)

        # Ask again only if people are missing. After a stall, this would join the stuck request.
        if not scrape and not server.chunked and len(members) < (server.member_count or 0) * 0.95:
            try:
                members |= set(await self.wait_for_members(server.chunk(), server, report) or [])
            except (MembersStalled, RuntimeError, TypeError, discord.DiscordException):
                pass  # Who was found already is enough.
            members |= set(server.members)
        return members

    async def read_profile(self, server, member, label: str, report):
        """Return (profile or None, whether a failure is worth another try), keeping to the pace."""
        pace = self.pace
        if pace.pause_due:
            report(pause=pace.pause)
            await asyncio.sleep(pace.pause)
        report()

        def limited(seconds):
            pace.slow_down(seconds)
            logging.warning("Asked to slow down after %s requests. Waiting %.0fs, then %.0fs between members.",
                            pace.asked, seconds, pace.delay)
            report(wait=seconds)

        profile, retry, limits = None, False, pace.limits
        started = time.monotonic()
        try:
            with LimitListener(limited):
                profile = await server.fetch_member_profile(
                    member.id, with_mutual_guilds=True, with_mutual_friends=True)
            self.failures = 0
        except (discord.NotFound, discord.InvalidData):
            logging.warning("Member %s not found or invalid. Skipping.", label)
            self.failures = 0
        except discord.CaptchaRequired as e:
            raise ScanStopped("Discord asked for a captcha. Open Discord and check your account "
                              "before you scan again.") from e
        except discord.HTTPException as e:
            if e.status == 401:
                raise ScanStopped(ENDED) from e
            if e.status == 429:
                raise ScanStopped("Discord keeps asking to slow down. Wait a while before you scan again.") from e
            logging.warning("HTTP error fetching profile for %s: %s.", label, e)
            retry = True
        except Exception as e:
            logging.error("Unexpected error fetching profile for %s: %s.", label, e)
            retry = True
        if retry:
            self.failures += 1
            if self.failures >= self.FAILURES:
                raise ScanStopped(f"Discord refused {self.failures} profiles in a row.")
        pace.answered(time.monotonic() - started)
        if pace.limits > limits:
            report()  # The wait is over.
        await asyncio.sleep(pace.delay)
        return profile, retry

    async def scan(self) -> None:
        me, pace, read, failed = self.user, self.pace, {}, []
        friends = {friend.user.id for friend in self.friends}
        servers = await self.fetch_guilds()
        # Results are keyed by name, so servers sharing one need their ID to stay separate.
        counts = Counter(server.name for server in servers)
        labels = {s.id: s.name if counts[s.name] == 1 else f"{s.name} ({s.id})" for s in servers}

        def picture(kind, name, key, asset):
            # Discord sends these with the members and profiles, so this asks for nothing more.
            found = code(key, asset)
            if found:
                self.pictures[kind][name] = found

        for server in servers:
            picture("servers", labels[server.id], server.id, server.icon)
        wanted = [server.id for server in servers if str(server.id) in self.servers]

        def reporter(label, done, members=0, **fixed):
            def report(**details):
                self.report_progress(label, done, len(wanted), members, asked=pace.asked, rate=pace.rate,
                                     **fixed, **details)
            return report

        async def ask(server, member, name, report):
            """Read a member. Returns whether a failure is worth another try."""
            profile, retry = await self.read_profile(server, member, name, report)
            # Remember only profiles that loaded, so a failed one is retried elsewhere.
            if profile is not None:
                mutuals = [(f"{f.name}#{f.discriminator}", f) for f in profile.mutual_friends or []]
                picture("people", name, member.id, member.avatar)
                for mutual, friend in mutuals:
                    picture("people", mutual, friend.id, friend.avatar)
                read[name] = {
                    "is_friend": member.id in friends,
                    "mutual_friends": [mutual for mutual, _ in mutuals],
                    "mutual_servers": [labels.get(m.id) or m.guild.name for m in profile.mutual_guilds or []],
                }
            return retry

        def add(label, name):
            if name not in read:
                self.skipped_profiles += 1
                return
            shared = [other for other in read[name]["mutual_servers"] if other != label]
            self.server_info[label][name] = {**read[name], "mutual_servers": shared}

        for done, key in enumerate(wanted):
            label, server = labels[key], self.get_guild(key)
            if server is None:
                logging.warning("Server %s is unavailable. Skipping.", label)
                continue
            report = reporter(label, done)
            report()
            # Read friends first, so a member limit doesn't leave them out.
            members = sorted(await self.list_members(server, label, report), key=lambda m: m.id not in friends)
            members = members[:self.max_members]
            self.server_info[label] = {}
            for index, member in enumerate(members):
                name = f"{member.name}#{member.discriminator}"
                if member.id == me.id:
                    continue
                if name not in read and await ask(
                        server, member, name, reporter(label, done, index, of=len(members))):
                    failed.append((server, label, member, name))
                else:
                    add(label, name)

        # Most failures are brief, so give each one more chance. Several in a row here are only the
        # members that failed before, so they end the second round, not the scan.
        self.failures = 0
        for index, (server, label, member, name) in enumerate(failed):
            if name not in read and self.failures < self.FAILURES - 1:
                await ask(server, member, name,
                          reporter(label, len(wanted) - 1, index, of=len(failed), again=True))
            add(label, name)
