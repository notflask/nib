// A small glass pill at the bottom of the window that confirms what just happened ("Moved to Design", "Template copied").
// One toast at a time: a new one replaces the old. Optional action button (e.g. Undo). Respects reduced motion via CSS.
import { icon } from "./icons.js";

let host, current, timer;

function mount() {
  if (host) return host;
  host = document.createElement("div");
  host.id = "toasts";
  host.setAttribute("role", "status");
  host.setAttribute("aria-live", "polite");
  document.body.append(host);
  return host;
}

function leave(el) {
  if (!el || el.dataset.leaving) return;
  el.dataset.leaving = "1";
  const done = () => el.remove();
  el.addEventListener("animationend", done, { once: true });
  setTimeout(done, 400);   // animations can be disabled
}

const KINDS = { success: "check", error: "close", info: "infoMark" };

/** Show `text`. Options: kind ("success" | "error" | "info"), icon (overrides the kind's glyph), action {label, run}, ms (2600, 5000 with an action). */
export function toast(text, { kind = "success", icon: name, action, ms } = {}) {
  const root = mount();
  clearTimeout(timer);
  leave(current);
  const el = document.createElement("div");
  el.className = "toast";
  el.dataset.kind = kind;
  const glyph = document.createElement("span");
  glyph.className = "toast-ico";
  glyph.innerHTML = icon(name || KINDS[kind] || "check", 14);
  const label = document.createElement("span");
  label.className = "toast-text";
  label.textContent = text;
  el.append(glyph, label);
  if (action) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "toast-action";
    b.textContent = action.label;
    b.onclick = () => { leave(el); Promise.resolve(action.run()).catch(() => {}); };
    el.append(b);
  }
  root.append(el);
  current = el;
  timer = setTimeout(() => leave(el), ms ?? (action ? 5000 : kind === "error" ? 4200 : 2600));
  return el;
}
