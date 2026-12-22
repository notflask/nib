# Nib server

Accounts (e-mail + password) and vault sync for the Nib app. One Rust binary, SQLite, files on disk.

## What it does

- `POST /v1/register`, `/v1/login`, `/v1/logout`, `/v1/password`, `DELETE /v1/account`, `GET /v1/me`
- `GET /v1/vaults/{vault}/files`, `GET|PUT|DELETE /v1/vaults/{vault}/files/{path}`: the notes (`*.md`) and `.attachments/*` of a vault, each with its MD5 so the app's three-way sync can compare without downloading.
- Passwords: argon2id. Sessions: random 256-bit bearer tokens, stored only as SHA-256 hashes, 60 days. Eight failed logins per address lock it for 15 minutes. Changing the password signs out every other device.
- Notes are stored **unencrypted on the server's disk** (the connection is encrypted by your TLS proxy). End-to-end encryption is not part of this version.
- No e-mail is sent yet: there is no address verification and no "forgot password". Add SMTP before opening registration to strangers (`NIB_ALLOW_REGISTER=0` closes it).

## Configuration (environment)

| Variable | Default | |
|---|---|---|
| `NIB_BIND` | `127.0.0.1:8787` | listen address; keep it on localhost behind the proxy |
| `NIB_DATA` | `data` | database and files |
| `NIB_QUOTA_MB` | `1024` | storage per account |
| `NIB_ALLOW_REGISTER` | `1` | `0` closes registration |
| `NIB_SHARE_WEB` | `share-web` | folder with the built reader page (`web/dist-share`) |
| `NIB_SHARE_MAX_MB` | `16` | largest shared page, at most 25 |
| `NIB_SHARE_QUOTA_MB` | `200` | all shared pages of one account |

## Deploy on nib.skyba.dev

```sh
cargo build --release            # in server/, on the server or cross-built
install -m 755 target/release/nib-server /usr/local/bin/
useradd --system --home /var/lib/nib nib && mkdir -p /var/lib/nib && chown nib: /var/lib/nib
```

`/etc/systemd/system/nib-server.service`:

```ini
[Unit]
Description=Nib server
After=network.target

[Service]
User=nib
Environment=NIB_DATA=/var/lib/nib NIB_BIND=127.0.0.1:8787
ExecStart=/usr/local/bin/nib-server
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/nib
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

TLS and the public name with Caddy (`/etc/caddy/Caddyfile`):

```
nib.skyba.dev {
    request_body { max_size 26MB }
    reverse_proxy 127.0.0.1:8787
}
```

Back up `/var/lib/nib` (the SQLite file plus `users/`). The app talks to `https://nib.skyba.dev` by default; a debug build can use `NIB_SERVER=http://127.0.0.1:8787`.

## Shared pages

A note can be shared as a read-only web page. The app encrypts the page (AES-256-GCM) before upload; the key is only in the link's `#fragment`, which browsers do not send. The server stores ciphertext in `$NIB_DATA/shares/` and knows the owner, id, size and times. A password, if set, is part of the key (PBKDF2-SHA-256) and never reaches the server.

| Route | Who | |
|---|---|---|
| `GET /v1/shares` | owner | list |
| `POST /v1/shares` | owner | reserve an id (a random 128-bit id chosen by the server) |
| `PUT /v1/shares/{id}?days=` | owner | upload or replace the ciphertext |
| `POST /v1/shares/{id}/expiry` | owner | change the expiry (1, 7, 30 days, never) |
| `DELETE /v1/shares/{id}` | owner | stop sharing; the file is deleted at once |
| `GET /v1/public/shares/{id}` | anyone | ciphertext; the same 404 for missing, expired and revoked |
| `GET /s/{id}`, `/s/assets/{file}` | anyone | reader page |

Limits: 200 shares per account, 240 requests per 10 minutes per reader address and per owner. The reader address is taken from `X-Real-IP`, else the last `X-Forwarded-For` entry, so the proxy must set one of them and the server must not be reachable directly. The server sets all security headers for these routes itself.

### Deploying shared pages

1. On the build machine: `node build.mjs --web`. Copy `web/dist-share/` to the server, for example to `/usr/local/share/nib-share` (readable by the `nib` user).
2. Build and install the new `nib-server` binary as above.
3. In the unit file add `Environment=NIB_SHARE_WEB=/usr/local/share/nib-share` (and the two limits if the defaults do not fit). `ReadWritePaths=/var/lib/nib` already covers `shares/`. Then `systemctl daemon-reload && systemctl restart nib-server`.
4. Proxy `/s/` and `/v1/` to the server. With nginx, inside the `server` block and before any single-page-app fallback:

   ```nginx
   location /v1/ {
       client_max_body_size 26m;
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
       proxy_pass http://127.0.0.1:8787;
   }
   location /v1/public/ {
       access_log off;
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
       proxy_pass http://127.0.0.1:8787;
   }
   location ^~ /s/ {
       access_log off;
       proxy_set_header Host $host;
       proxy_set_header X-Real-IP $remote_addr;
       proxy_pass http://127.0.0.1:8787;
   }
   ```

   `^~` keeps a regex location (for `.js` or `.css` files) from taking `/s/assets/`. Do not add headers to these locations that change `Content-Security-Policy`, `Cache-Control`, `Referrer-Policy` or `X-Frame-Options`; note that an `add_header` in the `server` block is added on top of the server's own. The Caddy example above already forwards everything.
5. Check: `curl -sI https://<host>/s/AAAAAAAAAAAAAAAAAAAAAA` shows the CSP and `Cache-Control: no-store`; `curl -s -o /dev/null -w '%{http_code}' https://<host>/v1/public/shares/AAAAAAAAAAAAAAAAAAAAAA` prints 404.

Backup: `$NIB_DATA` as a whole (database and `shares/` belong together). A backup still holds pages that were revoked or expired after it was taken; they stay unreadable without their link, so keep backups only as long as needed.

## Test

```sh
cargo test
```
