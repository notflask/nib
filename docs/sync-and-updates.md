# Account, Google Drive sync and updates

## Google Drive sync

Settings → **Account & Sync**. Sign in with Google (OAuth 2.0 for installed apps, PKCE, loopback redirect on
`127.0.0.1`). The app requests the `drive.file` scope: it can only see files it created itself, in the folder
`Nib/<vault folder name>` on your Drive. Sync then runs automatically every 15 s – 15 min (default 1 min), or on
demand with **Sync now**.

* Only `*.md` notes and `.attachments/*` images are synced. Hidden folders (`.trash`, `.history`, …) stay local.
* Three-way comparison against the state of the last successful sync (stored per vault in the config folder):
  local edit → upload, Drive edit → download.
* Edited on both sides → the local file stays, the Drive version is saved next to it as
  `Name (Drive conflict YYYY-MM-DD HHMM).md`, and both end up on Drive.
* A deletion on one side moves the file to the vault's `.trash/sync-<time>/` or to Drive's trash. A file that was
  edited on the other side is never deleted. A pass that would delete more than a third of the synced files
  (and more than 10) skips the deletions and shows a warning.
* A second device uses the same vault folder name; files that exist on both sides with equal content are linked,
  different content becomes a conflict copy.
* Tokens are stored in the private config file `sync.json` (mode 0600). **Sign out** revokes the token at Google.

### Google client (once per build or user)

Google requires every app to have its own OAuth client. Create one in the Google Cloud console:
1. APIs & Services → enable **Google Drive API**.
2. OAuth consent screen: user type External; add yourself as test user (or publish the app: in *Testing* mode
   Google expires refresh tokens after 7 days).
3. Credentials → Create credentials → OAuth client ID → **Desktop app**.
4. Either paste the client ID (and secret) into Settings → Account & Sync, or bake them into the build:
   `NIB_GOOGLE_CLIENT_ID=… NIB_GOOGLE_CLIENT_SECRET=… scripts/release.sh`.

### Tests

`cargo test sync::` runs the engine against an in-memory Drive. The real HTTP client can be exercised against a
local mock: `python3 scripts/drive-mock.py 18765` and, in another shell,
`NIB_DRIVE_MOCK=http://127.0.0.1:18765 cargo test drive_client_against_mock -- --ignored` (debug builds only).

## Updates

The app checks the release feed 12 s after start and on demand (Settings → About → **Check for updates**). It
downloads the signed installer, verifies the minisign signature against the public key in `tauri.conf.json`,
installs, and restarts. Feed: `https://github.com/notflask/nib/releases/latest/download/latest.json`
(must be publicly downloadable).

Shipping a new version:
1. Bump `version` in `src-tauri/tauri.conf.json` (and `package.json`).
2. `scripts/release.sh` → `release/` with dmg, `.app.tar.gz(.sig)`, NSIS setup `.exe(.sig)`, portable exe, `latest.json`.
   On Windows: `powershell -ExecutionPolicy Bypass -File scripts\release.ps1` builds the setup `.exe(.sig)`, portable exe
   and a `latest.json` for Windows only (Macs then find no update); copy a Mac build's files into `release\` and add
   `-KeepRelease` to include them.
3. `gh release create vX.Y.Z release/* --title "Nib X.Y.Z"` (PowerShell: `gh release create vX.Y.Z (Get-ChildItem release).FullName --title "Nib X.Y.Z"`).

The private signing key is `~/.tauri/nib-updater.key` (not in the repo). Lose it and installed apps can no longer
update; they would need a manual reinstall.

## Shared settings

While Drive sync is on, app settings travel with the vault: appearance, fonts, editor options, language, custom
themes, hotkeys, notebook icons, built-in extension switches and their settings (Kanban, Mermaid, Math, Drawing, Presentations) and the **values** of plugin settings. They are mirrored
into `.nib/config.json` inside the vault, which the sync engine uploads like a note (last writer wins, no conflict
copy). A new device adopts the shared settings on its first sync. Plugin code, plugin permissions, window state and
the Google sign-in are never synced.
