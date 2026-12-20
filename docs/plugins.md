# Plugins

## What a plugin is

A plugin extends the note app with commands, sidebar sections, note actions, or background logic. Plugins live outside the app bundle in your user config directory. You can write a plugin in JavaScript (runs inside a sandboxed iframe) or as an external process in any language that speaks JSON-RPC 2.0 over stdin/stdout.

## 5-minute quick start

1. Find your plugins directory (`<app config dir>/plugins/`, next to `agents.json`).
2. Create a folder named after your plugin ID, for example `hello-world/`.
3. Add `plugin.json`:

```json
{
  "id": "hello-world",
  "name": "Hello World",
  "version": "1.0.0",
  "description": "Shows a greeting toast.",
  "author": "you",
  "apiVersion": 1,
  "main": "main.js",
  "permissions": ["ui"],
  "contributes": {
    "commands": [{ "id": "hello", "title": "Say hello", "shortcut": "Mod+Shift+H" }]
  }
}
```
4. Add `main.js`:
```js
ui.addCommand({
  id: "hello", title: "Say hello",
  async run() { await ui.toast("Hello from plugin"); }
});
```

5. Reload plugins in the app, approve the `ui` permission, and enable the plugin. Run "Say hello" from the command palette or press `Mod+Shift+H`.

## Folder layout

```text
<app config dir>/
  plugins/
    my-plugin/
      plugin.json       # Required manifest
      main.js           # JS plugin entry (or script referenced by exec)
      panel.html        # Optional HTML for sidebarSections
  plugin-data/
    my-plugin.json      # Managed per-plugin storage (max 1 MB)
  plugins-state.json    # Enabled state, granted permissions, manifest hashes
```

Plugins never live inside the app bundle. Files read by a plugin must stay inside its own directory (no `..`, absolute paths, or symlink escapes; max 2 MB per file).

## Manifest reference

Every plugin requires a `plugin.json` file (see [plugin.schema.json](plugin.schema.json)).

- `id` (required): kebab-case identifier matching the folder name (e.g. `word-count`).
- `name` (required): display name shown in the UI.
- `version` (required): semantic version string (e.g. `1.0.0`).
- `apiVersion` (required): integer API major version. Must be `1`.
- `description` (optional): short description of the plugin.
- `author` (optional): author name.
- `main` (required for JS plugins): relative path to the JS entry file. Mutually exclusive with `exec`.
- `exec` (required for process plugins): command argv array, e.g. `["python3", "server.py"]`. Runs with `cwd` set to the plugin directory. Mutually exclusive with `main`.
- `permissions` (optional): list of requested permissions.
- `network` (required if `permissions` includes `"network"`): list of allowed hostnames (e.g. `["api.example.com"]`).
- `settings` (optional): list of user-configurable setting definitions.
- `contributes` (optional): static UI declarations:
  - `commands`: array of `{ "id", "title", "shortcut?" }`.
  - `sidebarSections`: array of `{ "id", "title", "html?" }`.
  - `noteActions`: array of `{ "id", "title" }`.

## Permissions

Every API call checks that the plugin is enabled and that the user granted the required permission. Denied calls fail with `permission denied: <perm>`. Changing `plugin.json` resets approval.

- `notes.read`: list, search, and read notes.
- `notes.write`: create, append, update, move, trash, and tag notes.
- `ui`: register commands and sidebar sections, show toasts, and ask for confirmation.
- `storage`: read, write, and delete keys in the plugin's own JSON store.
- `network`: make HTTP/HTTPS requests via `net.fetch` to hosts listed in `network`.
- `process`: spawn the external command in `exec`. Must be granted explicitly by the user.

## JS API reference

JS plugins run in a sandboxed iframe and talk to the app over a `postMessage` bridge. The globals `notes`, `ui`, `storage`, `settings`, `events`, `net`, and `log` are available. All API methods are async unless noted.

### notes

Requires `notes.read` for read methods and `notes.write` for write methods.

