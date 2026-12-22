// Agent-writing checks for the app selftest (NOTES_SELFTEST=1), on the open note with a fake agent event.
import { agentWriter } from "./agent-writer.js";

export async function agentWriterSelftest({ check, sleep, editor, S }) {
  if (S.current == null) return;
  const before = editor.getDoc(), after = before + "\nThe agent was here and typed a whole sentence for the selftest.\n";
  const focus = document.activeElement, caret = editor.view.state.selection.main.head;
  agentWriter.edited({ agent: "claude-code", noteId: S.current, chars: 60 });
  check("agent writer: the note's row shows who is writing", /aw-live/.test(agentWriter.rowMark(S.current)));
  S.patching = true; editor.patchDoc(after, S.current); S.patching = false;
  check("agent writer: the whole text is in the document at once", editor.getDoc() === after);
  if (agentWriter.playing(editor)) { // not when the window is hidden or motion is off
    await sleep(150);
    // the text ends below the window in a small one: then the pill says who writes instead
    const seen = editor.view.dom.querySelector(".cm-aw-flag")?.textContent === "Claude" || /Claude/.test(document.querySelector(".aw-pill")?.textContent);
    check("agent writer: a second cursor with the agent's name, or the pill when it is out of sight", seen);
    check("agent writer: the user's caret and focus stay", editor.view.state.selection.main.head === caret && document.activeElement === focus);
  }
  await sleep(3300);
  check("agent writer: finished, nothing left hidden", !agentWriter.playing(editor) && !editor.view.dom.querySelector(".cm-aw-caret, .cm-aw-old"));
  editor.undo();
  check("agent writer: one undo reverts the agent's change", editor.getDoc() === before);
  await sleep(900); // autosave of the restored text
}
