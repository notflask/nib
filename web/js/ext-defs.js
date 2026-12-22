// The first-party extensions. Only metadata lives here; each module is imported when it is enabled (and, for block renderers, first seen).
import { T as plotText } from "./ext/plot/strings.js";
import { defineExtension, applyExtConfig } from "./extensions.js";
import { i18nObject, f, tx, txn } from "./i18n.js";
import { T as langText } from "./ext/lang-check-strings.js";
import { parseServer } from "./ext/lang-check-core.js";

export const EXT_TEXT = i18nObject("ext-defs", {
  mermaidName: "Mermaid diagrams", mermaidDescription: "Draw flowcharts, sequence and other diagrams from ```mermaid blocks.",
  mathName: "Math", mathDescription: "Typeset $inline$ and $$block$$ formulas in LaTeX or Typst, with your own shorthands.",
  mathMode: "Formula language", mathLatex: "LaTeX", mathTypst: "Typst",
  mathPreambleLatex: "Your LaTeX definitions", mathPreambleTypst: "Your Typst definitions",
  mathHintLatex: "Shorthands for every formula: \\newcommand, \\renewcommand, \\def, \\DeclareMathOperator, or short: \\R := \\mathbb{R}. One per line, % starts a comment.",
  mathHintTypst: "Code placed before every formula: #let functions and values. After #let ul(x) = underline(x) you can write #ul[text] inside a formula. Typst loads on first use and takes a few seconds once.",
  mathPlaceholderLatex: "\\newcommand{\\R}{\\mathbb{R}}\n\\eps := \\varepsilon",
  mathPlaceholderTypst: "#let ul(body) = underline(offset: 2pt, body)",
  mathSnippets: "Formula snippets", mathSnippetList: "Your snippets",
  mathHintSnippets: "Inside a formula, // makes a fraction and Tab expands sum, int, lim, sqrt, matrix, cases and more. Add your own, one per line: trigger -> text (on Tab) or trigger => text (as you type). $1, $2 are fields, $0 the end.",
  kanbanName: "Kanban boards", kanbanDescription: "Show notes with `kanban: true` as a board of draggable cards.",
  drawName: "Drawing", drawDescription: "Sketch diagrams on a whiteboard stored inside the note.",
  tableName: "Database table", tableDescription: "Tables with column types, views and totals, stored inside the note.",
  chartName: "Charts", chartDescription: "Draw the numbers of a table as bar, line, area, scatter or pie charts.",
  presentName: "Presentations", presentDescription: "Turn a note into full-screen slides.",
  annotName: "Annotations", annotDescription: "Highlight passages and comment on them in the margin. Your note's text stays unchanged.",
  annotMargin: "Comment cards in the margin",
  kanbanWidth: "Column width", kanbanDensity: "Card density", kanbanChips: "Show tags and due dates", kanbanDesc: "Show card descriptions",
  narrow: "Narrow", normal: "Normal", wide: "Wide", compact: "Compact", comfortable: "Comfortable",
  mermaidHeight: "Diagram height", mermaidLabel: "Show diagram label", hS: "Short", hM: "Medium", hL: "Tall", hAuto: "Unlimited",
  mathNumbering: "Number block equations", mathColor: "Formula color", colText: "Text", colAccent: "Accent", mathSpacing: "Block spacing", spTight: "Tight", spNormal: "Normal", spRoomy: "Roomy",
  mathSize: "Formula size", mathAlign: "Block formulas", alCenter: "Centered", alLeft: "Left",
  drawHeight: "Drawing height in notes", drawGrid: "Start with snap to grid",
  presentTheme: "Theme", themeLight: "Light", themeDark: "Dark", presentSize: "Text size", sizeAuto: "Auto", sizeS: "Small", sizeM: "Normal", sizeL: "Large",
  presentTransition: "Slide transition", trNone: "None", trFade: "Fade", trSlide: "Slide", trZoom: "Zoom",
  presentCenter: "Center slide content", presentProgress: "Show progress bar", presentCount: "Show slide counter",
});
const OWN = { plot: plotText, langcheck: langText };   // extensions that keep their strings in their own file
// name/description stay getters so they follow the language.
const text = (id) => ({
  get name() { return OWN[id]?.name ?? EXT_TEXT[id + "Name"]; },
  get description() { return OWN[id]?.description ?? EXT_TEXT[id + "Description"]; },
});

const def = (id, rest) => defineExtension(Object.defineProperties({ id, ...rest }, Object.getOwnPropertyDescriptors(text(id))));

