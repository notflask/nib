// What happens to typed text when the note changed underneath the editor (main.js recoverConflict).
// Pure: tested by scripts/recover-test.mjs.
import { mergeNote, unresolved, compose } from "./merge.js";

const FRONT = "---\n---\n\n";   // the editor holds bodies only: this keeps a body that starts with "---" a body
const lf = (s) => s.replace(/\r\n?/g, "\n");

/** Three-way merge of note bodies. The merged text, or null when both changed the same place (or the base is unknown). */
export function mergeBodies(base, mine, theirs) {
  if (base == null) return null;
  const m = mergeNote({ ours: FRONT + lf(mine), theirs: FRONT + lf(theirs), base: FRONT + lf(base) });
  return unresolved(m) ? null : compose(m).slice(FRONT.length);
}
