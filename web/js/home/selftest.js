// Start page, task view and smart folder checks for the app selftest (NOTES_SELFTEST=1), through the real UI and backend.
import { iso, localDay } from "../calendar/model.js";
import { invoke } from "@tauri-apps/api/core";

export async function homeSelftest({ check, sleep, api, showView, smart, pickNav, openNote, refreshAll, S, visible }) {
  const back = S.current, date = iso(localDay());
  const before = await invoke("smart_read");
  const note = await api.create("", "Home selftest");
  await api.write(note, `- [ ] Selftest dated @${date}\n- [ ] Selftest someday\n`);
  await refreshAll();
  const until = async (ok) => { for (let i = 0; i < 100 && !ok(); i++) await sleep(50); return !!ok(); };
  const find = (where, text) => [...document.querySelectorAll(where)].find((e) => e.textContent.includes(text));
  const body = async () => (await api.read(note)).body;

  await showView("home");
  check("home: covers the note and lists today's task", await until(() => find(".home-today .home-entry", "Selftest dated")) && !document.querySelector(".pane").offsetParent);
  await showView("tasks");
  check("tasks: replaces home and lists undated tasks", await until(() => find(".task-row", "Selftest someday")) && !document.querySelector(".view-home"));
  find(".task-row", "Selftest someday").querySelector(".cal-check").click();
  await sleep(500);
  check("tasks: ticking rewrites only that line", (await body()) === `- [ ] Selftest dated @${date}\n- [x] Selftest someday\n`);

  await openNote(note);
  check("tasks: opening a note leaves the view", !document.querySelector(".view"));
  await invoke("smart_write", { json: JSON.stringify({ keep: 1, folders: [{ id: "self", name: "Selftest smart", icon: "star", query: 'title:"Home selftest"', extra: true }] }), base: before });
  await smart.load();
  check("smart: a saved search shows in the sidebar with its count", find("#nav .nav-row", "Selftest smart")?.querySelector(".count")?.textContent === "1");
  await pickNav("smart:self");
  check("smart: selecting it lists its notes", visible().length === 1 && visible()[0].id === note);
  await pickNav("all");

  const now = await invoke("smart_read");
  await invoke("smart_write", { json: before ?? '{"version":1,"folders":[]}', base: now });
  await smart.load();
  await api.trash(note);
  await refreshAll();
  if (back != null) await openNote(back);
}
