// Return separate runs so neither strokes nor fills bridge a pole.
export function adaptive(f, [a, b], n, sx, sy) {
  const runs = [];
  let run = [],
    budget = 8192;
  function visit(l, r, p, q, depth) {
    if (--budget < 0) return;
    const t = (l + r) / 2,
      m = f(t);
    const error = Math.hypot((p[0] + q[0] - 2 * m[0]) * sx, (p[1] + q[1] - 2 * m[1]) * sy);
    if ((!Number.isFinite(error) || error > 1) && depth < 10 && [p, m, q].some((v) => v.every(Number.isFinite))) {
      visit(l, t, p, m, depth + 1);
      visit(t, r, m, q, depth + 1);
    } else if (!Number.isFinite(error) || error > 8) run = [];
    else {
      if (!run.length) runs.push((run = [p]));
      run.push(q);
    }
  }
  for (let j = 0; j < n; j++) {
    const l = a + ((b - a) * j) / n,
      r = a + ((b - a) * (j + 1)) / n;
    visit(l, r, f(l), f(r), 0);
  }
  return runs;
}
export function march(f, [a, b], [c, d], n) {
  const out = [],
    dx = (b - a) / n,
    dy = (d - c) / n;
  function row(j) {
    return Array.from({ length: n + 1 }, (_, i) => {
      const x = a + i * dx,
        y = c + j * dy;
      return [x, y, f({ x, y })];
    });
  }
  let prev = row(0);
  for (let j = 1; j <= n; j++) {
    const next = row(j);
    for (let i = 0; i < n; i++) {
      const corners = [prev[i], prev[i + 1], next[i + 1], next[i]],
        hits = [];
      for (let k = 0; k < 4; k++) {
        const [x, y, v] = corners[k],
          [X, Y, V] = corners[(k + 1) % 4];
        if (v < 0 !== V < 0 && Number.isFinite(v - V)) {
          const t = v / (v - V);
          hits.push([x + (X - x) * t, y + (Y - y) * t]);
        }
      }
      if (hits.length === 4 && f({ x: a + (i + 0.5) * dx, y: c + (j - 0.5) * dy }) < 0 !== corners[0][2] < 0)
        hits.unshift(hits.pop());
      while (hits.length >= 2) out.push(hits.splice(0, 2));
    }
    prev = next;
  }
  return out;
}
export function paths(it, x, y, sx, sy, samples) {
  const { kind: k, p, f, a, b, n } = it;
  if (k === "implicit") return march(f, x, y, Math.min(samples || 100, 220));
  if (k === "hline") return [x.map((t) => [t, a])];
  if (k === "vline") return [y.map((t) => [a, t])];
  if (k === "line") {
    const [[u, v], [dx, dy]] = p;
    return [
      Math.abs(dx * sx) > Math.abs(dy * sy)
        ? x.map((t) => [t, v + ((t - u) * dy) / dx])
        : y.map((t) => [u + ((t - v) * dx) / dy, t]),
    ];
  }
  if (k === "angle") {
    const [[u, v], ...ends] = p;
    const [l, r] = ends.map(([x, y]) => Math.atan2(y - v, x - u));
    return [
      Array.from({ length: 41 }, (_, i) => {
        const t = l + (Math.atan2(Math.sin(r - l), Math.cos(r - l)) * i) / 40;
        return [u + 0.6 * Math.cos(t), v + 0.6 * Math.sin(t)];
      }),
    ];
  }
  if (k === "field") {
    const out = [];
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const dx = (x[1] - x[0]) / n,
          dy = (y[1] - y[0]) / n,
          u = x[0] + (i + 0.5) * dx,
          v = y[0] + (j + 0.5) * dy;
        const [h, g] = p.map((fn) => fn({ x: u, y: v })),
          scale = (0.7 * Math.min(dx * sx, dy * sy)) / Math.hypot(h * sx, g * sy);
        if (Number.isFinite(scale)) out.push([-0.5, 0.5].map((t) => [u + t * h * scale, v + t * g * scale]));
      }
    return out;
  }
  if (k === "riemann")
    return Array.from({ length: n }, (_, i) => {
      const step = (b - a) / n,
        l = a + i * step,
        r = l + step,
        h = f({ x: it.side === "left" ? l : it.side === "right" ? r : (l + r) / 2 });
      return [
        [l, 0],
        [l, h],
        [r, h],
        [r, 0],
        [l, 0],
      ];
    });
  if (k === "tangent") {
    const h = 1e-5,
      m = (f({ x: a + h }) - f({ x: a - h })) / (2 * h);
    return [x.map((t) => [t, f({ x: a }) + m * (t - a)])];
  }
  if (p && k !== "curve") return [p];
  const runs = adaptive(
    (t) => {
      if (k === "curve") return p.map((g) => g({ t }));
      if (k === "polar") {
        const r = f({ t, theta: t });
        return [r * Math.cos(t), r * Math.sin(t)];
      }
      return [t, f({ x: t })];
    },
    it.t || (k === "area" ? [a, b] : x),
    samples || 128,
    sx,
    sy,
  );
  return k === "area" ? runs.map((r) => [[r[0][0], 0], ...r, [r[r.length - 1][0], 0]]) : runs;
}
