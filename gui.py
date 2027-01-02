"""Local desktop shell. The webview serves only the compiled UI directory."""
from __future__ import annotations

import argparse
import base64
import json
import os
import sqlite3
import sys
import tempfile
import time
from contextlib import closing, contextmanager
from pathlib import Path

from account_collection import saved_token
from desktop_collection import Collection
from member_reports import summaries
from output_paths import SERVER_INFO, default_output_path, normalize_output_path
from pictures import read_pictures, write_pictures

MAX_BYTES = 32 * 1024 * 1024


def app_directory() -> Path:
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "Mutuals"
    if os.name == "nt":
        return Path(os.environ["LOCALAPPDATA"]) / "Mutuals"
    return Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local/share")) / "Mutuals"


def read_network(path: Path) -> str:
    try:
        with path.open("rb") as stream:
            data = stream.read(MAX_BYTES + 1)
    except FileNotFoundError:
        raise ValueError(f"Could not find {path.name}. Check the selected folder.") from None
    if len(data) > MAX_BYTES:
        raise ValueError("Choose a file smaller than 32 MB.")
    return data.decode("utf-8-sig")


class Desktop:
    """The bridge accepts snapshot IDs, never arbitrary filesystem paths."""

    def __init__(self, directory: Path, initial: Path | None = None,
                 output: Path | None = None, graph: bool = False, demo: bool = False):
        self._directory = directory
        self._initial = initial
        # Scans always save here, whichever folder is opened or exported to later.
        self._results = output
        self._output = output
        self._graph = graph
        self._demo = demo
        self._collection = Collection(MAX_BYTES)

    def collection_options(self):
        return {
            "savedToken": bool(saved_token()),
            "signedIn": self._collection.signed_in(),
            "output": self._results.name if self._results else None,
            "demo": self._demo,
        }

    def _results_folder(self):
        if self._results.parent == self._directory:
            # Results name other people, so keep the app's own folder private to this user.
            self._directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        return self._results

    def keep_results(self, body, pictures=None):
        """Remember results opened from setup, so the app starts with them next time."""
        if self._results is None or (self._results / SERVER_INFO).exists():
            return
        if not isinstance(body, str) or len(body.encode()) > MAX_BYTES:
            raise ValueError("Results exceed 32 MB.")
        summaries(json.loads(body))
        folder = self._results_folder()
        folder.mkdir(parents=True, exist_ok=True)
        write_pictures(folder, pictures)
        (folder / SERVER_INFO).write_text(body, encoding="utf-8")

    def connect_account(self, token, sign_in=False, download=False):
        return self._collection.connect_account(token, sign_in, download)

    def reconnect_account(self):
        return self._collection.reconnect_account()

    def forget_account(self):
        self._collection.forget_account()

    def scan_account(self, options):
        save = self._results is not None and options.get("save")
        return self._collection.scan_account(options, self._results_folder() if save else None)

    def collection_status(self, job):
        return self._collection.poll(job)

    def cancel_collection(self, job):
        self._collection.cancel(job)

    def export_reports(self, body, pictures=None):
        import webview

        if not isinstance(body, str) or len(body.encode()) > MAX_BYTES:
            raise ValueError("Reports exceed 32 MB.")
        info = json.loads(body)
        reports = summaries(info, 3)
        result = webview.windows[0].create_file_dialog(webview.FileDialog.FOLDER)
        if not result:
            return None
        parent = Path(result if isinstance(result, str) else result[0])
        folder = Path(tempfile.mkdtemp(prefix=time.strftime("Mutuals-%Y-%m-%d-"), dir=parent))
        # Publish server_info.json last so an interrupted export cannot be reopened as complete.
        for key, rows in reports.items():
            (folder / f"{key}.json").write_text(json.dumps(rows, indent=2), encoding="utf-8")
        write_pictures(folder, pictures)
        (folder / SERVER_INFO).write_text(body, encoding="utf-8")
        self._output = folder
        return folder.name

    def start_in_graph(self):
        return self._graph

    @contextmanager
    def _database(self):
        self._directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        with closing(sqlite3.connect(self._directory / "networks.sqlite3")) as db, db:
            db.execute("PRAGMA secure_delete = ON")
            db.execute(
                "CREATE TABLE IF NOT EXISTS snapshots (id INTEGER PRIMARY KEY AUTOINCREMENT,"
                " name TEXT NOT NULL, created INTEGER NOT NULL, body TEXT NOT NULL)"
            )
            yield db

    def initial_file(self):
        return read_network(self._initial) if self._initial else None

    def initial_pictures(self):
        return read_pictures(self._initial.parent) if self._initial else None

    def discord_pictures(self):
        return read_pictures(self._output) if self._output is not None else None

    def discord_folder(self, choose=False):
        if choose:
            import webview

            result = webview.windows[0].create_file_dialog(webview.FileDialog.FOLDER)
            if not result:
                return None
            self._output = Path(result if isinstance(result, str) else result[0])
        return self._output.name if self._output is not None else None

    def discord_output(self):
        if self._output is None:
            raise ValueError("Choose a Discord output folder first.")
        return read_network(self._output / SERVER_INFO)

    def list_snapshots(self):
        with self._database() as db:
            db.row_factory = sqlite3.Row
            return [dict(row) for row in db.execute(
                "SELECT id, name, created FROM snapshots ORDER BY id DESC"
            )]

    def save_snapshot(self, name, body):
        if not isinstance(name, str) or not name.strip() or len(name) > 160:
            raise ValueError("Choose a name with 1–160 characters.")
        if not isinstance(body, str) or len(body.encode()) > MAX_BYTES:
            raise ValueError("This snapshot exceeds 32 MB.")
        if not isinstance(json.loads(body), dict):
            raise ValueError("Invalid snapshot.")
        with self._database() as db:
            return db.execute(
                "INSERT INTO snapshots (name,created,body) VALUES (?,?,?)",
                (name, int(time.time() * 1000), body),
            ).lastrowid

    def load_snapshot(self, key):
        with self._database() as db:
            row = db.execute("SELECT body FROM snapshots WHERE id=?", (key,)).fetchone()
            if row is None:
                raise ValueError("This snapshot no longer exists.")
            return row[0]

    def delete_snapshot(self, key):
        with self._database() as db:
            db.execute("DELETE FROM snapshots WHERE id=?", (key,))

    def export_png(self, encoded):
        import webview

        if len(encoded) > 4 * MAX_BYTES:
            raise ValueError("Image is too large.")
        image = base64.b64decode(encoded, validate=True)
        if not image.startswith(bytes.fromhex("89504e470d0a1a0a")):
            raise ValueError("Invalid PNG.")
        result = webview.windows[0].create_file_dialog(
            webview.FileDialog.SAVE, save_filename="Mutuals.png", file_types=("PNG (*.png)",)
        )
        if not result:
            return False
        path = Path(result if isinstance(result, str) else result[0])
        if path.suffix.lower() != ".png":
            raise ValueError("Choose a filename ending in .png.")
        path.write_bytes(image)
        return True


