// The first-party extensions. Only metadata lives here; each module is imported when it is enabled (and, for block renderers, first seen).
import { defineExtension } from "./extensions.js";

export const EXT_TEXT = {
  mermaid: { name: "Mermaid diagrams", description: "Draw flowcharts, sequence and other diagrams from ```mermaid blocks." },
  math: { name: "Math", description: "Typeset $inline$ and $$block$$ formulas with KaTeX." },
  kanban: { name: "Kanban boards", description: "Show notes with `kanban: true` as a board of draggable cards." },
  draw: { name: "Drawing", description: "Sketch diagrams on a whiteboard stored inside the note." },
  present: { name: "Presentations", description: "Turn a note into full-screen slides." },
};

export function defineBuiltinExtensions() {
  defineExtension({ id: "mermaid", icon: "flow", size: "≈ 2.7 MB when used", lazy: true, langs: ["mermaid"], ...EXT_TEXT.mermaid, load: () => import("./ext/mermaid.js") });
  defineExtension({ id: "math", icon: "sigma", size: "≈ 270 KB when used", ...EXT_TEXT.math, load: () => import("./ext/math.js") });
  defineExtension({ id: "kanban", icon: "board", size: "≈ 25 KB", ...EXT_TEXT.kanban, load: () => import("./ext/kanban.js") });
  defineExtension({ id: "draw", icon: "pen", size: "≈ 45 KB", langs: ["nib-draw"], ...EXT_TEXT.draw, load: () => import("./ext/draw.js") });
  defineExtension({ id: "present", icon: "window", size: "≈ 15 KB", ...EXT_TEXT.present, load: () => import("./ext/present.js") });
}
