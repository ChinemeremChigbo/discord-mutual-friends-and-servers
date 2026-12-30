from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
import time
from collections import Counter
from typing import Callable, Iterable, Optional

import discord

from output_paths import DEFAULT_OUTPUT_DIR, SERVER_INFO, default_output_path, normalize_output_path


def resource_path(relative_path: str) -> str:
    """Get absolute path to resource, works for dev and for PyInstaller."""
    try:
        # PyInstaller creates a temp folder and stores path in _MEIPASS
        base_path = sys._MEIPASS
    except Exception:
        base_path = os.path.abspath(".")
    return os.path.join(base_path, relative_path)


class MyClient(discord.Client):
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
        self.skipped_profiles = 0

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
        server_info = await self.get_server_info(
            self,
            friend_ids,
            self.sleep_time,
            self.include_servers,
            self.include_channels,
            self.max_members,
            self.period_max_members,
            self.pause_duration,
            self.member_fetch_timeout,
        )
        self.server_info = server_info
        friends = self.get_friends(server_info)
        mutual_friends = self.get_mutual_friends(server_info, self.output_verbosity)
        mutual_servers = self.get_mutual_servers(server_info, self.output_verbosity)

        if self.print_info:
            self.print_client_info(server_info, friends, mutual_friends, mutual_servers)

        if self.write_to_json:
            self.write_data_to_json(
                server_info, friends, mutual_friends, mutual_servers, self.output_path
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
        with open(os.path.join(resolved_output_path, SERVER_INFO), "w") as f:
            json.dump(server_info, f, indent=4)
        with open(os.path.join(resolved_output_path, "friends.json"), "w") as f:
            json.dump(friends, f, indent=4)
        with open(os.path.join(resolved_output_path, "mutual_friends.json"), "w") as f:
            json.dump(mutual_friends, f, indent=4)
        with open(os.path.join(resolved_output_path, "mutual_servers.json"), "w") as f:
            json.dump(mutual_servers, f, indent=4)

    async def get_server_info(
        self,
        client: discord.Client,
        friend_ids: set,
        sleep_time: float,
        include_servers: set,
        include_channels: set,
        max_members: int,
        period_max_members: int,
        pause_duration: int,
        member_fetch_timeout: Optional[float],
    ) -> dict:
        async def maybe_wait_for(coro, timeout: Optional[float], label: str):
            if not timeout:
                return await coro
            try:
                return await asyncio.wait_for(coro, timeout=timeout)
            except asyncio.TimeoutError:
                logging.warning("%s timed out after %ss", label, timeout)
                return None

        async def fetch_members_with_retry(server, channels=None):
            try:
                if channels:
                    return set(await server.fetch_members(channels=channels))
                return set(await server.fetch_members())
            except discord.HTTPException as e:
                if e.status == 429:
                    retry_after = int(e.response.headers.get("Retry-After", 1))
                    logging.warning(
                        f"Rate limited. Retrying after {retry_after} seconds."
                    )
                    await asyncio.sleep(retry_after)
                    return await fetch_members_with_retry(server, channels)
                logging.error(f"Failed to fetch members: {e}")
                return set()
            except (RuntimeError, discord.ClientException) as e:
                logging.warning(f"Cannot fetch members for {server.name}: {e}")
                return set()

        logging.info("Fetching guild list...")
        user_servers = await client.fetch_guilds()
        servers_count = len(user_servers)
        logging.info("Found %s guilds", servers_count)
        server_info = dict()
        seen_members = dict()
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
            self.report_progress(server_name, servers_done, total_servers, 0)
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
            if channels:
                logging.info(
                    "Starting fetch_members for %s with channels filter (%s)",
                    server_name,
                    len(channels),
                )
                fetch_start = time.monotonic()
                fetch_server_members = await maybe_wait_for(
                    fetch_members_with_retry(server, channels),
                    member_fetch_timeout,
                    f"fetch_members for {server_name}",
                )
            else:
                logging.info("Starting fetch_members for %s (no channel filter)", server_name)
                fetch_start = time.monotonic()
                fetch_server_members = await maybe_wait_for(
                    fetch_members_with_retry(server),
                    member_fetch_timeout,
                    f"fetch_members for {server_name}",
                )
            if fetch_server_members is None:
                fetch_server_members = set()
            logging.info(
                "fetch_members returned %s members for %s in %.1fs",
                len(fetch_server_members),
                server_name,
                time.monotonic() - fetch_start,
            )

            chunk_start = time.monotonic()
            logging.info("Starting chunk() for %s", server_name)
            try:
                chunk_result = await maybe_wait_for(
                    server.chunk(),
                    member_fetch_timeout,
                    f"chunk() for {server_name}",
                )
                chunked_server_members = set(chunk_result or [])
                logging.info(
                    "chunk() returned %s members for %s in %.1fs",
                    len(chunked_server_members),
                    server_name,
                    time.monotonic() - chunk_start,
                )
            except Exception as e:
                logging.warning(
                    "chunk() failed for %s after %.1fs: %s",
                    server_name,
                    time.monotonic() - chunk_start,
                    e,
                )
                chunked_server_members = set()
            guild_server_members = set(server.members)
            logging.info(
                "guild.members has %s members for %s", len(guild_server_members), server_name
            )
            server_members = list(
                fetch_server_members.union(guild_server_members).union(
                    chunked_server_members
                )
            )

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

            for start_idx in range(0, selected_server_member_count, period_max_members):
                end_idx = min(
                    start_idx + period_max_members, selected_server_member_count
                )
                for member_idx in range(start_idx, end_idx):
                    member = server_members[member_idx]

                    if include_servers:
                        logging.info(
                            "Processing %s server, progress = %s/%s servers %s/%s members",
                            server.name,
                            specific_server_count,
                            len(include_servers),
                            member_idx + 1,
                            selected_server_member_count,
                        )
                    else:
                        logging.info(
                            "Processing %s server, progress = %s/%s servers %s/%s members",
                            server.name,
                            server_idx + 1,
                            servers_count,
                            member_idx + 1,
                            selected_server_member_count,
                        )
                    self.report_progress(
                        server_name,
                        servers_done,
                        total_servers,
                        member_idx,
                        of=selected_server_member_count,
                    )
                    if member.id == client.user.id:
                        continue

                    member_name = f"{member.name}#{member.discriminator}"

                    if member_name in seen_members:
                        server_info[server_name][member_name] = dict()
                        server_info[server_name][member_name]["is_friend"] = (
                            seen_members[member_name]["is_friend"]
                        )
                        server_info[server_name][member_name]["mutual_friends"] = (
                            seen_members[member_name]["mutual_friends"]
                        )

                        server_info[server_name][member_name]["mutual_servers"] = [
                            name
                            for name in seen_members[member_name]["mutual_servers"]
                            if name != server_name
                        ]
                        continue

                    member_profile = None
                    try:
                        member_profile = await server.fetch_member_profile(
                            member.id,
                            with_mutual_guilds=True,
                            with_mutual_friends=True,
                        )
                    except (discord.errors.NotFound, discord.errors.InvalidData):
                        logging.warning(
                            "Member %s not found or invalid. Skipping.", member_name
                        )
                    except discord.errors.HTTPException as e:
                        logging.warning(
                            "HTTP error fetching profile for %s: %s. Skipping.",
                            member_name,
                            e,
                        )
                    except Exception as e:
                        logging.error(
                            "Unexpected error fetching profile for %s: %s.",
                            member_name,
                            e,
                        )

                    if member_profile is None:
                        self.skipped_profiles += 1
                        # Keep the delay after a rejected request too.
                        await asyncio.sleep(sleep_time)
                        continue

                    server_info[server_name][member_name] = dict()
                    # Remember only profiles that loaded, so a failed one is retried elsewhere.
                    seen_members[member_name] = dict()

                    mutual_friend_names = []
                    mutual_server_names = []
                    mutual_friends = member_profile.mutual_friends or []
                    mutual_servers = member_profile.mutual_guilds or []

                    if member.id in friend_ids:
                        server_info[server_name][member_name]["is_friend"] = True
                        seen_members[member_name]["is_friend"] = True
                    else:
                        server_info[server_name][member_name]["is_friend"] = False
                        seen_members[member_name]["is_friend"] = False

                    for friend in mutual_friends:
                        friend_name = f"{friend.name}#{friend.discriminator}"
                        mutual_friend_names.append(friend_name)

                    server_info[server_name][member_name]["mutual_friends"] = (
                        mutual_friend_names
                    )
                    seen_members[member_name]["mutual_friends"] = mutual_friend_names

                    for mutual_server in mutual_servers:
                        mutual_server_names.append(
                            labels.get(mutual_server.id) or mutual_server.guild.name
                        )

                    server_info[server_name][member_name]["mutual_servers"] = [
                        name for name in mutual_server_names if name != server_name
                    ]

                    seen_members[member_name]["mutual_servers"] = mutual_server_names

                    await asyncio.sleep(sleep_time)

                if end_idx < selected_server_member_count and pause_duration > 0:
                    logging.info("Pausing for %s seconds...", pause_duration)
                    self.report_progress(
                        server_name,
                        servers_done,
                        total_servers,
                        end_idx,
                        of=selected_server_member_count,
                        pause=pause_duration,
                    )
                    await asyncio.sleep(pause_duration)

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
    client.run(token)
    if client.scan_error:
        raise client.scan_error
