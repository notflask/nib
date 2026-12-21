// Block and section references in the app: finding the note behind a reference, the preview popup (hover on desktop,
// long press on touch) and `#` / `^` completion inside `[[`.
import { api } from "./api.js";
import { createPreview } from "./preview.js";
import { blocks, extract, headings, parseRef, refContext, slug } from "./refs.js";
import { TEXT, refLabel } from "./embeds.js";

const lower = (s) => s.trim().toLowerCase();
export const noteExists = (S) => (title) => S.titleLower.has(lower(title));
const findNote = (S, name) => S.notes.find((n) => !n.trashed && n.title.toLowerCase() === lower(name));

/** (ref, self) -> { id, title, body } | null. `current()` is the text in the editor, which may be newer than disk. */
export function createNoteLoader(S, current) {
  return async (ref, self) => {
    const note = ref.name ? findNote(S, ref.name) : S.notes.find((n) => n.id === (self?.id ?? S.current));
    if (!note) return null;
    try {
      const body = note.id === S.current ? current() : await api.noteBody(note.id);
      return { id: note.id, title: note.title, body };
    } catch { return null; }
  };
}

const CARD_LIMIT = 3000;

/** The popup content for a link target: its source line and the rendered section. */
export async function refCard(target, { S, loadNote, open }) {
  const exists = noteExists(S);
  const ref = parseRef(target, exists);
  const found = await loadNote(ref, null);
  const card = document.createElement("div");
  card.className = "ref-card";
  const head = document.createElement("button");
  head.type = "button"; head.className = "ref-card-head";
  head.textContent = refLabel(found?.title ?? ref.name, ref);
  head.title = TEXT.open;
  const full = ref.name ? target : (found?.title ?? "") + target;
  head.addEventListener("click", () => open(full));
  card.append(head);
  const md = found && extract(found.body, ref);
  const body = document.createElement("div");
  if (md == null) { body.className = "embed-note"; body.textContent = found ? TEXT.noSection : TEXT.noNote; }
  else {
    body.className = "preview embed-body";
    const key = found.id + ":" + (ref.block || ref.heading || "");
    createPreview(body, { loadNote, exists, nested: true, staticView: true, self: found, chain: [key], hasNote: (t) => { const r = parseRef(t, exists); return !r.name || exists(r.name); } })
      .set(md.length > CARD_LIMIT ? md.slice(0, CARD_LIMIT) + "\n\n…" : md, true);
  }
  card.append(body);
  card.addEventListener("click", (e) => {
    const a = e.target.closest("a");
    if (!a) return;
    e.preventDefault();
    if (a.dataset.wiki) open(a.dataset.wiki.startsWith("#") || a.dataset.wiki.startsWith("^") ? (found?.title ?? "") + a.dataset.wiki : a.dataset.wiki);
  });
  return card;
}

const WIKI = /!?\[\[([^\]\n]+)\]\]/g;

/** Popup on links in the preview (hover, long press) and on links in the editor (long press; hover is links.js). */
export function installRefPopup({ preview, view, S, loadNote, open }) {
  let pop = null, anchor = null, showTimer = 0, hideTimer = 0, start = null, held = false, seq = 0;

  function hide() {
    clearTimeout(showTimer); clearTimeout(hideTimer);
    seq++;
    pop?.remove();
    pop = anchor = null;
  }
  async function show(target, rect, key) {
    const mine = ++seq;
    const card = await refCard(target, { S, loadNote, open: (t) => { hide(); open(t); } });
    if (mine !== seq) return;
    pop?.remove();
    pop = card; anchor = key;
    pop.classList.add("ref-pop");
    pop.addEventListener("pointerenter", () => clearTimeout(hideTimer));
    pop.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") hideSoon(); });
    document.body.append(pop);
    const gap = 6, w = pop.offsetWidth, h = pop.offsetHeight;
    pop.style.left = Math.max(gap, Math.min(rect.left, innerWidth - w - gap)) + "px";
    pop.style.top = (rect.bottom + gap + h <= innerHeight || rect.top < h + gap ? Math.min(rect.bottom + gap, innerHeight - h - gap) : rect.top - gap - h) + "px";
  }
  const hideSoon = () => { clearTimeout(hideTimer); hideTimer = setTimeout(hide, 250); };
  const linkAt = (e) => e.target.closest?.("a.wikilink[data-wiki]");

  preview.addEventListener("pointerover", (e) => {
    const a = linkAt(e);
    if (e.pointerType !== "mouse" || !a || a.closest(".embed-src")) return;
    clearTimeout(hideTimer);
    if (anchor === a) return;
    clearTimeout(showTimer);
    showTimer = setTimeout(() => show(a.dataset.wiki, a.getBoundingClientRect(), a), 350);
  });
  preview.addEventListener("pointerout", (e) => {
    if (e.pointerType !== "mouse" || !linkAt(e)) return;
    clearTimeout(showTimer);
    if (pop) hideSoon();
  });

  function press(e, find) {
    held = false; start = null;
    clearTimeout(showTimer);
    if (e.touches.length !== 1) return;
    const { clientX: x, clientY: y } = e.touches[0];
    const hit = find(e, x, y);
    if (!hit) return;
    start = { x, y };
    showTimer = setTimeout(() => { held = true; show(hit.target, hit.rect, hit.key); }, 450);
  }
  function move(e) {
    const t = e.touches[0];
    if (start && Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) { clearTimeout(showTimer); start = null; }
  }
  function release(e) {
    if (start) clearTimeout(showTimer);
    start = null;
    if (held && e.cancelable) e.preventDefault();   // the long press is not also a tap
  }
  const inPreview = (e) => { const a = linkAt(e); return a && { target: a.dataset.wiki, rect: a.getBoundingClientRect(), key: a }; };
  const inEditor = (_, x, y) => {
    const pos = view.posAtCoords({ x, y });
    if (pos == null) return null;
    const line = view.state.doc.lineAt(pos), col = pos - line.from;
    for (const m of line.text.matchAll(WIKI)) {
      if (col < m.index || col > m.index + m[0].length) continue;
      return { target: m[1].split("|")[0].trim(), rect: { left: x, top: y - 20, bottom: y + 20 }, key: m[0] };
    }
    return null;
  };
  for (const [el, find] of [[preview, inPreview], [view.contentDOM, inEditor]]) {
    el.addEventListener("touchstart", (e) => press(e, find), { passive: true });
    el.addEventListener("touchmove", move, { passive: true });
    el.addEventListener("touchend", release);
    el.addEventListener("touchcancel", release);
  }
  preview.addEventListener("contextmenu", (e) => { if (linkAt(e) && (start || held)) e.preventDefault(); });
  preview.addEventListener("click", hide);

  addEventListener("pointerdown", (e) => { if (pop && !pop.contains(e.target)) hide(); }, true);
  addEventListener("keydown", (e) => { if (pop && !["Shift", "Control", "Meta", "Alt"].includes(e.key)) hide(); }, true);
  addEventListener("scroll", (e) => { if (pop && !pop.contains(e.target)) hide(); }, true);
}

