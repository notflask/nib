// Phone and tablet behaviour of the web version: which layout fits the screen, the sidebar drawer, list/note navigation
// on a phone, long-press for context menus, and keeping the app above the on-screen keyboard.
const root = document.documentElement;
const layoutFor = (w) => (w >= 1024 ? "wide" : w >= 700 ? "medium" : "narrow");

function setLayout() {
  const l = layoutFor(window.innerWidth);
  if (root.dataset.layout !== l) {
    root.dataset.layout = l;
    if (l === "wide") closeDrawer();
  }
  if (!root.dataset.view) root.dataset.view = "list";
}

const openDrawer = () => root.classList.add("drawer-open");
function closeDrawer() { root.classList.remove("drawer-open"); }
const showNote = () => { if (root.dataset.layout === "narrow") root.dataset.view = "note"; };
const showList = () => { root.dataset.view = "list"; };

export function initMobile() {
  setLayout();
  addEventListener("resize", setLayout);
  addEventListener("orientationchange", setLayout);

  const scrim = document.createElement("div");
  scrim.id = "drawer-scrim";
  scrim.onclick = closeDrawer;
  document.body.append(scrim);

  // Sidebar buttons open the drawer below the wide layout instead of collapsing the column.
  for (const id of ["btn-sidebar-open", "btn-sidebar"]) {
    document.getElementById(id)?.addEventListener("click", (e) => {
      if (root.dataset.layout === "wide") return;
      e.stopImmediatePropagation();
      root.classList.toggle("drawer-open");
    }, true);
  }
  document.getElementById("btn-settings")?.addEventListener("click", closeDrawer);
  document.getElementById("nav")?.addEventListener("click", (e) => { if (e.target.closest("[data-nav]") && !e.target.closest(".tree-fold, [data-sec-fold]")) closeDrawer(); });

  // Back to the list on a phone.
  const bar = document.querySelector(".pane-bar .bar-group");
  if (bar) {
    const b = document.createElement("button");
    b.id = "btn-m-back"; b.className = "icon-btn"; b.type = "button"; b.setAttribute("aria-label", "Notes");
    b.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>';
    b.onclick = showList;
    bar.prepend(b);
  }
  document.getElementById("rows")?.addEventListener("click", (e) => { if (e.target.closest(".row")) setTimeout(showNote, 0); });
  window.addEventListener("nib-open", showNote);
  window.addEventListener("nib-closed", showList);
  document.getElementById("btn-new")?.addEventListener("click", () => setTimeout(showNote, 60));

  // iOS fires no contextmenu on long-press: send one, so the same menus work by touch.
  let timer = 0, start = null, swallow = false;
  const cancel = () => { clearTimeout(timer); start = null; };
  document.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1 || !e.target.closest("[data-nav], .row, .tag-pill, .pill[data-tag], #meta .meta-btn")) return;
    const t = e.touches[0];
    start = { x: t.clientX, y: t.clientY, target: e.target };
    timer = setTimeout(() => {
      swallow = true;
      navigator.vibrate?.(8);
      start.target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: start.x, clientY: start.y }));
    }, 480);
  }, { passive: true });
  document.addEventListener("touchmove", (e) => { const t = e.touches[0]; if (start && Math.hypot(t.clientX - start.x, t.clientY - start.y) > 9) cancel(); }, { passive: true });
  document.addEventListener("touchend", cancel, { passive: true });
  document.addEventListener("touchcancel", cancel, { passive: true });
  document.addEventListener("click", (e) => { if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); } }, true);

  // The keyboard shrinks the visual viewport: follow it so the caret stays visible.
  const vv = window.visualViewport;
  if (vv) {
    const fit = () => {
      // Only follow the visual viewport while the on-screen keyboard is up: otherwise an installed app would stop short of the bottom edge.
      if (innerHeight - vv.height > 120) root.style.setProperty("--app-h", vv.height + "px");
      else root.style.removeProperty("--app-h");
      if (vv.offsetTop) window.scrollTo(0, 0);
    };
    vv.addEventListener("resize", fit);
    vv.addEventListener("scroll", fit);
    fit();
  }
}
