# Discord Mutual Friends and Servers

**Mutuals** shows your friends in each Discord server, members who share friends with you, and members who share other servers with you.

[Download the desktop app](https://github.com/ChinemeremChigbo/discord-mutual-friends-and-servers/releases) · [Run from source](#run-from-source) · [Detailed guide](docs/usage.md)

![Friends, mutual friends and mutual servers in one server](docs/members.png)

![Map of servers and the members they share](docs/explorer.png)

The screenshots use made-up people.

## Scan in the app

1. Open **Mutuals**. Setup opens if you have no results yet. If you already have some, choose **Scan again**.
2. Choose **Sign in with Chrome** and sign in to Discord with your password or the QR code. Without Chrome, download a temporary copy when the app offers it, or choose **Use a token instead** and [find your token](#find-your-token) in any browser.
3. Select the servers to scan. Each shows its approximate size, and Mutuals suggests a limit if the scan would take over an hour.
4. Adjust the scan options if needed and choose **Start scan**. Your friends, mutual friends and mutual servers come directly from Discord. **Members** opens when the scan finishes, and again each time you open the app.

> Discord [prohibits automated user accounts](https://support.discord.com/hc/en-us/articles/115002192352-Automated-User-Accounts-Self-Bots) and may suspend yours. Keep the default 3-second delay or raise it.

## Find your token

**Sign in with Chrome** does this for you. Otherwise, paste the token into the app, or put it in `.env` to scan from the command line.

1. Open [discord.com/app](https://discord.com/app) in a browser on a computer and sign in.
2. Press ⌘ ⌥ I on a Mac or Ctrl Shift I on Windows, then choose **Console**.
3. Paste this code and press Enter. Your browser may ask you to type `allow pasting` first.

   ```js
   (() => {
     const modules = [];
     webpackChunkdiscord_app.push([[Symbol()], {}, (e) => {
       for (const id in e.c) modules.push(e.c[id]);
     }]);
     for (const module of modules) {
       try {
         for (const item of Object.values(module.exports)) {
           try {
             const token = item.getToken();
             if (typeof token === "string" && /^(mfa\.|[\w-]+\.[\w-]+\.)[\w-]{20,}$/.test(token)) return token;
           } catch {}
         }
       } catch {}
     }
     return "No token found. Sign in to Discord and try again.";
   })();
   ```

4. Copy the result without the quotes.

If you’d rather not run code, or it stops working after a Discord update, [copy the token from the Network panel](docs/usage.md#find-your-token) instead.

> Anyone with your token can use your account, so never share it. Changing your Discord password cancels it.

## Common commands

Run these from the project root after setup. Only connecting and scanning require Discord access.

| What you want | Command |
| --- | --- |
| Open the desktop app | `python gui.py` |
| Open a folder containing `server_info.json` | `python gui.py -o "/path/to/results"` |
| Start in the graph | `python gui.py --graph` |
| Print detailed lists from `output/server_info.json` | `python main.py --report -v 3` |

Running `python main.py` alone scans with your account from the command line, using `TOKEN` in `.env`. To create that file, copy `.env.sample` to `.env` and paste [your token](#find-your-token) between the quotes. See [the guide](docs/usage.md#scan-from-the-command-line) for its options.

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

[Graph and data guide](docs/usage.md#explore-the-graph) · [Tests](docs/usage.md#tests) · [Build installers](docs/releases.md)
