// Calendar logic: parser (shared fixtures with src-tauri/src/calendar.rs), line edits, recurrence, dates, layout, .ics.
// Run: node scripts/calendar-test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as m from "../web/js/calendar/model.js";
import { MAX_BYTES, formatICS, parseICS } from "../web/js/calendar/ics.js";

process.env.TZ = "Europe/Berlin"; // .ics times are converted to local wall-clock time
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; } catch (e) { console.error("FAIL", name); throw e; } };
const strip = (i) => { if (!i) return null; const { note, line, raw, ...rest } = i; return rest; };
const day = m.toDay;

test("shared fixtures", () => {
  const fx = JSON.parse(readFileSync(new URL("./fixtures/calendar.json", import.meta.url), "utf8"));
  for (const [line, want] of fx.lines) assert.deepEqual(strip(m.parseLine(line)), want, line);
  for (const [body, want] of fx.bodies) assert.deepEqual(m.scanBody(body).map((i) => [i.line, i.kind, i.date, i.title]), want, body);
  for (const [body, want] of fx.tasks) assert.deepEqual(m.scanTaskBody(body).map((i) => [i.line, i.date, i.title, i.done, i.tags]), want, body);
});

test("events format and parse back", () => {
  for (const line of [
    "- @2026-03-04 Dentist", "- @2026-03-04 14:00 Dentist #health", "- @2026-03-04 09:00-10:30 Standup !weekly until 2026-06-30 except 2026-03-11 #work",
    "- @2026-03-04..2026-03-06 Conference", "- @2026-03-04 22:00-02:00 Night", "- @2026-03-04 09:00..2026-03-07 11:00 Trip", "  * @2026-01-31 Rent !monthly",
  ]) {
    const e = m.parseLine(line);
    assert.equal(m.rewrite(line, {}), line, "unchanged " + line);
    assert.equal(m.formatEvent(e, line.match(/^[ \t]*[-*] /)[0]), line, "rebuilt " + line);
  }
});

test("moving rewrites only the date", () => {
  const line = "  - @2026-03-04 14:00-15:00   Dentist  \\#4 #health";
  assert.equal(m.reschedule(line, { date: "2026-04-01", end: "2026-04-01", time: "09:15", endTime: "10:15" }), "  - @2026-04-01 09:15-10:15   Dentist  \\#4 #health");
  assert.equal(m.reschedule("- [ ] pay @2026-03-04 #money  soon", { date: "2026-03-09" }), "- [ ] pay @2026-03-09 #money  soon");
  assert.equal(m.reschedule("- [ ] Abgabe bis 01.03.2026!", { date: "2026-12-05" }), "- [ ] Abgabe bis 05.12.2026!");
  assert.equal(m.reschedule("- [ ] due 1.3.2026 taxes", { date: "2026-12-05" }), "- [ ] due 5.12.2026 taxes");
  assert.equal(m.toggleDone("- [ ] a @2026-01-01"), "- [x] a @2026-01-01");
  assert.equal(m.toggleDone("> 1. [x] a @2026-01-01"), "> 1. [ ] a @2026-01-01");
  assert.equal(m.rewrite("- [ ] old @2026-03-04 #a", { title: "new words", date: "2026-03-05", tags: ["a"] }), "- [ ] new words #a @2026-03-05");
  assert.equal(m.rewrite("- [ ] due 1.3.2026 taxes", { title: "file taxes", date: "2026-03-01" }), "- [ ] file taxes due 1.3.2026");
  assert.equal(m.formatTask("Buy milk", "2026-03-04"), "- [ ] Buy milk @2026-03-04");
});

test("dates: leap years, month ends, week numbers, first weekday", () => {
  assert.equal(m.monthLength(2024, 2), 29); assert.equal(m.monthLength(2100, 2), 28); assert.equal(m.monthLength(2000, 2), 29);
  assert.equal(day("2026-02-29"), null); assert.notEqual(day("2028-02-29"), null);
  assert.equal(m.iso(m.addMonths(day("2026-01-31"), 1)), "2026-02-28");
  assert.equal(m.iso(m.addMonths(day("2024-02-29"), 12)), "2025-02-28");
  assert.equal(m.iso(m.addMonths(day("2026-01-15"), -1)), "2025-12-15");
  for (const [d, w] of [["2026-01-01", 1], ["2026-12-31", 53], ["2027-01-01", 53], ["2027-01-04", 1], ["2024-12-30", 1], ["2021-01-03", 53]]) assert.equal(m.isoWeek(day(d)), w, d);
  assert.equal(m.firstDayOfWeek("de-DE"), 1); assert.equal(m.firstDayOfWeek("en-US"), 0); assert.equal(m.firstDayOfWeek("uk-UA"), 1); assert.equal(m.firstDayOfWeek("ru-RU"), 1);
  assert.equal(m.iso(m.startOfWeek(day("2026-03-04"), 1)), "2026-03-02");
  assert.equal(m.iso(m.startOfWeek(day("2026-03-01"), 0)), "2026-03-01");
  assert.equal(m.monthGrid(2026, 2, 0).length, 4); // February 2026 starts on a Sunday
  assert.equal(m.monthGrid(2026, 8, 1).length, 6);
});

