// The first-party extensions. Only metadata lives here; each module is imported when it is enabled (and, for block renderers, first seen).
import { defineExtension } from "./extensions.js";
import { i18nObject, f, tx, txn } from "./i18n.js";

export const EXT_TEXT = i18nObject("ext-defs", {
  mermaidName: "Mermaid diagrams", mermaidDescription: "Draw flowcharts, sequence and other diagrams from ```mermaid blocks.",
  mathName: "Math", mathDescription: "Typeset $inline$ and $$block$$ formulas with KaTeX.",
  kanbanName: "Kanban boards", kanbanDescription: "Show notes with `kanban: true` as a board of draggable cards.",
  drawName: "Drawing", drawDescription: "Sketch diagrams on a whiteboard stored inside the note.",
  presentName: "Presentations", presentDescription: "Turn a note into full-screen slides.",
});
// name/description stay getters so they follow the language.
const text = (id) => ({ get name() { return EXT_TEXT[id + "Name"]; }, get description() { return EXT_TEXT[id + "Description"]; } });

const def = (id, rest) => defineExtension(Object.defineProperties({ id, ...rest }, Object.getOwnPropertyDescriptors(text(id))));

export function defineBuiltinExtensions() {
  def("mermaid", { icon: "flow", size: "≈ 2.7 MB when used", lazy: true, langs: ["mermaid"], load: () => import("./ext/mermaid.js") });
  def("math", { icon: "sigma", size: "≈ 270 KB when used", load: () => import("./ext/math.js") });
  def("kanban", { icon: "board", size: "≈ 25 KB", load: () => import("./ext/kanban.js") });
  def("draw", { icon: "pen", size: "≈ 45 KB", langs: ["nib-draw"], load: () => import("./ext/draw.js") });
  def("present", { icon: "window", size: "≈ 15 KB", load: () => import("./ext/present.js") });
}
