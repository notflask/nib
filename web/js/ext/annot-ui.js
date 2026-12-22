// What annotations look like: the bubble over a selection and the comment card. Every word that came from a file
// or an agent goes in as textContent.
import { icon } from "../icons.js";
import { logoSvg } from "../agent-logos.js";
import { i18nObject, f, locale } from "../i18n.js";
import { MAX_TEXT } from "./annot-core.js";

export const TEXT = i18nObject("annot", {
  annotations: "Annotations", comment: "Comment", commentSelection: "Comment on selection", highlightSelection: "Highlight selection",
  show: "Show annotations", next: "Next annotation", previous: "Previous annotation", exportHtml: "Export note with annotations (HTML)",
  highlight: "Highlight", amber: "Amber", green: "Green", blue: "Blue", rose: "Rose", violet: "Violet", color: "Colour",
  you: "You", add: "Add a comment…", reply: "Reply…", save: "Save", cancel: "Cancel", send: "Send",
  resolve: "Resolve", reopen: "Reopen", edit: "Edit", remove: "Delete", close: "Close", undo: "Undo",
  detached: "Detached", detachedHint: "The passage this belonged to is no longer in the note.", attach: "Attach to selection",
  selectFirst: "Select the new passage first", removed: "Annotation deleted", resolvedMsg: "Annotation resolved", reopened: "Annotation reopened",
  edited: "Annotation changed", attached: "Annotation attached", changedElsewhere: "Changed elsewhere while you were typing",
  all: "All", open: "Open", resolved: "Resolved", empty: "No annotations yet. Select some text to highlight it or comment on it.",
  noMatch: "Nothing matches this filter.", failed: "Could not save the annotation",
  includeHighlights: "Include highlights", includeComments: "Print comments as numbered notes", exportSaved: f("Saved: {0}"),
  by: f("Annotation by {0}"),
});

export const PALETTE_ORDER = [2, 1, 0, 4, 3];
export const colorName = (n) => [TEXT.blue, TEXT.green, TEXT.amber, TEXT.violet, TEXT.rose][n];
const AGENTS = { "claude-code": "Claude Code", "claude-ai": "Claude", "claude-desktop": "Claude", claude: "Claude", codex: "Codex", "codex-cli": "Codex", cursor: "Cursor", antigravity: "Antigravity" };
export const authorName = (a) => (a.agent ? AGENTS[a.author] || a.author || "Agent" : a.author || TEXT.you);

export function when(ms) {
  if (!ms) return "";
  const s = (ms - Date.now()) / 1000, abs = Math.abs(s);
  const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: "auto", style: "short" });
  if (abs < 60) return rtf.format(0, "second");
  if (abs < 3600) return rtf.format(Math.round(s / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(s / 3600), "hour");
  if (abs < 86400 * 7) return rtf.format(Math.round(s / 86400), "day");
  return new Date(ms).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" });
}

export function el(tag, cls = "", text = "") {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}
export function iconText(node, glyph, text, size = 14) {
  node.innerHTML = icon(glyph, size);
  node.append(el("span", "", text));
  return node;
}
export function button(cls, label, glyph, run) {
  const b = el("button", cls);
  b.type = "button";
  // text buttons carry their icon beside the words; the small round ones show the icon alone
  if (/annot-btn|annot-tab/.test(cls)) iconText(b, glyph, label);
  else if (glyph) { b.innerHTML = icon(glyph, 16); b.setAttribute("aria-label", label); b.title = label; }
  else b.textContent = label;
  // keep the text selection (editor or preview) while the button is pressed
  b.addEventListener("pointerdown", (e) => e.preventDefault());
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", (e) => { e.stopPropagation(); run(e); });
  return b;
}
/** A row of the five colours; `current` is marked. */
export function dots(current, pick, label) {
  const row = el("span", "annot-dots");
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", label || TEXT.color);
  for (const n of PALETTE_ORDER) {
    const b = button(`annot-dot annot-c${n}`, "", null, () => pick(n));
    b.setAttribute("aria-label", colorName(n));
    b.title = colorName(n);
    if (current !== undefined) b.setAttribute("aria-pressed", String(current === n));
    row.append(b);
  }
  return row;
}

/** The floating pill over a selection (a bar at the bottom of the screen on touch devices). */
export function bubble({ color, comment }) {
  const box = el("div", "annot-bubble");
  box.setAttribute("role", "toolbar");
  box.setAttribute("aria-label", TEXT.annotations);
  box.append(dots(undefined, color, TEXT.highlight), el("span", "annot-sep"), button("annot-icon", TEXT.comment, "comment", comment));
  return box;
}