// Setting helpers: labels stay getters so they follow the language.
const seg = (key, label, dflt, options, labels = EXT_TEXT) => ({ key, type: "seg", default: dflt, get label() { return labels[label]; }, get options() { return options.map(([v, l]) => [v, labels[l]]); } });
const sw = (key, label, dflt, labels = EXT_TEXT) => ({ key, type: "switch", default: dflt, get label() { return labels[label]; } });

const LATEX_STARTER = String.raw`% Number sets and shorthands
\newcommand{\R}{\mathbb{R}}
\newcommand{\N}{\mathbb{N}}
\newcommand{\Z}{\mathbb{Z}}
\newcommand{\Q}{\mathbb{Q}}
\newcommand{\C}{\mathbb{C}}
\newcommand{\eps}{\varepsilon}
\newcommand{\abs}[1]{\left|#1\right|}
\newcommand{\norm}[1]{\left\lVert#1\right\rVert}
\newcommand{\set}[1]{\left\{#1\right\}}
\newcommand{\dd}{\,\mathrm{d}}
\newcommand{\dv}[2]{\frac{\mathrm{d}#1}{\mathrm{d}#2}}
\newcommand{\pdv}[2]{\frac{\partial #1}{\partial #2}}
\newcommand{\vv}[1]{\vec{#1}}
\newcommand{\E}{\mathbb{E}}
\DeclareMathOperator{\rank}{rank}
\DeclareMathOperator{\tr}{tr}
\DeclareMathOperator{\Var}{Var}
\DeclareMathOperator{\argmax}{arg\,max}
\DeclareMathOperator{\argmin}{arg\,min}`;
const TYPST_STARTER = `// Shorthands. Use them as #ul[text] or inside formulas: $ul(x) eps$
#let ul(body) = underline(offset: 2pt, stroke: 0.4pt, body)
#let eps = $epsilon.alt$
#let dd = $dif$
#let dv(f, x) = $(dif #f) / (dif #x)$
#let pdv(f, x) = $(partial #f) / (partial #x)$
#let vv(x) = $arrow(#x)$
#let setof(x, cond) = $lr({ #x mid(|) #cond })$
#let limn = $lim_(n -> oo)$
#let rank = math.op("rank")
#let tr = math.op("tr")`;

/** What the typed address means, shown below the field. */
function serverNote(value) {
  const s = parseServer(value);
  if (!s) return "";
  if (s.error) return s.error === "insecure" ? langText.serverInsecure : langText.serverInvalid;
  return s.public ? langText.serverPublic : s.local ? "" : langText.serverRemote;
}

