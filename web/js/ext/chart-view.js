// The chart on screen: the drawing, the hover and keyboard readout, and the options panel. Every change of an option
// is written into the block's text through an editor transaction.
import { icon } from "../icons.js";
import { findFences } from "../extensions.js";
import { diffChange } from "../ext-host.js";
import { locale } from "../i18n.js";
import { closeAll, popover } from "./table-menu.js";
import { GROUPS, LANG, MAX_SERIES, TYPES, chartData, noteTables, parseChart, setOption, sourceOf } from "./chart-model.js";
import { chartSvg } from "./chart-svg.js";
import { TEXT } from "./chart.js";

export const closePanels = () => { closeAll(); hideTip(); };

const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const decimal = () => { try { return (1.1).toLocaleString(locale()).charAt(1) || "."; } catch { return "."; } };
const formats = () => ({
  format: (v) => new Intl.NumberFormat(locale(), { maximumFractionDigits: 2 }).format(v),
  short: (v) => new Intl.NumberFormat(locale(), Math.abs(v) >= 10000 ? { notation: "compact", maximumFractionDigits: 1 } : { maximumFractionDigits: 2 }).format(v),
});

/** The nth chart block of `body` whose text is `source` (by position first). */
function blockAt(body, index, source) {
  const trim = (s) => s.replace(/^[ \t]+/gm, "").replace(/\n+$/, "");
  const all = findFences(body, LANG);
  const same = (f) => f && trim(body.slice(f.from, f.to)) === trim(source);
  return same(all[index]) ? all[index] : all.find(same) || null;
}

function resolve(state, body) {
  const spec = parseChart(state.source);
  const block = blockAt(body, state.index, state.source);
  const source = sourceOf(spec, body, block?.fenceFrom);
  return { spec, block, data: chartData(spec, source, { decimal: decimal(), other: TEXT.other, countName: TEXT.count }) };
}

const describe = (spec, data, format) => {
  const points = data.labels.slice(0, 30).map((l, i) => `${data.xs ? format(data.xs[i]) : l}: ${data.series.map((s) => (s.values[i] === null ? "–" : (data.series.length > 1 ? s.name + " " : "") + format(s.values[i]))).join(", ")}`);
  return `${TEXT[spec.type]} ${TEXT.chart}. ${data.y.join(", ") || TEXT.count} ${TEXT.by} ${data.x}. ${points.join("; ")}`;
};

export function createChart(api) {
  const el = make("div", "nib-chart-box");
  const figure = make("figure", "nib-chart diagram");
  figure.tabIndex = 0;
  const said = make("span", "nib-chart-say");
  said.setAttribute("aria-live", "polite");
  const edit = make("button", "nib-chart-edit");
  edit.type = "button";
  edit.innerHTML = icon("sliders", 15);
  el.append(figure, edit, said);
  const state = el._chart = { api, figure, edit, said, source: "", index: 0, doc: null, width: 0, at: -1, key: "" };
  edit.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); openPanel(el); });
  edit.addEventListener("mousedown", (e) => e.preventDefault());
  figure.addEventListener("pointermove", (e) => {
    const m = e.target.closest?.(".ch-m");
    if (m) showTip(m.dataset.tip, e.clientX, e.clientY); else hideTip();
  });
  figure.addEventListener("pointerleave", hideTip);
  figure.addEventListener("blur", () => { hideTip(); state.at = -1; figure.querySelector(".ch-on")?.classList.remove("ch-on"); });
  figure.addEventListener("keydown", (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (e.key === "Escape") { hideTip(); return; }
    if (!step) return;
    const marks = figure.querySelectorAll(".ch-m");
    if (!marks.length) return;
    e.preventDefault();
    figure.querySelector(".ch-on")?.classList.remove("ch-on");
    state.at = (state.at + step + marks.length) % marks.length;
    const m = marks[state.at], r = m.getBoundingClientRect();
    m.classList.add("ch-on");
    showTip(m.dataset.tip, r.left + r.width / 2, r.top);
    said.textContent = m.dataset.tip;
  });
  if (typeof ResizeObserver === "function") new ResizeObserver(([entry]) => {
    const w = Math.round(entry.contentRect.width);
    if (w > 40 && Math.abs(w - state.width) > 8) { state.width = w; requestAnimationFrame(() => draw(el)); }
  }).observe(figure);
  return el;
}

export function update(el, next) {
  Object.assign(el._chart, next);
  draw(el);
}

