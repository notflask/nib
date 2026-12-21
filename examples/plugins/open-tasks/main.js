// Unchecked `- [ ]` items of all notes. A due date is 2026-03-01, or 1.3.2026 after "bis", "due", "@" or a calendar emoji.
const MARK = "<!-- nib:generated open-tasks -->";
let t = (en) => en;
let last = null;
const cache = new Map();

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const pad = (n) => String(n).padStart(2, "0");
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

function dueDate(text) {
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
  if (iso) return iso[0];
  const de = /(?:\bbis|\bdue:?|@|📅)\s*(\d{1,2})\.(\d{1,2})\.(\d{4})/i.exec(text);
  return de ? `${de[3]}-${pad(de[2])}-${pad(de[1])}` : "";
}

function parse(body) {
  if (body.includes("<!-- nib:generated")) return [];
  const out = [];
  let fence = null;
  for (const line of body.split("\n")) {
    const f = /^\s*(```|~~~)/.exec(line);
    if (fence) { if (f && f[1] === fence) fence = null; continue; }
    if (f) { fence = f[1]; continue; }
    const m = /^[\s>]*(?:[-*+]|\d+\.)\s+\[ \]\s+(\S.*)$/.exec(line);
    if (m) out.push({ text: m[1].trim(), due: dueDate(m[1]) });
  }
  return out;
}

async function scan() {
  const all = await notes.list();
  const tasks = [];
  for (let i = 0; i < all.length; i += 16) {
    await Promise.all(all.slice(i, i + 16).map(async (n) => {
      let hit = cache.get(n.id);
      if (!hit || hit.modified !== n.modified) {
        const { body } = await notes.read(n.id);
        hit = { modified: n.modified, tasks: parse(body) };
        cache.set(n.id, hit);
      }
      for (const x of hit.tasks) tasks.push({ ...x, title: n.title });
    }));
  }
  // dated first (oldest first), then by note
  return tasks.sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999") || a.title.localeCompare(b.title));
}

async function paint(tasks) {
  const now = today();
  const late = tasks.filter((x) => x.due && x.due < now).length;
  const head = !tasks.length ? t("No open tasks", "Keine offenen Aufgaben")
    : t(`${tasks.length} open`, `${tasks.length} offen`) + (late ? t(` · ${late} overdue`, ` · ${late} überfällig`) : "");
  const rows = tasks.slice(0, 30).map((x) => `<li>${esc(x.text)}<small>${esc(x.title)}${x.due && x.due < now ? " · " + esc(t("overdue", "überfällig")) : ""}</small></li>`).join("");
  const html = `<style>div{padding:4px 8px;line-height:1.4;overflow-wrap:anywhere}ul{margin:4px 0 0;padding-left:16px}small{opacity:.65;display:block}b{font-weight:600}</style><div><b>${esc(head)}</b><ul>${rows}</ul></div>`;
  if (html === last) return;
  last = html;
  await ui.addSidebarSection({ id: "open-tasks-panel", title: t("Open Tasks", "Offene Aufgaben"), render: () => last });
}

// A wiki link cannot contain these characters; such titles stay plain text.
const link = (title) => (/[[\]|#]/.test(title) ? title : `[[${title}]]`);

function markdown(tasks) {
  const now = today();
  const groups = [
    [t("Overdue", "Überfällig"), tasks.filter((x) => x.due && x.due < now)],
    [t("Today", "Heute"), tasks.filter((x) => x.due === now)],
    [t("Upcoming", "Demnächst"), tasks.filter((x) => x.due > now)],
    [t("No date", "Ohne Datum"), tasks.filter((x) => !x.due)],
  ];
  let md = `${t("Generated from your notes. Tick tasks off in their own note; this note is overwritten.", "Aus deinen Notizen erzeugt. Hake Aufgaben in ihrer Notiz ab; diese Notiz wird überschrieben.")}\n`;
  for (const [name, list] of groups) {
    if (list.length) md += `\n## ${name}\n\n${list.map((x) => `- ${x.text} (${link(x.title)})`).join("\n")}\n`;
  }
  if (!tasks.length) md += `\n${t("No open tasks.", "Keine offenen Aufgaben.")}\n`;
  return `${md}\n${MARK}\n`; // at the end, so the note list shows real text
}

// Only a note this plugin generated is ever overwritten.
async function writeGenerated(title, body) {
  for (const n of (await notes.list()).filter((n) => n.title === title || n.title.startsWith(title + " "))) {
    if ((await notes.read(n.id)).body.includes(MARK)) return notes.update(n.id, body).then(() => n.title);
  }
  return (await notes.create({ title, folder: "", body, tags: [] })).title;
}

(async () => {
  const cfg = await settings.get();
  if (cfg.language === "de" || (cfg.language !== "en" && /^de/i.test(navigator.language))) t = (_, d) => d;
  const refresh = async (ev) => { if (ev && ev.id != null) cache.delete(ev.id); const tasks = await scan(); await paint(tasks); return tasks; };
  ui.addCommand({ id: "overview", title: t("Tasks: Write overview note", "Aufgaben: Übersicht als Notiz (overview)"), async run() {
    cache.clear();
    const tasks = await refresh();
    const name = await writeGenerated(t("Open Tasks", "Offene Aufgaben"), markdown(tasks));
    await ui.toast(t(`Wrote ${tasks.length} tasks to “${name}”`, `${tasks.length} Aufgaben in „${name}“ geschrieben`));
  } });
  ui.addCommand({ id: "refresh", title: t("Tasks: Refresh panel", "Aufgaben: Neu einlesen (refresh)"), run: () => { cache.clear(); return refresh(); } });
  events.on("note-opened", () => refresh());
  events.on("note-saved", refresh);
  events.on("app-ready", () => refresh());
  await refresh();
})();