export function defineBuiltinExtensions() {
  def("plot", { icon: "chart", size: "≈ 580 KB", lazy: true, langs: ["plot"], load: () => import("./ext/plot.js"), settings: [
    seg("height", "height", "m", [["s", "short"], ["m", "medium"], ["l", "tall"]], plotText),
    seg("map", "map", "viridis", ["viridis", "plasma", "turbo", "coolwarm", "grayscale", "solid"].map(k => [k, k]), plotText),
    sw("grid", "grid", true, plotText),
    sw("layers", "layers", false, plotText),
    sw("axes", "axes", true, plotText),
    sw("rotate", "rotate", true, plotText),
    seg("speed", "spinSpeed", "normal", [["slow", "slow"], ["normal", "normal"], ["fast", "fast"]], plotText),
    seg("controls", "controls", "hover", [["always", "ctrlAlways"], ["hover", "ctrlHover"], ["hidden", "ctrlHidden"]], plotText),
    sw("title", "showTitle", false, plotText),
    sw("frame", "frame", true, plotText),
    sw("exports", "exports", true, plotText),
    sw("readout", "readout", true, plotText),
  ] });
  def("mermaid", { icon: "flow", size: "≈ 2.7 MB when used", lazy: true, langs: ["mermaid"], load: () => import("./ext/mermaid.js"), settings: [
    seg("height", "mermaidHeight", "m", [["s", "hS"], ["m", "hM"], ["l", "hL"], ["auto", "hAuto"]]),
    sw("label", "mermaidLabel", true),
  ] });
  def("math", { icon: "sigma", size: "≈ 270 KB, Typst ≈ 9 MB when used", load: () => import("./ext/math.js"), settings: [
    seg("mode", "mathMode", "latex", [["latex", "mathLatex"], ["typst", "mathTypst"]]),
    seg("size", "mathSize", "m", [["s", "sizeS"], ["m", "sizeM"], ["l", "sizeL"]]),
    seg("align", "mathAlign", "center", [["center", "alCenter"], ["left", "alLeft"]]),
    sw("numbering", "mathNumbering", true),
    seg("color", "mathColor", "text", [["text", "colText"], ["accent", "colAccent"]]),
    seg("spacing", "mathSpacing", "normal", [["tight", "spTight"], ["normal", "spNormal"], ["roomy", "spRoomy"]]),
    sw("snippets", "mathSnippets", true),
    { key: "snippetList", type: "text", lang: "latex", default: "", when: (c) => c.snippets,
      get label() { return EXT_TEXT.mathSnippetList; }, get hint() { return EXT_TEXT.mathHintSnippets; }, placeholder: "RR -> \\mathbb{R}\n;a => \\alpha\nddx -> \\frac{d}{d$1} $0" },
    { key: "preambleLatex", type: "text", lang: "latex", default: "", when: (c) => c.mode !== "typst", starter: LATEX_STARTER,
      get label() { return EXT_TEXT.mathPreambleLatex; }, get hint() { return EXT_TEXT.mathHintLatex; }, get placeholder() { return EXT_TEXT.mathPlaceholderLatex; } },
    { key: "preambleTypst", type: "text", lang: "typst", default: "", when: (c) => c.mode === "typst", starter: TYPST_STARTER,
      get label() { return EXT_TEXT.mathPreambleTypst; }, get hint() { return EXT_TEXT.mathHintTypst; }, get placeholder() { return EXT_TEXT.mathPlaceholderTypst; } },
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
  def("table", { icon: "table", size: "≈ 75 KB", langs: ["nib-table"], load: () => import("./ext/table.js") });
  def("chart", { icon: "barChart", size: "≈ 25 KB", langs: ["nib-chart"], load: () => import("./ext/chart.js") });
  def("present", { icon: "window", size: "≈ 15 KB", load: () => import("./ext/present.js"), settings: [
    seg("theme", "presentTheme", "auto", [["auto", "sizeAuto"], ["light", "themeLight"], ["dark", "themeDark"]]),
    { key: "size", type: "seg", get label() { return EXT_TEXT.presentSize; }, default: "auto",
      get options() { return [["auto", EXT_TEXT.sizeAuto], ["s", EXT_TEXT.sizeS], ["m", EXT_TEXT.sizeM], ["l", EXT_TEXT.sizeL]]; } },
    { key: "transition", type: "seg", get label() { return EXT_TEXT.presentTransition; }, default: "slide",
      get options() { return [["none", EXT_TEXT.trNone], ["fade", EXT_TEXT.trFade], ["slide", EXT_TEXT.trSlide], ["zoom", EXT_TEXT.trZoom]]; } },
    { key: "center", type: "switch", get label() { return EXT_TEXT.presentCenter; }, default: false },
    { key: "progress", type: "switch", get label() { return EXT_TEXT.presentProgress; }, default: true },
    { key: "count", type: "switch", get label() { return EXT_TEXT.presentCount; }, default: true },
  ] });
  def("annot", { icon: "comment", size: "≈ 40 KB", load: () => import("./ext/annot.js"), settings: [
    sw("margin", "annotMargin", true),
  ] });
  // Off until the user wants it: nothing about a note is sent anywhere unless a server is entered and switched on.
  def("langcheck", { icon: "spell", size: "≈ 20 KB", defaultEnabled: false, load: () => import("./ext/lang-check.js"), settings: [
    { key: "server", icon: "globe", type: "input", local: true, resets: "useServer", default: "", placeholder: "http://localhost:8081", get label() { return langText.server; }, get hint() { return langText.serverHint; }, note: serverNote },
    { key: "useServer", icon: "shield", type: "switch", local: true, default: false, get label() { return langText.useServer; }, get hint() { return langText.useServerHint; } },
    { key: "language", icon: "spell", type: "seg", default: "auto", get label() { return langText.language; },
      get options() { return [["auto", langText.auto], ["de", "Deutsch"], ["en", "English"], ["uk", "Українська"], ["ru", "Русский"]]; } },
    { key: "german", icon: "type", type: "seg", default: "de-DE", get label() { return langText.german; }, options: [["de-DE", "DE"], ["de-AT", "AT"], ["de-CH", "CH"]] },
    { key: "english", icon: "type", type: "seg", default: "en-US", get label() { return langText.english; }, options: [["en-US", "US"], ["en-GB", "GB"]] },
    { key: "dictionary", icon: "notebook", type: "list", get label() { return langText.dictionary; }, get hint() { return langText.dictionaryEmpty; } },
    { key: "rulesOff", icon: "eyeOff", type: "list", get label() { return langText.rulesOff; }, get hint() { return langText.rulesOffEmpty; } },
  ] });
  applyExtConfig();
}
