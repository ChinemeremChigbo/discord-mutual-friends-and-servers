#!/bin/bash
# Run after npm run build, with the build venv on PATH.
set -euo pipefail
cd "$(dirname "$0")/.."
arch="$(uname -m)"
export PYINSTALLER_CONFIG_DIR="$PWD/build/pyi-cache"
image="dist/Mutuals-macOS-$arch.dmg"
if [[ -n "${MAC_CERTIFICATE:-}" ]]; then
  : "${MAC_CERTIFICATE_PASSWORD:?Missing certificate password}" "${RUNNER_TEMP:?CI only}"
  keychain="$RUNNER_TEMP/mutuals.keychain-db"
  password="$(openssl rand -hex 32)"
  trap 'security delete-keychain "$keychain"' EXIT
  security create-keychain -p "$password" "$keychain"
  security unlock-keychain -p "$password" "$keychain"
  printf '%s' "$MAC_CERTIFICATE" | base64 -D > "$RUNNER_TEMP/mutuals.p12"
  security import "$RUNNER_TEMP/mutuals.p12" -P "$MAC_CERTIFICATE_PASSWORD" -k "$keychain" -T /usr/bin/codesign
  security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain"
  security list-keychains -d user -s "$keychain" login.keychain-db
  MAC_SIGN_IDENTITY="$(security find-identity -v -p codesigning "$keychain" | awk '/Developer ID Application/ {print $2; exit}')"
  : "${MAC_SIGN_IDENTITY:?Developer ID Application identity not found}"
  export MAC_SIGN_IDENTITY
fi

python -m PyInstaller --noconfirm --workpath build/pyinstaller gui.spec
app=dist/Mutuals.app
codesign --verify --deep --strict "$app"
"$app/Contents/MacOS/Mutuals" --smoke-test
"$app/Contents/MacOS/Mutuals" --verify-ui

stage="$(mktemp -d "$PWD/build/dmg.XXXXXX")"
ditto "$app" "$stage/Mutuals.app"
ln -s /Applications "$stage/Applications"
hdiutil create -ov -volname Mutuals -srcfolder "$stage" -format UDZO "$image"
if [[ -n "${MAC_SIGN_IDENTITY:-}" ]]; then
  codesign --force --timestamp --sign "$MAC_SIGN_IDENTITY" "$image"
  if [[ -n "${APPLE_ID:-}" ]]; then
    xcrun notarytool submit "$image" --apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_APP_PASSWORD" --wait
    xcrun stapler staple "$image"
    xcrun stapler validate "$image"
  fi
fi
hdiutil verify "$image"
