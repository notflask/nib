// .ics import and export. Imported files are untrusted: sizes are capped, every text is flattened to one line and
// escaped so it cannot become a link, HTML, a calendar tag or a repeat rule in the note. Pure: tested in Node.
import { cleanTag, dayOf, hm, iso, minutes, occurrences, toDay, validDate } from "./model.js";

export const MAX_BYTES = 2 * 1024 * 1024;
export const MAX_EVENTS = 5000;

const BIDI = /[\p{Cc}\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu;
/** One line of harmless Markdown. */
export const safeTitle = (s) => Array.from(String(s).replace(BIDI, " ").replace(/\s+/g, " ").trim()).slice(0, 200).join("")
  .replace(/[\\`[\]<>]/g, "\\$&")
  .replace(/(^| )#(?=[\p{L}_])/gu, "$1\\#")
  .replace(/(^| )!(?=(?:daily|weekly|monthly|yearly)(?: |$))/g, "$1\\!");

const text = (v) => v.replace(/\\([\\;,nN])/g, (_, c) => (c === "n" || c === "N" ? " " : c));

function property(line) {
  // NAME;PARAM=x;PARAM="a:b":value
  const m = /^([A-Za-z0-9-]+)((?:;[A-Za-z0-9-]+=(?:"[^"]*"|[^;:"]*)(?:,(?:"[^"]*"|[^;:",]*))*)*):(.*)$/.exec(line);
  if (!m) return null;
  const params = {};
  for (const p of m[2].matchAll(/;([A-Za-z0-9-]+)=("[^"]*"|[^;]*)/g)) params[p[1].toUpperCase()] = p[2].replace(/"/g, "");
  return { name: m[1].toUpperCase(), params, value: m[3] };
}

/** Offset (ms) of a zone at an instant, from the platform's own time zone data. */
function offset(zone, at) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(at).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at;
}

/** An iCalendar date or date-time -> { day, min (null for a date) } in the user's wall-clock time. */
function when(prop, stats) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(prop?.value.trim() || "");
  if (!m || !validDate(+m[1], +m[2], +m[3])) return null;
  if (m[4] == null) return { day: dayOf(+m[1], +m[2], +m[3]), min: null };
  if (+m[4] > 23 || +m[5] > 59) return null;
  const wall = dayOf(+m[1], +m[2], +m[3]) * 864e5 + (+m[4] * 60 + +m[5]) * 6e4;
  let instant = m[7] ? wall : null;
  if (instant == null && prop.params.TZID) {
    try {
      instant = wall - offset(prop.params.TZID, wall);
      instant = wall - offset(prop.params.TZID, instant);
    } catch { stats.zones++; }
  }
  if (instant == null) return { day: Math.floor(wall / 864e5), min: (wall / 6e4) % 1440 }; // floating: already wall-clock
  const d = new Date(instant);
  return { day: dayOf(d.getFullYear(), d.getMonth() + 1, d.getDate()), min: d.getHours() * 60 + d.getMinutes() };
}

const duration = (v) => {
  const m = /^\+?P(?:(\d{1,4})W)?(?:(\d{1,5})D)?(?:T(?:(\d{1,5})H)?(?:(\d{1,6})M)?(?:\d+S)?)?$/.exec(v?.trim() || "");
  return m ? (+(m[1] || 0) * 7 + +(m[2] || 0)) * 1440 + +(m[3] || 0) * 60 + +(m[4] || 0) : null;
};

/** RRULE -> { repeat, until, count } or null when Nib's format cannot say it. */
function rule(value, start, stats) {
  const r = Object.fromEntries(value.split(";").map((p) => p.split("=")).filter((p) => p.length === 2).map(([k, v]) => [k.toUpperCase(), v.toUpperCase()]));
  const repeat = { DAILY: "daily", WEEKLY: "weekly", MONTHLY: "monthly", YEARLY: "yearly" }[r.FREQ];
  const d = new Date(start * 864e5);
  const same = {
    INTERVAL: (v) => v === "1", WKST: () => true, FREQ: () => true, UNTIL: () => true, COUNT: () => true,
    BYDAY: (v) => repeat === "weekly" && v === ["SU", "MO", "TU", "WE", "TH", "FR", "SA"][d.getUTCDay()],
    BYMONTHDAY: (v) => (repeat === "monthly" || repeat === "yearly") && +v === d.getUTCDate(),
    BYMONTH: (v) => repeat === "yearly" && +v === d.getUTCMonth() + 1,
  };
  if (!repeat || !Object.entries(r).every(([k, v]) => same[k]?.(v))) return null;
  const until = r.UNTIL ? when({ value: r.UNTIL, params: {} }, stats) : null;
  return { repeat, until: until ? iso(until.day) : null, count: r.COUNT ? +r.COUNT : null };
}

/** -> { events: [{date,end,time,endTime,repeat,until,except,tags,title}], skipped, simplified, zones } */
export function parseICS(source) {
  if (typeof source !== "string" || source.length > MAX_BYTES) throw new Error("too large");
  if (!/BEGIN:VCALENDAR/i.test(source.slice(0, 4096))) throw new Error("not a calendar");
  const stats = { skipped: 0, simplified: 0, zones: 0 };
  const found = [];
  let props = null, depth = 0;
  for (const line of source.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    const upper = line.toUpperCase();
    if (upper === "BEGIN:VEVENT") { props = {}; depth = 0; continue; }
    if (!props) continue;
    if (upper.startsWith("BEGIN:")) depth++; // alarms
    else if (upper === "END:VEVENT") { if (found.length >= MAX_EVENTS) stats.skipped++; else found.push(props); props = null; }
    else if (upper.startsWith("END:")) depth--;
    else if (!depth) {
      const p = property(line);
      if (p) (props[p.name] ||= []).push(p);
    }
  }
  const events = [], series = new Map(), overrides = [];
  for (const p of found) {
    const one = (k) => p[k]?.[0];
    const from = when(one("DTSTART"), stats);
    if (!from || one("STATUS")?.value.toUpperCase() === "CANCELLED") { stats.skipped++; continue; }
    let to = when(one("DTEND"), stats);
    const length = to ? null : duration(one("DURATION")?.value);
    if (length) {
      const total = from.day * 1440 + (from.min || 0) + length;
      to = { day: Math.floor(total / 1440), min: from.min == null ? null : total % 1440 };
    }
    const ev = { date: iso(from.day), end: iso(from.day), time: null, endTime: null, repeat: "", until: null, except: [], tags: [], title: safeTitle(text(one("SUMMARY")?.value || "")) };
    if (from.min == null) {
      if (to && to.day - 1 > from.day) ev.end = iso(to.day - 1); // DTEND of a date is exclusive
    } else {
      ev.time = hm(from.min);
      if (to && to.min != null && to.day * 1440 + to.min > from.day * 1440 + from.min) {
        ev.endTime = hm(to.min);
        ev.end = iso(to.min === 0 && to.day === from.day + 1 ? from.day + 1 : to.day);
      }
    }
    const tag = cleanTag(text((one("CATEGORIES")?.value || "").split(/(?<!\\),/)[0]));
    if (tag) ev.tags = [tag];
    const uid = one("UID")?.value, rid = one("RECURRENCE-ID");
    if (rid) { const at = when(rid, stats); if (uid && at) overrides.push([uid, iso(at.day)]); }
    else if (one("RRULE")) {
      const r = rule(one("RRULE").value, from.day, stats);
      if (!r) stats.simplified++;
      else {
        Object.assign(ev, { repeat: r.repeat, until: r.until });
        if (r.count > 0) {
          const all = occurrences(ev, from.day, from.day + Math.min(r.count, 1000) * { daily: 1, weekly: 7, monthly: 62, yearly: 1470 }[r.repeat]);
          ev.until = iso(all[Math.min(r.count, all.length) - 1] ?? from.day);
        }
        for (const x of p.EXDATE || []) for (const v of x.value.split(",").slice(0, 500)) {
          const at = when({ value: v, params: x.params }, stats);
          if (at) ev.except.push(iso(at.day));
        }
        if (uid) series.set(uid, ev);
      }
    }
    events.push(ev);
  }
  for (const [uid, date] of overrides) series.get(uid)?.except.push(date);
  return { events, ...stats };
}

// ── Export ──
const esc = (s) => String(s).replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");
const stamp = (date, time) => date.replaceAll("-", "") + (time == null ? "" : "T" + time.replace(":", "") + "00");
function fold(line) {
  const out = [];
  let part = "", size = 0;
  const bytes = new TextEncoder();
  for (const c of line) {
    const n = bytes.encode(c).length;
    if (size + n > (out.length ? 74 : 75)) { out.push(part); part = ""; size = 0; }
    part += c; size += n;
  }
  out.push(part);
  return out.join("\r\n ");
}
function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
  return h.toString(16);
}

/** Events (not tasks) as an .ics file with floating (wall-clock) times. */
export function formatICS(items, now = new Date()) {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Nib//Calendar//EN", "CALSCALE:GREGORIAN"];
  const at = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const seen = new Map();
  for (const e of items) {
    if (e.kind !== "event") continue;
    const id = hash(e.raw || e.date + e.time + e.title), n = seen.get(id) || 0;
    seen.set(id, n + 1);
    const day = e.time == null;
    const value = (name, date, time) => `${name}${day ? ";VALUE=DATE" : ""}:${stamp(date, time)}`;
    lines.push("BEGIN:VEVENT", `UID:${id}-${n}@nib`, `DTSTAMP:${at}`, value("DTSTART", e.date, e.time));
    if (day) lines.push(value("DTEND", iso(toDay(e.end) + 1), null));
    else if (e.endTime || e.end !== e.date) lines.push(value("DTEND", e.end, e.endTime || hm(minutes(e.time))));
    if (e.repeat) {
      lines.push(`RRULE:FREQ=${e.repeat.toUpperCase()}${e.until ? ";UNTIL=" + stamp(e.until, day ? null : "23:59") : ""}`);
      if (e.except.length) lines.push(`EXDATE${day ? ";VALUE=DATE" : ""}:${e.except.map((x) => stamp(x, e.time)).join(",")}`);
    }
    lines.push("SUMMARY:" + esc(e.title));
    if (e.tags.length) lines.push("CATEGORIES:" + e.tags.map(esc).join(","));
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
