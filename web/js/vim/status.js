// The status line: mode, pending keys, macro recording, search position, caret. One quiet glass pill per editor.
import { Vim, getCM } from "@replit/codemirror-vim";
import { TEXT } from "./text.js";

const modeOf = (cm) => {
  const vim = cm.state.vim;
  if (vim?.insertMode) return cm.state.overwrite ? ["replace", "REPLACE"] : ["insert", "INSERT"];
  if (vim?.visualMode) return ["visual", vim.visualBlock ? "V-BLOCK" : vim.visualLine ? "V-LINE" : "VISUAL"];
  return ["normal", "NORMAL"];
};

export function statusLine(view, env) {
  const el = Object.assign(document.createElement("div"), { className: "nib-status" });
  el.setAttribute("role", "status");
  el.setAttribute("aria-live", "off");
  const part = (name) => el.appendChild(Object.assign(document.createElement("span"), { className: "st-" + name }));
  const mode = part("mode"), keys = part("keys"), rec = part("rec"), hits = part("hits"), pos = part("pos");
  let found = { doc: null, source: "", list: [] };

  function search(cm) {
    const state = cm.state.vim?.searchState_;
    const query = state?.getOverlay() && state.getQuery();
    if (!query || cm.state.vim.insertMode) return "";   // no counting while typing
    const source = String(query), doc = view.state.doc;
    if (found.doc !== doc || found.source !== source) {
      const re = new RegExp(query.source, query.flags.includes("g") ? query.flags : query.flags + "g");
      if (!re.flags.includes("m")) found.re = new RegExp(re.source, re.flags + "m"); else found.re = re;
      const list = [];
      const text = doc.toString();
      found.re.lastIndex = 0;
      for (let m; list.length < 999 && (m = found.re.exec(text));) { list.push(m.index); if (!m[0].length) found.re.lastIndex++; }
      found = { doc, source, list };
    }
    const head = view.state.selection.main.head;
    let i = 0;
    while (i < found.list.length && found.list[i] <= head) i++;
    return `${i}/${found.list.length}${found.list.length === 999 ? "+" : ""}`;
  }

  function mount() {
    const host = view.dom.closest(".pane") || view.dom.parentElement;
    if (host && el.parentElement !== host) { el.remove(); host.append(el); }
    return host;
  }

  return {
    paint() {
      const cm = getCM(view);
      if (!cm || !env.prefs().status || !view.dom.isConnected) return this.remove();
      const host = mount();
      if (!host) return;
      host.classList.add("nib-has-status");
      el.hidden = env.active !== view && host.contains(env.active?.dom ?? null);   // one pill per pane
      const [kind, name] = modeOf(cm);
      el.dataset.mode = mode.dataset.mode = kind;
      mode.textContent = name;
      const vim = cm.state.vim, macro = Vim.getVimGlobalState_().macroModeState;
      keys.textContent = env.leader.pending || (vim && !vim.insertMode ? vim.status || "" : "");
      rec.textContent = macro.isRecording ? "REC @" + macro.latestRegister : "";
      hits.textContent = search(cm);
      const sel = view.state.selection.main, line = view.state.doc.lineAt(sel.head);
      pos.textContent = (sel.empty ? "" : TEXT.selected(sel.to - sel.from) + " · ") + TEXT.line.replace("{line}", line.number).replace("{col}", sel.head - line.from + 1);
    },
    remove() {
      const host = el.parentElement;
      el.remove();
      if (host && !host.querySelector(".nib-status")) host.classList.remove("nib-has-status");
    },
  };
}
