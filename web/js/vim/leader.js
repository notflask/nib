// Leader key with a which-key card: after a short pause a glass panel lists the keys that can follow.
// One card for the whole app; the editor and the note list feed it the same way.
import { icon } from "../icons.js";
import { TEXT } from "./text.js";

const keyName = (k) => (k === "<Space>" ? "Space" : k.replace(/^<|>$/g, ""));

/** A tree of { name, run } and { name, children: Map }. `entries` = [[["f", "g"], { name, run }], …]; a null value removes. */
export function buildTree(groups, entries = []) {
  const root = new Map();
  const put = (path, node) => {
    let at = root;
    for (const k of path.slice(0, -1)) {
      let next = at.get(k);
      if (!next?.children) at.set(k, next = { name: keyName(k), icon: "keyboard", children: new Map() });
      at = next.children;
    }
    const last = path.at(-1);
    if (!node) return void at.delete(last);
    const old = at.get(last);
    at.set(last, node.group ? { name: node.name, icon: node.icon, children: old?.children || new Map() } : node);
  };
  for (const [path, node] of [...groups, ...entries]) if (path.length) put(path, node);
  return root;
}

export function createLeader({ tree, delay }) {
  let path = null, timer = 0, card = null;
  const node = () => path.reduce((at, k) => at.get(k).children, tree());

  function close() {
    clearTimeout(timer);
    path = null;
    card?.remove();
    card = null;
    document.removeEventListener("pointerdown", outside, true);
    removeEventListener("blur", close);
  }
  const outside = (e) => { if (!card?.contains(e.target)) close(); };

  function paint() {
    const first = !card;
    card ||= Object.assign(document.createElement("div"), { className: "nib-whichkey" });
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", TEXT.leader);
    const head = document.createElement("div");
    head.className = "wk-head";
    for (const k of [leader, ...path]) head.append(Object.assign(document.createElement("kbd"), { textContent: keyName(k) }));
    const badge = Object.assign(document.createElement("span"), { className: "wk-badge" });
    badge.innerHTML = icon("keyboard", 18);
    head.prepend(badge);
    const list = document.createElement("div");
    list.className = "wk-list";
    list.setAttribute("role", "menu");
    for (const [k, n] of node()) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "wk-item" + (n.children ? " wk-group" : "");
      item.setAttribute("role", "menuitem");
      item.innerHTML = icon(n.icon || "keyboard", 16);
      item.append(
        Object.assign(document.createElement("kbd"), { textContent: keyName(k) }),
        Object.assign(document.createElement("span"), { textContent: n.name }),
      );
      item.onpointerdown = (e) => e.preventDefault();   // the editor keeps the focus
      item.onclick = () => feed(k);
      list.append(item);
    }
    card.replaceChildren(head, list);
    if (first) {
      document.body.append(card);
      card.setAttribute("aria-live", "polite");
    }
  }

  let leader = "<Space>";
  function open(key = "<Space>") {
    close();
    leader = key;
    path = [];
    timer = setTimeout(paint, delay());
    document.addEventListener("pointerdown", outside, true);
    addEventListener("blur", close);
  }
  /** Takes the next key while the card is open. */
  function feed(key) {
    if (!path) return false;
    if (key === "<Esc>" || key === "<C-[>" || key === "<C-c>") close();
    else if (key === "<BS>") {
      if (!path.length) close();
      else { path.pop(); if (card) paint(); }
    } else {
      const next = node().get(key);
      if (next?.children) {
        path.push(key);
        clearTimeout(timer);
        if (card) paint(); else timer = setTimeout(paint, delay());
      } else {
        close();
        if (next) setTimeout(next.run, 0);   // after the key event: commands may move the focus
      }
    }
    return true;
  }
  return { open, feed, close, get active() { return !!path; }, get pending() { return path ? [leader, ...path].map(keyName).join(" ") : ""; } };
}
