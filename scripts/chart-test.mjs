// node scripts/chart-test.mjs: the data and the drawing of ```nib-chart blocks.
import assert from "node:assert/strict";
import { chartData, noteTables, parseChart, setOption, sourceOf } from "../web/js/ext/chart-model.js";
import { chartSvg, fit, niceTicks, textWidth } from "../web/js/ext/chart-svg.js";

const db = '```nib-table\n{"table":1,"name":"Sales"}\n{"col":"m","name":"Month","type":"text"}\n{"col":"v","name":"Income","type":"number"}\n{"m":"Jan","v":10}\n{"m":"Jan","v":5}\n{"m":"Feb","v":7}\n```';
const md = "| City | People | Area |\n| --- | ---: | ---: |\n| **Kyiv** | 2.9 | 839 |\n| Berlin | 3.7 | 891 |\n\nTable: Cities";
const note = `# T\n\n${db}\n\n${md}\n\nend\n`;

const tables = noteTables(note);
assert.deepEqual(tables.map((t) => [t.kind, t.name]), [["db", "Sales"], ["md", "Cities"]]);
assert.equal(tables[1].rows[0][0], "Kyiv");

const spec = parseChart("type: bar\ndata: sales\n");
const d = chartData(spec, sourceOf(spec, note));
assert.deepEqual([d.group, d.labels, d.series[0].values], ["sum", ["Jan", "Feb"], [15, 7]]);
assert.deepEqual(chartData(parseChart("group: avg\ndata: Sales"), sourceOf(parseChart("data: Sales"), note)).series[0].values, [7.5, 7]);
assert.deepEqual(chartData(parseChart("group: count"), sourceOf(parseChart("data: table 1"), note)).series[0].values, [2, 1]);

// without data: the nearest table above the block
const near = chartData(parseChart("type: line"), sourceOf(parseChart(""), note, note.length));
assert.deepEqual([near.x, near.y], ["City", ["People", "Area"]]);
assert.equal(sourceOf(parseChart("data: nothing"), note).error, "missing");
assert.equal(sourceOf(parseChart(""), "no tables").error, "none");

const inline = parseChart("type: pie\nRent: 900\nFood: 350");
assert.deepEqual(chartData(inline, sourceOf(inline, "")).series[0].values, [900, 350]);
const spaced = parseChart("type: pie\nRent and power: 900\nFood: 350");
assert.deepEqual(chartData(spaced, sourceOf(spaced, "")).labels, ["Rent and power", "Food"]);
const headed = parseChart("type: line\n---\nMonth, In, Out\nJan, 1, 2\nFeb, 3, 4");
assert.deepEqual(chartData(headed, sourceOf(headed, "")).series.map((s) => s.name), ["In", "Out"]);
const many = parseChart("type: donut\n" + Array.from({ length: 12 }, (_, i) => `p${i}: ${i + 1}`).join("\n"));
assert.equal(chartData(many, sourceOf(many, "")).labels.length, 8);

assert.equal(setOption("type: bar\n---\nJan, 1\n", "x", "A"), "type: bar\nx: A\n---\nJan, 1\n");
assert.equal(setOption("type: bar\ny: A\n", "y", ""), "type: bar\n");
assert.equal(setOption("type: bar\n", "type", "pie"), "type: pie\n");

assert.deepEqual(niceTicks(0, 87), [0, 20, 40, 60, 80, 100]);
assert.ok(textWidth(fit("a very long label indeed", 60)) <= 60);

const long = parseChart("type: bar\n" + Array.from({ length: 6 }, (_, i) => `A very long category name number ${i}: ${i + 1}`).join("\n"));
for (const type of ["bar", "line", "area", "scatter", "pie", "donut"]) {
  const s = { ...long, type, labels: true };
  const src = type === "scatter" ? { columns: ["x", "y"], rows: [["1", "2"], ["3", "5"]] } : sourceOf(s, "");
  const svg = chartSvg(s, chartData(s, src), { describe: "Chart. a: 1" });
  assert.ok(svg.startsWith("<svg") && !/NaN|Infinity|undefined/.test(svg), type);
}
assert.ok(chartSvg({ ...long, title: "<x>" }, chartData(long, sourceOf(long, ""))).includes("&lt;x&gt;"));
// static output: the HTML export and the PDF carry the drawing itself
const { exportBody } = await import("../web/js/md-html.js");
const { convert } = await import("../web/js/pdf/markdown.js");
const exported = `${md}\n\n\`\`\`nib-chart\ntype: bar\n\`\`\`\n`;
assert.match(exportBody(exported), /<figure class="nib-chart"><svg[^]*Kyiv/);
const pdf = convert([{ title: "C", body: exported }], {});
assert.equal(pdf.drawings.size, 1);
assert.ok([...pdf.drawings.values()][0].includes("New Computer Modern") && pdf.body.includes("/img/chart-1.svg"));
console.log("chart ok");