`notes.list()` returns `[{ id, title, folder, tags, status, pinned, modified }]`.

```js
const all = await notes.list();
log("Note count:", all.length);
```

`notes.search(q)` searches notes matching query `q`.

```js
const hits = await notes.search("meeting");
log(hits.map((n) => n.title));
```

`notes.read(id)` returns `{ meta, body }`.

```js
const { meta, body } = await notes.read(noteId);
log(meta.title, body.length);
```

`notes.create({ title, folder, body, tags })` creates a note and returns `meta`.

```js
const meta = await notes.create({
  title: "Draft", folder: "", body: "# Draft\n", tags: ["wip"]
});
```

`notes.append(id, text)` appends `text` to an existing note.

```js
await notes.append(noteId, "\n- follow up\n");
```

`notes.update(id, body)` replaces the body of a note.

```js
await notes.update(noteId, "# Updated\nNew content.");
```

`notes.move(id, folder)` moves a note to `folder`.

```js
await notes.move(noteId, "archive");
```

`notes.trash(id)` moves a note to the trash.

```js
await notes.trash(noteId);
```

`notes.setTags(id, tags)` replaces a note's tags array.

```js
await notes.setTags(noteId, ["project", "active"]);
```

### ui

Requires `ui`.

`ui.addCommand({ id, title, run })` registers a command handler.

```js
ui.addCommand({
  id: "ping", title: "Ping",
  async run() { await ui.toast("pong"); }
});
```

`ui.addSidebarSection({ id, title, render })` registers a sidebar section.

```js
ui.addSidebarSection({
  id: "stats", title: "Stats",
  async render() { return "<p>Ready</p>"; }
});
```

`ui.toast(msg)` shows a brief notification message.

```js
await ui.toast("Saved successfully");
```

`ui.confirm(msg)` prompts the user and resolves to `true` or `false`.

```js
const ok = await ui.confirm("Move note to trash?");
if (ok) await notes.trash(noteId);
```

### storage

Requires `storage`. Data is stored in `<app config dir>/plugin-data/<id>.json` (max 1 MB).

`storage.get(key)` reads a JSON value for `key`.

```js
const last = await storage.get("lastRun");
```

`storage.set(key, value)` stores a JSON-serializable `value` under `key`.

```js
await storage.set("lastRun", Date.now());
```

`storage.delete(key)` removes `key` from storage.

```js
await storage.delete("lastRun");
```

### settings

No extra permission required. Values are validated against the manifest `settings` schema with defaults filled.

`settings.get()` returns `{ [key]: value }`.

```js
const cfg = await settings.get();
log("Greeting:", cfg.greeting);
```

`settings.onChange(fn)` invokes `fn` when settings change.

```js
settings.onChange((next) => {
  log("Updated settings:", next);
});
```

### events

`events.on(name, fn)` subscribes to an app event and returns an `off()` unsubscribe function.

```js
const off = events.on("note-opened", async (ev) => {
  log("Opened:", ev.id);
});
```

Supported events:

- `note-opened`: a note was opened in the editor.
- `note-saved`: a note was saved.
- `note-created`: a new note was created.
- `note-trashed`: a note was moved to trash.
- `app-ready`: the app finished starting up.

### net

Requires `network` and the target host in the manifest `network` allowlist. HTTPS only (`http` is allowed only for `localhost` / `127.0.0.1`). 15 s timeout, 5 MB response cap, no cross-host redirects.

`net.fetch(url, { method, headers, body })` returns `{ status, headers, body }`.

```js
const res = await net.fetch("https://api.example.com/data", {
  method: "GET", headers: { Accept: "application/json" }
});
log(res.status, res.body);
```

### log

`log(...args)` writes to the plugin log.

```js
log("Plugin initialized", { version: "1.0.0" });
```

## Settings schema

Declare user settings in `plugin.json` under `settings`. Each entry has:

