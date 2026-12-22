// The drawing: chart data -> an SVG string. Light colours are written into the marks, so exports and shared pages
// need no stylesheet; in the app the classes (ch-s1 … ch-s8) take the theme's colours.
import { chartData, parseChart, sourceOf } from "./chart-model.js";

const LIGHT = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
const INK = "#1D1B18", SOFT = "#5E594F", GRID = "#1D1B181f", SURFACE = "#FDFCFA";
const FONT = 12;


const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const n = (v) => Number(v.toFixed(2));

/** A generous estimate of a text's width, so that nothing overlaps whatever the font turns out to be. */
export function textWidth(s, size = FONT) {
  let w = 0;
  for (const c of String(s)) {
    w += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}]/u.test(c) ? 1.05
      : /[ilj.,:;'|!() ]/.test(c) ? 0.34 : /[mwMW@%—]/.test(c) ? 0.95 : /[A-ZА-ЯÄÖÜ]/.test(c) ? 0.72 : 0.6;
  }
  return w * size;
}
export function fit(s, max, size = FONT) {
  s = String(s).replace(/\s+/g, " ");
  if (textWidth(s, size) <= max) return s;
  const chars = [...s];
  while (chars.length && textWidth(chars.join("") + "…", size) > max) chars.pop();
  return chars.length ? chars.join("").trimEnd() + "…" : "";
}

export function niceTicks(lo, hi, count = 5) {
  if (hi === lo) hi = lo + (Math.abs(lo) || 1);
  const raw = (hi - lo) / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
  const first = Math.floor(lo / step + 1e-9), last = Math.ceil(hi / step - 1e-9);
  return Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
}

const text = (x, y, s, { anchor = "start", fill = SOFT, cls = "ch-text", weight, size = FONT } = {}) =>
  `<text x="${n(x)}" y="${n(y)}" class="${cls}" fill="${fill}" font-size="${size}" font-family="Geist, system-ui, sans-serif"${anchor === "start" ? "" : ` text-anchor="${anchor}"`}${weight ? ` font-weight="${weight}"` : ""}>${esc(s)}</text>`;

/** A bar with a rounded free end, square on the baseline. */
function barPath(x, y, w, h, side) {
  const r = Math.min(4, w / 2, h / 2);
  if (side === "up") return `M${n(x)} ${n(y + h)}V${n(y + r)}Q${n(x)} ${n(y)} ${n(x + r)} ${n(y)}H${n(x + w - r)}Q${n(x + w)} ${n(y)} ${n(x + w)} ${n(y + r)}V${n(y + h)}Z`;
  if (side === "down") return `M${n(x)} ${n(y)}V${n(y + h - r)}Q${n(x)} ${n(y + h)} ${n(x + r)} ${n(y + h)}H${n(x + w - r)}Q${n(x + w)} ${n(y + h)} ${n(x + w)} ${n(y + h - r)}V${n(y)}Z`;
  if (side === "right") return `M${n(x)} ${n(y)}H${n(x + w - r)}Q${n(x + w)} ${n(y)} ${n(x + w)} ${n(y + r)}V${n(y + h - r)}Q${n(x + w)} ${n(y + h)} ${n(x + w - r)} ${n(y + h)}H${n(x)}Z`;
  return `M${n(x + w)} ${n(y)}H${n(x + r)}Q${n(x)} ${n(y)} ${n(x)} ${n(y + r)}V${n(y + h - r)}Q${n(x)} ${n(y + h)} ${n(x + r)} ${n(y + h)}H${n(x + w)}Z`;
}

/** Items flow into rows; returns { height, svg }. */
function legendRows(items, width, top) {
  let x = 0, y = top, svg = "";
  for (const it of items) {
    const label = fit(it.label, width - 18);
    const w = 16 + textWidth(label) + 16;
    if (x && x + w - 16 > width) { x = 0; y += 20; }
    svg += swatch(x, y + 3, it.slot) + text(x + 16, y + 13, label);
    x += w;
  }
  return { height: items.length ? y - top + 24 : 0, svg };
}
const swatch = (x, y, slot) => `<rect x="${n(x)}" y="${n(y)}" width="10" height="10" rx="3" class="ch-fill ch-s${slot}" fill="${LIGHT[slot - 1]}"/>`;

