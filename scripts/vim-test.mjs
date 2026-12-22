// The pure parts of Vim mode (text objects, edits, .vimrc): node scripts/vim-test.mjs
import assert from "node:assert/strict";
import { docOf, textObject, jumpTo, linkAt, toggleTaskEdit } from "../web/js/vim/markdown.js";
import { addSurround, changeSurround, toggleComment, reflow, increment, parseSubstitute, previewSubstitute, jumpTargets, createJumpList } from "../web/js/vim/ops.js";
import { parseVimrc, normalizeKeys, splitKeys } from "../web/js/vim/vimrc.js";

const test = (name, fn) => { fn(); console.log("ok  " + name); };
const note = "# Title\n\nSee [[Beta]] and [site](https://example.com).\n\n## Tasks\n\n- [ ] first *task*\n  - child\n- [x] done\n\n```js\nconst a = 1;\n```\n\n$$\nx^2\n$$\n\n| one | two |\n|---|---|\n";
const doc = docOf(note), lines = note.split("\n");
const at = (needle, plus = 0) => { const line = lines.findIndex((l) => l.includes(needle)); return { line, ch: lines[line].indexOf(needle) + plus }; };
/** The text an object covers. */
const get = (needle, name, inner) => {
  const o = textObject(doc, at(needle), name, inner);
  if (!o) return null;
  if (o.linewise) return lines.slice(o.from.line, o.to.line + 1).join("\n");
  return lines[o.from.line].slice(o.from.ch, o.to.ch);
};
const edit = (text, changes) => [...changes].sort((a, b) => b.from - a.from).reduce((s, c) => s.slice(0, c.from) + c.insert + s.slice(c.to ?? c.from), text);

test("text objects", () => {
  assert.equal(get("const", "c", true), "const a = 1;");
  assert.equal(get("const", "c", false), "```js\nconst a = 1;\n```");
  assert.equal(get("x^2", "$", true), "x^2");
  assert.ok(get("first", "l", false).includes("child"), "an item takes its children");
  assert.equal(get("Beta", "u", true), "Beta");
  assert.equal(get("task*", "*", true), "task");
  assert.equal(get("two", "|", true), "two");
  assert.ok(get("child", "h", false).startsWith("## Tasks"));
  assert.equal(get("See", "c", true), null);
});

test("motions, links and tasks", () => {
  assert.equal(jumpTo(doc, 0, "heading", 1), at("## Tasks").line);
  assert.equal(jumpTo(doc, 0, "code", 1), at("```js").line);
  assert.equal(jumpTo(doc, 0, "task", 1), at("first").line);
  assert.equal(linkAt(lines[2], 0).target, "Beta", "the next link on the line");
  assert.match(toggleTaskEdit("- [ ] a").insert, /x/i);
  assert.equal(toggleTaskEdit("plain"), null);
});

test("surround", () => {
  assert.equal(edit("a word b", addSurround("a word b", 2, 6, "w")), "a [[word]] b");
  assert.equal(edit("- [ ] item", addSurround("- [ ] item", 0, 10, "*", true)), "- [ ] *item*", "lines keep their marker");
  assert.equal(edit('say "hi" now', changeSurround('say "hi" now', 5, '"', "'")), "say 'hi' now");
  assert.equal(edit("an *odd* one", changeSurround("an *odd* one", 5, "*")), "an odd one");
});

test("comments and reflow", () => {
  assert.equal(toggleComment(docOf("text"), 0, 0), "<!-- text -->");
  assert.equal(toggleComment(docOf("```js\nlet a;\n```"), 1, 1), "// let a;");
  assert.equal(toggleComment(docOf("```py\n# a\n```"), 1, 1), "a");
  const out = reflow("- " + "word ".repeat(40).trim(), 40).split("\n");
  assert.ok(out.length > 4 && out.every((l) => l.length <= 40) && out[1].startsWith("  "));
});

test("Ctrl-a and Ctrl-x", () => {
  const run = (line, col, n) => { const e = increment(line, col, n); return e && edit(line, [e]); };
  assert.equal(run("due 2026-12-31", 12, 1), "due 2027-01-01");
  assert.equal(run("am 31.01.2026", 7, 1), "am 28.02.2026");
  assert.equal(run("09 apples", 0, 1), "10 apples");
  assert.equal(run("at 23:59", 6, 1), "at 00:00");
  assert.equal(run("v -1", 2, 2), "v 1");
  assert.equal(run("none", 0, 1), null);
});

test(":s preview", () => {
  const sub = parseSubstitute("%s/task/job/g");
  assert.equal(previewSubstitute(doc, sub, { cursor: 0 }).length, 2, "smart case");
  assert.equal(parseSubstitute("set nu"), null);
  assert.equal(parseSubstitute("s/(/x/"), null, "a half-typed pattern");
});

test("jump labels and jump list", () => {
  const t = jumpTargets("abab ab", 0, "ab");
  assert.deepEqual(t.map((x) => x.pos), [2, 5]);
  assert.equal(new Set(t.map((x) => x.label)).size, t.length);
  const J = createJumpList(), p = (line) => ({ note: 1, line, ch: 0 });
  J.push(p(1)); J.push(p(10));
  assert.equal(J.back(p(20)).line, 10);
  assert.equal(J.back(p(10)).line, 1);
  assert.equal(J.forward().line, 10);
  assert.equal(J.forward().line, 20);
});

test(".vimrc mappings and options", () => {
  const rc = parseVimrc('" c\nlet mapleader = ","\nnnoremap <leader>x <Cmd>pin<CR>\ninoremap jk <Esc>\nset nonu tw=60 cb=unnamedplus\nunmap Q', { commands: ["pin"] });
  assert.equal(rc.errors.length, 0, JSON.stringify(rc.errors));
  assert.equal(rc.leader, ",");
  assert.deepEqual(rc.maps.map((m) => [m.mode, m.lhs, m.command ?? m.keys]), [["normal", ",x", "pin"], ["insert", "jk", "<Esc>"]]);
  assert.deepEqual(rc.options.map((o) => [o.name, o.value]), [["number", false], ["textwidth", 60], ["clipboard", "unnamedplus"]]);
  assert.equal(rc.unmaps[0].lhs, "Q");
  assert.equal(normalizeKeys("<c-x><space><lt>"), "<C-x><Space><");
  assert.deepEqual(splitKeys("<Space>f<C-a>"), ["<Space>", "f", "<C-a>"]);
});

test(".vimrc never runs anything", () => {
  const bad = ["source ~/.vimrc", ":!ls", "call system('ls')", "lua os.exit()", "nnoremap x :!rm<CR>", "nnoremap x :source a<CR>", "autocmd BufRead * echo 1", "nnoremap <expr> x y", "function! A()", "nnoremap x <Cmd>nothing<CR>"];
  const rc = parseVimrc(bad.join("\n"), { commands: ["pin"] });
  assert.deepEqual(rc.errors.map((e) => e.line), bad.map((_, i) => i + 1), JSON.stringify(rc));
  assert.equal(rc.maps.length, 0);
});
