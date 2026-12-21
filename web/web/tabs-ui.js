// The read-only notice of a tab whose vault is open elsewhere, with "Use here".
import { onTabState, useHere, wake, setApp } from "./backend.js";
import { i18nObject, onLanguageChange } from "../js/i18n.js";
import { icon } from "../js/icons.js";
import { toast } from "../js/toast.js";

const T = i18nObject("tabbar", {
  title: "This vault is open in another tab",
  lead: "You can read here. Editing happens in one tab at a time, so nothing gets overwritten.",
  use: "Use here",
  moving: "Moving here…",
  failed: "The other tab could not save its latest changes. Free up storage there, then try again.",
  kept: "Unsaved text from another tab was kept as a note.",
});

// the editor announces itself while the app starts, which is before this module's start() runs
export function listenForApp() {
  addEventListener("nib-tab-app", (e) => setApp(e.detail), { once: true });
}

export function startTabs() {
  let bar = null, state = "";
  const paint = () => {
    if (!bar) return;
    const busy = state === "moving";
    bar.querySelector("strong").textContent = T.title;
    bar.querySelector("span").textContent = state === "failed" ? T.failed : T.lead;
    const b = bar.querySelector("button");
    b.textContent = busy ? T.moving : T.use;
    b.disabled = busy;
  };
  const make = () => {
    bar = document.createElement("div");
    bar.id = "tab-bar";
    bar.setAttribute("role", "status");
    bar.innerHTML = `<i aria-hidden="true">${icon("eye", 18)}</i><p><strong></strong><span></span></p><button type="button"></button>`;
    bar.querySelector("button").onclick = async () => {
      state = "moving"; paint();
      const ok = await useHere().catch((e) => { console.error(e); return false; });
      state = ok ? "" : "failed"; paint();
    };
    document.body.append(bar);
    paint();
  };
  onTabState(({ readOnly, blocked, kept }) => {
    if (kept) toast(T.kept, { kind: "info", ms: 8000 });
    if (!readOnly) { bar?.remove(); bar = null; state = ""; return; }
    if (!bar) make();
    else if (blocked) { bar.classList.remove("nudge"); void bar.offsetWidth; bar.classList.add("nudge"); paint(); }
  });
  onLanguageChange(paint);
  addEventListener("focus", () => wake());
  addEventListener("pageshow", () => wake());
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) wake();
    else window.dispatchEvent(new Event("blur"));   // iOS may freeze the page without blurring it: save now
  });
  // signed out in another tab: this one holds data that was just removed from the device
  addEventListener("storage", (e) => { if (e.key === null || (e.key === "nib.session.v1" && !e.newValue)) location.reload(); });
}