const newId = () => Math.random().toString(36).slice(2, 8);

/** `text` with a new ` ^id` on the block: at the end of its line, or on a line of its own after code, tables, quotes. */
export function idInsertion(body, block, id) {
  const lines = body.split("\n");
  const front = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(body);
  const skip = front ? front[0].split("\n").length - 1 : 0;
  const at = lines.slice(0, skip + block.end + 1).join("\n").replace(/\r$/, "").length;
  const own = !["code", "table", "quote"].includes(block.kind);
  return { at, insert: own ? " ^" + id : "\n\n^" + id };
}

/** Completion after `[[Note#` and `[[Note^`. */
export function refCompletion(S, setState) {
  const exists = noteExists(S);
  return async (ctx) => {
    const m = ctx.matchBefore(/\[\[[^\[\]\n|]*$/);
    if (!m) return null;
    const at = refContext(m.text.slice(2), exists);
    if (!at) return null;
    const note = at.name.trim() ? findNote(S, at.name) : S.notes.find((n) => n.id === S.current);
    if (!note) return null;
    const here = note.id === S.current;
    const body = here ? ctx.state.doc.toString() : await api.noteBody(note.id).catch(() => null);
    if (body == null || ctx.aborted) return null;
    const from = m.from + 2 + at.name.length + at.sep.length;
    const query = at.query.trim().toLowerCase();

    /** Puts `text]]` in place of what was typed; `extra` is another change made with it. */
    function finish(view, from, to, text, extra) {
      const end = to + (/^\]{1,2}/.exec(view.state.sliceDoc(to, to + 2))?.[0].length || 0);
      const changes = view.state.changes([{ from, to: end, insert: text + "]]" }, ...(extra ? [extra] : [])]);
      view.dispatch({ changes, selection: { anchor: changes.mapPos(from, -1) + text.length + 2 }, userEvent: "input.complete" });
    }

    let options;
    if (at.sep === "#") {
      options = headings(body).filter((h) => h.text.toLowerCase().includes(query)).map((h) => ({
        label: h.text || h.name, detail: "#".repeat(h.level),
        // characters that would end the link are dropped; matching ignores them
        apply: (view, _, from, to) => finish(view, from, to, (h.name === slug(h.text) && h.text.replace(/[[\]|]/g, "")) || h.name),
      }));
    } else {
      const cursorLine = body.slice(0, ctx.pos).split("\n").length - 1;
      const skip = body.slice(0, body.length - body.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, "").length).split("\n").length - 1;
      options = blocks(body)
        .filter((b) => b.id || (b.kind !== "heading" && !(here && cursorLine >= skip + b.from && cursorLine <= skip + b.end)))
        .filter((b) => (b.text + " " + (b.id || "")).toLowerCase().includes(query))
        .slice(0, 60)
        .map((b) => ({
          label: b.text.replace(/\s+/g, " ").replace(/\s*\^[A-Za-z0-9-]+$/, "").slice(0, 60),
          detail: b.id ? "^" + b.id : TEXT.newId,
          async apply(view, _, from, to) {
            if (b.id) return finish(view, from, to, b.id);
            const id = newId();
            if (here) {
              const add = idInsertion(view.state.doc.toString(), b, id);
              return finish(view, from, to, id, { from: add.at, insert: add.insert });
            }
            const { doc } = view.state;
            try {
              const fresh = await api.noteBody(note.id);
              const same = blocks(fresh).find((x) => x.text === b.text && !x.id);
              if (!same) throw new Error("changed");
              const add = idInsertion(fresh, same, id);
              await api.write(note.id, fresh.slice(0, add.at) + add.insert + fresh.slice(add.at));
              if (doc === view.state.doc) finish(view, from, to, id);
            } catch { setState(TEXT.failed); }
          },
        }));
    }
    return options.length ? { from, filter: false, options } : null;
  };
}