def frontend() -> Path:
    root = Path(__file__).resolve().parent
    return root / ("ui" if getattr(sys, "frozen", False) else "build/ui") / "index.html"


def dock_icon() -> str | None:
    """Icon for runs from source on a Mac, where the Dock would show a generic one for Python."""
    path = Path(__file__).resolve().parent / "build/mutuals-dock.png"
    installed = getattr(sys, "frozen", False)
    return str(path) if sys.platform == "darwin" and not installed and path.is_file() else None


def startup_files(args: argparse.Namespace) -> tuple[Path | None, Path]:
    # Installed apps have no project folder, so they keep results beside the snapshots.
    installed = getattr(sys, "frozen", False)
    output = app_directory() / "results" if installed else Path(default_output_path())
    if args.output_path is not None:
        output = Path(normalize_output_path(args.output_path))
        return output / SERVER_INFO, output
    if args.file:
        path = args.file.expanduser()
        return path, path.parent if path.name == SERVER_INFO else output
    if not args.demo and (output / SERVER_INFO).is_file():
        return output / SERVER_INFO, output
    return None, output


def main(argv=None):
    parser = argparse.ArgumentParser(description="Show friends and mutuals by Discord server.")
    source = parser.add_mutually_exclusive_group()
    source.add_argument("file", nargs="?", type=Path, help="JSON network file")
    source.add_argument("-o", "--output_path", help="Folder containing server_info.json")
    source.add_argument("--demo", action="store_true", help="Start with the fictional network")
    parser.add_argument("--graph", action="store_true", help="Start with the connections graph")
    parser.add_argument("--smoke-test", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--verify-ui", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    import webview

    page = frontend()
    if not page.is_file():
        parser.error("Missing desktop UI. Run npm ci and npm run build first.")
    if args.smoke_test:
        if not list((page.parent / "assets").glob("*.js")):
            raise RuntimeError("Missing UI bundle")
        return
    initial, output = startup_files(args)
    api = Desktop(app_directory(), initial, output, args.graph, args.demo)
    window = webview.create_window(
        "Mutuals", str(page), js_api=api,
        width=1340, height=855, min_size=(860, 600), background_color="#1C1C1B",
        hidden=args.verify_ui,
    )
    window.events.closed += api._collection.shutdown
    verified, state = False, None

    def verify_ui():
        nonlocal verified, state
        selector = ".app:not([data-source=demo])" if initial else ".app[data-source=demo]"
        target = "dialog .collect" if not (initial or args.demo) else ".graph[data-ready=true] canvas"
        started = time.monotonic()
        try:
            # pywebview gives up after 20 seconds, but a busy computer can take longer to start.
            while not window.events.loaded.wait(1):
                if time.monotonic() - started > 90:
                    state = "never loaded"
                    return
            print(f"The page loaded after {time.monotonic() - started:.1f} seconds", flush=True)
            for _ in range(300):
                time.sleep(0.15)
                if window.evaluate_js(
                    "!!(window.pywebview?.api?.save_snapshot && window.pywebview.api.scan_account"
                    f" && document.querySelector('{selector} {target}'))"
                ):
                    verified = True
                    print(f"The app was ready after {time.monotonic() - started:.1f} seconds", flush=True)
                    return
            state = window.evaluate_js(
                "JSON.stringify({url: location.href, page: document.readyState, seen: document.visibilityState,"
                " bridge: Object.keys(window.pywebview?.api ?? {}).length,"
                " source: document.querySelector('.app')?.dataset.source ?? null,"
                " text: document.body.innerText.slice(0, 300)})"
            )
        finally:
            window.destroy()

    webview.start(verify_ui if args.verify_ui else None, icon=dock_icon(),
                  gui="edgechromium" if os.name == "nt" else None)
    if args.verify_ui and not verified:
        raise RuntimeError(f"The desktop interface or native bridge did not load. The page: {state}")


if __name__ == "__main__":
    main()
