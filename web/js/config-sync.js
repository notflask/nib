// Shares app settings (including plugin setting values) between devices. While Drive sync is on, the settings below are mirrored into the vault file
// `.nib/config.json`, which the sync engine carries to the other devices (last writer wins).
import { invoke } from "@tauri-apps/api/core";

const KEYS = ["settings.v1", "hotkeys.v1", "themes.custom.v1", "nbicons.v1", "nbcolors.v1", "tagcolors.v1", "extensions.enabled", "ext.settings.v1"];
const META = "cfgsync.v1"; // { hash, updated } of the last state this device pushed or applied

const PLUGINS = "plugins.settings"; // { pluginId: { key: value } }; only values, never plugin code or permissions
async function pluginSettings() {
  const out = {};
  try {
    for (const p of await invoke("plugins_list")) {
      if (!p.settings?.length || !p.enabled || p.needsApproval) continue;
      try { out[p.id] = await invoke("plugins_settings_get", { id: p.id }); } catch { /* not readable: skip */ }
    }
  } catch { /* plugins unavailable */ }
  return JSON.stringify(out);
}
const snapshot = async () => ({ ...Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)])), [PLUGINS]: await pluginSettings() });
const parseObj = (s) => { try { const v = JSON.parse(s); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; } catch { return {}; } };
function hash(obj) {
  const s = JSON.stringify(obj);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return String(h);
}
const readMeta = () => { try { return { hash: "", updated: 0, ...JSON.parse(localStorage.getItem(META) || "{}") }; } catch { return { hash: "", updated: 0 }; } };
const writeMeta = (m) => { try { localStorage.setItem(META, JSON.stringify(m)); } catch { /* storage blocked */ } };

export function startConfigSync(settings, onApplied = () => {}) {
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const st = await invoke("sync_status");
      if (!st.connected || !st.enabled || !st.vaultSync) return;
      const meta = readMeta();
      const cur = await snapshot(), h = hash(cur);
      let remote = null;
      try { remote = JSON.parse((await invoke("config_read")) || "null"); } catch { remote = null; }
      const valid = remote && typeof remote.updated === "number" && remote.data && typeof remote.data === "object";
      if (valid && remote.updated > meta.updated && remote.hash !== h) {
        for (const k of KEYS) {
          if (k === "settings.v1" || !(k in remote.data)) continue;
          const v = remote.data[k];
          if (typeof v === "string") localStorage.setItem(k, v); else if (v === null) localStorage.removeItem(k);
        }
        const s = remote.data["settings.v1"];
        if (typeof s === "string") { try { const { __v, ...rest } = JSON.parse(s); settings.set(rest); } catch { /* ignore bad settings */ } }
        const rp = parseObj(remote.data[PLUGINS]);
        for (const [id, vals] of Object.entries(rp)) {
          if (!vals || typeof vals !== "object") continue;
          for (const [key, value] of Object.entries(vals)) await invoke("plugins_settings_set", { id, key, value }).catch(() => {});
        }
        writeMeta({ hash: hash(await snapshot()), updated: remote.updated });
        onApplied();
        return;
      }
      if (h !== meta.hash && !(valid && remote.hash === h)) {
        const updated = Date.now();
        // keep other devices' settings of plugins this device does not have
        const merged = { ...(valid ? parseObj(remote.data[PLUGINS]) : {}), ...parseObj(cur[PLUGINS]) };
        const data = { ...cur, [PLUGINS]: JSON.stringify(merged) };
        await invoke("config_write", { json: JSON.stringify({ updated, hash: h, data }) });
        writeMeta({ hash: h, updated });
        invoke("sync_now").catch(() => {});
      } else if (h !== meta.hash) {
        writeMeta({ hash: h, updated: valid ? remote.updated : meta.updated });
      }
    } catch { /* offline or not connected: try again later */ } finally { busy = false; }
  }
  setTimeout(tick, 4000);
  setInterval(tick, 6000);
}
