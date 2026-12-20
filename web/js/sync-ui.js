// Settings → Account & Sync: Google sign-in and automatic Drive sync of the vault.
import { invoke } from "@tauri-apps/api/core";
import { el } from "./history-ui.js";
import { i18nObject, t, locale } from "./i18n.js";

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
  async function render() {
    const s = await state();
    if (!host.isConnected) return;
    const cur = host.querySelector("input:focus");
    if (cur && !connecting) { // do not rebuild under a field the user is typing in
      paint(s, true);
      return;
    }
    host.replaceChildren();
    flash = el(host, "p", "", "sync-note plg-err");
    flash.hidden = true;
    if (!s.connected) disconnected(host, s);
    else connected(host, s);
    paint(s, false);
  }
  function paint(s, light) {
    const line = host.querySelector(".sync-status");
    if (line) {
      line.textContent = summary(s.status);
      line.classList.toggle("plg-err", s.status.state === "error");
    }
    const detail = host.querySelector(".sync-detail");
    if (detail) {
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

  function disconnected(box, s) {
    const intro = el(box, "div", "", "sync-hero");
    el(intro, "h3", T.account);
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
    const sec = el(box, "div", T.setup, "s-section");
    sec.dataset.k = "setup";
    el(box, "p", T.setupHint, "sync-fine");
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
    row(box, T.clientId, "", id, save);
    row(box, T.clientSecret, "", secret);
  }

  function connected(box, s) {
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
  }

  await render();
  timer = setInterval(async () => {
    if (!host.isConnected) { clearInterval(timer); return; }
    try {
      const s = await state();
      if (connecting && s.connected) connecting = false;
      if (connecting && !s.connecting && !s.connected) { connecting = false; await render(); return; }
      // structure changes (signed in / out, sign-in finished) need a full redraw, status text only a repaint
      const isConnectedView = !!host.querySelector(".sync-account");
      if (isConnectedView !== s.connected || (!!host.querySelector(".sync-wait") !== s.connecting)) await render();
      else paint(s, true);
      if (s.status.state === "error" && !s.connected) note(s.status.lastError);
    } catch { /* window closing */ }
  }, 1500);
}
