import {
  WebGLRenderer,
  Scene,
  PerspectiveCamera,
  Vector3,
  Color,
  Plane,
  AmbientLight,
  DirectionalLight,
  Mesh,
  MeshStandardMaterial,
  Line,
  LineBasicMaterial,
  LineDashedMaterial,
  BufferGeometry,
  Float32BufferAttribute,
  BoxGeometry,
  SphereGeometry,
  CylinderGeometry,
  ConeGeometry,
  DoubleSide,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { maps } from "./colormaps.js";
import { renderLabel } from "./labels.js";
import { paths } from "./sample2d.js";

const lerp = ([l, r], t) => l + (r - l) * t;
export function render(stage, o) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  const canvas = renderer.domElement;
  stage.replaceChildren(canvas);
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  const scene = new Scene(),
    camera = new PerspectiveCamera(42, 1, 0.01, 200);
  camera.up.set(0, 0, 1);
  camera.position.set(2.8, -3.5, 2.5);
  const controls = new OrbitControls(camera, canvas);
  controls.minDistance = 0.2;
  controls.maxDistance = 40;
  controls.autoRotateSpeed = 1;
  let labels = [],
    frame = 0,
    paused = false,
    wire = false,
    dirty = true,
    last = 0;
  function clear() {
    for (const obj of scene.children) {
      obj.geometry?.dispose();
      obj.material?.dispose();
    }
    scene.clear();
    for (const l of labels) l.el.remove();
    labels = [];
  }
  function rebuild() {
    clear();
    const ranges = [o.x, o.y, o.z],
      mid = ranges.map((r) => lerp(r, 0.5)),
      span = ranges.map(([a, b]) => b - a);
    const scale = span.map((s) => 2 / (o.aspect === "equal" ? Math.max(...span) : s));
    const vec = (p) => new Vector3(...mid.map((v, i) => ((p[i] ?? 0) - v) * scale[i]));
    renderer.localClippingEnabled = true;
    const clippingPlanes = scale.flatMap((s, i) =>
      [1, -1].map((sign) => new Plane(new Vector3().setComponent(i, sign), (span[i] * s) / 2)),
    );

    const ink = getComputedStyle(stage).color;
    const sun = new DirectionalLight(0xffffff, 2);
    sun.position.set(3, -2, 6);
    scene.add(new AmbientLight(0xffffff, 1.65), sun);
    function label(p, str, color = ink) {
      const el = document.createElement("span");
      el.innerHTML = renderLabel(str);
      el.style.color = color;
      stage.append(el);
      labels.push({ el, p: vec(p), str, color });
    }
    function line(points, it) {
      if (!points.every((p) => p.every(Number.isFinite))) return;
      const material = it.dash ? LineDashedMaterial : LineBasicMaterial;
      const l = new Line(
        new BufferGeometry().setFromPoints(points.map(vec)),
        new material({
          color: it.color,
          opacity: it.opacity,
          transparent: it.opacity < 1,
          ...(it.dash ? { dashSize: 0.06, gapSize: 0.04 } : {}),
          clippingPlanes: it.grid ? [] : clippingPlanes,
        }),
      );
      if (it.dash) l.computeLineDistances();
      scene.add(l);
    }
    const low = ranges.map((r) => r[0]);
    for (let i = 0; i < 3; i++) {
      const axis = { color: ink, opacity: 0.8, grid: true };
      const at = (t, j = i, v = t) =>
        low.map((a, k) => (k === i ? lerp(ranges[i], t) : k === j ? lerp(ranges[j], v) : a));
      if (o.axes) {
        line([low, at(1)], axis);
        const key = "xyz"[i];
        label(at(1.13), o[key + "label"] || key);
      }
      for (let n = 0; n <= 4; n++) {
        const t = n / 4;
        if (o.axes && (n || !i)) {
          line([at(t), at(t, (i + 1) % 3, -0.025)], axis);
          label(at(t, (i + 1) % 3, -0.085), String(+at(t)[i].toPrecision(3)));
        }
        if (o.grid)
          for (let j = 0; j < 3; j++) if (i !== j) line([at(t), at(t, j, 1)], { ...axis, opacity: 0.17 });
      }
    }
    const surfaceCount = o.items.filter((i) => !i.hidden && ["height", "patch", "plane"].includes(i.kind)).length;
    const maxSide = Math.floor(Math.sqrt(120000 / surfaceCount));
    for (const it of o.items) {
      if (it.hidden) continue;
      const { kind: k, p, r, h, normal } = it;
      function mesh(g, center, paint = false) {
        const ramp = maps[it.colormap || o.map];
        const colored = paint && ramp.length;
        if (colored) {
          const colors = ramp.map((c) => new Color("#" + c)),
            data = [],
            pos = g.attributes.position;
          for (let i = 0; i < pos.count; i++) {
            const t = Math.max(0, Math.min(1, pos.getZ(i) / (span[2] * scale[2]) + 0.5)) * (colors.length - 1),
              j = Math.min(colors.length - 2, Math.floor(t));
            data.push(
              ...colors[j]
                .clone()
                .lerp(colors[j + 1], t - j)
                .toArray(),
            );
          }
          g.setAttribute("color", new Float32BufferAttribute(data, 3));
        }
        const obj = new Mesh(
          g,
          new MeshStandardMaterial({
            color: colored ? 0xffffff : it.color,
            vertexColors: !!colored,
            side: DoubleSide,
            transparent: it.opacity < 1,
            opacity: it.opacity,
            depthWrite: it.opacity === 1,
            wireframe: wire && it.surface,
            clippingPlanes,
          }),
        );
        if (center) obj.position.copy(vec(center));
        scene.add(obj);
        return obj;
      }
      if (["height", "patch", "plane"].includes(k)) {
        const n = Math.min(o.samples || 60, 180, maxSide);
        if (n < 2) continue;

        const points = [],
          indices = [],
          valid = [];
        const axis = normal ? normal.map(Math.abs).indexOf(Math.max(...normal.map(Math.abs))) : 2;
        const a = (axis + 1) % 3,
          b = (axis + 2) % 3;
        for (let j = 0; j < n; j++)
          for (let i = 0; i < n; i++) {
            const u = i / (n - 1),
              v = j / (n - 1),
              q = [];
            q[a] = lerp(ranges[a], u);
            q[b] = lerp(ranges[b], v);
            if (normal) q[axis] = -(it.c + normal[a] * q[a] + normal[b] * q[b]) / normal[axis];
            else if (k === "patch") p.forEach((f, l) => (q[l] = f({ u: lerp(it.u, u), v: lerp(it.v, v) })));
            else q[2] = it.f({ x: q[0], y: q[1] });
            const xyz = vec(q).toArray(),
              m = valid.length;
            valid.push(xyz.every((t) => Math.abs(t) < 1e8));
            points.push(...(valid[m] ? xyz : [0, 0, 0]));
            if (i && j && valid[m] && valid[m - 1] && valid[m - n] && valid[m - n - 1])
              indices.push(m - n - 1, m - n, m, m - n - 1, m, m - 1);
          }
        const g = new BufferGeometry();
        g.setAttribute("position", new Float32BufferAttribute(points, 3));
        g.setIndex(indices);
        g.computeVertexNormals();
        mesh(g, null, k !== "plane" || it.colormap);
      } else if (k === "sphere" || k === "cylinder" || k === "cone" || k === "cuboid") {
        const center = p[0].slice();
        let g;
        if (k === "sphere") g = new SphereGeometry(r, 36, 24);
        else if (k === "cuboid") {
          g = new BoxGeometry(...p[1]);
          p[1].forEach((v, i) => (center[i] += v / 2));
        } else {
          center[2] += h / 2;
          g = new CylinderGeometry(k === "cone" ? 0 : r, r, h, 36);
          g.rotateX(Math.PI / 2);
        }
        g.scale(...scale);
        g.translate(...vec(center).toArray());
        mesh(g, null, !!it.colormap);
      } else if (k === "point" || k === "text") {
        if (k === "point") mesh(new SphereGeometry(0.032, 16, 10), p[0]);
        if (it.label) label(p[0], it.label, it.color);
      } else if (k === "line") {
        const len = 2 / Math.max(...p[1].map((v, i) => Math.abs(v) / (span[i] + Math.abs(p[0][i] - mid[i]))));
        line(
          [-len, len].map((t) => p[0].map((v, i) => v + t * p[1][i])),
          it,
        );
      } else {
        for (const run of paths(it, o.x, o.y, 65, 65, o.samples || 240)) {
          line(k === "polygon" ? [...run, run[0]] : run, it);
          if (k === "vector") {
            const end = vec(run[1]),
              dir = end.clone().sub(vec(run[0])).normalize();
            const tip = mesh(new ConeGeometry(0.04, 0.12, 16));
            tip.position.copy(end).addScaledVector(dir, -0.06);
            tip.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), dir);
          }
        }
      }
    }
  }
  let size = "";
  function paint() {
    const w = stage.clientWidth,
      h = stage.clientHeight;
    if (!w || !h) return;
    if (dirty) {
      rebuild();
      dirty = false;
    }
    if (size !== w + "," + h) {
      size = w + "," + h;
      renderer.setSize(w, h);
    }
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    for (const l of labels) {
      const v = l.p.clone().project(camera);
      l.x = ((v.x + 1) * w) / 2;
      l.y = ((1 - v.y) * h) / 2;
      l.el.style.transform = "translate(" + l.x + "px," + l.y + "px) translate(-50%,-50%)";
    }
  }
  function tick(t) {
    if (controls.autoRotate) controls.update(Math.min(0.05, (t - last) / 1000));
    last = t;
    paint();
    frame = 0;
    if (controls.autoRotate) request();
  }
  function request() {
    if (!paused && !frame) frame = requestAnimationFrame(tick);
  }
  controls.addEventListener("change", request);
  function reset() {
    controls.reset();
    request();
  }
  stage.ondblclick = reset;
  stage.onkeydown = (e) => {
    const actions = {
      ArrowLeft: () => controls.rotateLeft(0.12),
      ArrowRight: () => controls.rotateLeft(-0.12),
      ArrowUp: () => controls.rotateUp(0.12),
      ArrowDown: () => controls.rotateUp(-0.12),
      "+": () => controls.dollyIn(0.89),
      "=": () => controls.dollyIn(0.89),
      "-": () => controls.dollyOut(0.89),
      0: reset,
    };
    if (Object.hasOwn(actions, e.key)) {
      e.preventDefault();
      actions[e.key]();
    }
  };
  function pause() {
    paused = true;
    cancelAnimationFrame(frame);
    frame = 0;
  }
  function dispose() {
    pause();
    stage.ondblclick = stage.onkeydown = null;
    controls.removeEventListener("change", request);
    controls.dispose();
    clear();
    renderer.dispose();
    renderer.forceContextLoss();
  }
  function toPNG() {
    paint();
    const c = document.createElement("canvas");
    c.width = canvas.width;
    c.height = canvas.height;
    const ctx = c.getContext("2d");
    ctx.fillStyle = getComputedStyle(stage).backgroundColor;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(canvas, 0, 0);
    const d = renderer.getPixelRatio();
    ctx.scale(d, d);
    ctx.font = "12px sans-serif";
    ctx.textAlign = "center";
    for (const l of labels) {
      ctx.fillStyle = l.color;
      ctx.fillText(l.str, l.x, l.y);
    }
    return new Promise((resolve) => c.toBlob(resolve));
  }
  try {
    paint();
  } catch (e) {
    dispose();
    throw e;
  }
  return {
    reset,
    pause,
    dispose,
    toPNG,
    update() {
      dirty = true;
      paused = false;
      request();
    },
    wire() {
      wire = !wire;
      dirty = true;
      request();
    },
    rotate(v, speed = "normal") {
      controls.autoRotateSpeed = { slow: 0.5, fast: 2 }[speed] || 1;
      controls.autoRotate = v;
      request();
    },
  };
}
