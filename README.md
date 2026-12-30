# Discord Mutual Friends and Servers

**Mutuals** shows your friends in each Discord server, members who share friends with you, and members who share other servers with you.

[Download the desktop app](https://github.com/ChinemeremChigbo/discord-mutual-friends-and-servers/releases) · [Run from source](#run-from-source) · [Detailed guide](docs/usage.md)

## Collect in the app

1. Open **Mutuals** and choose **Collect**. Setup opens automatically on a fresh install.
2. Paste your Discord token or choose **Get token by signing in with Chrome**, then choose **Connect**. If `.env` contains `TOKEN`, leave the field empty.
3. Select the servers to scan.
4. Adjust the scan options if needed and choose **Start scan**. Your friends, mutual friends and mutual servers come directly from Discord. **Members** opens when the scan finishes.

> Discord [prohibits automated user accounts](https://support.discord.com/hc/en-us/articles/115002192352-Automated-User-Accounts-Self-Bots) and may suspend yours. Keep the default 3-second delay or raise it.

## Common commands

Run these from the project root after setup. Only connecting and scanning require Discord access.

| What you want | Command |
| --- | --- |
| Open the desktop app | `python gui.py` |
| Try the offline demo | `python gui.py --demo` |
| Open a folder containing `server_info.json` | `python gui.py -o "/path/to/results"` |
| Start in the graph | `python gui.py --graph` |
| Print detailed lists from `output/server_info.json` | `python main.py --report -v 3` |

Running `python main.py` alone scans with your account from the command line, using `TOKEN` in `.env`. See [the guide](docs/usage.md#scan-from-the-command-line) for its options.

## Run from source

Use Python 3.12 and Node.js 24. Start in a fresh terminal in the project root. Create the environment only once. Recreating it with a different Python installation can break pip.

**macOS**

```sh
test -d build/desktop-venv || python3.12 -m venv build/desktop-venv
source build/desktop-venv/bin/activate
```

**Windows PowerShell**

```powershell
if (-not (Test-Path .venv-desktop)) { py -3.12 -m venv .venv-desktop }
.\.venv-desktop\Scripts\Activate.ps1
```

**First-time setup on either platform** (may download dependencies)

```sh
python -m pip install -r requirements.txt
npm ci
npm run build
python gui.py
```

On later launches, activate the environment and run `python gui.py`. Rebuild with `npm run build` after frontend changes.

[Graph and data guide](docs/usage.md#try-the-graph) · [Tests](docs/usage.md#tests) · [Build installers](docs/releases.md)
