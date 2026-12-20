// Settings → Vaults: every vault this app knows, switching, extra windows and which vaults sync to Drive.
import { invoke } from "@tauri-apps/api/core";
import { el } from "./history-ui.js";
import { icon } from "./icons.js";
import { i18nObject, t } from "./i18n.js";

export const TEXT = i18nObject("vaults-ui", {
  title: "Vaults",
  intro: "A vault is a folder of notes. Keep several apart, for example private notes on this computer and a synced vault for everything you want on all your devices.",
  here: "Open in this window",
  open: "Open",
  windowTip: "Open this vault in its own window",
  forgetTip: "Remove from the list. The folder and its notes stay where they are.",
  synced: "Syncs with Google Drive",
  local: "Only on this computer",
  syncOn: "Sync with Google Drive",
  syncOff: "Stop syncing",
  syncAll: "Sync all vaults",
  missing: "Folder not found",
  newLocal: "New vault…",
  newSynced: "New synced vault…",
  openFolder: "Open folder…",
  name: "Vault name",
  newHint: "Created in the folder “Nib” in your home folder. A synced vault starts empty: your existing notes are not uploaded.",
  needAccount: "Sign in under Account & Sync to start syncing this vault.",
  failed: "That did not work: {e}",
});
const T = TEXT;

let msg;
const say = (m) => { if (msg) { msg.textContent = m; msg.hidden = !m; } };
const fail = (e) => say(t("vaults-ui.failed", { e: String(e?.message || e) }));

function iconBtn(parent, name, tip, run, cls = "") {
  const b = el(parent, "button", "", "icon-btn vault-act " + cls);
  b.innerHTML = icon(name, 17);
  b.title = tip;
  b.setAttribute("aria-label", tip);
  b.onclick = async (e) => { e.stopPropagation(); try { say(""); await run(); } catch (x) { fail(x); } };
  return b;
}

/** `ctl`: { switched(path), ask(anchor,label), pick() } supplied by main.js. */
export async function vaultsPage(body, ctl) {
  const host = el(body, "section", "", "vaults-page");
  msg = el(host, "p", "", "sync-note plg-err");
  msg.hidden = true;
  el(host, "p", T.intro, "sync-fine");

  const bar = el(host, "div", "", "rev-row vault-new");
  const mk = (label, synced) => {
    const b = el(bar, "button", label, "btn " + (synced ? "primary" : "quiet"));
    b.onclick = async () => {
      say("");
      const name = await ctl.ask(b, T.name);
      if (!name) return;
      try { ctl.switched(await invoke("vault_create", { name, synced })); } catch (x) { fail(x); }
    };
  };
  mk(T.newLocal, false);
  mk(T.newSynced, true);
  const of = el(bar, "button", T.openFolder, "btn quiet");
  of.onclick = async () => { try { await ctl.pick(); } catch (x) { fail(x); } };
  const all = el(bar, "button", T.syncAll, "btn quiet");
  all.onclick = async () => {
    try {
      say("");
      for (const v of await invoke("vaults_list")) if (!v.sync && v.exists) await invoke("vault_set_sync", { path: v.path, on: true });
      const st = await invoke("sync_status").catch(() => null);
      if (st && !st.connected) say(T.needAccount);
      await paint();
    } catch (x) { fail(x); }
  };
  el(host, "p", T.newHint, "sync-fine");

  const list = el(host, "div", "", "vault-list");
  async function paint() {
    const items = await invoke("vaults_list");
    const st = await invoke("sync_status").catch(() => null);
    list.replaceChildren();
    for (const v of items) {
      const r = el(list, "div", "", "vault-row" + (v.active ? " active" : "") + (v.exists ? "" : " missing"));
      const ic = el(r, "span", "", "s-ico vault-ico");
      ic.innerHTML = icon(v.sync ? "cloud" : "folder", 18);
      const tx = el(r, "div", "", "vault-text");
      const top = el(tx, "div", "", "vault-name");
      el(top, "strong", v.name);
      if (v.active) el(top, "span", T.here, "vault-badge");
      el(tx, "span", v.exists ? v.path : `${T.missing}: ${v.path}`, "s-hint s-path");
      el(tx, "span", v.sync ? T.synced : T.local, "s-hint vault-sync " + (v.sync ? "on" : ""));
      const acts = el(r, "div", "", "vault-actions");
      if (v.exists) {
        const sy = iconBtn(acts, "cloud", v.sync ? T.syncOff : T.syncOn, async () => {
          await invoke("vault_set_sync", { path: v.path, on: !v.sync });
          if (!v.sync && st && !st.connected) say(T.needAccount);
          await paint();
        }, v.sync ? "on" : "");
        sy.setAttribute("aria-pressed", String(v.sync));
        if (!v.active) iconBtn(acts, "window", T.windowTip, () => invoke("vault_new_window", { path: v.path }));
        if (!v.active) {
          const o = el(acts, "button", T.open, "btn quiet");
          o.onclick = async () => { try { say(""); ctl.switched(await invoke("vault_switch", { path: v.path })); } catch (x) { fail(x); } };
        }
      }
      if (!v.active) iconBtn(acts, "close", T.forgetTip, async () => { await invoke("vault_forget", { path: v.path }); await paint(); });
    }
  }
  await paint();
}
