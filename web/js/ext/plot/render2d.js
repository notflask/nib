import { paths } from "./sample2d.js";
import { renderLabel } from "./labels.js";
const ns = "http://www.w3.org/2000/svg";
export function render(stage, o) {
  const svg = document.createElementNS(ns, "svg"),
    read = document.createElement("output");
  stage.replaceChildren(svg, read);
  let requestedX = o.x,
    requestedY = o.y,
    x = o.x,
    y = o.y,
    w,
    h,
    sx,
    sy,
    frame,
    cross;
  const X = (t) => (t - x[0]) * sx,
    Y = (t) => (y[1] - t) * sy;
  function draw() {
    frame = 0;
    w = stage.clientWidth;
    h = stage.clientHeight;
    if (!w || !h) return;
    x = requestedX;
    y = requestedY;
    sx = w / (x[1] - x[0]);
    sy = h / (y[1] - y[0]);
    if (o.aspect === "equal") {
      const s = Math.min(sx, sy),
        fit = ([a, b], size) => [(a + b - size / s) / 2, (a + b + size / s) / 2];
      x = fit(x, w);
      y = fit(y, h);
      sx = sy = s;
    }
    svg.setAttribute("width", w);
    svg.setAttribute("height", h);
    svg.replaceChildren();
    const ink = getComputedStyle(stage).color;
    function add(tag, attrs) {
      const el = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      svg.append(el);
      return el;
    }
    function label(a, b, str, color = ink) {
      if (!Number.isFinite(a + b)) return;
      const attrs = { x: a, y: b, fill: color, "font-size": 12, "font-family": "sans-serif" };
      if (str.includes("$")) {
        const box = add("foreignObject", { x: a, y: b - 16, width: 240, height: 40 }),
          span = document.createElement("span");
        span.style.color = color;
        span.innerHTML = renderLabel(str);
        box.append(span);
        box.dataset.raw = str;
      } else add("text", attrs).textContent = str;
    }
    add("rect", { width: w, height: h, fill: getComputedStyle(stage).backgroundColor });
    for (const horizontal of [true, false]) {
      const [l, r] = horizontal ? x : y,
        scale = horizontal ? sx : sy,
        raw = 65 / scale,
        unit = 10 ** Math.floor(Math.log10(raw)),
        step = unit * ([1, 2, 5, 10].find((i) => i * unit >= raw) || 10);
      const baseline = horizontal ? Math.max(14, Math.min(h - 22, Y(0))) : Math.max(4, Math.min(w - 50, X(0)));
      const line = (a, vertical, opacity) =>
        add("path", { d: vertical ? "M" + a + " 0V" + h : "M0 " + a + "H" + w, stroke: ink, opacity });
      if (o.axes) line(baseline, !horizontal, 0.55);
      for (let i = 0; i < 100; i++) {
        const t = (Math.ceil(l / step) + i) * step;
        if (!(t <= r)) break;
        const a = horizontal ? X(t) : Y(t);
        if (o.grid) line(a, horizontal, 0.13);
        if (o.axes && (horizontal || t))
          label(horizontal ? a + 3 : baseline + 4, horizontal ? baseline + 15 : a - 4, String(+t.toPrecision(5)));
      }
      if (o.axes)
        label(
          horizontal ? w - 35 : baseline + 10,
          horizontal ? baseline - 7 : 15,
          horizontal ? o.xlabel || "x" : o.ylabel || "y",
        );
    }
    for (const it of o.items) {
      if (it.hidden) continue;
      const { kind: k, color, opacity } = it;
      let d = "";
      for (const run of paths(it, x, y, sx, sy, o.samples)) {
        const pts = run.map(([u, v]) => [X(u), Y(v)]);
        if (pts.some(([a, b]) => !Number.isFinite(a + b))) continue;
        const [a, b] = pts[0];
        if (pts.length === 1) {
          if (k === "point") add("circle", { cx: a, cy: b, r: 4, fill: color, opacity });
          if (it.label) label(a + 6, b - 6, it.label, color);
          continue;
        }
        d += "M" + pts.map((pair) => pair.map((v) => +v.toFixed(2)).join(",")).join("L");
        if (k === "polygon") d += "Z";
        if (k === "vector" || k === "field") {
          const [u, v] = pts[1],
            t = Math.atan2(v - b, u - a),
            len = Math.min(10, 0.4 * Math.hypot(v - b, u - a));
          for (const angle of [t - 0.45, t + 0.45])
            d += "M" + u + "," + v + "l" + -len * Math.cos(angle) + "," + -len * Math.sin(angle);
        }
      }
      add("path", {
        d,
        stroke: color,
        opacity,
        "stroke-width": it.width,
        "stroke-dasharray": it.dash ? "6 4" : "none",
        fill: ["area", "riemann", "polygon"].includes(k) ? color : "none",
        "fill-opacity": 0.2,
      });
    }
    cross = add("path", { stroke: ink, opacity: 0.45, "stroke-dasharray": "3 3" });
  }
  function update() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  function zoom(k, a = w / 2, b = h / 2) {
    if (!Number.isFinite(k) || k <= 0 || sx / k > 1e10 || sx / k < 1e-9) return;
    const u = x[0] + a / sx,
      v = y[1] - b / sy;
    requestedX = requestedX.map((t) => u + (t - u) * k);
    requestedY = requestedY.map((t) => v + (t - v) * k);
    update();
  }
  function reset() {
    requestedX = o.x;
    requestedY = o.y;
    update();
  }
  const pointers = new Map(),
    dist = ([a, b]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  function pos(e) {
    const r = stage.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }
  stage.onwheel = (e) => {
    e.preventDefault();
    zoom(Math.exp(Math.sign(e.deltaY) * 0.14), ...pos(e));
  };
  stage.onpointerdown = (e) => {
    stage.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, pos(e));
  };
  stage.onlostpointercapture = stage.onpointercancel = stage.onpointerup = (e) => pointers.delete(e.pointerId);
  stage.onpointerleave = () => {
    read.textContent = "";
    cross?.removeAttribute("d");
  };
  stage.onpointermove = (e) => {
    const [a, b] = pos(e),
      old = pointers.get(e.pointerId);
    if (old) {
      const before = [...pointers.values()];
      pointers.set(e.pointerId, [a, b]);
      if (before.length === 2) {
        const now = [...pointers.values()];
        zoom(dist(before) / dist(now), ...now[0].map((v, i) => (v + now[1][i]) / 2));
      } else {
        requestedX = requestedX.map((t) => t + (old[0] - a) / sx);
        requestedY = requestedY.map((t) => t + (b - old[1]) / sy);
        update();
      }
    } else {
      cross?.setAttribute("d", "M" + a + " 0V" + h + "M0 " + b + "H" + w);
      read.textContent = (x[0] + a / sx).toFixed(3) + ", " + (y[1] - b / sy).toFixed(3);
    }
  };
  stage.ondblclick = reset;
  stage.onkeydown = (e) => {
    if (e.key === "0") reset();
    if ("+-=".includes(e.key)) zoom(e.key === "-" ? 1.2 : 1 / 1.2);
  };
  function toSVG() {
    cancelAnimationFrame(frame);
    draw();
    const copy = svg.cloneNode(true);
    for (const box of copy.querySelectorAll("foreignObject")) {
      const text = document.createElementNS(ns, "text");
      text.setAttribute("x", box.getAttribute("x"));
      text.setAttribute("y", +box.getAttribute("y") + 16);
      text.setAttribute("fill", getComputedStyle(stage).color);
      text.textContent = box.dataset.raw;
      box.replaceWith(text);
    }
    return new XMLSerializer().serializeToString(copy);
  }
  async function toPNG() {
    const img = new Image();
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(toSVG());
    await img.decode();
    const c = document.createElement("canvas");
    c.width = w * 2;
    c.height = h * 2;
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return new Promise((resolve) => c.toBlob(resolve));
  }
  draw();
  return {
    reset,
    update,
    toSVG,
    toPNG,
    pause() {
      cancelAnimationFrame(frame);
      frame = 0;
    },
    dispose() {
      this.pause();
      for (const key of [
        "wheel",
        "pointerdown",
        "lostpointercapture",
        "pointercancel",
        "pointerup",
        "pointerleave",
        "pointermove",
        "dblclick",
        "keydown",
      ])
        stage["on" + key] = null;
    },
  };
}