/**
 * spec: parseChart(), data: chartData(). `format(value)` writes numbers. `describe` becomes the text for screen
 * readers. Marks carry their text in <title> (hover) and class "ch-m".
 */
export function chartSvg(spec, data, { width = 600, format = String, short = format, describe = "" } = {}) {
  width = Math.round(Math.max(240, width));
  const slot = (i) => spec.colors[i] || (i % 8) + 1;
  const pie = spec.type === "pie" || spec.type === "donut";
  let out = "", top = 4;
  if (spec.title) { out += text(0, top + 14, fit(spec.title, width, 14), { fill: INK, size: 14, weight: 600 }); top += 28; }
  const mark = (tag, attrs, i, tip) => `<${tag} ${attrs} class="ch-m ch-fill ch-s${slot(i)}" fill="${LIGHT[slot(i) - 1]}"><title>${esc(tip)}</title></${tag}>`;
  let height;

  if (pie) {
    const values = data.series[0].values, total = values.reduce((a, b) => a + b, 0);
    const side = width >= 440;
    const size = Math.min(side ? 240 : width, 240), r = size / 2 - 2, inner = spec.type === "donut" ? r * 0.6 : 0;
    const cx = side ? size / 2 : width / 2, cy = top + size / 2;
    const point = (a, rad) => [cx + rad * Math.sin(a), cy - rad * Math.cos(a)].map(n).join(" ");
    let a = 0;
    values.forEach((v, i) => {
      const sweep = (v / total) * Math.PI * 2, b = a + Math.min(sweep, Math.PI * 2 - 0.0001);
      const big = sweep > Math.PI ? 1 : 0;
      const d = inner
        ? `M${point(a, r)}A${n(r)} ${n(r)} 0 ${big} 1 ${point(b, r)}L${point(b, inner)}A${n(inner)} ${n(inner)} 0 ${big} 0 ${point(a, inner)}Z`
        : `M${n(cx)} ${n(cy)}L${point(a, r)}A${n(r)} ${n(r)} 0 ${big} 1 ${point(b, r)}Z`;
      const percent = Math.round((v / total) * 100) + "%";
      out += mark("path", `d="${d}" stroke="${SURFACE}" stroke-width="2"`, i, `${data.labels[i]}: ${format(v)} (${percent})`);
      if (spec.labels && sweep > 0.42) {
        const [x, y] = point(a + sweep / 2, inner ? (r + inner) / 2 : r * 0.66).split(" ").map(Number);
        // on its own chip of surface colour, so it reads on every hue
        const w = textWidth(percent, 11) + 8;
        out += `<rect x="${n(x - w / 2)}" y="${n(y - 8)}" width="${n(w)}" height="16" rx="8" class="ch-chip" fill="${SURFACE}"/>` + text(x, y + 4, percent, { anchor: "middle", fill: INK, size: 11 });
      }
      a += sweep;
    });
    if (inner) out += text(cx, cy + 5, fit(short(total), inner * 1.7, 16), { anchor: "middle", fill: INK, size: 16, weight: 600 });
    if (spec.legend) {
      const x = side ? size + 24 : 0, room = width - x, row = 22;
      let y = side ? top + Math.max(0, (size - values.length * row) / 2) : top + size + 12;
      values.forEach((v, i) => {
        const value = format(v), vw = textWidth(value);
        const lw = Math.min(room, 420);
        out += swatch(x, y + 5, slot(i)) + text(x + 18, y + 15, fit(data.labels[i], lw - 18 - vw - 14)) + text(x + lw, y + 15, value, { anchor: "end", fill: INK });
        y += row;
      });
      height = Math.max(top + size, y) + 4;
    } else height = top + size + 4;
  } else {
    const series = data.series, scatter = spec.type === "scatter", bar = spec.type === "bar";
    if (spec.legend && series.length > 1) {
      const l = legendRows(series.map((s, i) => ({ label: s.name, slot: slot(i) })), width, top);
      out += l.svg; top += l.height;
    }
    const all = series.flatMap((s) => s.values).filter((v) => v !== null);
    let lo = Math.min(...all), hi = Math.max(...all);
    if (bar || spec.type === "area") { lo = Math.min(0, lo); hi = Math.max(0, hi); }
    const ticks = niceTicks(lo, hi);
    lo = ticks[0]; hi = ticks.at(-1);
    const tip = (i, s, v) => `${data.labels[i]}${series.length > 1 || scatter ? " · " + s.name : ""}: ${format(v)}`;
    const count = data.labels.length;
    const yw = Math.ceil(Math.max(...ticks.map((t) => textWidth(short(t), 11)))) + 10;
    // long names or many bars: bars lie down and every name gets its own line
    const sideways = bar && (count > 24 || data.labels.some((l) => textWidth(l) > (width - yw) / count - 8) || ((width - yw) / count) * 0.76 < series.length * 6);

    if (sideways) {
      const names = Math.ceil(Math.min(width * 0.36, Math.max(...data.labels.map((l) => textWidth(l))) + 2));
      const thick = series.length > 1 ? 11 : 18, row = series.length * thick + (series.length - 1) * 2 + 10;
      const left = names + 10, right = spec.labels ? Math.ceil(Math.max(...all.map((v) => textWidth(short(v), 11)))) + 8 : 16;
      const w = width - left - right, px = (v) => left + ((v - lo) / (hi - lo)) * w;
      const bottom = top + count * row;
      ticks.forEach((t, i) => {
        out += `<line x1="${n(px(t))}" x2="${n(px(t))}" y1="${n(top)}" y2="${n(bottom)}" class="ch-grid" stroke="${GRID}"/>`;
        const gap = w / (ticks.length - 1), every = Math.max(1, Math.ceil((yw + 4) / gap));
        if (i % every === 0) out += text(px(t), bottom + 16, short(t), { anchor: "middle", size: 11 });
      });
      data.labels.forEach((label, i) => {
        out += text(names, top + i * row + row / 2 + 4, fit(label, names), { anchor: "end" });
        series.forEach((s, j) => {
          const v = s.values[i];
          if (v === null) return;
          const a = px(Math.min(0, v)), b = px(Math.max(0, v)), y = top + i * row + 5 + j * (thick + 2);
          out += mark("path", `d="${barPath(a, y, Math.max(1, b - a), thick, v < 0 ? "left" : "right")}"`, j, tip(i, s, v));
          if (spec.labels) out += text(v < 0 ? a - 5 : b + 5, y + thick / 2 + 4, short(v), { size: 11, anchor: v < 0 ? "end" : "start" });
        });
      });
      height = bottom + 22;
    } else {
      const left = yw, plotH = Math.round(Math.min(260, Math.max(170, width * 0.42)));
      top += spec.labels ? 12 : 4;
      const w = width - left - 8, bottom = top + plotH;
      const py = (v) => bottom - ((v - lo) / (hi - lo)) * plotH;
      for (const t of ticks) {
        out += `<line x1="${left}" x2="${width - 8}" y1="${n(py(t))}" y2="${n(py(t))}" class="ch-grid" stroke="${GRID}"/>`;
        out += text(left - 8, py(t) + 4, short(t), { anchor: "end", size: 11 });
      }
      if (scatter) {
        let xt = niceTicks(Math.min(...data.xs), Math.max(...data.xs), 6);
        const x0 = xt[0], x1 = xt.at(-1), px = (v) => left + 8 + ((v - x0) / (x1 - x0)) * (w - 24);
        const every = Math.max(1, Math.ceil((Math.max(...xt.map((t) => textWidth(short(t), 11))) + 10) / ((w - 24) / (xt.length - 1))));
        xt.forEach((t, i) => { if (i % every === 0) out += text(px(t), bottom + 16, short(t), { anchor: "middle", size: 11 }); });
        series.forEach((s, j) => s.values.forEach((v, i) => {
          if (v !== null) out += mark("circle", `cx="${n(px(data.xs[i]))}" cy="${n(py(v))}" r="4.5" stroke="${SURFACE}" stroke-width="1.5"`, j, `${data.x} ${format(data.xs[i])} · ${s.name}: ${format(v)}`);
        }));
        out += text(width - 8, bottom + 32, fit(data.x, w), { anchor: "end", size: 11 });
        height = bottom + 38;
      } else {
        const step = w / count, mid = (i) => left + step * (i + 0.5);
        const every = Math.max(1, Math.ceil(Math.min(72, Math.max(...data.labels.map((l) => textWidth(l, 11))) + 12) / step));
        data.labels.forEach((label, i) => {
          if (i % every) return;
          const room = Math.min(step * every - 8, 2 * (mid(i) - left) + yw, 2 * (width - mid(i)));
          out += text(mid(i), bottom + 16, fit(label, room, 11), { anchor: "middle", size: 11 });
        });
        if (bar) {
          const gap = 2, thick = Math.min(40, (step * 0.76 - gap * (series.length - 1)) / series.length);
          const whole = thick * series.length + gap * (series.length - 1);
          data.labels.forEach((_, i) => series.forEach((s, j) => {
            const v = s.values[i];
            if (v === null) return;
            const a = py(Math.max(0, v)), b = py(Math.min(0, v)), x = mid(i) - whole / 2 + j * (thick + gap);
            out += mark("path", `d="${barPath(x, a, thick, Math.max(1, b - a), v < 0 ? "down" : "up")}"`, j, tip(i, s, v));
            if (spec.labels && textWidth(short(v), 10) <= thick + gap + 2) out += text(x + thick / 2, v < 0 ? b + 11 : a - 4, short(v), { anchor: "middle", size: 10 });
          }));
        } else {
          const zero = py(Math.max(lo, Math.min(hi, 0)));
          series.forEach((s, j) => {
            const runs = [[]];
            s.values.forEach((v, i) => { if (v === null) runs.push([]); else runs.at(-1).push([n(mid(i)), n(py(v))]); });
            for (const run of runs) {
              if (run.length < 2) continue;
              const line = run.map((p, i) => (i ? "L" : "M") + p.join(" ")).join("");
              if (spec.type === "area") out += `<path d="${line}L${run.at(-1)[0]} ${n(zero)}L${run[0][0]} ${n(zero)}Z" class="ch-fill ch-s${slot(j)}" fill="${LIGHT[slot(j) - 1]}" fill-opacity="0.16"/>`;
              out += `<path d="${line}" class="ch-line ch-s${slot(j)}" fill="none" stroke="${LIGHT[slot(j) - 1]}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
            }
          });
          series.forEach((s, j) => s.values.forEach((v, i) => {
            if (v === null) return;
            out += mark("circle", `cx="${n(mid(i))}" cy="${n(py(v))}" r="${count > 40 ? 2.5 : 4}" stroke="${SURFACE}" stroke-width="1.5"`, j, tip(i, s, v));
            if (spec.labels && series.length === 1 && textWidth(short(v), 10) < step) out += text(mid(i), py(v) - 9, short(v), { anchor: "middle", size: 10 });
          }));
        }
        height = bottom + 22;
      }
    }
  }
  height = Math.ceil(height);
  const name = spec.title || describe.split(".")[0];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="max-width:100%;height:auto" role="img" aria-label="${esc(name)}"><desc>${esc(describe)}</desc>${out}</svg>`;
}

const DARK = { [INK]: "#EDEAE4", [SOFT]: "#B0AAA0", [GRID]: "#FFFFFF26", [SURFACE]: "#161513" };

/**
 * A ```nib-chart block as a still picture for exports: `body` is the note it stands in. Null when there is
 * nothing to draw (the block then stays text).
 */
export function staticChart(source, body, { dark = false, width = 600 } = {}) {
  const spec = parseChart(source);
  const at = body.indexOf(source.trim());
  const data = chartData(spec, sourceOf(spec, body, at < 0 ? body.length : at));
  if (data.error) return null;
  const describe = `${spec.title || "Chart"}. ${data.labels.slice(0, 30).map((l, i) => `${l}: ${data.series.map((s) => s.values[i] ?? "–").join(", ")}`).join("; ")}`;
  const svg = chartSvg(spec, data, { width, describe });
  return dark ? svg.replace(/(fill|stroke)="(#[0-9A-Fa-f]+)"/g, (all, key, c) => (DARK[c] ? `${key}="${DARK[c]}"` : all)) : svg;
}
