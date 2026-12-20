import { T } from "./strings.js";
import { maps } from "./colormaps.js";
import { renderLabel } from "./labels.js";
export function layers(panel, o, change) {
  panel.replaceChildren();
  for (const it of o.items) {
    const row = document.createElement("div"),
      name = document.createElement("span");
    name.innerHTML = renderLabel(it.label || it.s);
    name.title = it.s;
    function control(type, key, value, fn) {
      const input = document.createElement(type === "select" ? "select" : "input");
      if (type === "select") for (const k of Object.keys(maps)) input.add(new Option(T[k], k));
      else input.type = type;
      if (type === "checkbox") input.checked = value;
      else if (type === "range") {
        input.min = 0;
        input.max = 1;
        input.step = 0.01;
      }
      input.value = value;
      input.title = T[key];
      input.setAttribute("aria-label", T[key] + " " + (it.label || it.s));
      input.oninput = () => {
        const patch = fn(input);
        Object.assign(it, patch);
        change(it, patch);
      };
      row.append(input);
      return input;
    }
    control("checkbox", "visible", !it.hidden, (e) => ({ hidden: !e.checked }));
    row.append(name);
    let select;
    control("color", "color", it.color, (e) => {
      if (select) select.value = "solid";
      return select ? { color: e.value, colormap: "solid" } : { color: e.value };
    });
    control("range", "opacity", it.opacity, (e) => ({ opacity: +e.value }));
    if (it.surface)
      select = control(
        "select",
        "map",
        it.colormap || (["height", "patch"].includes(it.kind) ? o.map : "solid"),
        (e) => ({ colormap: e.value }),
      );
    panel.append(row);
  }
}
