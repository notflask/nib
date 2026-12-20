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

## Test

```sh
cargo test
```