- `key`: unique setting key.
- `type`: one of `"text"`, `"switch"`, `"select"`, or `"number"`.
- `label`: label shown in the settings UI.
- `default` (optional): default value matching `type`.
- `options` (for `"select"`): array of `[value, label]` pairs, e.g. `[["short", "Short"], ["full", "Full"]]`.

```json
"settings": [
  { "key": "showChars", "type": "switch", "label": "Show character count", "default": false }
]
```

## Process plugin protocol

Process plugins declare `exec` in `plugin.json` and request the `"process"` permission. The app spawns the process with `cwd` set to the plugin directory and communicates using newline-delimited JSON-RPC 2.0 over stdin/stdout (1 MB max line size, 30 s call timeout). Anything written to stderr goes to the plugin log. The process is killed on stop, disable, or app exit.

App -> plugin messages:

- Request `initialize`: params `{ "apiVersion": 1, "settings": { ... } }`.
- Request `command`: params `{ "id": "<commandId>", "args": { ... } }`.
- Notification `event`: app lifecycle/note events.

Plugin -> app messages:

- Notification `log`: write a log entry.
- Notification `toast`: show a UI toast.
- Request `notes.*`: same method names and permission checks as the JS API.
- Request `storage.*`: same method names and permission checks as the JS API.

Example exchange (one JSON object per line):

```json
// App -> Plugin (stdin)
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"apiVersion":1,"settings":{}}}
// Plugin -> App (stdout)
{"jsonrpc":"2.0","id":1,"result":{"ok":true}}
// App -> Plugin (stdin)
{"jsonrpc":"2.0","id":2,"method":"command","params":{"id":"create-hello","args":{}}}
// Plugin -> App (stdout)
{"jsonrpc":"2.0","id":100,"method":"notes.create","params":{"title":"Hello","folder":"","body":"Hi!","tags":[]}}
// App -> Plugin (stdin)
{"jsonrpc":"2.0","id":100,"result":{"id":"n_123","title":"Hello"}}
// Plugin -> App (stdout)
{"jsonrpc":"2.0","id":2,"result":{"ok":true}}
```

## Security rules

What a plugin cannot do:

- Access files outside its own plugin directory (no `..`, absolute paths, or symlink escapes; 2 MB file cap).
- Call any API without the plugin being enabled and the required permission granted.
- Make network requests to hosts not listed in `network`, over plain `http` (except `localhost`/`127.0.0.1`), or follow redirects to another host.
- Exceed 1 MB in `storage` or 5 MB / 15 s in `net.fetch`.
- Silently gain new permissions: editing `plugin.json` changes its hash and resets user approval.
- Spawn a process without explicit user approval of `"process"`.

## Troubleshooting

- Plugin does not appear: verify `plugin.json` is valid JSON inside `<app config dir>/plugins/<id>/`. Invalid manifests appear in the plugin list with an `error` message.
- `permission denied: <perm>`: enable the plugin and grant `<perm>` in settings. If you edited `plugin.json`, re-approve the plugin.
- Process plugin times out: ensure every JSON-RPC request on stdin receives a single-line JSON response on stdout within 30 s, flush stdout after each line, and send debug output to stderr only.
- Network call fails: check that `"network"` is in `permissions`, the exact hostname is in `network`, and the URL uses `https://` (or `http://localhost` / `http://127.0.0.1`).

## Versioning policy

`apiVersion` is an integer representing the plugin API major version (currently `1`). Additive, backwards-compatible changes stay within the same `apiVersion`. Breaking changes only happen on a new major `apiVersion`.

## Notes

Assumptions made where the v1 contract is not explicit:

- `events.on` callbacks receive an event payload object (e.g. `{ id }` for note events).
- `ui.addSidebarSection`'s `render` callback returns an HTML string (sync or async).
- `notes.search(q)` returns the same note metadata array shape as `notes.list()`.
- `net` is exposed as a top-level global in the JS plugin sandbox alongside `notes`, `ui`, `storage`, `settings`, `events`, and `log`.
- There is no `notes.open(id)` method in the v1 contract; plugins that create or locate a note notify the user via `ui.toast`.
