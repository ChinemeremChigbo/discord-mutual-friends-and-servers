# Mutuals reference

[Quick start](../README.md) · [Build and release guide](releases.md)

## Install

[GitHub Releases](https://github.com/ChinemeremChigbo/discord-mutual-friends-and-servers/releases)

Choose the installer for your computer under **Assets** on a published release. If no release is listed yet, [build from source](../README.md#run-from-source) or use the installers from a successful [Desktop workflow](https://github.com/ChinemeremChigbo/discord-mutual-friends-and-servers/actions/workflows/desktop.yml) run.

| Computer | File | Installation |
| --- | --- | --- |
| Mac with Apple silicon | `Mutuals-macOS-arm64.dmg` | Open the disk image and drag Mutuals into Applications. |
| Mac with Intel | `Mutuals-macOS-x86_64.dmg` | Open the disk image and drag Mutuals into Applications. |
| Windows x64 | `Mutuals-Windows-x64-Setup.exe` | Run setup and open Mutuals from Start. |

On Mac, **About This Mac** identifies the chip or processor. The Windows installer retrieves Microsoft WebView2 if it is missing. That step requires an internet connection. Test builds without publisher signing may trigger operating system warnings.

## Scan in the desktop app

Open **Mutuals** or [run it from source](../README.md#run-from-source). Without any results, the app opens setup and stays there until you scan or choose **Open saved results**. After that it opens straight to your members, and **Scan again** in the toolbar refreshes your results or scans other servers.

1. **Connect.** Choose **Sign in with Chrome** and sign in on Discord’s own page with your password or the QR code. Chrome opens with a temporary profile, so your own tabs and accounts stay out of it, and closes when you’re done. The first time takes longer because it downloads a driver that matches your Chrome. Sign-in needs Chrome because Discord ended sessions within seconds when they started in Edge or a Mac’s built-in browser engine. If Chrome can’t open, the app offers to download a temporary copy of about 220 MB and deletes it after you sign in. To avoid that, choose **Use a token instead**, which works with any browser. **How do I find my token?** shows where it is, and so do [the steps below](#find-your-token). When run from source, leave the token empty to use `TOKEN` from the project’s `.env` file.
2. **Choose servers.** Select the servers to scan. Mutual servers cover every server you’re in, including ones you don’t scan. Sizes are Discord’s approximate member counts. If the selection could take over an hour, **Limit to 100 members per server** keeps each server to about ten minutes, pause included.
3. **Set options.** These match the original app.

   | Option | Default | Effect |
   | --- | --- | --- |
   | Seconds between members | 3 | Delay between profile requests. Lower values tend to hit rate limits, which may lead to a ban. |
   | Members per server | No limit | Stops after this many members in each server. Your friends are read first. |
   | Channels | None | Up to five channel names to read the member list from. Servers without them use the default channels. |
   | Member list timeout | 0 | The longest to wait for a member list, in seconds. 0 waits for as long as members keep arriving. |
   | Save results for next time | On | Replaces the five JSON files in the results folder, which the app opens at launch. From source this is `output`. The installed app uses its own `results` folder. |

4. **Scan.** The bar follows time and shows about how long is left, using the speed measured so far. The app pauses for five minutes after every 100 members, so 1,000 members take about an hour and a half. If Discord stops sending a server’s member list for a minute, the app tries another way to read it, then carries on with the members it has and tells you the list was incomplete.

   If Discord asks the app to slow down, it waits as long as Discord says, then doubles the delay between members, up to a minute. The delay eases back after 50 members without another warning, but never below the one you chose. Profiles that fail are tried once more at the end. The scan stops early, keeping everyone read so far, if Discord ends your session, asks for a captcha, keeps asking to slow down or refuses five profiles in a row. An early stop never replaces results you already saved: export them from the app, or find them in a `partial` folder if you scanned from the command line.

   Keep the app open until the scan finishes. **Cancel** discards the run. The finished scan reports any profiles or servers it couldn’t read.

Without kick, ban or role permissions in a server, Discord may leave offline members out of the list. The app remembers your sign-in until you quit, so **Scan again** goes straight to choosing servers. The token stays in memory, is sent only to Discord and is never saved in reports or snapshots. **Use another account** on the server step makes the app forget it sooner, without signing you out of Discord.

`pictures.json` holds the Discord IDs and picture codes of people and servers that have a picture, not the pictures themselves. The app loads those from Discord’s image server when it shows them, so Discord can see your internet address then, as it does when you use Discord. Without a connection you see initials instead.

If the app says that Discord ended your session, check your email and Discord for a security notice, then get a new token from your browser. Repeated attempts may get your account suspended.

The graph opens when the scan finishes. In **List**, choose **Export reports** to create a new subfolder containing all five JSON files, or save a snapshot from the network menu.

![Scan progress for the second of two servers](collecting.png)

## Find your token

Signing in from the app is easier. To copy the token yourself, use a browser on a computer. These steps don’t run any code. The README has [a quicker way](../README.md#find-your-token) that does.

1. Open [discord.com/app](https://discord.com/app) and sign in.
2. Press ⌘ ⌥ I on a Mac or Ctrl Shift I on Windows, then choose **Network**. In Safari, first turn on the features for web developers under **Settings**, **Advanced**.
3. Type `api` in the filter, then click any channel in Discord.
4. Select a request. Under **Request headers**, copy the value of **Authorization**. If it isn’t there, try another request.

![Chrome’s Network panel with the Authorization header marked. The token is made up.](../graph_ui/token.png)

Anyone with this token can use your account, so never share it. Changing your Discord password cancels it.

## See your lists offline

![Friends, mutual friends and mutual servers for Game Night](members.png)

With Python 3.12, run `python main.py --report` to print the three lists from `output/server_info.json`. This command needs no installed packages or credentials. To select a different folder, show one server and include the names of shared friends and servers, run

```sh
python main.py --report -o "/path/to/output" -i "Game Night" -v 3
```

Use `-v 1` for names, `-v 2` for counts (the default) or `-v 3` for counts and details. Add `-j True` to replace the three summary files in that folder. The source file stays unchanged. Use `-p False` to suppress printing.

After [building the desktop app](../README.md#run-from-source), run `python gui.py` and choose a server in **Members**. Filter by member name or select someone to open their graph. Press Escape to return. To try fictional data, run `python gui.py examples/relationships.json`. In Games, Sam is your friend and Alex shares both Sam and the Music server with you.

## Scan from the command line

Run `python main.py` to scan with your account. Put [your token](../README.md#find-your-token) in `.env` as `TOKEN`, or add `--get_token` to sign in with Chrome. It writes `server_info.json`, `friends.json`, `mutual_friends.json`, `mutual_servers.json` and `pictures.json` to `output`. To limit the scan to named servers and choose a folder, run

```sh
python main.py -i "Games" "Music" -o "/path/to/output" -v 3
```

Run `python main.py --help` to see every option.

## Open saved results

Run `python gui.py` for the member lists or `python graph_view.py` for the graph. Both read `output/server_info.json` beside the project files. If the file is absent, both open setup.

| To open | Command |
| --- | --- |
| Existing results from the original CLI | `python main.py --view` |
| Results in another folder | `python main.py --view -o "/path/to/output"` or `python gui.py -o "/path/to/output"` |

In the desktop app, open the **network menu** beside the logo. Under **Discord output**, select **Choose folder** and pick the directory containing `server_info.json`. Use **Open latest** after the file changes. The folder selection lasts until you quit. Results you open from setup are copied to the results folder, so the app starts with them next time. Save a snapshot before switching if you want to keep your current layout.

In the browser preview, use **Import** to select `server_info.json` directly. Scanning and JSON report export are desktop features. Opening saved files or snapshots does not contact Discord.

## Explore the graph

1. Choose **Explore** and select the number between two servers. The sidebar lists the people who belong to both.
2. Select someone to see their servers and friends. Choose **Compare**, select a second person and switch between **All links** and **Friends only**.
3. Open **Discover** to rank overlaps by member count or by the share of unique members in both servers. Open **Universe** for a full graph coloured by detected community.

| Action | Control |
| --- | --- |
| Find a person or server by name or ID | ⌘ K on Mac or Ctrl K on Windows |
| Move around | Drag the background and scroll to zoom |
| Pin a server | Drag it on the server map |
| Focus on a server | Double-click it or choose **Focus** |
| Go back or forward | Toolbar arrows or Alt + Left / Right |
| Go back one view | Escape |
| Reset the camera | Home or the fit button |
| Export a PNG | Download icon in the map, focus or path view |

Map previews up to 16 servers and 24 member dots per server. A person can appear around several servers. Large maps reduce detail. Focus shows up to ten neighbours, and the sidebar lists the rest. Universe uses WebGL for the full network. Its layout runs in a background worker. Detected communities describe the supplied links and may change with the data.

## Bring your own data

Choose **Import** or drop a JSON file into the app. Import only data you have permission to use. Open the [example](../examples/network.json) to see a complete file.

- Use `version` 1. Each person and server needs a stable string `id` and a `name`. IDs must be unique within their own list.
- Each entry in `memberships` is a pair of person ID and server ID. Each entry in `friendships` is a pair of person IDs. Use an empty list if no links of that type are available.
- A shared server alone never creates a friendship. Repeated memberships and reversed friendships count once. Set `viewerId` to open the member lists and exclude that person from server overlap counts. Without it, a version 1 file opens in the graph.
- Older `server_info.json` files are supported. The importer reconstructs **You** from friend and mutual information. The old format identifies accounts and servers by name, so collisions and missing records can affect results. Summary files and Discord data-package ZIPs are unsupported.
- Imports are limited to 32 MiB and two million contributions to server-pair overlap counts. Paths and counts cover only the records in the file.

Open the **network menu** beside the logo to save a named snapshot with your server positions, reopen one, review changes against the open network or delete a saved copy. New imports stay in memory until saved. Selecting a different network replaces the unsaved view. PNG exports include visible names.

Desktop snapshots are stored in a local, unencrypted SQLite database. They remain on your computer until deleted.

| System | Snapshots | Results of the installed app |
| --- | --- | --- |
| macOS | `~/Library/Application Support/Mutuals/networks.sqlite3` | `~/Library/Application Support/Mutuals/results` |
| Windows | `%LOCALAPPDATA%\Mutuals\networks.sqlite3` | `%LOCALAPPDATA%\Mutuals\results` |

The app ships the interface, fonts and graph engine together. A local loopback server serves the compiled interface to the desktop window. No remote service receives your dataset.

## Development

Run `python gui.py --demo` to open made-up data for screenshots and testing. `npm run dev` opens a Vite development server. Browser previews use browser storage for saved snapshots. Desktop builds use Python, pywebview and SQLite. The graph uses React, TypeScript, Graphology, Sigma.js, ForceAtlas2 and Louvain.

### Tests

Run these from the project root. The Chromium installation may need a download. Skip it when the matching browser is already installed.

```sh
npm test
python -m unittest discover -s tests
npm run build
npx playwright install chromium
npm run test:ui
python gui.py --verify-ui
```

Installers include the scanner and exclude local output files and `.env`. Discord [prohibits self-bots](https://support.discord.com/hc/en-us/articles/115002192352-Automated-User-Accounts-Self-Bots) and [restricts scraping and relationship profiling](https://support-dev.discord.com/hc/en-us/articles/8563934450327-Discord-Developer-Policy). Scanning with your account is subject to both. Never share your login token.
