// The lecture-script look of the PDF export, as a Typst prelude. Black and white, New Computer Modern,
// numbered headings and boxes. The look follows the LaTeX lecture notes most students know.
import { typstString as str } from "./latex.js";

export const PAPERS = ["a4", "a5", "us-letter"];
export const SIZES = [10, 11, 12];

const LIB = `
#let nib-box-count = counter("nib-box")
#let nib-box(kind, word, number, name, body) = {
  let proof = kind == "proof"
  let plain = proof or kind in ("example", "remark", "exercise", "solution")
  if number == auto and not proof { nib-box-count.step() }
  let label = {
    underline(offset: 2pt, stroke: 0.4pt)[#word#if not proof [ #if number == auto { context nib-box-count.display() } else { number }]]
    if name != [] [ (#name)]
    [:]
  }
  block(
    width: 100%, breakable: true, above: 1.3em, below: 1.3em,
    inset: if proof { 0pt } else if plain { (left: 9pt, y: 2pt) } else { 9pt },
    stroke: if proof { none } else if plain { (left: 1.2pt + nib-line) } else { 0.6pt + nib-line },
    fill: if plain { none } else { nib-tint },
    {
      block(sticky: true, below: 0.75em, strong(label))
      body
      if proof { h(1fr); sym.wj; sym.space.nobreak; $square.stroked$ }
    },
  )
}
// a callout or a collapsible section: titled, never numbered (theorem-like words get nib-box)
#let nib-callout(title, body) = block(
  width: 100%, breakable: true, above: 1.3em, below: 1.3em, inset: (left: 9pt, y: 3pt), stroke: (left: 1.2pt + nib-line),
  { block(sticky: true, below: 0.75em, strong(title)); body },
)
#let nib-rule() = align(center, line(length: 30%, stroke: 0.5pt + nib-line))
#let nib-task(done) = {
  box(width: 0.75em, height: 0.75em, stroke: 0.6pt + nib-ink, baseline: 0.05em,
    if done { place(center + horizon, text(0.75em)[$checkmark$]) })
  h(0.5em)
}
#let nib-table(aligns, head, cells) = block(width: 100%, above: 1.1em, below: 1.1em, align(center, table(
  columns: head.len(), align: aligns, inset: (x: 8pt, y: 5pt),
  stroke: (_, y) => (top: if y == 0 { 0.9pt + nib-ink } else if y == 1 { 0.5pt + nib-ink } else { 0pt }, bottom: 0.9pt + nib-ink),
  table.header(..head.map(strong)), ..cells,
)))
// pictures keep their own size, but never exceed the text width or most of a page
#let nib-image(path, width, alt) = if width == auto {
  layout(size => {
    let own = measure(image(path))
    let k = calc.min(1, size.width / own.width, 16cm / own.height)
    image(path, width: own.width * k, alt: alt)
  })
} else { image(path, width: width, alt: alt) }
#let nib-eq(body) = { set math.equation(numbering: "(1)"); body }
#let nib-tag(tag, body) = { set math.equation(numbering: (..) => "(" + tag + ")"); body; counter(math.equation).update(n => n - 1) }
// a formula that could not be converted: its source, visibly marked
#let nib-unset(src, display) = if display {
  block(width: 100%, inset: 6pt, stroke: (paint: nib-line, dash: "dashed"), raw(src, block: false))
} else { box(stroke: (bottom: (paint: nib-line, dash: "dashed")), raw(src)) }
`;

/**
 * options: { dark, paper, size, lang, toc, numbered, preamble, title, date (a ready string) }
 */
export function prelude({ dark, paper, size, lang, preamble = "" }) {
  const ink = dark ? "#e4e1da" : "#111111";
  const page = dark ? "#19191b" : "#ffffff";
  return `#let nib-ink = rgb("${ink}")
#let nib-line = rgb("${dark ? "#77736c" : "#777777"}")
#let nib-tint = rgb("${dark ? "#222225" : "#f6f6f4"}")
#set page(paper: "${PAPERS.includes(paper) ? paper : "a4"}", margin: ${paper === "a5" ? "1.5cm" : "2.2cm"}, numbering: "1", fill: rgb("${page}"))
#set text(font: "New Computer Modern", size: ${SIZES.includes(size) ? size : 11}pt, lang: "${/^[a-z]{2}$/.test(lang) ? lang : "en"}", fill: nib-ink)
#set par(justify: true)
#set line(stroke: nib-ink)
#set table(stroke: nib-ink)
#set raw(theme: none)
#show raw: set text(font: "DejaVu Sans Mono")
#show raw.where(block: true): it => {
  show raw.line: line => { box(width: 2.2em, text(fill: nib-line, str(line.number))); line.body }
  block(width: 100%, inset: (left: 0.5em, y: 4pt), stroke: (left: 0.6pt + nib-line), it)
}
#show heading: set block(above: 1.8em, below: 1em)
#show heading.where(level: 1): set block(above: 2.1em, below: 1.2em)
#show link: it => underline(offset: 2pt, stroke: 0.4pt + nib-line, it)
#show quote.where(block: true): set pad(x: 1.2em)
${LIB}
${preamble}
`;
}

/** Title block and table of contents. */
export function front({ title, date, toc, numbered }) {
  return `#set document(title: ${str(title)})
${numbered ? '#set heading(numbering: "1.1")' : ""}
#align(center)[
  #block(below: 0.6em, text(1.7em)[#${str(title)}])
  #text(0.95em)[#${str(date)}]
]
#line(length: 100%, stroke: 0.4pt + nib-ink)
${toc ? "#v(0.5em)\n#outline(depth: 3, indent: auto)\n#v(0.8em)\n#line(length: 100%, stroke: 0.4pt + nib-ink)" : ""}
`;
}
