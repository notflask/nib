// Cards are lines such as `Derivative of sin:: $\cos x$` (no space before `::`, one after it).
const GENERATED = "<!-- nib:generated";
const GAPS = [0, 1, 3, 7, 16, 35, 90]; // days until a card returns, by box
let t = (en) => en;
let current = null; // id of the open note
let session = null; // { queue, shown, total, known, practice }
let schedule = {}; // card key -> [box, due date]
let cards = [];
let last = null;
const cache = new Map();

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const day = (offset = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const hash = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
};

function parse(body) {
  if (body.includes(GENERATED)) return [];
  const out = [];
  let fence = null, math = false;
  for (const raw of body.split("\n")) {
    const f = /^\s*(```|~~~)/.exec(raw);
    if (fence) { if (f && f[1] === fence) fence = null; continue; }
    if (f) { fence = f[1]; continue; }
    if (raw.trim() === "$$") { math = !math; continue; }
    if (math || /^\s*(\||<!--)/.test(raw)) continue;
    const line = raw.replace(/^[\s>]*(?:(?:[-*+]|\d+\.|#{1,6})\s+)?(?:\[[ xX]\]\s+)?/, "");
    // look for the separator outside inline code and math, keeping positions
    const masked = line.replace(/`[^`]*`|\$\$[^$]*\$\$|\$[^$]*\$/g, (m) => "_".repeat(m.length));
    const m = /[^\s:]::\s+(?=\S)/.exec(masked);
    if (!m) continue;
    const q = line.slice(0, m.index + 1).trim(), a = line.slice(m.index + m[0].length).trim();
    if (q && a) out.push({ q, a });
  }
  return out;
}

async function scan() {
  const all = await notes.list();
  const found = [];
  for (let i = 0; i < all.length; i += 16) {
    await Promise.all(all.slice(i, i + 16).map(async (n) => {
      let hit = cache.get(n.id);
      if (!hit || hit.modified !== n.modified) {
        const { body } = await notes.read(n.id);
        hit = { modified: n.modified, cards: parse(body) };
        cache.set(n.id, hit);
      }
      for (const c of hit.cards) found.push({ ...c, note: n.id, title: n.title, key: hash(n.title + "\n" + c.q) });
    }));
  }
  cards = found;
}

const due = () => cards.filter((c) => !schedule[c.key] || schedule[c.key][1] <= day());

function view() {
  const style = "<style>div{padding:4px 8px;line-height:1.45;overflow-wrap:anywhere}small{opacity:.65;display:block}b{font-weight:600}</style>";
  if (session) {
    const c = session.queue[0];
    const left = t(`${session.queue.length} left · ${c.title}`, `noch ${session.queue.length} · ${c.title}`);
    const next = session.shown ? t("Next: “I knew it” or “Again”", "Weiter: „I knew it“ (gewusst) oder „Again“ (nochmal)") : t("Next: “Show answer”", "Weiter: „Show answer“ (Antwort zeigen)");
    return `${style}<div><small>${esc(left)}</small><b>${esc(c.q)}</b>${session.shown ? `<div>${esc(c.a)}</div>` : ""}<small>${esc(next)}</small></div>`;
  }
  if (!cards.length) return `${style}<div>${esc(t("No cards yet. Write a line like:", "Noch keine Karten. Schreibe eine Zeile wie:"))}<small>Term:: meaning</small></div>`;
  const n = due().length;
  return `${style}<div><b>${esc(t(`${n} due today`, `${n} heute fällig`))}</b><small>${esc(t(`${cards.length} cards in total`, `${cards.length} Karten insgesamt`))}</small></div>`;
}

// Re-registering a section is how its content is updated; skip when nothing changed.
async function paint() {
  const html = view();
  if (html === last) return;
  last = html;
  await ui.addSidebarSection({ id: "flashcards-panel", title: t("Flashcards", "Karteikarten"), render: () => last });
}

async function start(list, practice) {
  if (!list.length) {
    session = null;
    await paint();
    return ui.toast(practice ? t("No cards in the open note", "Keine Karten in der offenen Notiz") : t("Nothing due. Well done!", "Nichts fällig. Gut gemacht!"));
  }
  const queue = [...list];
  for (let i = queue.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [queue[i], queue[j]] = [queue[j], queue[i]];
  }
  session = { queue, shown: false, total: queue.length, known: 0, practice };
  await paint();
  await ui.toast(t("Question: ", "Frage: ") + queue[0].q);
}

async function grade(knew) {
  if (!session) return ui.toast(t("Start a review first", "Starte zuerst eine Wiederholung"));
  if (!session.shown) return reveal();
  const c = session.queue.shift();
  if (!session.practice) {
    const box = knew ? Math.min((schedule[c.key]?.[0] || 0) + 1, GAPS.length - 1) : 0;
    schedule[c.key] = [box, day(GAPS[box])];
    await storage.set("schedule", schedule);
  }
  if (knew) session.known++;
  else session.queue.push(c);
  session.shown = false;
  if (!session.queue.length) {
    const msg = t(`Done: ${session.total} cards reviewed`, `Fertig: ${session.total} Karten wiederholt`);
    session = null;
    await paint();
    return ui.toast(msg);
  }
  await paint();
  await ui.toast(t("Question: ", "Frage: ") + session.queue[0].q);
}

async function reveal() {
  if (!session) return ui.toast(t("Start a review first", "Starte zuerst eine Wiederholung"));
  session.shown = true;
  await paint();
  await ui.toast(t("Answer: ", "Antwort: ") + session.queue[0].a);
}

(async () => {
  const cfg = await settings.get();
  const de = cfg.language === "de" || (cfg.language !== "en" && /^de/i.test(navigator.language));
  if (de) t = (_, d) => d;
  schedule = (await storage.get("schedule")) || {};
  const command = (id, en, d, run) => ui.addCommand({ id, title: t(en, d), run });
  command("review", "Flashcards: Review due cards", "Karteikarten: Fällige wiederholen (Review)", async () => { await scan(); await start(due(), false); });
  command("practise", "Flashcards: Practise the open note", "Karteikarten: Offene Notiz üben (Practise)", async () => {
    if (current === null) return ui.toast(t("Open a note first", "Öffne zuerst eine Notiz"));
    cache.delete(current);
    await scan();
    await start(cards.filter((c) => c.note === current), true);
  });
  command("answer", "Flashcards: Show answer", "Karteikarten: Antwort zeigen (Show answer)", reveal);
  command("good", "Flashcards: I knew it", "Karteikarten: Gewusst (I knew it)", () => grade(true));
  command("again", "Flashcards: Again", "Karteikarten: Nochmal (Again)", () => grade(false));
  command("stop", "Flashcards: Stop review", "Karteikarten: Beenden (Stop)", () => { session = null; return paint(); });
  const refresh = async (ev) => { if (ev && ev.id != null) cache.delete(ev.id); await scan(); await paint(); };
  events.on("note-opened", (ev) => { current = ev.id; refresh(); });
  events.on("note-saved", refresh);
  events.on("app-ready", () => refresh());
  await refresh();
})();
