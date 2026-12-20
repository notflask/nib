import { invoke } from "@tauri-apps/api/core";
import skill from "../../docs/agent-skills.md";
import { i18nObject, f, tx, txn, locale } from "./i18n.js";
import { icon } from "./icons.js";

export const TEXT = i18nObject("agent-activity", {
  settings: "Settings", close: "Close", activity: "Agent activity", copy: "Copy agent instructions", copied: "Copied", failed: "Copy failed",
  unread: "Unread agent update", empty: "No note activity yet", seen: "Last seen",
  verbRead: "Read", verbWrite: "Updated", verbCreate: "Created", verbDelete: "Trashed",
});
const VERBS = { read: "verbRead", write: "verbWrite", create: "verbCreate", delete: "verbDelete" };
/** The unread marker, rebuilt on each use so its label follows the language. */
export const dot = () => `<span class="agent-unread" role="img" aria-label="${TEXT.unread}" title="${TEXT.unread}"></span>`;

export function unreadFolders(notes) {
  const folders = new Set();
  for (const n of notes) {
    if (!n.unread || n.trashed) continue;
    let path = n.folder;
    while (path && !folders.has(path)) {
      folders.add(path);
      path = path.slice(0, Math.max(0, path.lastIndexOf("/")));
    }
  }
  return folders;
}

export function flash({ noteId, action }) {
  if (action === "delete" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const row = document.querySelector(`#rows [data-id="${noteId}"]`);
  row?.animate([{backgroundColor: "var(--accent-line)"}, {}], {duration: 900, easing: "ease-out"});
}

const KIND = { read: ["eye", "read"], write: ["edit", "write"], create: ["edit", "write"], delete: ["trash", "delete"] };
/** One quiet line per event: what it did (icon), which note, how long ago. */
export function feed({connected, activity}, glyph, esc, rel) {
  const peers = connected.map(c => `<div class="ag-item ag-peer" title="${TEXT.seen} ${new Date(c.lastSeen).toLocaleTimeString(locale())}">${glyph(c.agent,20)}<span class="ag-who">${esc(c.agent)}</span></div>`).join("");
  const events = activity.map(e => {
    const [ic, kind] = KIND[e.action] || KIND.read, verb = TEXT[VERBS[e.action]];
    return `<button class="ag-item ag-event" data-kind="${kind}" data-event="${e.id}" data-id="${e.noteId}" title="${verb} · ${esc(e.agent)}" aria-label="${esc(e.agent)}: ${verb} ${esc(e.note)}">
    <span class="ag-act">${icon(ic, 16)}</span><span class="ag-what">${esc(e.note)}</span>
    <span class="ag-time" title="${new Date(e.at).toLocaleString(locale())}">${rel(e.at)}</span></button>`;
  }).join("");
  return peers + (events || `<div class="ag-empty">${TEXT.empty}</div>`);
}

export function settingsFeed(html) {
  return `<div class="s-row"><span class="s-section">${TEXT.activity}</span>
    <button class="btn quiet" data-skill>${TEXT.copy}</button></div>
    <div class="ag-list" id="settings-feed">${html}</div>`;
}

export function updateFeed(el, html) {
  if (!el) return;
  const pos = el.scrollTop;
  const id = el.contains(document.activeElement) && document.activeElement.dataset.event;
  el.innerHTML = html;
  el.scrollTop = pos;
  if (id) (el.querySelector(`[data-event="${id}"]`) || el.querySelector("button"))?.focus({preventScroll:true});
}

export async function copySkill(button) {
  try {
    await navigator.clipboard.writeText(skill);
    button.textContent = TEXT.copied;
  } catch { button.textContent = TEXT.failed; }
  setTimeout(() => button.textContent = TEXT.copy, 1600);
}

export const templateBody = body => invoke("template_body", {body});
