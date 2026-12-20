import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { i18nObject, f, tx, txn } from "./i18n.js";

export const TEXT = i18nObject("note-drag", { missing: "Note unavailable in this vault" });

export function transfer(data, drag, note) {
  data.effectAllowed = "copyMove";
  data.setData("application/x-nib", "move");
  if (drag.folder != null) {
    data.setData("text/plain", `${drag.folder.split("/").at(-1)} (nb:${drag.folder})`);
    return;
  }
  const url = "nib://note/" + note.linkId;
  const title = note.title.replace(/[\\[\]]/g, "\\$&");
  data.setData("text/plain", `[${title}](${url})`);
  data.setData("text/uri-list", url);
}

export function editorDrop(editor, dragging, editable) {
  const view = editor.view;
  for (const type of ["dragover", "drop"]) {
    view.dom.addEventListener(type, e => {
      if (!dragging()) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      if (!editable()) { e.dataTransfer.dropEffect = "none"; return; }
      if (type === "dragover") { e.dataTransfer.dropEffect = "copy"; return; }
      const text = e.dataTransfer.getData("text/plain");
      if (!text) return;
      const pos = view.posAtCoords({x:e.clientX, y:e.clientY});
      if (pos != null) view.dispatch({selection:{anchor:pos}});
      editor.insert(text);
    }, true);
  }
}

export function routeLink(url, state, open, status) {
  const key = /^nib:\/\/note\/([\w-]{43})$/.exec(url)?.[1];
  const note = key && state.notes.find(n => n.linkId === key && !n.trashed);
  if (!note) return status(TEXT.missing);
  return open(note.id);
}

export async function listenLinks(open) {
  const consume = async () => {
    const url = await invoke("take_note_link");
    if (url) await open(url);
  };
  await listen("note-link", consume);
  await consume();
}