function draw(el) {
  const state = el._chart, { api, figure, edit } = state;
  const body = state.doc ?? api.note.body();
  const { spec, data } = resolve(state, body);
  // only the open note's own chart can be changed, and not from a note embedded in it
  edit.hidden = state.embedded || (state.doc != null && state.doc !== api.note.body()) || api.note.id() == null;
  edit.setAttribute("aria-label", TEXT.edit);
  edit.title = TEXT.edit;
  const width = Math.min(state.width || 600, 900);
  const key = JSON.stringify([spec, data, width, locale()]);
  if (key === state.key) return;
  state.key = key;
  state.at = -1;
  hideTip();
  if (data.error) {
    figure.removeAttribute("aria-label");
    const box = make("div", "nib-chart-empty");
    box.innerHTML = icon("barChart", 16);
    box.append(make("span", "", { none: TEXT.noTable, missing: TEXT.missing, values: TEXT.noValues }[data.error]));
    figure.replaceChildren(box);
    return;
  }
  const { format, short } = formats();
  figure.innerHTML = chartSvg(spec, data, { width, format, short, describe: describe(spec, data, format) });
  // the app has its own readout: the native tooltip of <title> would double it (exports keep it)
  for (const t of figure.querySelectorAll("title")) { t.parentNode.dataset.tip = t.textContent; t.remove(); }
}

// ── Readout ──
let tip = null;
function showTip(text, x, y) {
  if (!tip) { tip = make("div", "nib-chart-tip"); tip.setAttribute("aria-hidden", "true"); }
  if (!tip.isConnected) document.body.append(tip);
  if (tip.textContent !== text) tip.textContent = text;
  const w = tip.offsetWidth;
  tip.style.left = Math.max(8, Math.min(x - w / 2, innerWidth - w - 8)) + "px";
  tip.style.top = Math.max(8, y - tip.offsetHeight - 10) + "px";
}
function hideTip() { tip?.remove(); }

// ── Options panel ──
function write(el, key, value) {
  const state = el._chart, { api } = state;
  const body = api.note.body(), block = blockAt(body, state.index, state.source);
  if (!block) return false;
  const old = body.slice(block.from, block.to);
  const indent = /^[ \t]*/.exec(body.slice(block.fenceFrom))[0];
  const plain = indent ? old.split("\n").map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l)).join("\n") : old;
  let next = setOption(plain, key, value);
  if (indent) next = next.split("\n").map((l) => (l ? indent + l : l)).join("\n");
  const c = diffChange(old, next);
  api.note.replaceRange(block.from + c.from, block.from + c.to, c.insert);
  if (api.note.body() === body) return false;   // read-only
  state.source = next;
  if (state.doc != null) state.doc = api.note.body();
  draw(el);
  return true;
}

function openPanel(el) {
  const state = el._chart;
  popover(state.edit, (panel) => fillPanel(el, panel), { label: TEXT.edit, className: "ch-pop" });
}

