"""Scan with the user's own account through core.MyClient, as the original app did."""
import asyncio
import math
from pathlib import Path

from output_paths import SERVER_INFO

# The original desktop app used these fixed values.
PERIOD_MAX_MEMBERS = 100
PAUSE_DURATION = 300


class ChromeMissing(ValueError):
    """Chrome can't open, but a temporary copy could be downloaded."""


class TokenNeeded(ValueError):
    """Only a pasted token can help."""


class TokenRefused(TokenNeeded):
    """Discord didn't accept a token."""


def saved_token():
    """The TOKEN entry of the project's .env file, which main.py also uses."""
    try:
        from dotenv import dotenv_values
    except ImportError:
        return ""
    return (dotenv_values(Path(__file__).with_name(".env")).get("TOKEN") or "").strip()


def _run(make_client, work, check_cancel):
    """Run one client on this thread, checking for cancellation between events."""
    import aiohttp
    import discord

    from core import ENDED, why_lost

    async def main():
        client = make_client()
        async with client:
            task = asyncio.ensure_future(work(client))
            try:
                while not (await asyncio.wait({task}, timeout=0.25))[0]:
                    check_cancel()
                return task.result()
            finally:
                task.cancel()

    try:
        return asyncio.run(main())
    except discord.LoginFailure as exc:
        raise TokenRefused("Discord rejected this token. Copy it again or sign in to Discord.") from exc
    except discord.HTTPException as exc:
        if exc.status == 401:
            # A bad token fails at login instead, so Discord accepted this one first.
            raise TokenRefused(ENDED) from exc
        reason = f" ({exc.text})" if exc.text else ""
        raise ValueError(f"Discord refused the request with HTTP {exc.status}{reason}.") from exc
    except (discord.GatewayNotFound, discord.ConnectionClosed, aiohttp.ClientError) as exc:
        reason = why_lost(exc)
        if reason == ENDED:
            raise TokenRefused(ENDED) from exc
        code = f" It closed with code {exc.code}." if isinstance(exc, discord.ConnectionClosed) else ""
        raise ValueError(f"{reason}{code} Check your network and retry.") from exc


def account_servers(token, check_cancel=lambda: None):
    import discord

    if not token.isascii() or not token.isprintable() or " " in token:
        raise ValueError("Enter only the token, without spaces or quotes.")

    async def guilds(client):
        await client.login(token)
        return await client.fetch_guilds()

    servers = [
        {"id": str(g.id), "name": g.name, "members": g.approximate_member_count}
        for g in _run(discord.Client, guilds, check_cancel)
    ]
    if not servers:
        raise ValueError("This account hasn't joined any servers.")
    return servers


def _number(value, message, minimum=0, exclusive=False):
    valid = isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)
    if not valid or value < minimum or (exclusive and value == minimum):
        raise ValueError(message)
    return value


def scan_account(token, options, folder, progress, check_cancel):
    """Return the scan as (server_info, pictures, message, clean), saving it to folder if given."""
    servers = options.get("servers")
    if not servers or not all(isinstance(key, str) and key.isdecimal() for key in servers):
        raise ValueError("Choose at least one server.")
    sleep_time = _number(options.get("sleep"), "Enter a delay above 0 seconds.", exclusive=True)
    timeout = _number(options.get("timeout"), "Enter a timeout of 0 seconds or more.")
    limit = options.get("maxMembers")
    if limit is not None:
        limit = int(_number(limit, "Enter a member limit of 1 or more.", minimum=1))
    channels = options.get("channels")
    if not isinstance(channels, list) or not all(isinstance(c, str) for c in channels):
        raise ValueError("Enter channel names separated by commas.")

    import aiohttp
    import discord

    from core import MyClient, why_lost

    client = None

    def make_client():
        nonlocal client
        client = MyClient(
            sleep_time=sleep_time,
            output_verbosity=2,
            print_info=False,
            write_to_json=False,
            output_path="",
            include_servers=servers,
            include_channels=channels,
            max_members=limit or 2**63,
            period_max_members=PERIOD_MAX_MEMBERS,
            pause_duration=PAUSE_DURATION,
            member_fetch_timeout=timeout,
            report_progress=progress,
        )
        return client

    async def scan(client):
        try:
            await client.start(token)
        except (discord.GatewayNotFound, discord.ConnectionClosed, aiohttp.ClientError) as error:
            if not any(client.server_info.values()):
                raise
            client.stopped = why_lost(error)
        if client.scan_error:
            raise client.scan_error

    _run(make_client, scan, check_cancel)
    check_cancel()
    info = client.server_info
    read = len(set().union(*info.values()))
    if client.stopped and not read:
        raise ValueError(f"{client.stopped} Your saved files are unchanged.")
    if not read:
        raise ValueError("Discord returned no member profiles. Your saved files are unchanged.")

    problems = []
    if client.skipped_profiles:
        noun = "profile" if client.skipped_profiles == 1 else "profiles"
        problems.append(f"{client.skipped_profiles} {noun} could not be read.")
    if client.incomplete_servers:
        names = client.incomplete_servers
        where = names[0] if len(names) == 1 else f"{len(names)} servers"
        problems.append(f"Discord didn't send the full member list for {where}.")
    empty = len(servers) - sum(map(bool, info.values()))
    if empty and not client.stopped:
        problems.append(f"{empty} of {len(servers)} servers returned no members.")
    done = "Scan complete."
    if client.stopped:
        kept = "1 member" if read == 1 else f"{read:,} members"
        done = f"Scan stopped early. {client.stopped} Kept the {kept} read so far."
    message = f"{done} Use Export reports to save."
    if client.stopped and folder is not None and (folder / SERVER_INFO).exists():
        message += " Your saved files are unchanged."
    elif folder is not None:
        try:
            client.write_data_to_json(
                info, client.get_friends(info), client.get_mutual_friends(info, 2),
                client.get_mutual_servers(info, 2), str(folder),
            )
            message = f"{done} Saved your results in {folder.name}."
        except OSError:
            # Never lose a long scan to a full disk or read-only folder.
            problems.append(f"Could not write to {folder.name}. Use Export reports to save.")
            message = done
    notes = []
    if client.pace.limits:
        times = "once" if client.pace.limits == 1 else f"{client.pace.limits} times"
        notes.append(f"Discord asked us to slow down {times}.")
    return info, client.pictures, " ".join([message, *notes, *problems]), not (problems or client.stopped)
