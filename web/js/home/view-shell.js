// A view that takes the place of the list and the note (like the calendar): header, scrolling body, open and close.
import { icon } from "../icons.js";
import { onLanguageChange } from "../i18n.js";
import { esc, iconButton } from "../calendar/ui.js";

/**
 * { name, title(), labels() -> { sidebar, close }, actions() -> header HTML, mount(body, head), draw(), opened(), closed() }
 * host: { toggleSidebar(), closed(name) }
 */
export function createView(host, view) {
  const app = document.getElementById("app");
  const root = document.createElement("section");
  root.className = `view view-${view.name}`;
  root.tabIndex = -1;
  let open = false, unsub = null;

  function build() {
    const t = view.labels();
    root.setAttribute("aria-label", view.title());
    root.innerHTML = `<header class="view-bar" data-tauri-drag-region>
        ${iconButton("icon-btn view-sidebar", "sidebar", t.sidebar, 20)}
        <h1><i class="view-badge">${icon(view.name === "home" ? "home" : "tasks", 18)}</i>${esc(view.title())}</h1>
        <span class="view-space" data-tauri-drag-region></span>
        ${view.actions()}
        ${iconButton("icon-btn view-close", "close", t.close, 18)}
      </header>
      <div class="view-scroll"><div class="view-body"></div></div>`;
    root.querySelector(".view-sidebar").onclick = () => host.toggleSidebar();
    root.querySelector(".view-close").onclick = () => close();
    view.mount(root.querySelector(".view-body"), root.querySelector(".view-bar"));
  }
  root.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.defaultPrevented && !document.getElementById("menu")) { e.preventDefault(); e.stopPropagation(); close(); }
  });
  root.addEventListener("contextmenu", (e) => { if (!e.target.closest("input")) e.preventDefault(); });

  async function show() {
    if (open) return;
    open = true;
    build();
    app.append(root);
    app.classList.add("view-open");
    unsub = onLanguageChange(() => { build(); view.draw(); });
    root.focus({ preventScroll: true });
    await view.opened();
  }
  function close() {
    if (!open) return;
    open = false;
    unsub?.();
    view.closed?.();
    for (const el of document.querySelectorAll(".cal-pop")) el.remove();
    app.classList.remove("view-open");
    root.remove();
    host.closed(view.name);
  }
  return { show, close, root, isOpen: () => open };
}
