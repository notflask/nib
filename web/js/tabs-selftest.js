// Desktop selftest of the tabs: the real editor, saving and switching. Leaves one tab behind, as it found it.
import { panes } from "./tabs.js";
import { agentWriter } from "./agent-writer.js";

export async function tabsSelftest({ check, sleep, tabs, openNote, newNote, api, refreshAll, S, editor, $ }) {
  const M = tabs.model;
  const type = (text) => editor.view.dispatch({ changes: { from: editor.view.state.doc.length, insert: text }, userEvent: "input.type" });
  const bar = () => document.querySelector(".tabbar");
  tabs.unsplit();
  if (M.list.length > 1) await tabs.closeOthers(M.active);
  await newNote(); const a = S.current;
  type("alpha");
  check("tabs: one tab, no strip", M.list.length === 1 && bar().hidden);
  await newNote(); const b = S.current;
  const seen = [];
  const off = panes.onChange((e) => seen.push(e));
  await openNote(a);
  await sleep(0);
  check("tabs: the focused editor announces its note", panes.noteId() === a && panes.editor() === editor && seen.at(-1)?.id === a);
  off();
  await openNote(b, { newTab: true });
  check("tabs: a second tab shows the strip", M.list.length === 2 && !bar().hidden && S.current === b);
  type("beta");
  await panes.next();
  check("tabs: switching saves and restores", S.current === a && editor.getDoc() === "alpha" && (await api.read(b)).body.trim() === "beta");
  await openNote(b);
  check("tabs: an open note is shown in its own tab", M.list.length === 2 && S.current === b);
  editor.undo();
  check("tabs: undo history stays with the tab", editor.getDoc() === "");
  editor.redo();
  // typing while the next note is being read must stay with the note on screen
  const opening = tabs.step(1);
  type(" late");
  await opening;
  check("tabs: keys typed during a switch are kept", S.current === a && (await api.read(b)).body.includes("late") && !editor.getDoc().includes("late"));
  if (!tabs.ui.narrow()) {
    await tabs.openSide(b);
    check("tabs: side by side", M.peer?.id === a && S.current === b && document.querySelector(".pane").dataset.split === "right");
    await sleep(100);
    check("tabs: the other pane is read-only", document.querySelector(".peer .cm-content")?.contentEditable === "false");
    agentWriter.edited({ agent: "claude-code", noteId: a, chars: 30 });
    await api.write(a, (await api.read(a)).body + "\nfrom the agent, typed in the other pane\n");
    await refreshAll();
    await sleep(150);
    const other = tabs.ui.peerEditor();
    check("tabs: the other pane is one of the agent's editors", other?.noteId === a && other.editor.view.state.doc.toString().includes("from the agent"));
    await sleep(3000);
    await tabs.otherPane();
    check("tabs: focus moves to the other pane", S.current === a && M.peer?.id === b);
    tabs.unsplit();
  }
  // each save says what its text started from: an outside change is merged in, not overwritten
  const put = async (id, body) => { await api.write(id, body); await refreshAll(); };
  await openNote(a);
  await put(a, "top\n\nmiddle\n\nbottom\n");
  await openNote(b); await openNote(a);
  editor.view.dispatch({ changes: { from: 0, insert: "typed " } });
  await api.write(a, "top\n\nmiddle\n\nbottom outside\n");
  const count = S.notes.length;
  await openNote(b);
  check("tabs: changes in different places are merged", (await api.read(a)).body === "typed top\n\nmiddle\n\nbottom outside\n" && S.notes.length === count);
  await openNote(a);
  editor.view.dispatch({ changes: { from: 0, to: 5, insert: "mine!" } });
  await api.write(a, "theirs\n\nmiddle\n\nbottom outside\n");
  await openNote(b);
  check("tabs: changes in the same place make a (conflict) note", (await api.read(a)).body.startsWith("theirs") && S.notes.length === count + 1);
  // a read-only window (web) keeps every pane and every switch read-only
  editor.setReadOnly(true);
  await openNote(a);
  const locked = editor.getDoc();
  type("never");
  await openNote(b);
  type("never");
  check("tabs: read-only survives switching tabs", !editor.getDoc().includes("never"));
  await openNote(a);
  check("tabs: read-only keeps the text", editor.getDoc() === locked);
  editor.setReadOnly(false);
  await tabs.close(M.active);
  check("tabs: close", M.list.length === 1 && bar().hidden);
  await tabs.reopen();
  check("tabs: reopen", M.list.length === 2);
  await api.trash(M.list.find((t) => t !== M.active).id);
  await refreshAll();
  check("tabs: a trashed note closes its tab", M.list.length === 1);
  clearTimeout(S.timer);
  await sleep(50);
  $("scroller").scrollTop = 0;
}
