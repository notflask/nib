// Charts (extension): ```nib-chart blocks draw the numbers of a table in the note, or their own. The text stays the
// source; the drawing and its panel (chart-view.js) load with the first chart.
import { i18nObject } from "../i18n.js";
import { LANG } from "./chart-model.js";

export const TEXT = i18nObject("chart", {
  chart: "Chart",
  edit: "Chart options",
  type: "Type", bar: "Bar", line: "Line", area: "Area", scatter: "Scatter", pie: "Pie", donut: "Donut",
  data: "Data", nearest: "Table above", inline: "Written in the chart",
  labelsFrom: "Labels from", values: "Values",
  group: "Combine equal labels", auto: "Auto", none: "No", sum: "Sum", avg: "Average", count: "Count",
  legend: "Legend", valueLabels: "Value labels", title: "Title", colors: "Colours", color: "Change colour",
  other: "Other",
  missing: "No table with this name",
  noTable: "Add a table above, or write values after a line with ---",
  noValues: "No numbers to draw",
  by: "by",
});

export function activate(api) {
  let view = null;
  const load = () => (view ||= import("./chart-view.js"));
  const live = new Set();   // chart elements below the source in the editor: redrawn when the note changes
  let timer = 0;
  api.note.onChange(() => {
    if (!live.size) return;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const m = await load();
      for (const el of live) if (el.isConnected) m.update(el, {}); else live.delete(el);
    }, 250);
  });
  api.onDispose(() => { clearTimeout(timer); live.clear(); view?.then((m) => m.closePanels()); });

  const kept = new WeakMap();   // preview host -> elements by block index
  api.registerBlockRenderer(LANG, {
    live: true,   // drawn again on every render: its table may have changed
    async preview(source, ctx) {
      const m = await load();
      const list = (ctx.host && kept.get(ctx.host)) || [];
      if (ctx.host) kept.set(ctx.host, list);
      const embedded = !!ctx.el?.closest(".embed-body");
      const el = (list[ctx.index] ||= m.createChart(api));
      m.update(el, { source, doc: ctx.doc, index: ctx.index, embedded });
      return el;
    },
    async editorWidget(source, ctx) {
      const m = await load();
      const el = m.createChart(api);
      live.add(el);
      m.update(el, { source, index: ctx.index, editor: true });
      return el;
    },
    editorUpdate(dom, source, ctx) {
      const el = dom.firstElementChild;
      if (!el?._chart) return false;
      view.then((m) => m.update(el, { source, index: ctx.index }));
      return true;
    },
  });

  api.registerCommand({
    id: "insert", title: TEXT.chart, icon: "barChart", when: () => api.note.id() != null,
    run: async () => {
      const { makeChart } = await load();
      api.note.reveal();
      makeChart(api, api.note.cursor() ?? api.note.body().length);
    },
  });
}
