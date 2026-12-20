import { feed, templateBody, unreadFolders } from "./agent-activity.js";
import { togglePanel, agentsPageHtml } from "./agents.js";
import { routeLink } from "./note-drag.js";

export async function agentTest({check, editor, note, noteRow, navRow, dragOnto, book}) {
  const clean = await templateBody("Hello<!-- agent: plan -->\n```agent-instructions\nprivate\n```\nWorld");
  check("template instructions removed", clean === "Hello\nWorld");
  const unread = {...note, unread:true, folder:"Work/Child"};
  const parents = unreadFolders([unread]);
  check("agent dots on note and parent", noteRow(unread).includes("agent-unread") &&
    navRow({key:"nb:Work",label:"Work",count:1,unread:parents.has("Work")}).includes("agent-unread"));
  const events = Array.from({length:200}, (_,i) => ({id:200-i, agent:"Example", action:"read", note:note.title, noteId:note.id}));
  const div = document.createElement("div");
  div.innerHTML = feed({connected:[],activity:events}, () => "", String, () => "");
  check("feed shows newest first and all 200", div.querySelectorAll("button").length === 200 && div.firstElementChild.dataset.event === "200");
  togglePanel(true);
  check("activity panel opens inline under its button", !document.getElementById("agents-panel").hidden && document.getElementById("agents-btn").getAttribute("aria-expanded") === "true");
  document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}));
  check("activity panel Escape restores focus", document.getElementById("agents-panel").hidden && document.activeElement.id === "agents-btn");
  const html = await agentsPageHtml();
  check("settings has activity and skill", html.includes("settings-feed") && html.includes("data-skill"));
  const row = document.querySelector(`#rows [data-id="${note.id}"]`);
  const dataTransfer = new DataTransfer();
  for (const type of ["dragstart","dragend"]) row.dispatchEvent(new DragEvent(type,{bubbles:true,dataTransfer}));
  const url = dataTransfer.getData("text/uri-list").trim();
  const link = `[${note.title}](${url})`;
  check("drag publishes link and URI", url === "nib://note/"+note.linkId && dataTransfer.getData("text/plain") === link);
  check("drag link resolves", routeLink(url,{notes:[note]}, id => id, () => null) === note.id);
  const old = editor.getDoc();
  check("drop note in editor", await dragOnto(row,editor.view.contentDOM,()=>editor.getDoc().includes(link)));
  const folder = book.dataset.nav.slice(3);
  check("drop notebook in editor", await dragOnto(book,editor.view.contentDOM,()=>editor.getDoc().includes(folder.split("/").at(-1)+" (nb:"+folder+")")));
  editor.view.dispatch({changes:{from:0,to:editor.getDoc().length,insert:old}});
}
