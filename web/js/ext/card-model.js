// Note cards in a drawing. A card is stored as a rectangle whose text is `note:["<link id>","<last known title>"]`: an app
// that knows nothing about cards still opens the drawing (a plain box there) and keeps the reference when it saves.
// Nothing else of the note is ever stored. Pure: tested by scripts/note-cards-test.mjs.
const MARK = "note:";
export const CARD = { width: 240, height: 128, minWidth: 160, minHeight: 64 };

export function cardOf(s) {
  if (s.k !== "r" || typeof s.text !== "string" || !s.text.startsWith(MARK)) return null;
  try {
    const [note, title] = JSON.parse(s.text.slice(MARK.length));
    return typeof note === "string" && typeof title === "string" ? { note, title } : null;
  } catch { return null; }
}

/** The stored form; a title or id too long for the format's text limit is cut down rather than losing the card. */
export function cardText(note, title) {
  const clean = title.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 200);
  const text = MARK + JSON.stringify([note, clean]);
  return text.length <= 512 ? text : MARK + JSON.stringify(["", clean.slice(0, 100)]);
}

/** The note a card points at: by link id, else (the id changes when a note is renamed or moved) by a title only one note has. */
export function resolveCard(card, notes) {
  const live = notes.filter((n) => !n.trashed);
  const exact = live.find((n) => n.linkId === card.note);
  if (exact) return exact;
  const title = card.title.toLowerCase();
  const same = live.filter((n) => n.title.toLowerCase() === title);
  return same.length === 1 ? same[0] : null;
}

/** For shared pages and exports: the same Markdown with every card reduced to its title. */
export function redactCards(markdown) {
  return markdown.replace(/("text"\s*:\s*)("note:(?:[^"\\\n]|\\.)*")/g, (all, key, value) => {
    try {
      const card = cardOf({ k: "r", text: JSON.parse(value) });
      return key + JSON.stringify(card ? cardText("", card.title) : MARK);
    } catch { return key + JSON.stringify(MARK); }
  });
}