test("daylight saving changes never move a day", () => {
  // 29 March and 25 October 2026 are the changes in Europe/Berlin
  const daily = m.parseLine("- @2026-03-27 02:30 x !daily");
  assert.deepEqual(m.occurrences(daily, day("2026-03-27"), day("2026-04-01")).map(m.iso), ["2026-03-27", "2026-03-28", "2026-03-29", "2026-03-30", "2026-03-31", "2026-04-01"]);
  const weekly = m.parseLine("- @2026-10-18 x !weekly");
  assert.deepEqual(m.occurrences(weekly, day("2026-10-19"), day("2026-11-02")).map(m.iso), ["2026-10-25", "2026-11-01"]);
  assert.equal(m.localDay(new Date(2026, 2, 29, 0, 30)), day("2026-03-29"));
  assert.equal(m.localDay(new Date(2026, 9, 25, 23, 30)), day("2026-10-25"));
});

test("recurrence", () => {
  const all = (line, a, b) => m.occurrences(m.parseLine(line), day(a), day(b)).map(m.iso);
  assert.deepEqual(all("- @2026-01-31 r !monthly", "2026-01-01", "2026-06-30"), ["2026-01-31", "2026-03-31", "2026-05-31"]);
  assert.deepEqual(all("- @2024-02-29 r !yearly", "2024-01-01", "2033-01-01"), ["2024-02-29", "2028-02-29", "2032-02-29"]);
  assert.deepEqual(all("- @2026-01-05 r !daily until 2026-01-08 except 2026-01-06", "2025-12-01", "2026-02-01"), ["2026-01-05", "2026-01-07", "2026-01-08"]);
  assert.deepEqual(all("- @2026-01-05 r !weekly", "2030-01-01", "2030-01-20"), ["2030-01-07", "2030-01-14"]);
  assert.deepEqual(all("- @2026-01-05 r !weekly", "2025-01-01", "2025-12-31"), []);
  // a span that starts before the range still counts
  assert.deepEqual(all("- @2026-01-30..2026-02-02 r !monthly", "2026-02-01", "2026-02-28"), ["2026-01-30"]);
});

test("itemsBetween: the public query", () => {
  const items = m.scanNotes([
    { folder: "", body: "- @2026-03-02 14:00 b\n- @2026-03-02 a\n- [ ] t @2026-03-03\n- @2026-02-27..2026-03-02 span\n- @2026-03-01 09:00 w !weekly\n" },
    { folder: "Templates", body: "- @2026-03-02 template\n" },
    { folder: "", trashed: true, body: "- @2026-03-02 trashed\n" },
  ]);
  const got = m.itemsBetween(items, "2026-03-02", "2026-03-08");
  assert.deepEqual(got.map((o) => [o.title, o.on, o.note]), [["span", "2026-02-27", 0], ["a", "2026-03-02", 0], ["b", "2026-03-02", 0], ["t", "2026-03-03", 0], ["w", "2026-03-08", 0]]);
  assert.equal(got[0].last - got[0].start, 3);
});

test("splice changes one line, or nothing", () => {
  const body = "# T\r\n- @2026-01-01 a\r\nkeep  \r\n- @2026-01-02 b";
  const run = (b, spec) => { const p = m.splice(b, spec); return p && [m.applyPatch(b, p), p.undo]; };
  const [next, undo] = run(body, { at: 1, old: ["- @2026-01-01 a"], add: ["- @2026-01-05 a"] });
  assert.equal(next, "# T\r\n- @2026-01-05 a\r\nkeep  \r\n- @2026-01-02 b");
  assert.equal(run(next, undo)[0], body);
  assert.equal(run(body, { at: 3, old: ["- @2026-01-02 b"], add: ["- x"] })[0], "# T\r\n- @2026-01-01 a\r\nkeep  \r\n- x");
  assert.equal(run(body, { at: 1, old: ["- @2026-01-01 CHANGED"], add: [] }), null);
  assert.equal(run("x\n" + body, { at: 1, old: ["- @2026-01-01 a"], add: [] })[0], "x\n# T\r\nkeep  \r\n- @2026-01-02 b"); // moved, but unique
  assert.equal(run("- a\n- a\n", { at: 5, old: ["- a"], add: [] }), null); // ambiguous
  const [gone, back] = run(body, { at: 1, old: ["- @2026-01-01 a"], add: [] });
  assert.equal(run(gone, back)[0], body);
  assert.equal(run("", { add: ["- n"] })[0], "- n\n");
  assert.equal(run("a", { add: ["- n"] })[0], "a\n- n");
  assert.equal(run("a\n", { add: ["- n"] })[0], "a\n- n\n");
  const [appended, remove] = run("a", { add: ["- n"] });
  assert.equal(run(appended, remove)[0], "a\n");
});

