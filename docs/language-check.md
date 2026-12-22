# Language check

An optional built-in extension (Settings → Plugins → Language check, off by default): spelling, grammar and style hints under the text in the editor. German and English first; Ukrainian and Russian as far as your LanguageTool server supports them.

## Without a server

Only a few built-in rules run, on this device: doubled words, double spaces, a space before punctuation, a bracket or quotation mark that is never closed, straight quotes in German text (suggests „…“), `das` after "Ich denke/glaube/hoffe," and "could of been". There is no spell checking; the system's own spell check (Settings → Editor → Spell check) stays on.

## With a LanguageTool server

Enter the address and turn on **Check with this server**.

- **What is sent:** the paragraphs of the note that is open in the editor, to `<address>/v2/check`, when the note opens and, after a pause in typing, the paragraphs that changed. Code, formulas, front matter, HTML blocks, comments and drawings are left out. Link addresses, wikilink targets, tags and inline code are sent as part of their paragraph but marked as markup, so the server does not check them. Notes that are not open are never sent.
- **Nothing is sent** while the extension is off, the switch is off, or no usable address is entered. Changing the address turns the switch off again.
- **Allowed addresses:** `https://…` anywhere; `http://` only for `localhost`, `127.0.0.1` and `[::1]`. Redirects are refused.
- The address and the switch stay on this device. The personal dictionary, turned-off rules and language choice are synced like other settings.
- With a server in use, the system spell check is turned off in the editor so that words are not underlined twice.
- The public service `api.languagetool.org` works if you type it in: your text then leaves the device, and because it allows only a few requests per minute, Nib checks only the text near the screen there, slowly.

## Running LanguageTool

These commands come from LanguageTool's and Docker's documentation as generally known; they were **not run** while writing this. Check the current instructions at <https://dev.languagetool.org/http-server>.

### On this computer

Java (macOS with Homebrew):

```sh
brew install languagetool
languagetool-server --port 8081 --allow-origin "*"
```

Or download <https://languagetool.org/download/LanguageTool-stable.zip> (needs Java 17 or newer), unpack it and run inside the folder:

```sh
java -cp languagetool-server.jar org.languagetool.server.HTTPServer --port 8081 --allow-origin "*"
```

Or Docker, with a community image:

```sh
docker run --rm -p 127.0.0.1:8081:8010 erikvl87/languagetool
```

Then enter `http://localhost:8081`. `--allow-origin` is only needed for the web version of Nib. Do not add `--public`.

### On your own server

Run the same program bound to localhost and put an HTTPS reverse proxy in front of it, for example Caddy:

```
lt.example.com {
    reverse_proxy 127.0.0.1:8081
}
```

LanguageTool has no login, and Nib sends no password. Make the address reachable only for you: a VPN such as Tailscale or WireGuard, or an IP allow list in the proxy.

### Web version (iPhone, iPad, browser)

- The server must allow the web app's origin (CORS): `--allow-origin "https://your-nib-host"` or the header in the proxy.
- If the hosting of the web app sends a Content-Security-Policy, it must include the server, e.g. `connect-src 'self' https://lt.example.com` (keep the sources it already lists).
- `localhost` on a phone is the phone itself. Use a server address with https. Some browsers (Safari) also block `http://localhost` from an https page.
