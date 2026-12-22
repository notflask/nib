// Merging typed text with an outside change: node scripts/recover-test.mjs
import assert from "node:assert/strict";
import { mergeBodies } from "../web/js/recover.js";

const base = "# Title\n\none\ntwo\nthree\n\nend\n";
assert.equal(mergeBodies(base, base.replace("one", "one typed"), base.replace("end", "end from the agent")),
  "# Title\n\none typed\ntwo\nthree\n\nend from the agent\n");
assert.equal(mergeBodies(base, base, base.replace("two", "2")), base.replace("two", "2"));
assert.equal(mergeBodies(base, base.replace("two", "2"), base), base.replace("two", "2"));
assert.equal(mergeBodies(base, base.replace("two", "mine"), base.replace("two", "theirs")), null, "same line");
assert.equal(mergeBodies(base, base + "mine\n", base + "theirs\n"), null, "both appended");
assert.equal(mergeBodies(null, "a", "b"), null, "no base");
assert.equal(mergeBodies("a\n\nb\n", "a mine\n\nb\n", "a\r\n\r\nb theirs\r\n"), "a mine\n\nb theirs\n", "CRLF on disk");
const rule = "---\nnot: front matter\n---\n\ntext\n\nlast\n";
assert.equal(mergeBodies(rule, rule.replace("text", "typed"), rule.replace("last", "outside")), rule.replace("text", "typed").replace("last", "outside"));
assert.equal(mergeBodies("", "typed", "outside"), null);
console.log("recover tests passed");
