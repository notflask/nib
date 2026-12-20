// Settings → Account & Sync: Google sign-in and automatic Drive sync of the vault.
import { invoke } from "@tauri-apps/api/core";
import { el } from "./history-ui.js";
import { i18nObject, t, locale } from "./i18n.js";
import { toast } from "./toast.js";

export const TEXT = i18nObject("sync-ui", {
  title: "Account & Sync",
  account: "Google account",
  intro: "Sign in with Google and Nib keeps this vault in step with a folder on your Google Drive, so every device sees the same notes.",
  scope: "Nib can only see the files it created itself, in the folder “Nib/{vault}” on your Drive.",
  connect: "Sign in with Google",
  waiting: "Finish signing in in your browser…",
  cancel: "Cancel",
  disconnect: "Sign out",
  signedInAs: "Signed in as {who}",
  auto: "Sync automatically",
  autoHint: "Uploads your edits and downloads changes from your other devices.",
  every: "Check every",
  s15: "15 s", s30: "30 s", m1: "1 min", m5: "5 min", m15: "15 min",
  now: "Sync now",
  syncing: "Syncing…",
  idle: "Up to date",
  off: "Off",
  never: "Not synced yet",
  last: "Last sync {time}",
  counts: "↑ {up}  ↓ {down}",
  conflicts: "{n} conflict copies saved next to the originals",
  deleted: "{n} deleted",
  setup: "Google client",
  setupHint: "Create an OAuth client of type “Desktop app” in the Google Cloud console, enable the Google Drive API, and paste its client ID here. Needed once.",
  clientId: "Client ID",
  clientSecret: "Client secret",
  save: "Save",
  saved: "Saved",
  folderHint: "Only notes (.md) and images are synced. Edits on both sides keep both versions; deletions move to the trash.",
  error: "Sync failed",
  localVault: "This vault does not sync. Turn it on under Vaults.",
  nibTitle: "Nib account",
  nibIntro: "Your Nib account brings your Google Drive connection to every device: sign in once and syncing starts. The Google access is encrypted with your password before it leaves this device.",
  signIn: "Sign in", create: "Create account", email: "E-mail", password: "Password",
  passwordNew: "Password (at least 10 characters)",
  signOut: "Sign out", nibSignedIn: "Signed in as {email}",
  changePw: "Change password", currentPw: "Current password", newPw: "New password", pwChanged: "Password changed",
  deleteAccount: "Delete account",
  deleteHint: "Removes your account and every note stored on the server. Notes on this device stay.",
  deletePrompt: "Enter your password to delete the account",
  accountDeleted: "Account deleted", signedInToast: "Signed in", signedOutToast: "Signed out",
  nibAuto: "Also keep notes on the Nib server",
  nibAutoHint: "Stores notes on the Nib server instead of Google Drive. Google Drive takes priority while it is connected.",
  googleAdopted: "Signed in. Google Drive is connected.",
  googleUnreadable: "Signed in, but the stored Google access does not match this password. Connect Google again.",
  googleShared: "Shared through your Nib account. Signing out of Google here disconnects all your devices.",
  usage: "{used} of {quota} used",
  googleSection: "Google Drive",
  needBoth: "Enter e-mail and password.",
});
const T = TEXT;
const INTERVALS = [[15, "s15"], [30, "s30"], [60, "m1"], [300, "m5"], [900, "m15"]];

const state = () => invoke("sync_status");
const clock = (ms) => new Date(ms).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });

function row(parent, label, hint, ...controls) {
  const r = el(parent, "div", "", "s-row");
  const l = el(r, "div", "", "s-label");
  const t = el(l, "span", "", "s-text");
  t.append(label);
  if (hint) el(t, "span", hint, "s-hint");
  if (controls.length) {
    const box = el(r, "div", "", "sync-controls");
    box.append(...controls);
  }
  return r;
}
function btn(text, cls, run) {
  const b = document.createElement("button");
  b.className = "btn " + cls;
  b.textContent = text;
  b.onclick = async () => {
    if (b.ariaBusy === "true") return;
    b.ariaBusy = "true";
    try { await run(); } catch (e) { note(String(e?.message || e)); } finally { b.ariaBusy = "false"; }
  };
  return b;
}
let flash;
function note(text) {
  if (flash) { flash.textContent = text; flash.hidden = !text; }
}

