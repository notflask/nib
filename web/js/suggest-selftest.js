// Suggestion-mode checks for the app selftest (NOTES_SELFTEST=1), on the open note with a seeded suggestion.
import { invoke } from "@tauri-apps/api/core";
import { suggestions } from "./suggest.js";

export async function suggestSelftest({ check, sleep, editor, S }) {
  if (S.current == null || S.readOnly) return;
  const before = editor.getDoc(), id = S.current;
  const s = { id: "selftest", agent: "claude-code", reason: "selftest", created: Date.now(), old: "", new: "\nSuggested by the selftest.\n", before: "", after: "", end: true, base: "" };
  await invoke("suggestions_restore", { id, items: [s] });
  await suggestions.sync();
  const dom = () => editor.view.dom.querySelector(".cm-sg-ins");
  suggestions.run("next");   // at the end of the note: only what is on screen gets drawn
  for (let i = 0; i < 20 && !dom(); i++) await sleep(50);
  check("suggestions: drawn over the note, which is unchanged", !!dom() && editor.getDoc() === before);
  check("suggestions: the row carries a badge", /sg-count/.test(suggestions.rowMark(id)));
  check("suggestions: the bar offers accept all", !!document.querySelector(".sg-bar .sg-btn.primary"));
  suggestions.run("accept");
  check("suggestions: accept edits the note", editor.getDoc() === before + s.new && !dom());
  await sleep(1000);
  editor.undo();
  await suggestions.settled();
  check("suggestions: undo brings the suggestion back", editor.getDoc() === before && !!dom());
  suggestions.run("rejectAll");
  await suggestions.settled();
  check("suggestions: rejected ones are gone", !dom() && !suggestions.rowMark(id) && !document.querySelector(".sg-bar"));
  await sleep(900); // autosave of the restored text
}
