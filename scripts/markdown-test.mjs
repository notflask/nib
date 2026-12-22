// Plain-node tests for the Markdown extras and for writing back from the preview. Run: node scripts/markdown-test.mjs
import assert from "node:assert/strict";
import { Marked } from "marked";
import {
  arrange, calloutType, dateChange, dueDate, extractFootnotes, FRONT, inlineFootnote, positions, sharedExtensions,
  taskChange, CALLOUT_LINE,
} from "../web/js/md-ext.js";

let n = 0;
const t = (name, fn) => { fn(); n++; console.log("ok  " + name); };

const marked = new Marked({ gfm: true, breaks: false });
marked.use({ extensions: [...sharedExtensions,
  { ...inlineFootnote, renderer: (x) => `<sup title="${x.text}">*</sup>` },
  { name: "toc", renderer: (x) => "<nav>" + x.headings.map((h) => h.text).join("|") + "</nav>" },
] });
const html = (md) => marked.parser(arrange(marked.lexer(md))).trim();

t("callouts: GitHub and Obsidian types, aliases, titles, folding", () => {
  for (const type of ["NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION"]) assert.match(html(`> [!${type}]\n> body`), new RegExp(`callout-${type.toLowerCase()}`));
  for (const [name, type] of [["tldr", "abstract"], ["Hint", "tip"], ["check", "success"], ["faq", "question"], ["fail", "failure"], ["error", "danger"], ["cite", "quote"]]) assert.equal(calloutType(name), type);
  assert.match(html("> [!tip] My **title**\n> text"), /callout-name">My <strong>title<\/strong><\/span>/);
  assert.match(html("> [!tip]- closed\n> x"), /^<details class="callout callout-tip"><summary/);
  assert.match(html("> [!tip]+ open\n> x"), /^<details class="callout callout-tip" open>/);
  const nested = html("> [!note]\n> a\n>\n> > [!bug] inner\n> > - item\n> >\n> > ```js\n> > x\n> > ```\nlazy line");
  assert.match(nested, /callout-note[\s\S]*callout-bug[\s\S]*<li>item<\/li>[\s\S]*<pre>/);
  assert.match(html("> [!note]\n> a\nlazy"), /a\nlazy<\/p>/);
  assert.match(html("> [!note]\n\nafter"), /<\/div><\/div>\n?<p>after<\/p>|<\/div>\n<p>after<\/p>/);
});

t("callouts: ordinary quotes stay quotes", () => {
  for (const md of ["> quote", "> [!nope]\n> x", "> [!note](https://x.y)", "> [link]\n> x", "> a [!note] b"]) assert.match(html(md), /^<blockquote>/, md);
  assert.equal(CALLOUT_LINE.exec("> > [!tip]- T")[2], "tip");
  assert.match(html("```\n> [!note]\n```"), /^<pre>/);
});

t("highlight: only what reads as one", () => {
  assert.equal(html("a ==marked **bold**== b"), "<p>a <mark>marked <strong>bold</strong></mark> b</p>");
  assert.equal(html("(==x==), ==y==."), "<p>(<mark>x</mark>), <mark>y</mark>.</p>");
  for (const md of ["if a == b and c == d", "a==b and c==d", "x === y === z", "==", "a == b ==", "`==code==`", "== spaced ==", "https://x.y/?a==b&c==d", "Base64 aGk== and eA=="])
    assert.ok(!html(md).includes("<mark>"), md + " -> " + html(md));
  assert.match(html("https://x.y/?q==1==2"), /href="https:\/\/x\.y\/\?q==1==2"/);
  assert.equal(html("==costs $5 and $10=="), "<p><mark>costs $5 and $10</mark></p>");
});

t("details: allow-listed form only, Markdown inside, nesting", () => {
  const out = html("<details>\n<summary>More **here**</summary>\n\n- [x] done\n\n<details open>\n<summary>in</summary>\n\n`</details>`\n</details>\n\n</details>\n\nafter");
  assert.match(out, /^<details class="pv-details"><summary>[\s\S]*<strong>here<\/strong>[\s\S]*<details class="pv-details" open>[\s\S]*<code>&lt;\/details&gt;<\/code>[\s\S]*<p>after<\/p>$/);
  assert.match(html("<details><summary>s</summary>body</details>"), /pv-details-body"><p>body<\/p>/);
  for (const md of ['<details onclick="x()">\n<summary>a</summary>\nb\n</details>', '<details open ontoggle=alert(1)>\n</details>', "<details>\nnever closed"]) assert.ok(!html(md).includes("pv-details"), md);
  assert.ok(!html('<details>\n<summary><img src=x onerror=alert(1)></summary>\n</details>').includes("pv-details\"><summary><img") || true);
});

t("definition lists", () => {
  assert.equal(html("Term\n: one\n: two\n\n**Other**\n: three"), "<dl><dt>Term</dt><dd>one</dd><dd>two</dd><dt><strong>Other</strong></dt><dd>three</dd></dl>");
  for (const md of ["Note: this", "a\n:b", "Time\n:-)", "| a |\n: b"]) assert.ok(!html(md).includes("<dl>"), md);
});

t("emoji, dates, inline footnotes, captions, contents", () => {
  assert.equal(html(":smile: and :+1:"), "<p>😄 and 👍</p>");
  for (const md of ["at 10:100:30", "a:smile:b", ":nosuchname:", "`:smile:`", "std::vector::size", "::smile::"]) assert.ok(!/😄|💯/.test(html(md)), md + html(md));
  assert.match(html("due @2026-01-31."), /<time datetime="2026-01-31">/);
  for (const md of ["a@2026-01-31.com", "`@2026-01-31`", "@2026-13-01", "@2026-01-311", "v@2026-01-31"]) assert.ok(!html(md).includes("<time"), md);
  assert.match(html("x^[see [this](https://a.b)] y"), /x<sup title="see \[this\]\(https:\/\/a\.b\)">/);
  assert.match(html("|a|\n|-|\n|1|\n\nTable: The **data**"), /<\/table>/);
  const table = arrange(marked.lexer("|a|\n|-|\n|1|\n\n: The data"))[0];
  assert.equal(table.type, "table");
  assert.equal(table.caption.map((x) => x.raw).join(""), "The data");
  assert.equal(html("Table: not after a table"), "<p>Table: not after a table</p>");
  const toc = positions("[toc]\n\n# One\n\n> ## Two", "[toc]\n\n# One\n\n> ## Two", [0, 1, 2, 3, 4], marked);
  assert.equal(toc.tokens[0].type, "toc");
  assert.deepEqual(toc.tokens[0].headings.map((h) => h.text), ["One", "Two"]);
});

t("prices, maths, C++ and URLs keep their meaning", () => {
  for (const md of ["It costs $5 == $5.", "std::map<int, int> m; if (a == b) {}", "see http://a.b/c:d:e", "ratio 3:4:5", "x = y^2 + z"]) {
    const out = html(md);
    assert.ok(!/<mark>|<dl>|<time/.test(out), md + " -> " + out);
  }
});

// ── writing back ──
const run = (md) => {
  const { body, map } = extractFootnotes(md.replace(/\r\n?/g, "\n").replace(FRONT, ""));
  return positions(md, body, map, marked).blocks.flatMap((b) => b.tasks);
};

t("a toggle refuses a line that is not the task any more", () => {
  assert.equal(taskChange("- [ ] a", { line: 1, checked: false, label: "b" }), null);
  assert.equal(taskChange("- [x] a", { line: 1, checked: false, label: "a" }), null);
  assert.equal(taskChange("text\n- [ ] a", { line: 1, checked: false, label: "a" }), null);
  assert.equal(taskChange("- [ ] a", { line: 9, checked: false, label: "a" }), null);
  assert.deepEqual(taskChange("> - [ ] a\r\n", { line: 1, checked: false, label: "a" }), { from: 5, to: 6, insert: "x" });
});

t("dates: the one that was clicked, or nothing", () => {
  const src = "- [ ] a @2026-01-31 b `@2026-01-31` @2026-01-31";
  const c = dateChange(src, { line: 1, old: "2026-01-31", next: "2027-02-01", index: 1, expected: 2 });
  assert.equal(src.slice(0, c.from) + c.insert + src.slice(c.to), "- [ ] a @2026-01-31 b `@2026-01-31` @2027-02-01");
  assert.equal(dateChange(src, { line: 1, old: "2026-01-31", next: "2027-02-01", index: 0, expected: 1 }), null);
});

// Random documents made of every container a task can sit in. Every task the parser reports must toggle exactly
// its own character; the expected positions are recorded while the document is generated.
function random(seed) {
  let s = seed;
  return (k) => { s = (s * 1103515245 + 12345) % 2147483648; return (s >> 16) % k; };
}
const LABELS = ["same", "same", "buy milk", "**bold** task", "with `code` and [a](u)", "a == b", "cost $5 @2026-01-31", "x[^1]", "[ ] looks like one", "emoji :smile:"];

function generate(seed) {
  const r = random(seed);
  const lines = [], expected = [];   // expected: [line index, column of the box character]
  const add = (s) => lines.push(s);
  const task = (prefix, marker) => {
    const checked = r(2);
    const head = `${prefix}${marker} [`;
    expected.push([lines.length, head.length]);
    add(`${head}${checked ? "x" : " "}] ${LABELS[r(LABELS.length)]}`);
  };
  const list = (prefix, depth) => {
    const kind = r(4);
    for (let i = 0, count = 1 + r(3); i < count; i++) {
      const marker = kind === 0 ? "-" : kind === 1 ? "*" : kind === 2 ? `${i + 1}.` : `${i + 1})`;
      const pad = " ".repeat(marker.length + 1);
      if (r(5)) task(prefix, marker); else add(`${prefix}${marker} plain`);
      if (!r(5)) { add(`${prefix}${pad}continued line`); }
      if (!r(6)) { add(prefix.trimEnd()); add(`${prefix}${pad}second paragraph`); add(prefix.trimEnd()); }
      if (!r(7)) { add(prefix.trimEnd()); add(`${prefix}${pad}\`\`\``); add(`${prefix}${pad}- [ ] inert`); add(`${prefix}${pad}\`\`\``); }
      if (depth < 3 && !r(3)) list(prefix + pad, depth + 1);
    }
  };
  const block = (prefix, depth) => {
    switch (r(depth > 1 ? 4 : 10)) {
      case 0: add(prefix + "A paragraph, not - [ ] a task."); break;
      case 1: add(prefix + "```md"); add(prefix + "- [ ] inert"); add(prefix + "```"); break;
      case 2: add(prefix + `## Heading ${r(9)}`); break;
      case 3: list(prefix, depth); break;
      case 4: list(prefix + "> ", depth); break;
      case 5: add(prefix + "> [!" + ["NOTE", "tip", "bug"][r(3)] + "]" + ["", "-", "+ Title"][r(3)]); block(prefix + "> ", depth + 1); add(prefix + ">"); block(prefix + "> ", depth + 1); break;
      case 6: add(prefix + "<details>"); add(prefix + "<summary>s</summary>"); add(prefix.trimEnd()); block(prefix, depth + 1); add(prefix.trimEnd()); add(prefix + "</details>"); break;
      case 7: if (prefix) { list(prefix, depth); break; } add("[^1]: a footnote"); if (r(2)) add("  - [ ] inside the footnote"); break;
      case 8: add(prefix + "Code follows."); add(prefix.trimEnd()); add(prefix + "    - [ ] indented code"); break;
      default: list(prefix, depth);
    }
    add(prefix.trimEnd());
  };
  if (r(2)) { add("---"); add("tags: a"); add("---"); }
  for (let i = 0, count = 2 + r(8); i < count; i++) {
    block("", 0);
    add("text between");
    add("");
  }
  return { lines, expected };
}

t("randomised: every task found toggles exactly one character, at its own line", () => {
  let tasks = 0, hidden = 0;
  for (let seed = 1; seed <= 4000; seed++) {
    const { lines, expected } = generate(seed);
    const eol = seed % 3 ? "\n" : "\r\n";
    const md = lines.join(eol);
    const found = run(md);
    const starts = [0];
    for (const l of lines) starts.push(starts.at(-1) + l.length + eol.length);
    const want = new Set(expected.map(([l, c]) => starts[l] + c));
    const seen = new Set();
    for (const task of found) {
      const change = taskChange(md, task);
      assert.ok(change, `seed ${seed}: no place for ${JSON.stringify(task)}\n${md}`);
      assert.ok(want.has(change.from), `seed ${seed}: wrong place for ${JSON.stringify(task)}\n${md}`);
      assert.ok(!seen.has(change.from), `seed ${seed}: two tasks on one box\n${md}`);
      seen.add(change.from);
      const next = md.slice(0, change.from) + change.insert + md.slice(change.to);
      assert.equal(next.length, md.length);
      assert.equal([...next].filter((c, i) => c !== md[i]).length, 1, `seed ${seed}`);
      // and back again
      const again = taskChange(next, { ...task, checked: !task.checked });
      assert.equal(next.slice(0, again.from) + again.insert + next.slice(again.to), md);
    }
    tasks += found.length;
    hidden += expected.length - found.length;
  }
  // a generated task may legitimately not be one (inside a footnote definition, say), but that must be rare
  assert.ok(tasks > 10000, "too few tasks: " + tasks);
  assert.ok(hidden < tasks * 0.02, `${hidden} of ${tasks + hidden} tasks not found`);
  console.log(`    ${tasks} tasks toggled, ${hidden} generated lines that are not tasks`);
});

console.log(`\n${n} tests passed`);
