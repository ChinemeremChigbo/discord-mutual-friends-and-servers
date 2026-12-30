# Building and releasing Mutuals

## Get installers from GitHub Actions

Open **Actions → Desktop → Run workflow** on the branch you want to test. The [workflow](../.github/workflows/desktop.yml) also runs on pull requests and pushes to main.

The test job runs the graph and SQLite tests, builds the UI once and runs the browser suite. A Windows job runs the Python tests and opens Chrome, installed and downloaded, on Discord’s sign-in page without an account. The packaging jobs use that same UI on Apple silicon, Intel Mac and Windows x64. Each job runs the packaged app in a hidden window and checks that collection setup and the native API load. Windows installs the setup executable first. macOS also verifies the bundle signature and disk image.

Download the three **installer** artifacts from the run summary. The **frontend** artifact is an intermediate build.

## Prepare a release

1. Start from a tested commit. Use a new semantic version such as `v0.1.0`.
2. Push its tag. The tag determines the installer version. Ordinary test builds use the version in `package.json`.
3. Wait for **Desktop** to finish. It creates a draft GitHub Release with both DMGs, the Windows installer and a SHA-256 checksum file. Rerunning a tag updates assets only while the release is a draft.
4. Review the notes and signing status. Test the downloads on clean machines, including a Mac with each chip type and a Windows installation without developer tools. Check setup, imports, saving and restoring, image export, and reopening after an update.
5. Publish the draft when ready. The README links to the releases page.

```sh
git tag v0.1.0
git push origin v0.1.0
```

## Signing

Without signing secrets the workflow produces test builds. macOS uses an ad hoc signature. Windows has no publisher signature. For public distribution, configure the following GitHub Actions secrets. Certificate values are base64-encoded PKCS#12 files. Keep all keys and passwords outside the repository.

| Secrets | Purpose |
| --- | --- |
| `MAC_CERTIFICATE`, `MAC_CERTIFICATE_PASSWORD` | Apple Developer ID Application certificate and private key. The Mac script imports it into a temporary runner keychain. |
| `APPLE_ID`, `APPLE_TEAM_ID`, `APPLE_APP_PASSWORD` | Apple account, team and app-specific password for notarizing and stapling the signed DMG. |
| `WINDOWS_CERTIFICATE`, `WINDOWS_CERTIFICATE_PASSWORD` | Exportable Windows signing certificate and private key for the app and installer. Hardware or managed signing services need their own integration. |

The workflow passes signing credentials only on version tags. Restrict who can create release tags. Signing does not guarantee the absence of Windows reputation prompts. See [Apple distribution](https://developer.apple.com/macos/distribution/) and [Microsoft SmartScreen](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation).

## Build on your own machine

Follow the [source setup](../README.md#run-from-source) first. Activate the Python environment in your shell. On Windows PowerShell you can use `.\.venv-desktop\Scripts\Activate.ps1`. Install packaging tools and build the UI.

```sh
python -m pip install -r requirements-build.txt
npm ci
npm run build
```

- On macOS, run `bash scripts/macos.sh`. It builds for your current architecture and creates a DMG with an Applications shortcut. Set `MAC_SIGN_IDENTITY` to an installed Developer ID identity for local signing.
- On Windows x64, install [Inno Setup](https://jrsoftware.org/isdl.php) 6 or 7 and run `.\scripts\windows.ps1`. The script downloads and checks the Microsoft signature on the WebView2 bootstrapper before bundling it.
- For a raw app bundle or application folder, run `python -m PyInstaller --noconfirm gui.spec` on the target OS.

Outputs go to `dist/`. The compiled UI, scanner and desktop dependencies are included. Local datasets, snapshots and environment files are excluded.