test("repeating events: only this one", () => {
  const line = "- @2026-03-02 09:00 Standup !weekly #work";
  assert.equal(m.addException(line, "2026-03-09"), "- @2026-03-02 09:00 Standup !weekly except 2026-03-09 #work");
  assert.equal(m.rewrite(line, { date: "2026-03-10", end: "2026-03-10", repeat: "", until: null, except: [] }), "- @2026-03-10 09:00 Standup #work");
  const item = m.parseLine("- @2026-03-02 x !weekly until 2026-04-27 except 2026-03-16");
  const moved = m.shiftSeries(item, "2026-03-09", { ...item, date: "2026-03-10", end: "2026-03-10" });
  assert.deepEqual([moved.date, moved.until, moved.except], ["2026-03-03", "2026-04-28", ["2026-03-17"]]);
});

test("quick input", () => {
  const q = (s) => { const r = m.parseQuick(s); return [r.time, r.endTime, r.title]; };
  assert.deepEqual(q("14:00 Zahnarzt"), ["14:00", null, "Zahnarzt"]);
  assert.deepEqual(q("14-15:30 Review"), ["14:00", "15:30", "Review"]);
  assert.deepEqual(q("9:30am Call"), ["09:30", null, "Call"]);
  assert.deepEqual(q("2-3pm Call"), ["14:00", "15:00", "Call"]);
  assert.deepEqual(q("11-1pm Lunch"), ["11:00", "13:00", "Lunch"]);
  assert.deepEqual(q("12am x"), ["00:00", null, "x"]);
  assert.deepEqual(q("14 Uhr Tee"), ["14:00", null, "Tee"]);
  assert.deepEqual(q("14:00 - 15:00 Tee"), ["14:00", "15:00", "Tee"]);
  for (const s of ["14 Zahnarzt", "3-4 apples", "25:00 x", "13pm x", "14:00", "1:1 with Bob", "Call at 14:00"]) assert.deepEqual(q(s), [null, null, s], s);
  for (const [s, t] of [["14", "14:00"], ["1430", "14:30"], ["930", "09:30"], ["2:05 PM", "14:05"], ["12 a.m.", "00:00"], ["14.30 Uhr", "14:30"], ["24:00", null], ["x", null], ["", null]]) assert.equal(m.parseTime(s), t, s);
});

test("layout", () => {
  const b = m.layoutDay([{ from: 60, to: 120, id: 1 }, { from: 90, to: 150, id: 2 }, { from: 120, to: 180, id: 3 }, { from: 300, to: 360, id: 4 }]);
  assert.deepEqual(b.map((x) => [x.id, x.col, x.cols, x.width]), [[1, 0, 2, 1], [2, 1, 2, 1], [3, 0, 2, 1], [4, 0, 1, 1]]);
  const wide = m.layoutDay([{ from: 0, to: 60 }, { from: 0, to: 30 }, { from: 0, to: 30 }, { from: 40, to: 50 }]);
  assert.equal(wide[3].width, 2);
  assert.deepEqual(m.layoutLanes([{ s: 0, e: 2 }, { s: 1, e: 1 }, { s: 3, e: 3 }, { s: 2, e: 4 }]).map((x) => x.lane), [0, 1, 0, 1]);
});

