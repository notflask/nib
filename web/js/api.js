import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export const api = {
  vaultPath: () => invoke("vault_path"),
  list: (query = "") => invoke("list", { query }),
  graph: () => invoke("note_graph"),
  read: (id, opened = false) => invoke("read", { id, opened }),
  // base: the text the edit started from; the write is refused when the vault has moved on since
  write: (id, body, base = null) => invoke("write", { id, body, base }),
  create: (folder, title = null) => invoke("create", { folder, title }),
  rename: (id, title) => invoke("rename", { id, title }),
  setStatus: (id, status) => invoke("set_status", { id, status }),
  folders: () => invoke("folders"),
  changeFolder: (from, to) => invoke("change_folder", { from, to }),
  moveNote: (id, folder) => invoke("move_note", { id, folder }),
  setPinned: (id, pinned) => invoke("set_pinned", { id, pinned }),
  setTags: (id, tags) => invoke("set_tags", { id, tags }),
  trash: (id) => invoke("trash", { id }),
  restore: (id) => invoke("restore", { id }),
  rescan: (protect = null) => invoke("rescan", { protect }),
  noteBody: (id) => invoke("note_body", { id }),
  resolveLink: (title, from = null) => invoke("resolve_link", { title, from }),
  pickVault: () => invoke("pick_vault"),
  openUrl: (url) => invoke("open_url", { url }),
  fetchGithubSnippet: (url) => invoke("fetch_github_snippet", { url }),
  setTheme: (theme) => getCurrentWindow().setTheme(theme).catch(() => {}),
};
