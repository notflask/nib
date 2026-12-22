// Database table model: format round trip, validation, conversions, views, CSV/TSV, Markdown, static HTML.
import assert from "node:assert/strict";
import * as T from "../web/js/ext/table-model.js";
import { excerpt, rewriteLinks, wikilinks } from "../web/web/vault-core.js";
import { page } from "../web/web/export.js";
import { convert } from "../web/js/pdf/markdown.js";

let n = 0;
const test = (name, fn) => { fn(); n++; console.log("ok", name); };
const SOURCE = [
  '{"table":1,"name":"Tasks","x-app":{"keep":1}}',
  '{"col":"t","name":"Task","type":"text","w":240,"extra":true}',
  '{"col":"n","name":"Cost","type":"number","fmt":"eur"}',
  '{"col":"s","name":"Status","type":"status","options":[{"n":"To do","c":5},{"n":"Done","c":1}]}',
  '{"col":"d","name":"Due","type":"date"}',
  '{"col":"c","name":"Ok","type":"checkbox"}',
  '{"view":{"calc":{"n":"sum"}},"future":2}',
  '{"t":"b","n":2,"s":"Done","d":"2026-03-01","c":true,"unknown":[ "x" ]}',
  '{"t":"a","n":10,"s":"To do"}',
  '{"t":"c","d":"2026-01-05"}',
].join("\n") + "\n";
const model = () => T.parseTable(SOURCE).model;