test("ics import", () => {
  const ics = [
    "BEGIN:VCALENDAR", "VERSION:2.0",
    "BEGIN:VEVENT", "UID:1", "SUMMARY:Team\\, weekly #work [x](javascript:alert(1)) <img src=x> !daily", "DTSTART;TZID=America/New_York:20260302T090000", "DTEND;TZID=America/New_York:20260302T100000", "RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3", "EXDATE;TZID=America/New_York:20260309T090000", "CATEGORIES:Big Work,other", "BEGIN:VALARM", "TRIGGER:-PT5M", "SUMMARY:no", "END:VALARM", "END:VEVENT",
    "BEGIN:VEVENT", "UID:2", "SUMMARY:Hol", " iday", "DTSTART;VALUE=DATE:20261224", "DTEND;VALUE=DATE:20261227", "END:VEVENT",
    "BEGIN:VEVENT", "UID:3", "SUMMARY:UTC", "DTSTART:20260701T220000Z", "DURATION:PT1H30M", "END:VEVENT",
    "BEGIN:VEVENT", "UID:4", "SUMMARY:Odd rule", "DTSTART:20260105T080000", "RRULE:FREQ=WEEKLY;INTERVAL=2", "END:VEVENT",
    "BEGIN:VEVENT", "UID:5", "SUMMARY:bad", "DTSTART:2026XX", "END:VEVENT",
    "BEGIN:VEVENT", "UID:1", "RECURRENCE-ID;TZID=America/New_York:20260316T090000", "SUMMARY:moved", "DTSTART;TZID=America/New_York:20260317T090000", "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  const r = parseICS(ics);
  assert.deepEqual([r.events.length, r.skipped, r.simplified], [5, 1, 1]);
  const [a, b, c, d] = r.events;
  // US daylight saving starts 8 March: 09:00 New York is 15:00 Berlin before it
  assert.deepEqual([a.date, a.time, a.endTime, a.repeat, a.until], ["2026-03-02", "15:00", "16:00", "weekly", "2026-03-16"]);
  assert.deepEqual(a.except, ["2026-03-09", "2026-03-16"]);
  assert.deepEqual(a.tags, ["Big-Work"]);
  const line = m.formatEvent(a), back = m.parseLine(line);
  assert.equal(back.title, "Team, weekly #work [x](javascript:alert(1)) <img src=x> !daily");
  assert.deepEqual([back.tags, back.repeat], [["Big-Work"], "weekly"]);
  assert.ok(!/(^|[^\\])[[\]<>]/.test(line) && !line.includes(" #work") && !line.includes(" !daily "), line);
  assert.deepEqual([b.title, b.date, b.end, b.time], ["Holiday", "2026-12-24", "2026-12-26", null]);
  assert.deepEqual([c.date, c.time, c.end, c.endTime], ["2026-07-02", "00:00", "2026-07-02", "01:30"]);
  assert.equal(d.repeat, "");
  assert.throws(() => parseICS("x".repeat(MAX_BYTES + 1)), /too large/);
  assert.throws(() => parseICS("hello"), /not a calendar/);
  const huge = "BEGIN:VCALENDAR\n" + "BEGIN:VEVENT\nDTSTART;VALUE=DATE:20260101\nSUMMARY:x\nEND:VEVENT\n".repeat(6000);
  assert.deepEqual([parseICS(huge).events.length, parseICS(huge).skipped], [5000, 1000]);
  const evil = parseICS("BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;VALUE=DATE:20260101\nSUMMARY:a\\n- [ ] injected\u202e\nEND:VEVENT\n").events[0];
  assert.equal(m.scanBody(m.formatEvent(evil)).length, 1);
  assert.ok(!/[\n\r\u202e]/.test(evil.title));
});

test("ics round trip", () => {
  const lines = [
    "- @2026-03-04 Dentist, at; noon #health", "- @2026-03-04 14:00 Open end", "- @2026-03-04..2026-03-06 Conference", "- @2026-03-04 22:00-02:00 Night",
    "- @2026-03-04 09:00-10:00 Standup !weekly until 2026-06-30 except 2026-03-11 #work", "- @2026-03-04 Rent !monthly except 2026-04-04", "- @2026-03-04 09:00..2026-03-07 11:00 Trip",
    "- @2026-03-04 " + "Überlänge ".repeat(20).trim(),
  ];
  const items = m.scanBody(lines.join("\n") + "\n- [ ] not exported @2026-01-01\n");
  const out = formatICS(items, new Date(0));
  assert.ok(out.split("\r\n").every((l) => new TextEncoder().encode(l).length <= 75));
  assert.deepEqual(parseICS(out).events.map((e) => m.formatEvent(e)), lines);
});

test("5,000 events stay quick", () => {
  const body = Array.from({ length: 5000 }, (_, i) => `- @2026-${String(i % 12 + 1).padStart(2, "0")}-${String(i % 28 + 1).padStart(2, "0")} ${String(i % 24).padStart(2, "0")}:00 Event ${i} #c${i % 5}${i % 50 ? "" : " !weekly"}`).join("\n");
  const time = (label, fn) => { const t = performance.now(); const r = fn(); const ms = performance.now() - t; console.log(`  ${label}: ${ms.toFixed(1)} ms`); assert.ok(ms < 500, label); return r; };
  const items = time("scan 5,000 lines", () => m.scanBody(body).map((i) => ({ ...i, note: 0 })));
  time("one month (with 100 repeating series)", () => m.itemsBetween(items, "2026-05-01", "2026-05-31"));
  time("one day", () => m.itemsBetween(items, "2026-05-04", "2026-05-04"));
  time("a whole year", () => m.itemsBetween(items, "2026-01-01", "2026-12-31"));
});

console.log(`calendar: ${passed} groups passed`);
