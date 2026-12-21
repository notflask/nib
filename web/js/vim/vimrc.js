// The user's .vimrc: parsed as data, line by line. It can map keys, set options and call Nib commands by id.
// It never runs JavaScript or a shell.

const MODES = { "": null, n: "normal", i: "insert", v: "visual", x: "visual", o: "operatorPending" };
const NAMES = { space: "Space", cr: "CR", enter: "CR", return: "CR", esc: "Esc", tab: "Tab", bs: "BS", del: "Del", up: "Up", down: "Down", left: "Left", right: "Right", home: "Home", end: "End" };

export const OPTIONS = {
  number: "bool", relativenumber: "bool", wrap: "bool", clipboard: "string", textwidth: "number",
  statusline: "bool", leap: "bool", yankhighlight: "bool", timeoutlen: "number", pcre: "bool",
};
const ALIASES = { nu: "number", rnu: "relativenumber", cb: "clipboard", tw: "textwidth", tm: "timeoutlen" };

/** `<c-x>` -> `<C-x>`, `<space>` -> `<Space>`, `<leader>` -> the leader, `<lt>` -> `<`. */
export function normalizeKeys(keys, leader = "<Space>") {
  return keys.replace(/<([^<>\s]+)>/g, (all, body) => {
    const low = body.toLowerCase();
    if (low === "leader") return leader;
    if (low === "lt") return "<";
    const parts = body.split("-"), key = parts.pop();
    const mods = parts.map((p) => p.toUpperCase()).filter((p) => /^[CSAM]$/.test(p));
    if (mods.length !== parts.length) return all;
    const name = NAMES[key.toLowerCase()] || (key.length === 1 ? key : key);
    return mods.length ? `<${mods.join("-")}-${name}>` : NAMES[key.toLowerCase()] ? `<${name}>` : all;
  }).replace(/ /g, "<Space>");
}
/** `<Space>ff` -> ["<Space>", "f", "f"] */
export const splitKeys = (keys) => keys.match(/<(?:[CSMA]-)*\w+>|[\s\S]/g) || [];

/**
 * parseVimrc(text, { commands }) -> { leader, maps, unmaps, options, errors }.
 * maps: { line, mode, lhs, noremap, keys | command }, errors: { line (1-based), code, arg }.
 */
export function parseVimrc(text, { commands = null } = {}) {
  let leader = "<Space>";
  const maps = [], unmaps = [], options = [], errors = [];
  String(text || "").split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    let s = raw.trim().replace(/^:+/, "");
    if (!s || s[0] === '"') return;
    const fail = (code, arg = "") => errors.push({ line, code, arg });
    const [, cmd, rest = ""] = /^([\w!]+)\s*(.*)$/.exec(s) || [null, s];
    let m;
    if (cmd === "let") {
      m = /^(?:g:)?mapleader\s*=\s*(?:"((?:\\.|[^"\\])*)"|'([^']*)')\s*(?:".*)?$/.exec(rest);
      if (!m) return fail("leader");
      const v = (m[1] ?? m[2]).replace(/^\\(?=<)/, "").replace(/\\\\/g, "\\");
      const key = normalizeKeys(v);
      if (splitKeys(key).length !== 1) return fail("leader");
      leader = key;
    } else if (cmd === "set" || cmd === "se") {
      const items = rest.replace(/\s+".*$/, "").split(/\s+/).filter(Boolean);
      if (!items.length) return fail("option");
      for (const item of items) {
        const o = /^(no)?([a-z]+?)(?:([=:])(.*))?$/.exec(item);
        if (!o) { fail("option", item); continue; }
        let [, no, name, eq, value] = o;
        if (!OPTIONS[ALIASES[name] || name] && no) { name = no + name; no = undefined; }
        name = ALIASES[name] || name;
        const type = OPTIONS[name];
        if (!type) fail("option", name);
        else if (type === "bool") { if (eq) fail("value", item); else options.push({ line, name, value: !no }); }
        else if (!eq || no) fail("value", item);
        else if (type === "number") { if (/^\d+$/.test(value)) options.push({ line, name, value: Number(value) }); else fail("value", item); }
        else if (name === "clipboard" && !/^(unnamed|unnamedplus)?(,(unnamed|unnamedplus))*$/.test(value)) fail("value", item);
        else options.push({ line, name, value });
      }
    } else if ((m = /^([nvxio]?)(nore)?map$/.exec(cmd))) {
      let args = rest;
      while (/^<(silent|nowait|unique|script|buffer)>\s*/i.test(args)) args = args.replace(/^<[a-z]+>\s*/i, "");
      if (/^<expr>/i.test(args)) return fail("expr");
      const a = /^(\S+)\s+(.+)$/.exec(args);
      if (!a) return fail("args");
      const lhs = normalizeKeys(a[1], leader);
      const map = { line, mode: MODES[m[1]], lhs, noremap: !!m[2] };
      const rhs = a[2].trim();
      const c = /^<cmd>\s*(.*?)\s*(?:<cr>|<enter>)$/i.exec(rhs);
      if (/(^|<cr>|\|)\s*:?!|<c-r>=|:\s*(source|so|lua|call|exec(ute)?|eval|py(thon)?3?|js|terminal|te)\b|system\(/i.test(rhs)) return fail("unsafe");
      if (/^<cmd>/i.test(rhs)) {
        if (!c) return fail("cmd");
        const id = c[1].replace(/^:/, "");
        if (commands && !commands.includes(id) && !/^(w|wq|q|x|e|bn|bp|b|new|noh|vs|sp|tabnew|tabc|grep|set|s|%s)(\b|\/)/.test(id)) return fail("unknown", id);
        map.command = id;
      } else if (/^<nop>$/i.test(rhs)) map.command = "";
      else map.keys = normalizeKeys(rhs, leader);
      for (let k = maps.length - 1; k >= 0; k--) if (maps[k].lhs === lhs && maps[k].mode === map.mode) maps.splice(k, 1);
      maps.push(map);
    } else if ((m = /^([nvxio]?)unm(ap)?$/.exec(cmd))) {
      const a = /^(\S+)\s*(?:".*)?$/.exec(rest);
      if (!a) return fail("args");
      const lhs = normalizeKeys(a[1], leader), mode = MODES[m[1]];
      const had = maps.findIndex((x) => x.lhs === lhs && x.mode === mode);
      if (had >= 0) maps.splice(had, 1); else unmaps.push({ line, mode, lhs });
    } else fail("command", cmd);
  });
  return { leader, maps, unmaps, options, errors };
}
