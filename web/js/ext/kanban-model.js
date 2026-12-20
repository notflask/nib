// Keep opaque lines and original terminators. Ranges are half-open line indexes.
export function parseBoard(source) {
  const lines = source.match(/[^\n]*\n|[^\n]+$/g) || [];
  const columns = [];
  let column, fence, tagged = false, comment = false;
  const line = i => lines[i]?.replace(/\r?\n$/, "");
  for (let i = 0; i < lines.length; i++) {
    const s = line(i);
    if (fence) {
      if (fence.test(s)) fence = null;
      continue;
    }
    if (comment || /^\s*<!--/.test(s)) {
      comment = !s.includes("-->");
      continue;
    }
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(s)?.[1];
    if (marker) {
      fence = new RegExp("^ {0,3}" + marker[0] + "{" + marker.length + ",}\\s*$");
      continue;
    }
    if (/(^|\s)#kanban(?=\s|$)/i.test(s)) tagged = true;
    if (/^#{1,2}\s/.test(s)) {
      if (column) column.end = i;
      column = null;
      const h = /^(##\s+)(.*?)(\s*)$/.exec(s);
      if (h) {
        column = { start:i, end:lines.length, prefix:h[1], text:h[2], suffix:h[3], cards:[] };
        columns.push(column);
      }
      continue;
    }
    const m = /^([-*+]\s+)(?:\[([ xX])\](\s+|$))?(.*?)(\s*)$/.exec(s);
    if (!column || !m) continue;
    const card = { start:i, bullet:m[1], prefix:m[1] + (m[2] == null ? "" : "[" + m[2] + "]" + m[3]),
      done:/x/i.test(m[2] || ""), text:m[4], suffix:m[5], description:[] };
    while (/^[ \t]+[-*+]\s/.test(line(i+1))) card.description.push(line(++i).trim().slice(1).trim());
    card.end = i+1;
    column.cards.push(card);
  }
  return { lines, columns, tagged, newline:source.match(/\r?\n/)?.[0] || "\n" };
}

export function slot(column, index) {
  return column.cards[index]?.start ?? column.cards.at(-1)?.end ?? column.start+1;
}

// All edits refer to the original document, including the destination of a move.
export function rewrite(board, remove = [], at = board.lines.length, insert = []) {
  const drop = new Set();
  for (const {start,end} of remove) for (let i=start;i<end;i++) drop.add(i);
  const out = [];
  for (let i=0;i<=board.lines.length;i++) {
    if (i===at) out.push(...insert);
    if (i<board.lines.length && !drop.has(i)) out.push(board.lines[i]);
  }
  const terminated = board.lines.at(-1)?.endsWith("\n") ?? true;
  return out.map((s,i) => {
    if (i===out.length-1 && !terminated) return s.replace(/\r?\n$/, "");
    return s.endsWith("\n") ? s : s+board.newline;
  }).join("");
}

export function move(board, range, at) {
  if (at >= range.start && at <= range.end) return board.lines.join("");
  return rewrite(board,[range],at,board.lines.slice(range.start,range.end));
}

// ── Card text: tags (#tag), due dates (@2026-01-31) shown as chips, WIP limit "(WIP 3)" on a column ──
const DUE = /(^|\s)@(\d{4}-\d{2}-\d{2})(?=\s|$)/;
const TAG = /(^|\s)#([\p{L}\p{N}_/-]+)(?=\s|$)/gu;
export function cardParts(text) {
  const due = DUE.exec(text)?.[2] || "";
  const tags = [...text.matchAll(TAG)].map((m) => m[2]);
  const title = text.replace(DUE, "$1").replace(TAG, "$1").replace(/\s{2,}/g, " ").trim();
  return { title, tags, due };
}
export function columnParts(text) {
  const m = /\s*\((?:WIP|wip)\s*(\d{1,3})\)\s*$/.exec(text);
  return { title: m ? text.slice(0, m.index) : text, wip: m ? Number(m[1]) : 0 };
}
export const cleanLine = (t) => String(t).replace(/[\r\n]+/g, " ").trim();

// ── Edits. Each returns the complete new Markdown; untouched lines are returned byte for byte. ──
const eol = (b) => b.newline;
export function addCard(board, ci, text) {
  const t = cleanLine(text);
  if (!t) return board.lines.join("");
  return rewrite(board, [], slot(board.columns[ci], board.columns[ci].cards.length), ["- [ ] " + t + eol(board)]);
}
export function editCard(board, ci, ki, text) {
  const card = board.columns[ci].cards[ki], t = cleanLine(text);
  if (!t) return board.lines.join("");
  return rewrite(board, [{ start: card.start, end: card.start + 1 }], card.start, [card.prefix + t + card.suffix + eol(board)]);
}
export function toggleCard(board, ci, ki) {
  const card = board.columns[ci].cards[ki];
  const had = /^([-*+]\s+)\[([ xX])\](\s+|$)/.exec(card.prefix);
  const prefix = had ? card.prefix.replace(/\[[ xX]\]/, card.done ? "[ ]" : "[x]") : card.bullet + (card.done ? "" : "[x] ");
  return rewrite(board, [{ start: card.start, end: card.start + 1 }], card.start, [prefix + card.text + card.suffix + eol(board)]);
}
export const deleteCard = (board, ci, ki) => rewrite(board, [board.columns[ci].cards[ki]]);
export function moveCard(board, ci, ki, toCol, toIndex) {
  const card = board.columns[ci].cards[ki];
  return move(board, card, slot(board.columns[toCol], toIndex));
}
export function addColumn(board, name) {
  const t = cleanLine(name).replace(/^#+\s*/, "");
  if (!t) return board.lines.join("");
  const src = board.lines.join("");
  const sep = src === "" || src.endsWith("\n") ? "" : eol(board);
  return src + sep + (src.trim() ? eol(board) : "") + "## " + t + eol(board);
}
export function renameColumn(board, ci, name) {
  const c = board.columns[ci], t = cleanLine(name).replace(/^#+\s*/, "");
  if (!t) return board.lines.join("");
  return rewrite(board, [{ start: c.start, end: c.start + 1 }], c.start, [c.prefix + t + c.suffix + eol(board)]);
}
export const deleteColumn = (board, ci) => rewrite(board, [board.columns[ci]]);
/** Move column `ci` so it sits before column `before` (index; columns.length = to the end). */
export function moveColumn(board, ci, before) {
  const c = board.columns[ci];
  if (before === ci || before === ci + 1) return board.lines.join("");
  const at = before >= board.columns.length ? board.lines.length : board.columns[before].start;
  return move(board, c, at);
}
export const boardFlag = (body) => /^---\r?\n(?:[\s\S]*?\r?\n)?kanban:\s*true\s*(?:\r?\n[\s\S]*?)?\r?\n---/i.test(body) || /^---\r?\nkanban:\s*true\s*\r?\n---/i.test(body);
export const NEW_BOARD = "---\nkanban: true\n---\n\n## Backlog\n- [ ] First idea\n\n## Doing (WIP 3)\n\n## Done\n";

export function selftestBoard(check) {
  const raw = "#kanban\r\n## A\r\n- [X] One  \r\n  - detail\r\nopaque  \r\n- Two\r\n## B\r\n~~~\r\n## Example\r\n~~~";
  const b = parseBoard(raw), [a,z] = b.columns;
  check("board lossless CRLF and fences", rewrite(b)===raw && b.columns.length===2 && b.tagged);
  const first = a.cards[0], block = "- [X] One  \r\n  - detail\r\n";
  check("board cross-column move", move(b,first,slot(z,0))===raw.replace(block,"").replace("~~~",block+"~~~"));
  check("board reorder", move(b,first,slot(a,2))===raw.replace(block,"").replace("## B",block+"## B"));
  check("board column move", move(b,z,1).startsWith("#kanban\r\n## B\r\n~~~\r\n## Example\r\n~~~\r\n## A"));
  check("board deletion preserves prose", rewrite(b,[{start:1,end:2},...a.cards]).includes("opaque  \r\n## B"));
  for (const s of ["","## A\n- a\n","## A\n- b","\n\n"]) check("board round trip",rewrite(parseBoard(s))===s);
  // ── UI operations ──
  const raw2 = "---\nkanban: true\n---\n\n## Todo\n- [ ] a #x @2026-01-31\n  - detail\nnotes line\n- [ ] b\n\n## Done (WIP 2)\n- [x] c\n";
  const b2 = parseBoard(raw2);
  check("board chips and WIP parse", cardParts("a #x @2026-01-31").title === "a" && cardParts("a #x @2026-01-31").tags[0] === "x" && cardParts("a #x @2026-01-31").due === "2026-01-31" && columnParts("Done (WIP 2)").wip === 2 && boardFlag(raw2));
  check("board add card keeps surrounding text", addCard(b2, 0, "new").includes("- [ ] b\n- [ ] new\n\n## Done") && addCard(b2, 1, "z").endsWith("- [x] c\n- [ ] z\n"));
  check("board edit and toggle touch one line", editCard(b2, 0, 1, "bb") === raw2.replace("- [ ] b", "- [ ] bb") && toggleCard(b2, 0, 1) === raw2.replace("- [ ] b", "- [x] b") && toggleCard(b2, 1, 0) === raw2.replace("- [x] c", "- [ ] c"));
  check("board delete card drops its detail only", deleteCard(b2, 0, 0) === raw2.replace("- [ ] a #x @2026-01-31\n  - detail\n", ""));
  check("board move card across columns", moveCard(b2, 0, 1, 1, 0).includes("## Done (WIP 2)\n- [ ] b\n- [x] c\n") && !moveCard(b2, 0, 1, 1, 0).includes("detail\nnotes line\n- [ ] b"));
  check("board column ops", renameColumn(b2, 0, "Next") === raw2.replace("## Todo", "## Next") && deleteColumn(b2, 1) === raw2.slice(0, raw2.indexOf("## Done")) && moveColumn(b2, 1, 0).indexOf("## Done") < moveColumn(b2, 1, 0).indexOf("## Todo") && addColumn(b2, "Later").endsWith("## Later\n"));
  check("board add column to an empty note", addColumn(parseBoard(""), "A") === "## A\n" && addColumn(parseBoard("text"), "A") === "text\n\n## A\n");
}