function summary(s) {
  if (s.state === "local") return T.localVault;
  if (s.state === "syncing") return T.syncing;
  if (s.state === "error") return s.lastError || T.error;
  if (!s.lastSync) return s.state === "off" ? T.off : T.never;
  return t("sync-ui.last", { time: clock(s.lastSync) });
}

export async function syncPage(body) {
  const host = el(body, "section", "", "sync-page");
  let timer = 0;
  const vault = String(await invoke("vault_path").catch(() => "")).split(/[\\/]/).filter(Boolean).pop() || "Vault";
  let connecting = false;
  let seq = 0;
  // Two renders can overlap (timer + click). Fetch everything first, then build synchronously, and let only the newest one draw.
  async function render(force = false) {
    const mine = ++seq;
    const [s, a] = await Promise.all([state(), invoke("account_status").catch(() => ({ signedIn: false }))]);
    if (mine !== seq || !host.isConnected) return;
    const cur = host.querySelector("input:focus");
    if (cur && !connecting && !force) { // do not rebuild under a field the user is typing in
      paint(s, true);
      return;
    }
    host.replaceChildren();
    flash = el(host, "p", "", "sync-note plg-err");
    flash.hidden = true;
    nib(card(host, T.nibTitle, "nib-card"), a);
    const g = card(host, T.googleSection, "g-card");
    if (!s.connected) disconnected(g, s);
    else connected(g, s, a.signedIn);
    paint(s, false);
  }
  function paint(s, light) {
    for (const line of host.querySelectorAll(".sync-status")) {
      line.textContent = summary(s.status);
      line.classList.toggle("plg-err", s.status.state === "error");
    }
    for (const detail of host.querySelectorAll(".sync-detail")) {
      const st = s.status;
      const bits = [];
      if (st.uploaded || st.downloaded) bits.push(t("sync-ui.counts", { up: st.uploaded, down: st.downloaded }));
      if (st.conflicts) bits.push(t("sync-ui.conflicts", { n: st.conflicts }));
      if (st.deleted) bits.push(t("sync-ui.deleted", { n: st.deleted }));
      if (st.warning) bits.push(st.warning);
      detail.textContent = bits.join(" · ");
      detail.hidden = !bits.length;
      detail.classList.toggle("plg-warn", !!st.warning);
    }
    const now = host.querySelector(".sync-now");
    if (now) now.disabled = s.status.state === "syncing";
    if (!light && s.connecting && !connecting) connecting = true;
  }

  const mb = (n) => (n >= 1 << 30 ? (n / (1 << 30)).toFixed(1) + " GB" : Math.max(0.1, n / (1 << 20)).toFixed(1) + " MB");
  let mode = "signin";
  function card(parent, title, cls) {
    const c = el(parent, "section", "", "sync-card " + cls);
    el(c, "h3", title, "sync-card-title");
    return c;
  }
  /** Collapsible group; `danger` tints it red. */
  function fold(parent, title, hint, danger) {
    const d = el(parent, "details", "", "sync-fold" + (danger ? " danger" : ""));
    const sm = el(d, "summary", "");
    el(sm, "span", title, "sync-fold-title");
    if (hint) el(sm, "span", hint, "sync-fold-hint");
    return el(d, "div", "", "sync-fold-body");
  }
  function field(type, label, auto) {
    const i = document.createElement("input");
    i.className = "s-input sync-field";
    i.type = type;
    i.placeholder = label;
    i.autocomplete = auto;
    i.spellcheck = false;
    i.setAttribute("aria-label", label);
    return i;
  }

  /** Nib account card: sign in / create account, or the signed-in controls. */
  function nib(card, a) {
    if (!a.signedIn) {
      el(card, "p", T.nibIntro);
      const seg = document.createElement("div");
      seg.className = "segmented text nib-mode";
      for (const [id, label] of [["signin", T.signIn], ["create", T.create]]) {
        const b = document.createElement("button");
        b.textContent = label;
        b.setAttribute("aria-selected", String(mode === id));
        b.onclick = () => { mode = id; render(true); };
        seg.append(b);
      }
      card.append(seg);
      const email = field("email", T.email, "username");
      const pw = field("password", mode === "create" ? T.passwordNew : T.password, mode === "create" ? "new-password" : "current-password");
      const go = btn(mode === "create" ? T.create : T.signIn, "primary", async () => {
        if (!email.value.trim() || !pw.value) { note(T.needBoth); return; }
        note("");
        const res = await invoke(mode === "create" ? "account_register" : "account_login", { email: email.value.trim(), password: pw.value });
        pw.value = "";
        // signing in means "sync this vault": switch it on, otherwise nothing would happen
        const root = await invoke("vault_path").catch(() => "");
        if (root) await invoke("vault_set_sync", { path: String(root), on: true }).catch(() => {});
        if (res?.google === "unreadable") toast(T.googleUnreadable, { kind: "error", ms: 6000 });
        else toast(res?.google === "adopted" ? T.googleAdopted : T.signedInToast);
        await render(true);
      });
      for (const i of [email, pw]) i.addEventListener("keydown", (e) => { if (e.key === "Enter") go.click(); });
      const form = el(card, "div", "", "nib-form");
      form.append(email, pw, go);
      return;
    }
    const head = el(card, "div", "", "sync-account nib-account");
    el(head, "div", a.email.charAt(0).toUpperCase(), "sync-avatar").setAttribute("aria-hidden", "true");
    const meta = el(head, "div", "", "sync-who");
    el(meta, "strong", a.email).title = t("sync-ui.nibSignedIn", { email: a.email });
    el(meta, "span", "", "sync-status");
    el(meta, "span", "", "sync-detail").hidden = true;
    const usage = el(meta, "span", "", "sync-fine");
    usage.hidden = true;
    invoke("account_usage").then((u) => { usage.textContent = t("sync-ui.usage", { used: mb(u.used), quota: mb(u.quota) }); usage.hidden = false; }).catch(() => {});
    head.append(btn(T.signOut, "quiet", async () => {
      await invoke("account_logout");
      toast(T.signedOutToast, { kind: "info" });
      await render(true);
    }));

    const sw = document.createElement("button");
    sw.className = "switch";
    sw.setAttribute("role", "switch");
    sw.setAttribute("aria-label", T.nibAuto);
    sw.setAttribute("aria-checked", String(a.enabled));
    sw.onclick = async () => {
      const on = sw.getAttribute("aria-checked") !== "true";
      sw.setAttribute("aria-checked", String(on));
      await invoke("account_set_enabled", { enabled: on }).catch((e) => note(String(e)));
      await render();
    };
    row(card, T.nibAuto, T.nibAutoHint, sw);

    const sec = fold(card, T.changePw, "");
    const cur = field("password", T.currentPw, "current-password");
    const next = field("password", T.newPw, "new-password");
    const change = btn(T.changePw, "quiet", async () => {
      note("");
      await invoke("account_change_password", { current: cur.value, new: next.value });
      cur.value = next.value = "";
      toast(T.pwChanged);
    });
    sec.append(cur, next, change);
    sec.classList.add("nib-form");

    const danger = fold(card, T.deleteAccount, "", true);
    el(danger, "p", T.deleteHint, "sync-fine");
    const confirm = field("password", T.deletePrompt, "current-password");
    const del = btn(T.deleteAccount, "quiet danger", async () => {
      note("");
      await invoke("account_delete", { password: confirm.value });
      toast(T.accountDeleted, { kind: "info" });
      await render(true);
    });
    danger.append(confirm, del);
    danger.classList.add("nib-form");
  }

  function disconnected(box, s) {
    const intro = el(box, "div", "", "sync-hero");
    el(intro, "p", T.intro);
    el(intro, "p", t("sync-ui.scope", { vault }), "sync-fine");
    const actions = el(intro, "div", "", "rev-row");
    if (s.connecting) {
      el(actions, "span", T.waiting, "sync-wait");
    } else {
      const go = btn(T.connect, "primary", async () => {
        const url = await invoke("sync_connect");
        await invoke("open_url", { url });
        connecting = true;
        await render();
      });
      go.disabled = !s.configured;
      actions.append(go);
    }
    const setup = fold(box, T.setup, "");
    el(setup, "p", T.setupHint, "sync-fine");
    setup.classList.add("nib-form");
    const id = document.createElement("input");
    id.className = "s-input sync-field";
    id.placeholder = T.clientId;
    id.value = s.clientId || "";
    id.spellcheck = false;
    id.autocomplete = "off";
    id.setAttribute("aria-label", T.clientId);
    const secret = document.createElement("input");
    secret.className = "s-input sync-field";
    secret.type = "password";
    secret.placeholder = s.hasSecret ? "••••••••" : T.clientSecret;
    secret.autocomplete = "off";
    secret.setAttribute("aria-label", T.clientSecret);
    const save = btn(T.save, "quiet", async () => {
      const patch = { clientId: id.value.trim() };
      if (secret.value.trim()) patch.clientSecret = secret.value.trim();
      await invoke("sync_set", { patch });
      secret.value = "";
      note("");
      save.textContent = T.saved;
      setTimeout(() => { save.textContent = T.save; }, 1200);
      await render();
    });
    setup.append(id, secret, save);
  }

  function connected(box, s, shared) {
    const who = s.name && s.email ? `${s.name} · ${s.email}` : s.email || s.name || "Google";
    const head = el(box, "div", "", "sync-account");
    const av = el(head, "div", (s.name || s.email || "G").trim().charAt(0).toUpperCase(), "sync-avatar");
    av.setAttribute("aria-hidden", "true");
    const meta = el(head, "div", "", "sync-who");
    el(meta, "strong", who).title = t("sync-ui.signedInAs", { who });
    el(meta, "span", "", "sync-status");
    el(meta, "span", "", "sync-detail").hidden = true;
    head.append(btn(T.disconnect, "quiet", async () => {
      await invoke("sync_disconnect");
      connecting = false;
      await render();
    }));

    const sw = document.createElement("button");
    sw.className = "switch";
    sw.setAttribute("role", "switch");
    sw.setAttribute("aria-label", T.auto);
    sw.setAttribute("aria-checked", String(s.enabled));
    sw.onclick = async () => {
      const on = sw.getAttribute("aria-checked") !== "true";
      sw.setAttribute("aria-checked", String(on));
      await invoke("sync_set", { patch: { enabled: on } }).catch((e) => note(String(e)));
      await render();
    };
    row(box, T.auto, T.autoHint, sw);

    const seg = document.createElement("div");
    seg.className = "segmented text";
    for (const [secs, key] of INTERVALS) {
      const b = document.createElement("button");
      b.textContent = T[key];
      b.setAttribute("aria-selected", String(s.interval === secs));
      b.onclick = async () => {
        await invoke("sync_set", { patch: { interval: secs } }).catch((e) => note(String(e)));
        await render();
      };
      seg.append(b);
    }
    row(box, T.every, "", seg);

    const now = btn(T.now, "quiet sync-now", async () => {
      await invoke("sync_now");
      setTimeout(render, 300);
    });
    row(box, T.now, T.folderHint, now);
    if (shared) el(box, "p", T.googleShared, "sync-fine");
  }

  await render();
  timer = setInterval(async () => {
    if (!host.isConnected) { clearInterval(timer); return; }
    try {
      const s = await state();
      if (connecting && s.connected) connecting = false;
      if (connecting && !s.connecting && !s.connected) { connecting = false; await render(); return; }
      // structure changes (signed in / out, sign-in finished) need a full redraw, status text only a repaint
      const isConnectedView = !!host.querySelector(".sync-account:not(.nib-account)");
      if (isConnectedView !== s.connected || (!!host.querySelector(".sync-wait") !== s.connecting)) await render();
      else paint(s, true);
      if (s.status.state === "error" && !s.connected) note(s.status.lastError);
    } catch { /* window closing */ }
  }, 1500);
}
