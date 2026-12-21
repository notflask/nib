# Windows release: builds the signed installer, the portable exe and the updater feed (latest.json) into .\release\.
# Needs the updater private key: $env:TAURI_SIGNING_PRIVATE_KEY_PATH (default ~\.tauri\nib-updater.key).
# Optional Google client for sync: $env:NIB_GOOGLE_CLIENT_ID / $env:NIB_GOOGLE_CLIENT_SECRET (baked into the build).
# A Mac package cannot be built on Windows. To include it, copy Nib_<ver>_aarch64.dmg, .app.tar.gz and .app.tar.gz.sig
# from a Mac build (scripts/release.sh) into .\release\ and run this with -KeepRelease.
# Then:  gh release create vX.Y.Z (Get-ChildItem release).FullName --title "Nib X.Y.Z"
param([switch]$KeepRelease)
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

$key = if ($env:TAURI_SIGNING_PRIVATE_KEY_PATH) { $env:TAURI_SIGNING_PRIVATE_KEY_PATH } else { Join-Path $HOME ".tauri\nib-updater.key" }
if (-not (Test-Path $key)) { throw "missing signing key $key" }
$env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content $key -Raw).Trim()
if (-not $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD) { $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "" }

$ver = (Get-Content src-tauri\tauri.conf.json -Raw | ConvertFrom-Json).version
$repo = if ($env:NIB_REPO) { $env:NIB_REPO } else { "notflask/nib" }
$out = "release"
if (-not $KeepRelease -and (Test-Path $out)) { Remove-Item $out -Recurse -Force }
New-Item -ItemType Directory -Force $out | Out-Null

npx tauri build --bundles nsis
if ($LASTEXITCODE -ne 0) { throw "tauri build failed" }
$win = "src-tauri\target\release"
Copy-Item "$win\bundle\nsis\Nib_${ver}_x64-setup.exe", "$win\bundle\nsis\Nib_${ver}_x64-setup.exe.sig" $out
Copy-Item "$win\notes.exe" "$out\Nib-portable.exe"

node scripts/release-feed.mjs $ver $repo
if ($LASTEXITCODE -ne 0) { throw "could not write latest.json" }
Get-ChildItem $out
