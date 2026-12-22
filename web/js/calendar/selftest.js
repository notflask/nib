// Calendar checks for the app selftest (NOTES_SELFTEST=1), through the real UI and backend.
import { iso, localDay, parseLine } from "./model.js";

export async function calendarSelftest({ check, sleep, api, showCalendar, calendar, openNote, S, editor }) {
  const back = S.current;
  const today = localDay(), date = iso(today), next = iso(today + 1);
  const note = await api.create("", "Calendar selftest");
  await api.write(note, `Keep me\n\n- @${date} 10:00-11:00 Selftest meeting\n- [ ] Selftest task @${date}\n- @${date} 09:00 Selftest daily !daily\n`);
  await openNote(back);
  await showCalendar();
  const until = async (ok) => { for (let i = 0; i < 100 && !ok(); i++) await sleep(50); return !!ok(); };
  const root = () => document.querySelector(".cal");
  const find = (text, where = ".cal-ev, .cal-block, .cal-row-title") => [...root().querySelectorAll(where)].find((e) => e.textContent.includes(text));
  calendar().go(today, "month");
  check("calendar: covers the note, keeps the sidebar and shows the entries", await until(() => find("Selftest meeting")) && !document.querySelector(".pane").offsetParent && !!document.querySelector(".sidebar").offsetParent && !!find("Selftest task"));
  check("calendar: today is selected and marked", root().querySelector(".cal-cell.today.selected")?.getAttribute("aria-selected") === "true");

  const box = root().querySelector(".cal-ev.task .cal-box");
  box?.click();
  const body = async () => (await api.read(note)).body;
  check("calendar: ticking a task rewrites only its line", await until(() => find("Selftest task")?.closest(".done")) && (await body()) === `Keep me\n\n- @${date} 10:00-11:00 Selftest meeting\n- [x] Selftest task @${date}\n- @${date} 09:00 Selftest daily !daily\n`);

  const input = root().querySelector(".cal-input");
  input.focus();
  input.value = "14:00 Selftest typed";
  input.dispatchEvent(new Event("input", { bubbles: true }));
  check("calendar: a typed time suggests an event", root().querySelector('[data-kind="event"]').getAttribute("aria-checked") === "true");
  const { store, items } = calendar().peek();
  const meeting = items.find((i) => i.title === "Selftest meeting");
  await store.replace(meeting, meeting.raw.replace(date, next));
  check("calendar: moving an event writes one line", (await body()).includes(`- @${next} 10:00-11:00 Selftest meeting\n`) && (await body()).startsWith("Keep me\n"));
  await store.undo();
  check("calendar: undo puts it back", (await body()).includes(`- @${date} 10:00-11:00 Selftest meeting\n`));
  check("calendar: a changed line is left alone", (await store.apply([[note, { at: 2, old: ["- @2000-01-01 not there"], add: ["x"] }]])) === false);

  await openNote(note);
  check("calendar: opening a note leaves the calendar", !document.querySelector(".cal"));
  await showCalendar();
  await until(() => calendar().peek().items.some((i) => i.title === "Selftest meeting"));
  const live = calendar().peek();
  await live.store.replace(live.items.find((i) => i.title === "Selftest meeting"), `- @${next} Selftest meeting`);
  check("calendar: the open note is edited through the editor", editor.getDoc().includes(`- @${next} Selftest meeting`));
  editor.undo();
  check("calendar: and the editor can undo it", parseLine(editor.getDoc().split("\n")[2])?.date === date);
  await showCalendar(); // toggles off
  check("calendar: the shortcut closes it again", !document.querySelector(".cal") && !!document.querySelector(".pane").offsetParent);
  await sleep(900);
  await api.trash(note);
  await openNote(back);
}
