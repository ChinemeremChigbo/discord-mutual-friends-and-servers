"""Build the three original per-server lists from saved records."""
import json
from pathlib import Path

from output_paths import SERVER_INFO, normalize_output_path


def valid_name(value):
    return isinstance(value, str) and bool(value.strip()) and len(value) <= 512


def summaries(info, verbosity=2):
    if not isinstance(info, dict) or not info:
        raise ValueError("Expected server_info.json with at least one server.")
    result = {"friends": {}, "mutual_friends": {}, "mutual_servers": {}}
    for server, members in info.items():
        if not valid_name(server) or not isinstance(members, dict):
            raise ValueError("Invalid server in server_info.json.")
        friends = result["friends"][server] = []
        ranked = {"mutual_friends": [], "mutual_servers": []}
        for member, row in members.items():
            if (not valid_name(member) or not isinstance(row, dict)
                    or not isinstance(row.get("is_friend"), bool)):
                raise ValueError(f"Invalid member in {server}.")
            if row["is_friend"]:
                friends.append(member)
            for field, entries in ranked.items():
                links = row.get(field)
                if not isinstance(links, list) or not all(map(valid_name, links)):
                    raise ValueError(f"Invalid {field} for {member} in {server}.")
                names = list(dict.fromkeys(links))
                if field == "mutual_servers" and server in names:
                    names.remove(server)
                if names:
                    entries.append([member, len(names), names])
        friends.sort(key=str.casefold)
        for field, entries in ranked.items():
            entries.sort(key=lambda item: (-item[1], item[0].casefold()))
            result[field][server] = [
                row[0] if verbosity == 1 else row[:verbosity] for row in entries
            ]
    return result


def run_reports(args):
    folder = Path(normalize_output_path(args.output_path))
    info = json.loads((folder / SERVER_INFO).read_text(encoding="utf-8-sig"))
    reports = summaries(info, args.output_verbosity)
    if args.include_servers:
        missing = set(args.include_servers).difference(info)
        if missing:
            raise ValueError("Unknown server names: " + ", ".join(sorted(missing)))
        for key, entries in reports.items():
            reports[key] = {s: entries[s] for s in args.include_servers}
    if args.print_info:
        for key, entries in reports.items():
            print(key.replace("_", " ").title())
            print(json.dumps(entries, indent=2, ensure_ascii=False))
    if args.write_to_json:
        for key, entries in reports.items():
            (folder / f"{key}.json").write_text(
                json.dumps(entries, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
            )
