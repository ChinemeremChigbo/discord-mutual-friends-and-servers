"""Scan with the user's own account through core.MyClient, as the original app did."""
import asyncio
import math
from pathlib import Path

# The original desktop app used these fixed values.
PERIOD_MAX_MEMBERS = 100
PAUSE_DURATION = 300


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
        raise ValueError("Discord rejected this token. Copy it again or sign in with Chrome.") from exc
    except discord.HTTPException as exc:
        reason = f" ({exc.text})" if exc.text else ""
        raise ValueError(f"Discord refused the request with HTTP {exc.status}{reason}.") from exc
    except (discord.GatewayNotFound, discord.ConnectionClosed, aiohttp.ClientError) as exc:
        raise ValueError("Lost the connection to Discord. Check your network and retry.") from exc


def account_servers(token, check_cancel=lambda: None):
    import discord

    if not token.isascii() or not token.isprintable() or " " in token:
        raise ValueError("Enter only the token, without spaces or quotes.")

    async def guilds(client):
        await client.login(token)
        return await client.fetch_guilds()

    servers = [{"id": str(g.id), "name": g.name} for g in _run(discord.Client, guilds, check_cancel)]
    if not servers:
        raise ValueError("This account hasn't joined any servers.")
    return servers


def _number(value, message, minimum=0, exclusive=False):
    valid = isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)
    if not valid or value < minimum or (exclusive and value == minimum):
        raise ValueError(message)
    return value


def scan_account(token, options, folder, progress, check_cancel):
    """Return the scan as (server_info, message, clean), saving the four files to folder if given."""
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

    from core import MyClient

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
        await client.start(token)
        if client.scan_error:
            raise client.scan_error

    _run(make_client, scan, check_cancel)
    check_cancel()
    info = client.server_info
    if not any(info.values()):
        raise ValueError("Discord returned no member profiles. Your saved files are unchanged.")

    problems = []
    if client.skipped_profiles:
        noun = "profile" if client.skipped_profiles == 1 else "profiles"
        problems.append(f"{client.skipped_profiles} {noun} could not be read.")
    empty = len(servers) - sum(map(bool, info.values()))
    if empty:
        problems.append(f"{empty} of {len(servers)} servers returned no members.")
    message = "Scan complete. Use Export reports to save."
    if folder is not None:
        try:
            client.write_data_to_json(
                info, client.get_friends(info), client.get_mutual_friends(info, 2),
                client.get_mutual_servers(info, 2), str(folder),
            )
            message = f"Scan complete. Saved four JSON files in {folder.name}."
        except OSError:
            # Never lose a long scan to a full disk or read-only folder.
            problems.append(f"Could not write to {folder.name}. Use Export reports to save.")
            message = "Scan complete."
    return info, " ".join([message, *problems]), not problems
