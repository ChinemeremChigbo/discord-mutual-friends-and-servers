"""Profile pictures and server icons, kept beside the results as Discord's own short codes.

Only codes are kept, never addresses, so opening someone else's results can't make the app contact
another site.
"""
import json
import os
import re
from pathlib import Path

PICTURES = "pictures.json"
CODE = re.compile(r"\d{15,22}/(a_)?[0-9a-f]{32}")
MAX_BYTES = 16 * 1024 * 1024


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


def read_pictures(folder):
    """The pictures saved with some results, if any. Results work without them."""
    path = Path(folder) / PICTURES
    try:
        data = json.loads(path.read_text(encoding="utf-8")) if path.stat().st_size <= MAX_BYTES else None
    except (OSError, ValueError):
        data = None
    return clean(data)


def write_pictures(folder, data):
    with open(os.path.join(folder, PICTURES), "w", encoding="utf-8") as f:
        json.dump(clean(data), f, ensure_ascii=False, indent=4)
