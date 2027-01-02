"""Saved scans: server_info.json, with everyone's pictures in pictures.json beside it.

Pictures are kept only as Discord's own short codes, never as addresses, so opening someone else's
results can't make the app contact another site.
"""
import json
import re
from pathlib import Path

SERVER_INFO = "server_info.json"
PICTURES = "pictures.json"
CODE = re.compile(r"\d{15,22}/(a_)?[0-9a-f]{32}")
MAX_BYTES = 32 * 1024 * 1024


def code(key, asset):
    """Such as "1234/abcd" for the picture of the person or server with this ID, if it has one."""
    found = f"{key}/{asset.key}" if asset else ""
    return found if CODE.fullmatch(found) else None


def clean(data):
    """Keep only what could be a picture."""
    data = data if isinstance(data, dict) else {}
    return {
        kind: {
            name: value for name, value in (data.get(kind) if isinstance(data.get(kind), dict) else {}).items()
            if isinstance(value, str) and CODE.fullmatch(value)
        }
        for kind in ("people", "servers")
    }


def check_size(body):
    if not isinstance(body, str) or len(body.encode()) > MAX_BYTES:
        raise ValueError("Results exceed 32 MB. Choose fewer servers and try again.")


def save_results(folder, body, pictures):
    """Write server_info.json last, so an interrupted export can't be opened as if it were complete."""
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / PICTURES).write_text(json.dumps(clean(pictures), ensure_ascii=False), encoding="utf-8")
    (folder / SERVER_INFO).write_text(body, encoding="utf-8")


def _read(path):
    with path.open("rb") as stream:
        data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("Choose a file smaller than 32 MB.")
    return data.decode("utf-8-sig")


def read_results(path):
    """The results in this file, and the pictures beside it, if any. Results work without them."""
    try:
        body = _read(path)
    except FileNotFoundError:
        raise ValueError(f"Could not find {path.name}. Check the selected folder.") from None
    try:
        pictures = json.loads(_read(path.with_name(PICTURES)))
    except (OSError, ValueError):
        pictures = None
    return {"body": body, "pictures": clean(pictures)}