test("round trip keeps unknown fields and is stable", () => {
  const out = T.serializeTable(model());
  assert.equal(T.serializeTable(T.parseTable(out).model), out);
  for (const s of ['"x-app":{"keep":1}', '"extra":true', '"future":2', '"unknown":["x"]']) assert.ok(out.includes(s), s);
  assert.equal(out.trim().split("\n").length, SOURCE.trim().split("\n").length);
});
test("one row per line: a cell edit changes one line", () => {
  const a = T.serializeTable(model()).split("\n");
  const b = T.serializeTable(T.setCells(model(), [{ row: 1, col: "t", value: "z\nz ``` [x]" }])).split("\n");
  assert.equal(a.length, b.length);
  assert.equal(a.filter((l, i) => l !== b[i]).length, 1);
  assert.ok(b.every((l) => !l || l.startsWith("{")), "no line can close the fence");
});
test("invalid input is rejected, never guessed", () => {
  const head = '{"table":1}\n', col = '{"col":"a","name":"A","type":"text"}\n';
  for (const [src, error] of [
    ["nonsense", "syntax"], ["[1]", "syntax"], [col, "syntax"], ['{"table":2}', "version"],
    [head + col + col, "field"], [head + '{"col":"__proto__","name":"A","type":"text"}', "field"], [head + '{"col":"col","name":"A","type":"text"}', "field"],
    [head + col + '{"a":{"b":1}}', "field"], [head + col + '{"a":"' + "x".repeat(T.LIMITS.text + 1) + '"}', "field"],
    [head + col + "<<<<<<< HEAD", "syntax"], [head + '{"a":1}\n' + col, "field"], [head + '{"view":{"sort":5}}', "field"],
    [head + col + "{}\n".repeat(T.LIMITS.rows + 1), "limit"],
    [head + Array.from({ length: 41 }, (_, i) => `{"col":"c${i}","name":"","type":"text"}`).join("\n"), "limit"],
    [" ".repeat(T.LIMITS.bytes + 1), "size"],
  ]) assert.equal(T.parseTable(src).error, error, src.slice(0, 80));
  assert.equal(T.parseTable("").blank, true);
  assert.equal(T.serializeTable({ ...model(), rows: Array.from({ length: 5001 }, () => ({})) }), null);
});
test("values are read per type", () => {
  const num = { type: "number" };
  assert.deepEqual(["1,234.5", "1.234,5", "€ 12", "-3", "1e3", "abc"].map((s) => T.fromText(num, s)), [1234.5, 1234.5, 12, -3, 1000, null]);
  assert.equal(T.fromText(num, "1,234", "."), 1234);
  assert.equal(T.fromText(num, "1,234", ","), 1.234);
  assert.equal(T.fromText({ type: "number", fmt: "percent" }, "12.5 %"), 0.125);
  assert.equal(T.fromText({ type: "date" }, "3.4.2026"), "2026-04-03");
  assert.equal(T.fromText({ type: "date" }, "2026-02-30"), null);
  assert.equal(T.fromText({ type: "checkbox" }, "[x]"), true);
  assert.equal(T.fromText({ type: "link" }, "My note"), "[[My note]]");
  assert.deepEqual(T.fromText({ type: "multi" }, "a, b, a"), ["a", "b"]);
});
test("only http, https and mailto become links", () => {
  for (const bad of ["javascript:alert(1)", "JAVASCRIPT:x", "data:text/html,x", "file:///etc/passwd", " vbscript:x", "http://a b", 'https://x.com/"onmouseover="1']) assert.equal(T.safeUrl(bad), "", bad);
  assert.equal(T.safeUrl("example.com/a"), "https://example.com/a");
  assert.equal(T.safeUrl("mailto:a@b.de"), "mailto:a@b.de");
});
test("sort, filter, search, group, calculate", () => {
  const m = model(), with_ = (view) => ({ ...m, view });
  assert.deepEqual(T.viewRows(with_({ sort: [{ col: "n", dir: "asc" }] })), [0, 1, 2]);
  assert.deepEqual(T.viewRows(with_({ sort: [{ col: "n", dir: "desc" }] })), [1, 0, 2], "empty last in both directions");
  assert.deepEqual(T.viewRows(with_({ sort: [{ col: "s", dir: "asc" }] })), [1, 0, 2], "option order");
  assert.deepEqual(T.viewRows(with_({ filter: { mode: "and", rules: [{ col: "n", op: "gt", value: "1" }, { col: "c", op: "checked" }] } })), [0]);
  assert.deepEqual(T.viewRows(with_({ filter: { mode: "or", rules: [{ col: "t", op: "is", value: "c" }, { col: "c", op: "checked" }] } })), [0, 2]);
  assert.deepEqual(T.viewRows(with_({ filter: { rules: [{ col: "d", op: "before", value: "2026-02-01" }] } })), [2]);
  assert.deepEqual(T.viewRows(with_({ filter: { rules: [{ col: "t", op: "contains", value: "" }] } })), [0, 1, 2], "half-written rule");
  assert.deepEqual(T.viewRows(m, "do"), [0, 1]);
  assert.deepEqual(T.groupRows(with_({ group: "s" }), [0, 1, 2]).map((g) => [g.key, g.rows]), [["To do", [1]], ["Done", [0]], ["", [2]]]);
  const col = (id) => T.colById(m, id), all = [0, 1, 2];
  assert.deepEqual(["count", "filled", "sum", "avg", "min", "max"].map((k) => T.calculate(m, col("n"), k, all)), [3, 2, 12, 6, 2, 10]);
  assert.equal(T.calculate(m, col("c"), "checked", all), 1 / 3);
  assert.equal(T.calculate(m, col("d"), "min", all), "2026-01-05");
  assert.equal(T.calculate(m, col("n"), "sum", []), null);
});
test("rows and columns", () => {
  let m = model();
  assert.deepEqual(T.moveRow(m, 0, 3).rows.map((r) => r.t), ["a", "c", "b"]);
  assert.deepEqual(T.moveRow(m, 2, 0).rows.map((r) => r.t), ["c", "b", "a"]);
  assert.deepEqual(T.moveCol(m, 0, 2).cols.map((c) => c.col).slice(0, 3), ["n", "t", "s"]);
  m = T.removeCol(m, "n");
  assert.ok(!m.rows.some((r) => "n" in r) && !m.view.calc.n);
  const d = T.duplicateCol(model(), "t", "Copy");
  assert.equal(d.rows[0][d.cols[1].col], "b");
  const r = T.renameOption(model(), "s", "Done", "Finished");
  assert.equal(r.rows[0].s, "Finished");
  assert.equal(T.removeOption(model(), "s", "Done").rows[0].s, undefined);
  assert.equal(T.setCells(model(), [{ row: 0, col: "s", value: "New one" }]).cols[2].options.length, 3);
});
test("retype converts and counts what is lost", () => {
  const a = T.retype(model(), "t", "number");
  assert.equal(a.lost, 3);
  const b = T.retype(model(), "n", "text");
  assert.equal(b.lost, 0);
  assert.equal(b.model.rows[1].n, "10");
  assert.ok(!("fmt" in b.model.cols[1]));
  const c = T.retype(model(), "s", "multi");
  assert.deepEqual(c.model.rows[0].s, ["Done"]);
});
test("TSV and CSV", () => {
  const grid = [["a", 'say "hi"', "two\nlines"], ["", "x\ty", "z"]];
  assert.deepEqual(T.parseDelimited(T.toDelimited(grid)), grid);
  assert.deepEqual(T.parseDelimited("a\tb\r\n1\t2\r\n"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(T.parseDelimited('5" pipe\tx'), [['5" pipe', "x"]]);
  assert.equal(T.sniffDelimiter("a;b;c\n1;2;3"), ";");
  const csv = T.toCsv(T.setCells(model(), [{ row: 0, col: "t", value: "=HYPERLINK(1)" }, { row: 1, col: "n", value: -5 }]));
  assert.ok(csv.includes("'=HYPERLINK(1)") && csv.includes(",-5,"));
  const m = T.fromGrid(["N", "When", "Done", "Share", "Zip"], [["1", "2026-01-01", "[x]", "5%", "007"], ["2,5", "", "[ ]", "", "1"]]);
  assert.deepEqual(m.cols.map((c) => c.type), ["number", "date", "checkbox", "number", "text"]);
  assert.equal(m.rows[0][m.cols[3].col], 0.05);
});
test("Markdown tables both ways", () => {
  const body = "x\n\n| A | B |\n|---|:-:|\n| a\\|b | [[N|alias]] |\n| 2 | |\n\nafter";
  const t = T.markdownTableAt(body, body.indexOf("2 |"));
  assert.deepEqual(t.header, ["A", "B"]);
  assert.deepEqual(t.rows[0], ["a|b", "[[N|alias]]"]);
  assert.equal(body.slice(t.to), "\n\nafter");
  assert.equal(T.markdownTableAt(body, 0), null);
  assert.equal(T.markdownTableAt("```\n| A |\n|---|\n```", 6), null);
  const md = T.toMarkdown(model());
  assert.deepEqual(md.lost.sort(), ["colors", "formats", "view"]);
  assert.deepEqual(T.markdownTableAt(md.text, 1).rows.length, 3);
});
test("static HTML escapes everything", () => {
  const evil = '<img src=x onerror=alert(1)>"\'';
  const m = T.parseTable([JSON.stringify({ table: 1, name: evil }), JSON.stringify({ col: "a", name: evil, type: "text" }),
    '{"col":"u","name":"U","type":"url"}', '{"col":"s","name":"S","type":"select","options":[{"n":"<b>","c":99}]}', '{"col":"l","name":"L","type":"link"}',
    JSON.stringify({ a: evil, u: "javascript:alert(1)", s: "<b>", l: '[["><script>]]' })].join("\n")).model;
  const html = T.staticTable(m, { locale: "en" });
  assert.ok(!/<img|<script|<b>|href="javascript/.test(html), html);
  assert.ok(html.includes("&lt;img"));
});
test("links in table blocks are indexed and renamed, other code is not", () => {
  const body = '```nib-table\n{"table":1}\n{"l":"[[Plan]]"}\n```\n```js\n[[Hidden]]\n```\n[[Tail]]\n';
  assert.deepEqual(wikilinks(body), ["Plan", "Tail"]);
  const out = rewriteLinks(body, "plan", "Roadmap");
  assert.ok(out.includes('{"l":"[[Roadmap]]"}') && out.includes("[[Hidden]]"));
  assert.equal(T.parseTable(out.split("```")[1].replace("nib-table\n", "")).error, undefined);
});
test("note list excerpt skips the raw table", () => {
  assert.equal(excerpt("```nib-table\n" + SOURCE + "```\nAfter"), "After");
});
test("web HTML export shows a static table", () => {
  const html = page("T", "```nib-table\n" + SOURCE + "```\n\n```nib-table\nbroken\n```\n", new Map());
  assert.ok(html.includes('<table class="nt-static">') && !html.includes('"col":"t"'));
  assert.ok(html.includes("broken") && html.includes("language-nib-table"));
});
test("tableData gives typed rows after filter and sort", () => {
  const data = T.tableData('{"table":1,"name":"x"}\n{"col":"n","name":"N","type":"number"}\n{"col":"c","name":"C","type":"checkbox"}\n{"col":"m","name":"M","type":"multi"}\n{"col":"d","name":"D","type":"date"}\n{"view":{"sort":[{"col":"n","dir":"desc"}],"filter":{"rules":[{"col":"n","op":"not_empty"}]}}}\n{"n":1,"c":true,"m":["a"],"d":"2026-01-02"}\n{"m":"x"}\n{"n":5,"d":"soon"}');
  assert.deepEqual(data.rows.map((r) => r.index), [2, 0]);
  assert.deepEqual(data.rows[0].values, { n: 5, c: false, m: [], d: null });
  assert.deepEqual(data.rows[1].values, { n: 1, c: true, m: ["a"], d: "2026-01-02" });
  assert.equal(T.tableData("nope"), null);
  assert.equal(T.tableData(model(), { view: false }).rows.length, 3);
});
test("PDF export typesets the table", () => {
  const { body } = convert([{ title: "N", body: "```nib-table\n" + SOURCE + "```\n" }]);
  assert.ok(body.includes("#nib-table((left, right,") && !body.includes('"col"') && !body.includes("#raw"), body.slice(0, 300));
});
console.log(`${n} table tests passed`);