function fillPanel(el, panel) {
  const state = el._chart;
  const body = state.api.note.body();
  const { spec, data } = resolve(state, body);
  const focused = panel.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  const set = (key, value) => { if (write(el, key, value)) fillPanel(el, panel); };

  const head = make("div", "ch-head");
  head.innerHTML = `<span class="ch-badge">${icon("barChart", 18)}</span>`;
  head.append(make("strong", "", TEXT.chart));
  const rows = [head];
  const row = (glyph, label, control, inline = false) => {
    const box = make("div", "ch-row" + (inline ? " inline" : ""));
    const name = make("div", "ch-label");
    name.innerHTML = icon(glyph, 16);
    name.append(make("span", "", label));
    box.append(name, control);
    rows.push(box);
  };
  const button = (cls, key, pressed, run, label) => {
    const b = make("button", cls, label);
    b.type = "button";
    b.dataset.key = key;
    if (pressed !== null) b.setAttribute("aria-pressed", String(pressed));
    b.addEventListener("click", run);
    return b;
  };
  const chips = (items) => { const box = make("div", "ch-chips"); box.append(...items); return box; };

  const types = make("div", "ch-types");
  const glyphs = { bar: "barChart", line: "chart", area: "areaChart", scatter: "scatterChart", pie: "pieChart", donut: "donutChart" };
  types.append(...TYPES.map((t) => {
    const b = button("ch-type", "type:" + t, spec.type === t, () => set("type", t));
    b.innerHTML = icon(glyphs[t], 18);
    b.append(make("span", "", TEXT[t]));
    return b;
  }));
  row("layers", TEXT.type, types);

  if (!spec.inline) {
    const named = [...new Set(noteTables(body).map((t) => t.name).filter(Boolean))];
    row("table", TEXT.data, chips([
      button("ch-chip", "data:", !spec.data, () => set("data", ""), TEXT.nearest),
      ...named.map((n) => button("ch-chip", "data:" + n, spec.data.toLowerCase() === n.toLowerCase(), () => set("data", n), n)),
    ]));
  }
  if (data.columns) {
    row("type", TEXT.labelsFrom, chips(data.columns.map((c) => button("ch-chip", "x:" + c, c === data.x, () => set("x", c), c))));
    const pie = spec.type === "pie" || spec.type === "donut";
    const values = data.columns.map((c, i) => [c, data.numeric[i]]).filter(([c, num]) => num && c !== data.x);
    if (values.length) row("hash", TEXT.values, chips(values.map(([c]) => {
      const on = data.y.includes(c);
      const next = pie ? [c] : on ? data.y.filter((y) => y !== c) : [...data.y, c].slice(0, MAX_SERIES);
      return button("ch-chip", "y:" + c, on, () => set("y", next), c);
    })));
    const marks = data.error ? [] : pie ? data.labels : data.series.map((s) => s.name);
    if (marks.length) row("drop", TEXT.colors, chips(marks.map((name, i) => {
      const slot = spec.colors[i] || (i % MAX_SERIES) + 1;
      const b = button("ch-chip ch-color", "color:" + i, null, () => {
        const colors = marks.map((_, j) => spec.colors[j] || (j % MAX_SERIES) + 1);
        colors[i] = (slot % MAX_SERIES) + 1;
        set("colors", colors);
      });
      b.setAttribute("aria-label", `${TEXT.color}: ${name}`);
      const dot = make("i", "ch-dot");
      dot.style.background = `var(--chart-${slot})`;
      b.append(dot, make("span", "", name));
      return b;
    })));
    if (spec.type !== "scatter") row("sigma", TEXT.group, chips(["", ...GROUPS].map((g) => button("ch-chip", "group:" + g, spec.group === g, () => set("group", g), g ? TEXT[g] : TEXT.auto))));
  }
  const toggle = (key, glyph, label, on) => {
    const s = button("switch", key, null, () => set(key, on ? "off" : "on"));
    s.setAttribute("role", "switch");
    s.setAttribute("aria-checked", String(on));
    s.setAttribute("aria-label", label);
    row(glyph, label, s, true);
  };
  toggle("legend", "bullets", TEXT.legend, spec.legend);
  toggle("labels", "hash", TEXT.valueLabels, spec.labels);
  const title = make("input", "nt-input");
  title.value = spec.title;
  title.maxLength = 120;
  title.dataset.key = "title";
  title.setAttribute("aria-label", TEXT.title);
  title.addEventListener("change", () => set("title", title.value.trim()));
  title.addEventListener("keydown", (e) => { if (e.key === "Enter") set("title", title.value.trim()); });
  row("type", TEXT.title, title);

  panel.replaceChildren(...rows);
  if (focused) panel.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}

// ── New charts ──
/** A block for the table around or above `pos`, placed after it; with no table, an example with its own values. */
export function makeChart(api, pos, table = null) {
  const body = api.note.body();
  const t = table || noteTables(body).filter((x) => x.from <= pos).at(-1);
  let at = t ? t.to : pos;
  for (const f of findFences(body, "")) if (at > f.fenceFrom && at < f.fenceTo) at = f.fenceTo;
  // the end of the line, past a caption that belongs to the table
  const nl = body.indexOf("\n", at && body[at - 1] === "\n" ? at - 1 : at);
  at = nl < 0 ? body.length : nl;
  if (t) { const caption = /^\n\s*(?:Table)?:[ \t]+[^\n]*/.exec(body.slice(at)); if (caption) at += caption[0].length; }
  const inner = t ? "type: bar\n" + (t.name ? `data: ${t.name}\n` : "") : "type: bar\n---\nJan, 12\nFeb, 19\nMar, 9\n";
  const after = body[at + 1] === "\n" || at >= body.length - 1 ? "" : "\n";
  api.note.replaceRange(at, at, (at ? "\n\n" : "") + "```" + LANG + "\n" + inner + "```" + after);
}