/** A field that keeps what was typed when the card is drawn again (a note or a reply can change underneath). */
function field(c, key, { value = "", placeholder, submit, cancel }) {
  const t = el("textarea", "annot-input");
  t.rows = 1;
  t.maxLength = MAX_TEXT;
  t.dataset.key = key;
  t.placeholder = placeholder;
  t.setAttribute("aria-label", placeholder);
  t.value = c.drafts.get(key) ?? value;
  const grow = () => { t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight + 2, 180) + "px"; c.relayout(); };
  t.addEventListener("input", () => { c.drafts.set(key, t.value); grow(); });
  t.addEventListener("keydown", (e) => {
    e.stopPropagation();   // the app's shortcuts are not for this field
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(t.value); }
    else if (e.key === "Escape") { e.preventDefault(); cancel(); }
  });
  queueMicrotask(() => { if (t.isConnected && t.value) grow(); });
  return t;
}
function actions(...list) {
  const row = el("div", "annot-actions");
  row.append(...list);
  return row;
}
function head(c, a, item, controls) {
  const h = el("div", "annot-head");
  const who = el("span", "annot-who");
  const logo = item.agent ? logoSvg(item.author, 14) : "";
  if (logo) { const s = el("span", "annot-logo"); s.innerHTML = logo; who.append(s); }
  who.append(el("span", "annot-name", authorName(item)));
  const time = el("time", "annot-time", when(item.created));
  if (item.created) time.dateTime = new Date(item.created).toISOString();
  h.append(who, time, el("span", "annot-space"), ...controls);
  return h;
}

/**
 * One annotation. `c` is the controller (annot.js). `full` adds the reply field, `quote` shows the passage.
 * A draft (not yet saved) has only the field for its first comment.
 */
export function card(c, a, { full = false, quote = false } = {}) {
  const box = el("article", `annot-card annot-c${a.color}`);
  box.dataset.card = a.id;
  box.tabIndex = -1;
  if (a.resolved) box.classList.add("resolved");
  if (c.ui.active === a.id) box.classList.add("active");
  box.setAttribute("aria-label", TEXT.by(authorName(a)));
  box.addEventListener("click", (e) => { if (!e.target.closest("button, textarea, a")) c.activate(a.id); });

  if (a.draft) {
    const key = "draft:comment";
    const t = field(c, key, { placeholder: TEXT.add, submit: (v) => c.saveDraft(v), cancel: () => c.cancelDraft() });
    box.append(head(c, a, a, []), t, actions(button("annot-btn", TEXT.cancel, "close", () => c.cancelDraft()), button("annot-btn primary", TEXT.save, "check", () => c.saveDraft(t.value))));
    return box;
  }

  const pick = button(`annot-dot annot-c${a.color}`, "", null, () => c.togglePalette(a.id));
  pick.setAttribute("aria-label", TEXT.color);
  pick.title = TEXT.color;
  pick.setAttribute("aria-expanded", String(c.ui.palette === a.id));
  box.append(head(c, a, a, [
    pick,
    button("annot-icon", a.resolved ? TEXT.reopen : TEXT.resolve, a.resolved ? "restore" : "check", () => c.setResolved(a.id, !a.resolved)),
    button("annot-icon", TEXT.edit, "pen", () => c.startEdit(a.id)),
    button("annot-icon", TEXT.remove, "trash", () => c.remove(a.id)),
  ]));
  if (c.ui.palette === a.id) box.append(dots(a.color, (n) => c.setColor(a.id, n)));
  if (!a.at) {
    const d = el("div", "annot-detached");
    const badge = iconText(el("span", "annot-badge"), "link", TEXT.detached, 12);
    badge.title = TEXT.detachedHint;
    d.append(badge, button("annot-btn", TEXT.attach, "link", () => c.reattach(a.id)));
    box.append(d);
  }
  if (quote || !a.at) box.append(el("blockquote", "annot-quote", a.at ? a.quote : a.orig));

  const editor = (rid, value) => {
    const key = `${a.id}:edit:${rid}`;
    const t = field(c, key, { value, placeholder: TEXT.add, submit: (v) => c.saveEdit(a.id, rid, v), cancel: () => c.cancelEdit() });
    const wrap = el("div", "annot-editing");
    wrap.append(t);
    if (c.ui.editing.base !== value) wrap.append(iconText(el("div", "annot-hint"), "info", TEXT.changedElsewhere + ": " + value, 12));
    wrap.append(actions(button("annot-btn", TEXT.cancel, "close", () => c.cancelEdit()), button("annot-btn primary", TEXT.save, "check", () => c.saveEdit(a.id, rid, t.value))));
    return wrap;
  };
  const editing = c.ui.editing?.id === a.id ? c.ui.editing.reply : undefined;
  if (editing === "") box.append(editor("", a.comment));
  else if (a.comment) box.append(el("p", "annot-text", a.comment));

  for (const r of a.replies) {
    const row = el("div", "annot-reply");
    row.append(head(c, a, r, [
      button("annot-icon quiet", TEXT.edit, "pen", () => c.startEdit(a.id, r.id)),
      button("annot-icon quiet", TEXT.remove, "trash", () => c.removeReply(a.id, r.id)),
    ]));
    row.append(editing === r.id ? editor(r.id, r.text) : el("p", "annot-text", r.text));
    box.append(row);
  }
  if (full && !a.resolved && editing === undefined) {
    const key = `${a.id}:reply`;
    const first = !a.comment && !a.replies.length;
    const t = field(c, key, { placeholder: first ? TEXT.add : TEXT.reply, submit: (v) => c.reply(a.id, v), cancel: () => c.close() });
    const send = button("annot-icon annot-send", TEXT.send, "send", () => c.reply(a.id, t.value));
    const row = el("div", "annot-compose");
    row.append(t, send);
    box.append(row);
  }
  return box;
}
