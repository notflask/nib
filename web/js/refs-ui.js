// Block and section references in the app: finding the note behind a reference and `#` / `^` completion inside `[[`.
// (The preview on hover or long press is hover-card.js.)
import { api } from "./api.js";
import { blocks, headings, refContext, slug } from "./refs.js";
import { TEXT } from "./embeds.js";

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
