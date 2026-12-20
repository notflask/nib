import { compile, check } from "./expr.js";
import { maps } from "./colormaps.js";
function num(s) {
  const n = compile(s)({});
  check(Number.isFinite(n));
  return n;
}
function range(s) {
  const a = s.split("..").map(num);
  check(a.length === 2 && a[0] < a[1] && Number.isFinite(a[1] - a[0]));
  return a;
}
function parts(line) {
  let quote = false,
    i = 0;
  for (; i < line.length; i++) {
    if (line[i] === '"') quote = !quote;
    if (
      !quote &&
      (line.startsWith("//", i) || (line[i] === "#" && !/(color|background):\s*$/.test(line.slice(0, i))))
    )
      break;
  }
  const body = line.slice(0, i).trimEnd(),
    last = body.match(/\{((?:"[^"]*"|[^"{}])*)\}$/);
  const style = last && /(:|\bdash\b|\bhidden\b)/.test(last[1]) ? last : null;
  return {
    base: body.slice(0, style?.index ?? body.length).trimEnd(),
    tail: line.slice(body.length),
    fields: style?.[1].match(/(?:"[^"]*"|[^,"])+/g)?.map((x) => x.trim()) || [],
  };
}
export function rewrite(line, changes) {
  const { base, fields, tail } = parts(line);
  const list = fields.filter((x) => !Object.hasOwn(changes, x.split(":")[0].trim()));
  for (const [k, v] of Object.entries(changes)) if (v !== false) list.push(v === true ? k : k + ": " + v);
  return base + (list.length ? " {" + list.join(", ") + "}" : "") + tail;
}
const hex = /^#(?:[\da-f]{3}|[\da-f]{6})$/i;
function style(fields) {
  const out = {};
  for (const field of fields) {
    const [, k, v] = field.match(/^(\w+)(?:\s*:\s*(.+))?$/) || [];
    if (k === "dash" || k === "hidden") {
      check(!v);
      out[k] = true;
    } else if (k === "opacity" || k === "width") {
      check(+v >= 0 && +v <= (k === "opacity" ? 1 : 20));
      out[k] = +v;
    } else if (k === "label") {
      check(/^"[^"]*"$/.test(v));
      out.label = v.slice(1, -1);
    } else if (k === "color") {
      check(hex.test(v));
      out.color = v.length === 4 ? v.replace(/[^#]/g, "$&$&") : v;
    } else {
      check(k === "colormap" && Object.hasOwn(maps, v));
      out.colormap = v;
    }
  }
  return out;
}
function tuples(s, vars) {
  let depth = 0,
    start,
    items = [],
    group;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") {
      if (!depth++) {
        start = i + 1;
        group = [];
      }
    } else if (s[i] === ")" || (s[i] === "," && depth === 1)) {
      if (s[i] === ")" && --depth) continue;
      group.push(vars ? compile(s.slice(start, i), vars) : num(s.slice(start, i)));
      start = i + 1;
      if (!depth) items.push(group);
    } else if (!depth) check(/\s/.test(s[i]));
  }
  check(!depth && items.length);
  return items;
}
function item(s, names) {
  let m;
  const fn = (x) => names.get(x.trim()) || compile(x, "x");
  if ((m = s.match(/^(\w+)\(x\)\s*=\s*(.+)$/))) {
    const f = fn(m[2]);
    names.set(m[1], f);
    return { kind: "fn", f };
  }
  if ((m = s.match(/^z\s*=(.+)$/))) return { kind: "height", surface: true, d: 3, f: compile(m[1], "x y") };
  if ((m = s.match(/^plane (?!through |point )(.+)=(.+)$/))) {
    const f = compile("(" + m[1] + ")-(" + m[2] + ")", "x y z", true),
      o = { x: 0, y: 0, z: 0 },
      c = f(o),
      normal = [..."xyz"].map((k) => f({ ...o, [k]: 1 }) - c);
    check(normal.some(Boolean) && normal.every(Number.isFinite) && Number.isFinite(c));
    return { kind: "plane", normal, c, d: 3, surface: true };
  }
  if ((m = s.match(/^(surface|patch) (.+?)\s+u in (.+?)\s+v in (.+)$/))) {
    const [p] = tuples(m[2], "u v");
    check(p.length === 3);
    return { kind: "patch", p, u: range(m[3]), v: range(m[4]), surface: true, d: 3 };
  }
  if ((m = s.match(/^(?:curve )?(\(.+\))\s+t in (.+)$/))) {
    const [p] = tuples(m[1], "t");
    check([2, 3].includes(p.length));
    return { kind: "curve", p, d: p.length, t: range(m[2]) };
  }
  if ((m = s.match(/^polar r\s*=\s*(.+?)(?:\s+t in (.+))?$/)))
    return { kind: "polar", f: compile(m[1], "t theta"), t: range(m[2] || "0..tau") };
  if ((m = s.match(/^field (.+?)(?: n (\d+))?$/))) {
    const [p] = tuples(m[1], "x y");
    check(p.length === 2);
    return { kind: "field", p, n: Math.min(40, +m[2] || 12) };
  }
  if (
    (m = s.match(
      /^(point|text|vector|segment|polygon|angle|line|plane point|plane through|sphere|cylinder|cone|cuboid) (.+?)(?:\s+r (.+?)(?: h (.+))?)?(?:\s+"([^"]*)")?$/,
    ))
  ) {
    const [, kind, body, r, h, label] = m,
      p = tuples(body.replace(/\)\s*(?:->|-|\+\s*t\s*\*|normal|size)\s*\(/g, ") (")),
      d = p[0].length;
    const count = { point: 1, text: 1, angle: 3, "plane through": 3, sphere: 1, cylinder: 1, cone: 1 }[kind] || 2;
    check(
      (kind === "polygon" ? p.length >= 3 : p.length === count) &&
        [2, 3].includes(d) &&
        p.every((a) => a.length === d),
    );
    const surface = /^(plane|sphere|cylinder|cone|cuboid)/.test(kind);
    check(!surface || d === 3);
    if (kind === "line") check(p[1].some(Boolean));
    if (kind === "angle") check(d === 2);
    if (kind === "cuboid") check(p[1].every((v) => v > 0));
    if (r) check(num(r) > 0);
    if (h) check(num(h) > 0);
    if (kind.startsWith("plane")) {
      const [a, b, q] = p,
        u = b.map((v, i) => v - a[i]),
        v = q?.map((x, i) => x - a[i]),
        normal = q ? u.map((_, i) => u[(i + 1) % 3] * v[(i + 2) % 3] - u[(i + 2) % 3] * v[(i + 1) % 3]) : b;
      check(normal.some(Boolean));
      return { kind: "plane", normal, c: -normal.reduce((s, x, i) => s + x * a[i], 0), d, surface };
    }
    return {
      kind,
      p,
      d,
      surface,
      label,
      r: /^(sphere|cylinder|cone)$/.test(kind) ? num(r || "") : 0,
      h: /^(cylinder|cone)$/.test(kind) ? num(h || "") : 0,
    };
  }
  if ((m = s.match(/^tangent (.+) at (.+)$/))) return { kind: "tangent", f: fn(m[1]), a: num(m[2]) };
  if ((m = s.match(/^(area|riemann) (.+) from (.+) to (.+?)(?: n (\d+)(?: (left|right|mid))?)?$/)))
    return {
      kind: m[1],
      f: fn(m[2]),
      a: num(m[3]),
      b: num(m[4]),
      n: Math.min(500, +m[5] || 8),
      side: m[6] || "left",
    };
  if ((m = s.match(/^(hline|vline) (.+)$/))) return { kind: m[1], a: num(m[2]) };
  if ((m = s.match(/^(.+)=(.+)$/)))
    return { kind: "implicit", f: compile("(" + m[1] + ")-(" + m[2] + ")", "x y") };
  return { kind: "fn", f: fn(s) };
}
export function parse(source, cfg = {}) {
  const names = new Map(),
    o = {
      x: [-5, 5],
      y: [-5, 5],
      z: [-5, 5],
      height: { s: 260, l: 500 }[cfg.height] || 360,
      grid: cfg.grid ?? true,
      axes: cfg.axes ?? true,
      controls: cfg.controls || "hover",
      frame: cfg.frame ?? true,
      exports: cfg.exports ?? true,
      readout: cfg.readout ?? true,
      rotate: cfg.rotate ?? true,
      showTitle: cfg.title ?? false,
      speed: cfg.speed || "normal",
      dim: 2,
      items: [],
      errors: [],
      map: cfg.map || "viridis",
    };
  source.split("\n").forEach((line, index) => {
    try {
      check(line.length <= 4096);
      const { base, fields } = parts(line),
        s = base.trim();
      if (!s) return;
      const opt = s.match(/^(\w+):\s*(.+)$/);
      if (opt) {
        const [, k, v] = opt;
        if (/^[xyz]$/.test(k)) o[k] = range(v);
        else if (/^(grid|axes|legend|frame|rotate|exports|readout)$/.test(k)) {
          check(["on", "off"].includes(v));
          o[k] = v === "on";
        } else if (k === "controls") {
          check(["always", "hover", "off", "hidden"].includes(v));
          o.controls = v === "off" ? "hidden" : v;
        } else if (/^(title|[xyz]label)$/.test(k)) o[k] = v;
        else if (k === "height" || k === "samples") {
          check(Number.isInteger(+v) && +v > 0);
          o[k] = Math.min(1200, Math.max(k === "height" ? 160 : 4, +v));
        } else if (k === "dim" && /^[23]$/.test(v)) o.dim = +v;
        else if (
          (k === "background" && (hex.test(v) || ["auto", "none"].includes(v))) ||
          (k === "aspect" && ["equal", "auto"].includes(v))
        )
          o[k] = v;
        else check(false);
      } else {
        check(o.items.length < 100);
        const st = style(fields),
          it = item(s, names);
        if (st.color && it.surface && !st.colormap) st.colormap = "solid";
        o.items.push({
          index,
          s,
          color: ["#3488df", "#e8590c", "#20a486", "#ac64db", "#dc4879"][o.items.length % 5],
          opacity: 1,
          width: 2,
          ...it,
          ...st,
        });
      }
    } catch {
      o.errors.push(index + 1);
    }
  });
  if (o.items.some((i) => i.d === 3)) o.dim = 3;
  return o;
}
