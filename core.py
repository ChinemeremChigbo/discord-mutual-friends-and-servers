from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
import time
from collections import Counter
from typing import Callable, Iterable, Optional

import aiohttp
import discord

from output_paths import DEFAULT_OUTPUT_DIR, SERVER_INFO, default_output_path, normalize_output_path
from pace import LimitListener, Pace
from pictures import code, write_pictures


def resource_path(relative_path: str) -> str:
    """Get absolute path to resource, works for dev and for PyInstaller."""
    try:
        # PyInstaller creates a temp folder and stores path in _MEIPASS
        base_path = sys._MEIPASS
    except Exception:
        base_path = os.path.abspath(".")
    return os.path.join(base_path, relative_path)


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

    def __init__(
        self,
        sleep_time: float,
        output_verbosity: int,
        print_info: bool,
        write_to_json: bool,
        output_path: str,
        include_servers: Iterable[str],
        include_channels: Iterable[str],
        max_members: int,
        period_max_members: int,
        pause_duration: int,
        member_fetch_timeout: Optional[float] = None,
        report_progress: Optional[Callable[..., None]] = None,
    ) -> None:
        super().__init__()
        self.sleep_time = sleep_time
        self.output_verbosity = output_verbosity
        self.print_info = print_info
        self.write_to_json = write_to_json
        self.output_path = output_path
        self.include_servers = set(include_servers)
        self.include_channels = set(include_channels)
        self.max_members = max_members
        self.period_max_members = period_max_members
        self.pause_duration = pause_duration
        self.member_fetch_timeout = (
            member_fetch_timeout if member_fetch_timeout and member_fetch_timeout > 0 else None
        )
        self.report_progress = report_progress or (lambda *args, **kwargs: None)
        self.scan_started = False
        self.scan_error: Optional[Exception] = None
        self.server_info: dict = {}
        self.pictures: dict = {"people": {}, "servers": {}}
        self.skipped_profiles = 0
        self.incomplete_servers: list = []
        self.refused_at = float("-inf")
        # Why the scan ended early, if it did. server_info then holds everyone read until then.
        self.stopped: Optional[str] = None
        self.failures = 0
        self.pace = Pace(sleep_time, period_max_members, pause_duration)

    async def on_ready(self) -> None:
        # Discord sends READY again when a dropped session can't resume. Scan only once.
        if self.scan_started:
            return
        self.scan_started = True
        try:
            await self.scan()
        except Exception as error:
            # The library only logs event errors, which would leave the client connected forever.
            self.scan_error = error
        finally:
            await self.close()

    async def scan(self) -> None:
        logging.info("Client ready as %s", self.user)
        if self.include_servers:
            logging.info(
                "Server filter enabled (%s): %s",
                len(self.include_servers),
                sorted(self.include_servers),
            )
        if self.include_channels:
            logging.info(
                "Channel filter enabled (%s): %s",
                len(self.include_channels),
                sorted(self.include_channels),
            )
        logging.info(
            "Starting scan: sleep_time=%s, max_members=%s, period_max_members=%s, pause_duration=%s",
            self.sleep_time,
            self.max_members,
            self.period_max_members,
            self.pause_duration,
        )
        if self.member_fetch_timeout:
            logging.info(
                "Member fetch timeout enabled: %ss", self.member_fetch_timeout
            )
        else:
            logging.info("Member fetch timeout disabled (will wait indefinitely)")
        friend_ids = self.get_friend_ids(self)
        try:
            await self.get_server_info(
                self,
                friend_ids,
                self.include_servers,
                self.include_channels,
                self.max_members,
                self.member_fetch_timeout,
            )
        except ScanStopped as reason:
            self.stopped = str(reason)
        self.finish()

    def finish(self) -> None:
        """Print and save what was read."""
        server_info = self.server_info
        output_path = self.output_path
        if self.stopped:
            logging.warning("Scan stopped early. %s", self.stopped)
            # Don't replace complete results with partial ones.
            if os.path.exists(os.path.join(normalize_output_path(output_path), SERVER_INFO)):
                output_path = os.path.join(normalize_output_path(output_path), "partial")
        friends = self.get_friends(server_info)
        mutual_friends = self.get_mutual_friends(server_info, self.output_verbosity)
        mutual_servers = self.get_mutual_servers(server_info, self.output_verbosity)

        if self.print_info:
            self.print_client_info(server_info, friends, mutual_friends, mutual_servers)

        if self.write_to_json:
            self.write_data_to_json(
                server_info, friends, mutual_friends, mutual_servers, output_path
            )

    def get_friend_ids(self, client: discord.Client) -> set:
        friend_ids = set()
        for friend in self.friends:
            friend_ids.add(friend.user.id)
        return friend_ids

    def get_friends(self, server_info: dict) -> dict:
        friends = dict()
        for server in server_info:
            friends[server] = list()
            for member in server_info[server]:
                if server_info[server][member]["is_friend"]:
                    friends[server].append(member)
        return friends

    def get_mutual_friends(self, server_info: dict, output_verbosity: int) -> dict:
        mutual_friends = dict()
        for server in server_info:
            mutual_friends[server] = list()
            for member in server_info[server]:
                if server_info[server][member]["mutual_friends"]:
                    mutual_friends[server].append(
                        (
                            -len(server_info[server][member]["mutual_friends"]),
                            member,
                            server_info[server][member]["mutual_friends"],
                        )
                    )
            mutual_friends[server].sort()
            if output_verbosity == 1:
                mutual_friends[server] = [
                    member
                    for mutual_friends_count, member, mutual_friends_list in mutual_friends[
                        server
                    ]
                ]
            elif output_verbosity == 2:
                mutual_friends[server] = [
                    (member, -mutual_friends_count)
                    for mutual_friends_count, member, mutual_friends_list in mutual_friends[
                        server
                    ]
                ]
            elif output_verbosity == 3:
                mutual_friends[server] = [
                    (member, -mutual_friends_count, mutual_friends_list)
                    for mutual_friends_count, member, mutual_friends_list in mutual_friends[
                        server
                    ]
                ]
        return mutual_friends

    def get_mutual_servers(self, server_info: dict, output_verbosity: int) -> dict:
        mutual_servers = dict()
        for server in server_info:
            mutual_servers[server] = list()
            for member in server_info[server]:
                if server_info[server][member]["mutual_servers"]:
                    mutual_servers[server].append(
                        (
                            -len(server_info[server][member]["mutual_servers"]),
                            member,
                            server_info[server][member]["mutual_servers"],
                        )
                    )
            mutual_servers[server].sort()
            if output_verbosity == 1:
                mutual_servers[server] = [
                    member
                    for mutual_servers_count, member, mutual_servers_list in mutual_servers[
                        server
                    ]
                ]
            elif output_verbosity == 2:
                mutual_servers[server] = [
                    (member, -mutual_servers_count)
                    for mutual_servers_count, member, mutual_servers_list in mutual_servers[
                        server
                    ]
                ]
            elif output_verbosity == 3:
                mutual_servers[server] = [
                    (member, -mutual_servers_count, mutual_servers_list)
                    for mutual_servers_count, member, mutual_servers_list in mutual_servers[
                        server
                    ]
                ]
        return mutual_servers

    def print_client_info(self, server_info, friends, mutual_friends, mutual_servers) -> None:
        print("Server Info:")
        print(json.dumps(server_info, indent=4))
        print("\nFriends:")
        print(json.dumps(friends, indent=4))
        print("\nMutual Friends:")
        print(json.dumps(mutual_friends, indent=4))
        print("\nMutual Servers:")
        print(json.dumps(mutual_servers, indent=4))

    def write_data_to_json(
        self, server_info, friends, mutual_friends, mutual_servers, output_path
    ) -> None:
        resolved_output_path = normalize_output_path(output_path)
        os.makedirs(resolved_output_path, exist_ok=True)
        write_pictures(resolved_output_path, self.pictures)
        with open(os.path.join(resolved_output_path, SERVER_INFO), "w") as f:
            json.dump(server_info, f, indent=4)
        with open(os.path.join(resolved_output_path, "friends.json"), "w") as f:
            json.dump(friends, f, indent=4)
        with open(os.path.join(resolved_output_path, "mutual_friends.json"), "w") as f:
            json.dump(mutual_friends, f, indent=4)
        with open(os.path.join(resolved_output_path, "mutual_servers.json"), "w") as f:
            json.dump(mutual_servers, f, indent=4)

    async def on_socket_event_type(self, event: str) -> None:
        # The library ignores this reply, and would wait forever for the list it asked for.
        if event == "RATE_LIMITED":
            self.refused_at = time.monotonic()

    async def wait_for_members(self, request, server, timeout: Optional[float], report):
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
                if now - arrived > patience or (timeout and now - started > timeout):
                    raise MembersStalled(f"no new members for {now - arrived:.0f}s, {found} so far")
                report(found=found, quiet=now - arrived)
            return task.result()
        finally:
            if not task.cancel() and not task.cancelled():
                task.exception()  # Mark it as seen, or asyncio logs it as forgotten.

    async def list_members(self, server, label: str, channels, timeout: Optional[float], report) -> set:
        """Everyone Discord will list in a server. Never waits forever, unlike the library."""
        options = {"channels": channels} if channels else {}
        members = set()
        scrape = False
        # The library lists many servers while it connects. Discord refuses to send a list twice in a row.
        while not server.chunked:
            try:
                request = server.fetch_members(cache=True, force_scraping=scrape, **options)
                members = set(await self.wait_for_members(
                    request, server, timeout, lambda **details: report(retry=scrape, **details)))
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
                members |= set(await self.wait_for_members(server.chunk(), server, timeout, report) or [])
            except (MembersStalled, RuntimeError, TypeError, discord.DiscordException) as e:
                logging.info("chunk() failed for %s: %s", label, e)
            members |= set(server.members)
        return members

    async def read_profile(self, server, member, label: str, report):
        """Return (profile or None, whether a failure is worth another try), keeping to the pace."""
        pace = self.pace
        if pace.pause_due:
            logging.info("Pausing for %s seconds...", pace.pause)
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

    async def get_server_info(
        self,
        client: discord.Client,
        friend_ids: set,
        include_servers: set,
        include_channels: set,
        max_members: int,
        member_fetch_timeout: Optional[float],
    ) -> dict:
        logging.info("Fetching guild list...")
        user_servers = await client.fetch_guilds()
        servers_count = len(user_servers)
        logging.info("Found %s guilds", servers_count)
        # Filled in as we go, so nothing is lost if the scan stops early.
        server_info = self.server_info = dict()
        seen_members = dict()
        failed = []
        pace = self.pace

        def picture(kind, name, key, asset):
            # Discord sends these with the members and profiles, so this asks for nothing more.
            found = code(key, asset)
            if found:
                self.pictures[kind][name] = found

        def add(server_name, member_name):
            seen = seen_members[member_name]
            server_info[server_name][member_name] = {
                "is_friend": seen["is_friend"],
                "mutual_friends": seen["mutual_friends"],
                "mutual_servers": [name for name in seen["mutual_servers"] if name != server_name],
            }

        async def read(server, member, member_name, report):
            """Read a member into seen_members. Returns whether a failure is worth another try."""
            profile, retry = await self.read_profile(server, member, member_name, report)
            # Remember only profiles that loaded, so a failed one is retried elsewhere.
            if profile is not None:
                picture("people", member_name, member.id, member.avatar)
                for f in profile.mutual_friends or []:
                    picture("people", f"{f.name}#{f.discriminator}", f.id, f.avatar)
                seen_members[member_name] = {
                    "is_friend": member.id in friend_ids,
                    "mutual_friends": [f"{f.name}#{f.discriminator}" for f in profile.mutual_friends or []],
                    "mutual_servers": [labels.get(m.id) or m.guild.name for m in profile.mutual_guilds or []],
                }
            return retry

        include_servers = set(include_servers)
        include_channels = set(include_channels)
        specific_server_count = 0
        matched_servers = set()
        seen_servers = set()
        # Results are keyed by name, so servers sharing one need their ID to stay separate.
        name_counts = Counter(user_server.name for user_server in user_servers)
        labels = {
            user_server.id: user_server.name
            if name_counts[user_server.name] == 1
            else f"{user_server.name} ({user_server.id})"
            for user_server in user_servers
        }
        for user_server in user_servers:
            picture("servers", labels[user_server.id], user_server.id, user_server.icon)
        total_servers = (
            sum(
                1
                for user_server in user_servers
                if include_servers & {user_server.name, str(user_server.id)}
            )
            if include_servers
            else servers_count
        )

        for server_idx, user_server in enumerate(user_servers):
            server_name = labels[user_server.id]
            seen_servers.add(server_name)
            if include_servers:
                matches = include_servers & {user_server.name, str(user_server.id)}
                if not matches:
                    continue
                matched_servers |= matches
                specific_server_count += 1
            servers_done = specific_server_count - 1 if include_servers else server_idx
            server = client.get_guild(user_server.id)
            if server is None:
                logging.warning("Server %s is unavailable. Skipping.", server_name)
                continue
            self.report_progress(server_name, servers_done, total_servers, 0, asked=pace.asked, rate=pace.rate)
            logging.info(
                "Fetching members for server %s (%s/%s)",
                server_name,
                server_idx + 1,
                servers_count,
            )

            channels = [
                channel for channel in server.channels if channel.name in include_channels
            ]
            if include_channels and not channels:
                logging.warning(
                    "None of the requested channels exist in %s. Using all members.",
                    server_name,
                )
            started = time.monotonic()
            server_members = list(await self.list_members(
                server, server_name, channels, member_fetch_timeout,
                lambda **details: self.report_progress(
                    server_name, servers_done, total_servers, 0, asked=pace.asked, rate=pace.rate, **details),
            ))
            logging.info("Listed %s members for %s in %.1fs", len(server_members), server_name,
                         time.monotonic() - started)
            # Read friends first, so a member limit doesn't leave them out.
            server_members.sort(key=lambda member: member.id not in friend_ids)

            server_member_count = len(server_members)
            logging.info(
                "Server %s has %s members (processing up to %s)",
                server_name,
                server_member_count,
                max_members,
            )
            if server_member_count > max_members:
                logging.info(
                    "The server member count of %s is greater than the max member count "
                    "of %s, selecting only the first %s members",
                    server_member_count,
                    max_members,
                    max_members,
                )

            selected_server_member_count = min(server_member_count, max_members)

            server_info[server_name] = dict()

            for member_idx, member in enumerate(server_members[:selected_server_member_count]):
                logging.info(
                    "Processing %s server, progress = %s/%s servers %s/%s members",
                    server.name, servers_done + 1, total_servers, member_idx + 1,
                    selected_server_member_count,
                )

                def report(**details):
                    self.report_progress(
                        server_name, servers_done, total_servers, member_idx,
                        of=selected_server_member_count, asked=pace.asked, rate=pace.rate, **details)

                member_name = f"{member.name}#{member.discriminator}"
                if member.id == client.user.id:
                    continue
                if member_name not in seen_members:
                    if await read(server, member, member_name, report):
                        failed.append((server, server_name, member, member_name))
                        continue
                if member_name in seen_members:
                    add(server_name, member_name)
                else:
                    self.skipped_profiles += 1

        # Most failures are brief, so give each one more chance. Several in a row here are only the
        # members that failed before, so they end the second round, not the scan.
        self.failures = 0
        for index, (server, server_name, member, member_name) in enumerate(failed):
            def report(**details):
                self.report_progress(
                    server_name, total_servers - 1, total_servers, index, of=len(failed), again=True,
                    asked=pace.asked, rate=pace.rate, **details)

            if member_name not in seen_members and self.failures < self.FAILURES - 1:
                await read(server, member, member_name, report)
            if member_name in seen_members:
                add(server_name, member_name)
            else:
                self.skipped_profiles += 1

        unmatched_servers = include_servers.difference(matched_servers)
        if unmatched_servers:
            logging.warning(
                "Did not find the following servers: %s consider choosing from the following servers: %s",
                unmatched_servers,
                seen_servers,
            )
        return server_info


def run_client(*, token: str, **kwargs) -> None:
    if not token:
        raise ValueError("Discord token is required.")
    client = MyClient(**kwargs)
    try:
        client.run(token)
    except (discord.GatewayNotFound, discord.ConnectionClosed, aiohttp.ClientError) as error:
        if not any(client.server_info.values()):
            raise
        client.stopped = why_lost(error)
        client.finish()
    if client.scan_error:
        raise client.scan_error
    if client.stopped:
        raise SystemExit(f"Scan stopped early. {client.stopped}")
