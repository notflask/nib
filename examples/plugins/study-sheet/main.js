// Collects definitions, theorems, formulas and similar blocks. Recognised: `**Satz (Bayes):** …`, `Definition: …`,
// `> [!theorem] …` callouts, and headings that start with such a word (the whole section).
const MARK = "<!-- nib:generated study-sheet -->";
const WORDS = "Definition|Def\\.|Satz|Theorem|Lemma|Korollar|Corollary|Proposition|Axiom|Merke|Remember|Formel|Formula|Algorithmus|Algorithm";
const HEADING = new RegExp(`^(#{1,6})\\s+(?:\\*\\*)?(?:${WORDS})(?![\\p{L}])`, "iu");
const CALLOUT = new RegExp(`^>\\s*\\[!(?:${WORDS})\\]`, "i");
// "Definition:", "Satz 3.1 (Name):" or anything bold that starts with the word
const BLOCK = new RegExp(`^(?:[-*+]\\s+)?(?:\\*\\*(?:${WORDS})(?![\\p{L}])|(?:${WORDS})(?:\\s+[\\d.]+)?(?:\\s*\\([^)]*\\))?\\s*:)`, "iu");
let t = (en) => en;
let current = null;

function parse(body) {
  if (body.includes("<!-- nib:generated")) return [];
  const lines = body.split("\n").map((l) => l.replace(/\r$/, ""));
  // lines inside code fences never start or end a block
  const code = [];
  let fence = null;
  lines.forEach((l, i) => {
    const f = /^\s*(```|~~~)/.exec(l);
    code[i] = !!(fence || f);
    if (fence) { if (f && f[1] === fence) fence = null; }
    else if (f) fence = f[1];
  });
  const blocks = [];
  for (let i = 0; i < lines.length; i++) {
    if (code[i]) continue;
    const head = HEADING.exec(lines[i]);
    let end = i + 1;
    if (head) {
      while (end < lines.length && !(!code[end] && new RegExp(`^#{1,${head[1].length}}\\s`).test(lines[end]))) end++;
    } else if (CALLOUT.test(lines[i])) {
      while (end < lines.length && lines[end].startsWith(">")) end++;
    } else if (BLOCK.test(lines[i])) {
      let math = false;
      const toggle = (l) => { if ((l.split("$$").length - 1) % 2) math = !math; };
      toggle(lines[i]);
      // a paragraph, including a display formula that follows it
      for (; end < lines.length; end++) {
        const l = lines[end];
        if (!math && !code[end]) {
          if (/^#{1,6}\s/.test(l) || BLOCK.test(l)) break;
          if (!l.trim()) {
            let next = end + 1;
            while (next < lines.length && !lines[next].trim()) next++;
            if (!/^\s*\$\$/.test(lines[next] || "")) break;
          }
        }
        toggle(l);
      }
    } else continue;
    const text = lines.slice(i, end);
    // headings become bold so the sheet keeps one heading per note
    if (head) text.forEach((l, k) => { if (!code[i + k]) text[k] = l.replace(/^#{1,6}\s+(.*)$/, "**$1**\n"); });
    blocks.push(text.join("\n").trim());
    i = end - 1;
  }
  return blocks;
}

const link = (title) => (/[[\]|#]/.test(title) ? title : `[[${title}]]`);

async function writeGenerated(title, body) {
  for (const n of (await notes.list()).filter((n) => n.title === title || n.title.startsWith(title + " "))) {
    if ((await notes.read(n.id)).body.includes(MARK)) return notes.update(n.id, body).then(() => n.title);
  }
  return (await notes.create({ title, folder: "", body, tags: [] })).title;
}

async function build(folder) {
  const all = (await notes.list())
    .filter((n) => folder === null || n.folder === folder || (folder && n.folder.startsWith(folder + "/")))
    .sort((a, b) => a.folder.localeCompare(b.folder) || a.title.localeCompare(b.title, undefined, { numeric: true }));
  let md = "", count = 0;
  for (const n of all) {
    const blocks = parse((await notes.read(n.id)).body);
    if (!blocks.length) continue;
    count += blocks.length;
    md += `\n## ${link(n.title)}\n\n${blocks.join("\n\n")}\n`;
  }
  if (!count) return ui.toast(t("No definitions or theorems found", "Keine Definitionen oder Sätze gefunden"));
  const base = t("Study Sheet", "Lernzettel");
  const scope = folder ? `${base} ${folder.split("/").pop()}` : base;
  const name = await writeGenerated(scope, `${md.trimStart()}\n${MARK}\n`);
  await ui.toast(t(`Wrote ${count} entries to “${name}”`, `${count} Einträge in „${name}“ geschrieben`));
}

(async () => {
  const cfg = await settings.get();
  if (cfg.language === "de" || (cfg.language !== "en" && /^de/i.test(navigator.language))) t = (_, d) => d;
  events.on("note-opened", (ev) => { current = ev.id; });
  ui.addCommand({ id: "all", title: t("Study sheet: From all notes", "Lernzettel: Aus allen Notizen (study sheet)"), run: () => build(null) });
  ui.addCommand({ id: "folder", title: t("Study sheet: From the open note's notebook", "Lernzettel: Aus dem Notizbuch der offenen Notiz (study sheet)"), async run() {
    const n = (await notes.list()).find((n) => n.id === current);
    if (!n) return ui.toast(t("Open a note first", "Öffne zuerst eine Notiz"));
    await build(n.folder);
  } });
})();
