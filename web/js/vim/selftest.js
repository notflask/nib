// Vim mode in the app's selftest, against the live editor with Vim keys on; puts the text back.
import { Vim, getCM } from "@replit/codemirror-vim";

export async function vimSelftest({ check, sleep, editor }) {
  const view = editor.view, was = view.state.doc.toString(), cm = getCM(view);
  if (!cm) return check("vim · editor has Vim", false);
  const keys = (...list) => { for (const k of list) Vim.handleKey(cm, k, "mapping"); };
  const put = (text, at) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: at } });
  const doc = () => view.state.doc.toString();
  put("- [ ] task\n\n```js\nlet a;\n```\n", 6);
  keys("g", "x");
  check("vim · gx ticks a task", doc().startsWith("- [x] task"));
  keys("y", "s", "i", "w", "*");
  check("vim · surround", doc().startsWith("- [x] *task*"));
  view.dispatch({ selection: { anchor: doc().indexOf("let") } });
  keys("g", "c", "c");
  check("vim · comment follows the block's language", doc().includes("// let a;"));
  keys("d", "i", "c");
  check("vim · code block object", doc().includes("```js\n```"));
  await sleep(200);
  check("vim · status line", !!view.dom.closest(".pane")?.querySelector(".nib-status"));
  keys("<Space>");
  await sleep(700);
  check("vim · leader card with icons", !!document.querySelector(".nib-whichkey .wk-item svg"));
  keys("<Esc>");
  check("vim · leader card closes", !document.querySelector(".nib-whichkey"));
  put(was, 0);
}
