import { invoke } from "@tauri-apps/api/core";
import { findFences } from "../extensions.js";
import { T } from "./plot/strings.js";
import { parse, rewrite } from "./plot/parse.js";
import { prepare, renderLabel } from "./plot/labels.js";
import { layers } from "./plot/layers.js";
import { render } from "./plot/render2d.js";

function element(parent, cls, tag = "div") {
  const el = document.createElement(tag);
  el.className = "np-" + cls;
  parent?.append(el);
  return el;
}
const normalize = (s) => s.replace(/\r/g, "").replace(/\n$/, "");
export function activate(api) {
  const views = new Set();
  function preview(source, { host, index }) {
    const id = api.note.id();
    // Preview replaces the surrounding Markdown on edits. Reattach the same scene when possible.
    const cached = [...views].find(
      (v) => v.host === host && v.index === index && v.id === id && !v.slot.isConnected,
    );
    if (cached) {
      cached.load(source);
      return cached.slot;
    }
    const slot = element(null, "slot"),
      root = element(slot, "root"),
      heading = element(root, "title"),
      bar = element(root, "bar"),
      box = element(root, "box"),
      stage = element(box, "stage"),
      panel = element(box, "panel"),
      legend = element(root, "legend"),
      errors = element(root, "errors");
    stage.tabIndex = 0;
    stage.setAttribute("role", "application");
    root.onclick = (e) => e.stopPropagation();
    let graph,
      o,
      visible = false,
      overlay,
      writeTimer,
      timer,
      version = 0,
      dead = false,
      expected = source,
      draft = source,
      refresh = true,
      rotate = false;
    function button(k, fn) {
      const b = element(bar, k, "button");
      b.type = "button";
      b.textContent = T[k];
      b.onclick = fn;
      return b;
    }
    // "always": the toolbar sits above the graph. "hover": it floats over the graph's top edge. "hidden": gone.
    function placeBar(mode) {
      root.dataset.controls = mode;
      if (mode === "hover") box.append(bar);
      else root.insertBefore(bar, box);
    }
    function toggle(k, fn) {
      const b = button(k, () => {
        set(b.getAttribute("aria-pressed") !== "true");
        fn(b.getAttribute("aria-pressed") === "true");
      });
      function set(v) {
        b.setAttribute("aria-pressed", String(v));
      }
      set(false);
      return { b, set };
    }
    button("reset", () => graph?.reset());
    const grid = toggle("grid", (v) => {
      if (o) {
        o.grid = v;
        graph?.update();
      }
    });
    const wire = toggle("wire", () => graph?.wire());
    const spin = toggle("rotate", (v) => {
      rotate = v;
      graph?.rotate(v);
    });
    const layer = toggle("layers", (v) => (panel.hidden = !v));
    panel.hidden = !api.config().layers;
    layer.set(!panel.hidden);
    async function output(type) {
      try {
        if (type === "svg") await navigator.clipboard.writeText(graph.toSVG());
        else if (type === "png")
          await navigator.clipboard.write([new ClipboardItem({ "image/png": graph.toPNG() })]);
        else {
          const blob = await graph.toPNG();
          const data = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result.split(",")[1]);
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
          });
          await invoke("export_drawing", { kind: "png", data });
        }
      } catch {
        api.toast(T.failed);
      }
    }
    const svg = button("svg", () => output("svg"));
    const exporters = [svg, ...["png", "save"].map((k) => button(k, () => output(k)))];
    const expand = button("expand", () => {
      overlay = api.createOverlay({
        wide: true,
        title: o?.title || T.name,
        className: "np-overlay",
        onClose() {
          overlay = null;
          slot.append(root);
          placeBar(o?.controls || "hover");
          expand.hidden = false;
        },
      });
      overlay.body.append(root);
      placeBar("always");
      expand.hidden = true;
      stage.focus();
    });
    // A user may have switched notes or edited the same fence during the debounce.
    function save() {
      const body = api.note.body(),
        f = findFences(body, "plot")[index],
        raw = f && body.slice(f.from, f.to);
      if (!f || id !== api.note.id() || normalize(raw) !== normalize(expected)) {
        api.toast(T.stale);
        return;
      }
      const lines = raw.split("\n"),
        before = expected.split("\n");
      draft.split("\n").forEach((s, i) => {
        if (s !== before[i]) lines[i] = s;
      });
      expected = draft;
      api.note.replaceBlock("plot", index, lines.join("\n"));
    }
    function showLegend() {
      legend.replaceChildren();
      if (o.legend)
        for (const it of o.items)
          if (!it.hidden) {
            const label = element(legend, "key", "span");
            label.style.borderColor = it.color;
            label.innerHTML = renderLabel(it.label || it.s);
          }
    }
    function edit(it, patch) {
      const lines = draft.split("\n");
      lines[it.index] = rewrite(lines[it.index], patch);
      draft = lines.join("\n");
      showLegend();
      graph?.update();
      clearTimeout(writeTimer);
      writeTimer = setTimeout(save, 250);
    }
    async function start() {
      if (!visible || dead) return;
      if (!refresh && graph) {
        graph.update();
        return;
      }
      const token = ++version,
        model = parse(expected, api.config()),
        three = model.dim === 3;
      try {
        const [factory] = await Promise.all([three ? import("./plot/render3d.js") : null, prepare(expected)]);
        if (dead || token !== version || !visible) return;
        if (o?.dim !== model.dim) {
          graph?.dispose();
          graph = null;
          wire.set(false);
        }
        // Both renderers retain the model object across source changes.
        if (o) {
          for (const k of Object.keys(o)) delete o[k];
          Object.assign(o, model);
        } else o = model;
        box.style.height = o.height + "px";
        root.dataset.frame = o.frame ? "1" : "0";
        placeBar(overlay ? "always" : o.controls);
        stage.style.background =
          !o.background || o.background === "auto"
            ? o.frame ? "var(--paper-c)" : "transparent"
            : o.background === "none"
              ? "transparent"
              : o.background;
        heading.innerHTML = o.showTitle ? renderLabel(o.title || "") : "";
        stage.setAttribute("aria-label", o.title || T.name);
        errors.textContent = o.errors.map((n) => T.invalid + " " + n).join("\n");
        grid.set(o.grid);
        wire.b.hidden = spin.b.hidden = !three;
        root.dataset.readout = o.readout ? "1" : "0";
        for (const b of exporters) b.hidden = !o.exports || (b === svg && three);
        rotate = o.rotate && three && document.documentElement.dataset.motion !== "off" && !matchMedia("(prefers-reduced-motion: reduce)").matches;
        spin.set(rotate);
        layers(panel, o, edit);
        showLegend();
        if (graph) {
          graph.reset();
          graph.update();
        } else graph = (factory?.render || render)(stage, o);
        graph.rotate?.(rotate, o.speed);
        refresh = false;
      } catch (e) {
        if (!dead && token === version) {
          graph?.dispose();
          graph = null;
          stage.textContent = three ? T.webgl : T.invalid;
          console.warn(e);
        }
      }
    }
    function schedule() {
      clearTimeout(timer);
      timer = setTimeout(start, 100);
    }
    function load(s) {
      clearTimeout(view.cleanup);
      view.cleanup = null;
      if (normalize(s) === normalize(expected)) return;
      panel.replaceChildren();
      version++;
      clearTimeout(writeTimer);
      draft = expected = s;
      refresh = true;
      schedule();
    }
    const io = new IntersectionObserver((entries) => {
      visible = entries[entries.length - 1].isIntersecting;
      if (visible) schedule();
      else graph?.pause();
    });
    if (host.closest(".pr-slide")) {
      // Offscreen print pages never intersect. Wait for insertion before measuring.
      visible = true;
      slot.plotReady = new Promise(requestAnimationFrame).then(start);
    } else io.observe(root);
    const ro = new ResizeObserver(() => {
      if (visible) graph?.update();
    });
    ro.observe(stage);
    const view = {
      host,
      index,
      id,
      slot,
      load,
      config() {
        panel.hidden = !api.config().layers;
        layer.set(!panel.hidden);
        refresh = true;
        schedule();
      },
      theme() {
        if (visible) graph?.update();
      },
      dispose() {
        dead = true;
        clearTimeout(timer);
        clearTimeout(writeTimer);
        clearTimeout(view.cleanup);
        io.disconnect();
        ro.disconnect();
        overlay?.close();
        graph?.dispose();
        views.delete(view);
      },
    };
    views.add(view);
    // A superseded preview can discard a slot before ever inserting it.
    view.cleanup = setTimeout(() => {
      view.cleanup = null;
      if (!slot.isConnected) view.dispose();
    }, 400);
    return slot;
  }
  const observer = new MutationObserver((records) => {
    const config = records.some((r) => r.attributeName?.startsWith("data-x-plot-"));
    const theme = records.some((r) => r.type === "attributes" && r.target === document.documentElement);
    for (const v of views) {
      if (!v.slot.isConnected && !v.cleanup)
        v.cleanup = setTimeout(() => {
          v.cleanup = null;
          if (!v.slot.isConnected) v.dispose();
        }, 400);
      if (config) v.config();
      else if (theme) v.theme();
    }
  });
  observer.observe(document.body, { subtree: true, childList: true });
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme", "style", ...Object.keys(api.config()).map((k) => "data-x-plot-" + k)],
  });
  api.onDispose(() => {
    observer.disconnect();
    for (const v of views) v.dispose();
  });
  api.registerBlockRenderer("plot", { preview });
  api.registerCommand({
    id: "insert",
    title: T.insert,
    icon: "chart",
    run: () => api.note.insertAtCursor("\n\x60\x60\x60plot\nx: -2pi..2pi\nsin(x)\n\x60\x60\x60\n"),
  });
}
