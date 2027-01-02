"""Connects to Discord with the user's own account, lists its servers and scans them."""
import asyncio
import json

from pace import BATCH, DELAY, PAUSE, Pace
from results import SERVER_INFO, save_results


class ChromeMissing(ValueError):
    """Chrome can't open, but a temporary copy could be downloaded."""


class TokenNeeded(ValueError):
    """Only a pasted token can help."""


class TokenRefused(TokenNeeded):
    """Discord didn't accept a token."""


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


def scan_account(token, options, folder, progress, check_cancel):
    """Save the scan to folder. Return it as (JSON, pictures, message, clean)."""
    servers = options.get("servers")
    if not servers or not all(isinstance(key, str) and key.isdecimal() for key in servers):
        raise ValueError("Choose at least one server.")
    limit = options.get("maxMembers")
    if limit is not None and (type(limit) is not int or limit < 1):
        raise ValueError("Enter a member limit of 1 or more.")

    import aiohttp
    import discord

    from core import MyClient, why_lost

    def make_client():
        return MyClient(servers, limit, Pace(DELAY, BATCH, PAUSE), progress)

    async def scan(client):
        try:
            await client.start(token)
        except (discord.GatewayNotFound, discord.ConnectionClosed, aiohttp.ClientError) as error:
            if not any(client.server_info.values()):
                raise
            client.stopped = why_lost(error)
        if client.scan_error:
            raise client.scan_error
        return client

    client = _run(make_client, scan, check_cancel)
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
    body = json.dumps(info, ensure_ascii=False, separators=(",", ":"))
    if client.stopped and (folder / SERVER_INFO).exists():
        message = f"{done} Your saved files are unchanged. To save this too, open List and choose Export reports."
    else:
        try:
            save_results(folder, body, client.pictures)
            message = f"{done} Saved your results in {folder.name}."
        except OSError:
            # Never lose a long scan to a full disk or read-only folder.
            problems.append(f"Could not write to {folder.name}. To save, open List and choose Export reports.")
            message = done
    notes = []
    if client.pace.limits:
        times = "once" if client.pace.limits == 1 else f"{client.pace.limits} times"
        notes.append(f"Discord asked us to slow down {times}.")
    return body, client.pictures, " ".join([message, *notes, *problems]), not (problems or client.stopped)
