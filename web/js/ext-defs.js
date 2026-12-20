// The first-party extensions. Only metadata lives here; each module is imported when it is enabled (and, for block renderers, first seen).
import { T as plotText } from "./ext/plot/strings.js";
import { defineExtension, applyExtConfig } from "./extensions.js";
import { i18nObject, f, tx, txn } from "./i18n.js";

export const EXT_TEXT = i18nObject("ext-defs", {
  mermaidName: "Mermaid diagrams", mermaidDescription: "Draw flowcharts, sequence and other diagrams from ```mermaid blocks.",
  mathName: "Math", mathDescription: "Typeset $inline$ and $$block$$ formulas with KaTeX.",
  kanbanName: "Kanban boards", kanbanDescription: "Show notes with `kanban: true` as a board of draggable cards.",
  drawName: "Drawing", drawDescription: "Sketch diagrams on a whiteboard stored inside the note.",
  presentName: "Presentations", presentDescription: "Turn a note into full-screen slides.",
  kanbanWidth: "Column width", kanbanDensity: "Card density", kanbanChips: "Show tags and due dates", kanbanDesc: "Show card descriptions",
  narrow: "Narrow", normal: "Normal", wide: "Wide", compact: "Compact", comfortable: "Comfortable",
  mermaidHeight: "Diagram height", mermaidLabel: "Show diagram label", hS: "Short", hM: "Medium", hL: "Tall", hAuto: "Unlimited",
  mathSize: "Formula size", mathAlign: "Block formulas", alCenter: "Centered", alLeft: "Left",
  drawHeight: "Drawing height in notes", drawGrid: "Start with snap to grid",
  presentSize: "Text size", sizeS: "Small", sizeM: "Normal", sizeL: "Large",
  presentTransition: "Slide transition", trNone: "None", trFade: "Fade", trSlide: "Slide",
  presentCenter: "Center slide content", presentProgress: "Show progress bar", presentCount: "Show slide counter",
});
// name/description stay getters so they follow the language.
const text = (id) => ({
  get name() { return id === "plot" ? plotText.name : EXT_TEXT[id + "Name"]; },
  get description() { return id === "plot" ? plotText.description : EXT_TEXT[id + "Description"]; },
});

const def = (id, rest) => defineExtension(Object.defineProperties({ id, ...rest }, Object.getOwnPropertyDescriptors(text(id))));

// Setting helpers: labels stay getters so they follow the language.
const seg = (key, label, dflt, options, labels = EXT_TEXT) => ({ key, type: "seg", default: dflt, get label() { return labels[label]; }, get options() { return options.map(([v, l]) => [v, labels[l]]); } });
const sw = (key, label, dflt, labels = EXT_TEXT) => ({ key, type: "switch", default: dflt, get label() { return labels[label]; } });

export function defineBuiltinExtensions() {
  def("plot", { icon: "chart", size: "≈ 580 KB", lazy: true, langs: ["plot"], load: () => import("./ext/plot.js"), settings: [
    seg("height", "height", "m", [["s", "short"], ["m", "medium"], ["l", "tall"]], plotText),
    seg("map", "map", "viridis", ["viridis", "plasma", "turbo", "coolwarm", "grayscale", "solid"].map(k => [k, k]), plotText),
    sw("grid", "grid", true, plotText),
    sw("layers", "layers", false, plotText),
    sw("axes", "axes", true, plotText),
    sw("rotate", "rotate", false, plotText),
  ] });
  def("mermaid", { icon: "flow", size: "≈ 2.7 MB when used", lazy: true, langs: ["mermaid"], load: () => import("./ext/mermaid.js"), settings: [
    seg("height", "mermaidHeight", "m", [["s", "hS"], ["m", "hM"], ["l", "hL"], ["auto", "hAuto"]]),
    sw("label", "mermaidLabel", true),
  ] });
  def("math", { icon: "sigma", size: "≈ 270 KB when used", load: () => import("./ext/math.js"), settings: [
    seg("size", "mathSize", "m", [["s", "sizeS"], ["m", "sizeM"], ["l", "sizeL"]]),
    seg("align", "mathAlign", "center", [["center", "alCenter"], ["left", "alLeft"]]),
  ] });
  def("kanban", { icon: "board", size: "≈ 25 KB", load: () => import("./ext/kanban.js"), settings: [
    seg("width", "kanbanWidth", "normal", [["narrow", "narrow"], ["normal", "normal"], ["wide", "wide"]]),
    seg("density", "kanbanDensity", "comfortable", [["compact", "compact"], ["comfortable", "comfortable"]]),
    sw("chips", "kanbanChips", true),
    sw("desc", "kanbanDesc", true),
  ] });
  def("draw", { icon: "pen", size: "≈ 45 KB", langs: ["nib-draw"], load: () => import("./ext/draw.js"), settings: [
    seg("height", "drawHeight", "m", [["s", "hS"], ["m", "hM"], ["l", "hL"]]),
    sw("grid", "drawGrid", false),
  ] });
  def("present", { icon: "window", size: "≈ 15 KB", load: () => import("./ext/present.js"), settings: [
    { key: "size", type: "seg", get label() { return EXT_TEXT.presentSize; }, default: "m",
      get options() { return [["s", EXT_TEXT.sizeS], ["m", EXT_TEXT.sizeM], ["l", EXT_TEXT.sizeL]]; } },
    { key: "transition", type: "seg", get label() { return EXT_TEXT.presentTransition; }, default: "slide",
      get options() { return [["none", EXT_TEXT.trNone], ["fade", EXT_TEXT.trFade], ["slide", EXT_TEXT.trSlide]]; } },
    { key: "center", type: "switch", get label() { return EXT_TEXT.presentCenter; }, default: false },
    { key: "progress", type: "switch", get label() { return EXT_TEXT.presentProgress; }, default: true },
    { key: "count", type: "switch", get label() { return EXT_TEXT.presentCount; }, default: true },
  ] });
  applyExtConfig();
}
