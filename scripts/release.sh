#!/usr/bin/env bash
# Builds signed macOS + Windows packages and the updater feed (latest.json) into ./release/.
# Needs the updater private key: TAURI_SIGNING_PRIVATE_KEY_PATH (default ~/.tauri/nib-updater.key).
# Optional Google client for sync:  NIB_GOOGLE_CLIENT_ID / NIB_GOOGLE_CLIENT_SECRET (baked into the build).
# Then:  gh release create vX.Y.Z release/* --title "Nib X.Y.Z"
set -euo pipefail
cd "$(dirname "$0")/.."
KEY="${TAURI_SIGNING_PRIVATE_KEY_PATH:-$HOME/.tauri/nib-updater.key}"
[ -f "$KEY" ] || { echo "missing signing key $KEY" >&2; exit 1; }
export TAURI_SIGNING_PRIVATE_KEY="$(cat "$KEY")" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}"
VER=$(node -p "require('./src-tauri/tauri.conf.json').version")
REPO="${NIB_REPO:-notflask/nib}"
OUT=release; rm -rf "$OUT"; mkdir -p "$OUT"

npx tauri build
MAC=src-tauri/target/release/bundle
cp "$MAC/dmg/Nib_${VER}_aarch64.dmg" "$OUT/"
cp "$MAC/macos/Nib.app.tar.gz" "$OUT/Nib_${VER}_aarch64.app.tar.gz"
cp "$MAC/macos/Nib.app.tar.gz.sig" "$OUT/Nib_${VER}_aarch64.app.tar.gz.sig"

npx tauri build --runner cargo-xwin --target x86_64-pc-windows-msvc
WIN=src-tauri/target/x86_64-pc-windows-msvc/release
cp "$WIN/bundle/nsis/Nib_${VER}_x64-setup.exe" "$WIN/bundle/nsis/Nib_${VER}_x64-setup.exe.sig" "$OUT/"
cp "$WIN/notes.exe" "$OUT/Nib-portable.exe"

node -e '
const fs=require("fs"),[ver,repo]=process.argv.slice(1);
const sig=f=>fs.readFileSync("release/"+f,"utf8").trim();
const url=f=>`https://github.com/${repo}/releases/download/v${ver}/${f}`;
const mac=`Nib_${ver}_aarch64.app.tar.gz`, win=`Nib_${ver}_x64-setup.exe`;
fs.writeFileSync("release/latest.json",JSON.stringify({version:ver,notes:process.env.NOTES||`Nib ${ver}`,pub_date:new Date().toISOString(),
 platforms:{"darwin-aarch64":{signature:sig(mac+".sig"),url:url(mac)},"windows-x86_64":{signature:sig(win+".sig"),url:url(win)}}},null,2));
' "$VER" "$REPO"
ls -la "$OUT"
