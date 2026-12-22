//! Front matter as typed properties, without rewriting what it does not touch. web/web/front-core.js is the same code
//! for the web version and the frontend: both run scripts/fixtures/front-matter.json. This is deliberately not a YAML
//! library: it cuts the block into top-level entries, understands scalars and flat lists, and leaves everything else
//! (nested maps, block scalars, anchors, tags, multi-line strings) read-only. A change replaces the lines of one entry.
//! If a line cannot be placed at all, the whole block is read-only.

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(untagged)]
pub enum Value {
    One(String),
    Many(Vec<String>),
}

/// `kind`: "text", "number", "date", "bool", "list", "empty" or "complex".
#[derive(Clone, Debug, serde::Serialize)]
pub struct Field {
    pub key: String,
    #[serde(rename = "type")]
    pub kind: &'static str,
    pub value: Value,
    pub readonly: bool,
}

struct Entry {
    field: Field,
    from: usize,
    to: usize,
    colon: usize,
    quoted: bool,
    gap: String,
    token: String,
    comment: String,
    /// Block list: the indent of its `- ` lines.
    block: Option<String>,
    items: Vec<String>,
}

struct Doc<'a> {
    lines: Vec<&'a str>,
    close: usize,
    entries: Vec<Entry>,
}

fn bare(line: &str) -> &str {
    line.strip_suffix('\n').map_or(line, |l| l.strip_suffix('\r').unwrap_or(l))
}
fn trim(s: &str) -> &str {
    s.trim_matches([' ', '\t'])
}
fn free(line: &str) -> bool {
    let t = trim(bare(line));
    t.is_empty() || t.starts_with('#')
}
fn continues(c: &str) -> bool {
    c.starts_with([' ', '\t', ']', '}']) || c == "-" || c.starts_with("- ")
}
const INDICATOR: &str = "-?:,[]{}#&*!|>'\"%@`";

fn number(s: &str) -> bool {
    let s = s.strip_prefix(['-', '+']).unwrap_or(s);
    let (mantissa, exp) = match s.find(['e', 'E']) {
        Some(i) => (&s[..i], Some(&s[i + 1..])),
        None => (s, None),
    };
    let digits = |x: &str| !x.is_empty() && x.bytes().all(|b| b.is_ascii_digit());
    let ok = match mantissa.split_once('.') {
        Some((a, b)) => (digits(a) && (b.is_empty() || digits(b))) || (a.is_empty() && digits(b)),
        None => digits(mantissa),
    };
    ok && exp.is_none_or(|e| digits(e.strip_prefix(['-', '+']).unwrap_or(e)))
}
pub fn date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
        && ("01"..="12").contains(&&s[5..7])
        && ("01"..="31").contains(&&s[8..])
}
fn control(c: char) -> bool {
    c.is_control() || c == '\u{2028}' || c == '\u{2029}'
}

/// Index of the character that closes the quoted string or bracket opening `s`.
fn closing(s: &str) -> Option<usize> {
    let b = s.as_bytes();
    let (mut depth, mut quote, mut i) = (0i32, 0u8, 0);
    while i < b.len() {
        let c = b[i];
        if quote != 0 {
            if quote == b'"' && c == b'\\' {
                i += 1;
            } else if c == quote {
                if quote == b'\'' && b.get(i + 1) == Some(&b'\'') {
                    i += 1;
                } else {
                    quote = 0;
                    if depth == 0 {
                        return Some(i);
                    }
                }
            }
        } else if (c == b'"' || c == b'\'') && (i == 0 || b" \t\n[{,:".contains(&b[i - 1])) {
            quote = c;
        } else if c == b'[' || c == b'{' {
            depth += 1;
        } else if c == b']' || c == b'}' {
            depth -= 1;
            if depth <= 0 {
                return Some(i);
            }
        }
        i += 1;
    }
    None
}
fn opens(s: &str) -> bool {
    s.starts_with(['"', '\'', '[', '{'])
}
fn hash(s: &str) -> Option<usize> {
    let b = s.as_bytes();
    let at = (1..b.len()).find(|&i| b[i] == b'#' && matches!(b[i - 1], b' ' | b'\t'))?;
    Some(s[..at].trim_end_matches([' ', '\t']).len())
}

/// The text after the colon -> (gap, value, comment), or None when something else follows the value.
fn split_value(rest: &str) -> Option<(&str, &str, &str)> {
    let s = rest.trim_start_matches([' ', '\t']);
    let gap = &rest[..rest.len() - s.len()];
    if s.is_empty() || s.starts_with('#') {
        return Some(("", "", if rest.trim().is_empty() { "" } else { rest }));
    }
    let end = if opens(s) {
        let end = closing(s)? + 1;
        let tail = &s[end..];
        let t = tail.trim_start_matches([' ', '\t']);
        if !(t.is_empty() || (t.len() < tail.len() && t.starts_with('#'))) {
            return None;
        }
        end
    } else {
        trim(&s[..hash(s).unwrap_or(s.len())]).len()
    };
    let comment = &s[end..];
    Some((gap, &s[..end], if comment.trim().is_empty() { "" } else { comment }))
}

/// One scalar token -> (type, decoded string), or None when it is something Nib does not edit.
pub fn scalar(token: &str) -> Option<(&'static str, String)> {
    let Some(first) = token.chars().next() else { return Some(("empty", String::new())) };
    let typed = |t: String| Some((if date(&t) { "date" } else { "text" }, t));
    if first == '"' {
        if token.len() < 2 || closing(token) != Some(token.len() - 1) {
            return None;
        }
        let mut out = String::new();
        let mut chars = token[1..token.len() - 1].chars();
        while let Some(c) = chars.next() {
            if c != '\\' {
                out.push(c);
                continue;
            }
            out.push(match chars.next()? {
                c @ ('\\' | '"' | '/') => c,
                'n' => '\n',
                't' => '\t',
                _ => return None,
            });
        }
        return typed(out);
    }
    if first == '\'' {
        if token.len() < 2 || !token.ends_with('\'') {
            return None;
        }
        let inner = &token[1..token.len() - 1];
        if inner.replace("''", "").contains('\'') {
            return None;
        }
        return typed(inner.replace("''", "'"));
    }
    let after = &token[first.len_utf8()..];
    let second_blank = after.is_empty() || after.starts_with([' ', '\t']);
    if "[]{}#&*!|>%@`,".contains(first)
        || ("-?:".contains(first) && second_blank)
        || token.contains(": ")
        || token.contains(":\t")
        || token.ends_with(':')
    {
        return None;
    }
    let kind = match token {
        "~" | "null" | "Null" | "NULL" => return Some(("empty", String::new())),
        "true" | "True" | "TRUE" => return Some(("bool", "true".into())),
        "false" | "False" | "FALSE" => return Some(("bool", "false".into())),
        t if number(t) => "number",
        t if date(t) => "date",
        _ => "text",
    };
    Some((kind, token.into()))
}

fn decoded(token: &str) -> String {
    scalar(token).map(|s| s.1).unwrap_or_default()
}

/// `[a, "b, c"]` -> the item tokens.
fn flow_items(value: &str) -> Option<Vec<String>> {
    let inner = &value[1..value.len() - 1];
    let b = inner.as_bytes();
    let (mut out, mut start, mut i) = (Vec::new(), 0, 0);
    while i <= b.len() {
        match b.get(i) {
            Some(b'"' | b'\'') if trim(&inner[start..i]).is_empty() => i += closing(&inner[i..])?,
            Some(b'[' | b'{') => return None,
            c @ (Some(b',') | None) => {
                let token = trim(&inner[start..i]);
                if token.is_empty() {
                    if c.is_some() {
                        return None;
                    }
                } else {
                    scalar(token)?;
                    out.push(token.to_owned());
                }
                start = i + 1;
            }
            _ => {}
        }
        i += 1;
    }
    Some(out)
}

/// (key, offset after the colon, quoted)
fn key_of(c: &str) -> Option<(&str, usize, bool)> {
    let blank_after = |i: usize| c[i + 1..].is_empty() || c[i + 1..].starts_with([' ', '\t']);
    if c.starts_with(['"', '\'']) {
        let end = closing(c)?;
        if end == 0 {
            return None;
        }
        let tail = c[end + 1..].trim_start_matches([' ', '\t']);
        let colon = c.len() - tail.len();
        return (tail.starts_with(':') && blank_after(colon)).then(|| (&c[1..end], colon + 1, true));
    }
    if indicator_start(c) {
        return None;
    }
    let colon = c.match_indices(':').map(|m| m.0).find(|&i| blank_after(i))?;
    (hash(&c[..colon]).is_none()).then(|| (trim(&c[..colon]), colon + 1, false))
}
fn indicator_start(s: &str) -> bool {
    let mut chars = s.chars();
    let (first, second) = (chars.next(), chars.next());
    first.is_some_and(|f| INDICATOR.contains(f) && !("-?:".contains(f) && second.is_some_and(|c| c != ' ' && c != '\t')))
}

/// Whether every quote and bracket opened in this entry is closed inside it.
fn balanced(rest: &str, more: &[&str]) -> bool {
    let inline = rest.trim_start_matches([' ', '\t']);
    if opens(inline) {
        let mut all = vec![inline];
        all.extend_from_slice(more);
        return closing(&all.join("\n")).is_some();
    }
    let starts = inline.is_empty() || inline.starts_with('#');
    more.iter().enumerate().all(|(i, line)| {
        let mut t = trim(line);
        if let Some(item) = t.strip_prefix("- ") {
            t = trim(item);
        } else if !(starts && i == 0) {
            return true;
        }
        if !opens(t) {
            return true;
        }
        let mut all = vec![t];
        all.extend_from_slice(&more[i + 1..]);
        closing(&all.join("\n")).is_some()
    })
}

fn read(key: &str, colon: usize, quoted: bool, rest: &str, more: &[&str], from: usize, to: usize) -> Entry {
    let mut e = Entry {
        field: Field { key: key.into(), kind: "complex", value: Value::One(String::new()), readonly: true },
        from,
        to,
        colon,
        quoted,
        gap: String::new(),
        token: String::new(),
        comment: String::new(),
        block: None,
        items: Vec::new(),
    };
    let complex = |mut e: Entry| {
        let mut all = vec![trim(rest)];
        all.extend_from_slice(more);
        let all = all.join("\n");
        e.field.value = Value::One(all.strip_prefix('\n').unwrap_or(&all).into());
        e
    };
    let Some((gap, value, comment)) = split_value(rest) else { return complex(e) };
    (e.gap, e.token, e.comment) = (gap.into(), value.into(), comment.into());
    let set = |e: &mut Entry, kind, value| {
        e.field.kind = kind;
        e.field.value = value;
        e.field.readonly = false;
    };
    if !more.is_empty() {
        if !value.is_empty() {
            return complex(e);
        }
        let mut indent: Option<&str> = None;
        for line in more {
            let item = line.trim_start_matches([' ', '\t']);
            let pad = &line[..line.len() - item.len()];
            let Some(item) = item.strip_prefix("- ") else { return complex(e) };
            if indent.is_some_and(|i| i != pad) {
                return complex(e);
            }
            indent = Some(pad);
            // an item with a comment would lose it on a rewrite
            match split_value(item) {
                Some((_, v, "")) if !v.is_empty() && !v.starts_with(['[', '{']) && scalar(v).is_some() => e.items.push(v.into()),
                _ => return complex(e),
            }
        }
        e.block = indent.map(str::to_owned);
        let values = Value::Many(e.items.iter().map(|t| decoded(t)).collect());
        set(&mut e, "list", values);
    } else if value.starts_with('[') {
        let Some(items) = flow_items(value) else { return complex(e) };
        e.items = items;
        let values = Value::Many(e.items.iter().map(|t| decoded(t)).collect());
        set(&mut e, "list", values);
    } else {
        match scalar(value) {
            Some((kind, v)) => set(&mut e, kind, Value::One(v)),
            None => return complex(e),
        }
    }
    e
}

/// None when the block cannot be understood and must be left alone.
fn scan(front: &str) -> Option<Doc<'_>> {
    let lines: Vec<&str> = front.split_inclusive('\n').collect();
    if front.is_empty() {
        return Some(Doc { lines, close: 0, entries: Vec::new() });
    }
    // a lone CR is a line break to YAML but not to us
    if !matches!(lines[0], "---\n" | "---\r\n") || front.match_indices('\r').any(|(i, _)| front.as_bytes().get(i + 1) != Some(&b'\n')) {
        return None;
    }
    let close = lines.iter().enumerate().skip(1).find(|(_, l)| bare(l) == "---")?.0;
    if lines[close + 1..].iter().any(|l| !trim(bare(l)).is_empty()) {
        return None;
    }
    let mut entries: Vec<Entry> = Vec::new();
    let mut i = 1;
    while i < close {
        if free(lines[i]) {
            i += 1;
            continue;
        }
        let c = bare(lines[i]);
        if continues(c) {
            return None;
        }
        let (key, colon, quoted) = key_of(c)?;
        let mut to = i;
        for j in i + 1..close {
            if free(lines[j]) {
                continue;
            }
            if !continues(bare(lines[j])) {
                break;
            }
            to = j;
        }
        let rest = &c[colon..];
        let more: Vec<&str> = lines[i + 1..=to].iter().map(|l| bare(l)).collect();
        if !balanced(rest, &more) {
            return None;
        }
        entries.push(read(key, colon, quoted, rest, &more, i, to));
        i = to + 1;
    }
    let mut count = std::collections::HashMap::<String, usize>::new();
    for e in &entries {
        *count.entry(e.field.key.clone()).or_default() += 1;
    }
    for e in &mut entries {
        if e.quoted || count[&e.field.key] > 1 {
            e.field.readonly = true;
        }
    }
    Some(Doc { lines, close, entries })
}

/// (whether the block may be edited at all, its fields)
pub fn parse(front: &str) -> (bool, Vec<Field>) {
    match scan(front) {
        Some(d) => (true, d.entries.into_iter().map(|e| e.field).collect()),
        None => (false, Vec::new()),
    }
}

pub fn key_ok(key: &str) -> bool {
    !key.is_empty()
        && key == key.trim()
        && !key.chars().any(control)
        && !key.contains(": ")
        && !key.contains(":\t")
        && !key.ends_with(':')
        && hash(key).is_none()
        && !indicator_start(key)
        && key.encode_utf16().count() <= 100
}

fn quote_double(s: &str) -> Option<String> {
    if s.chars().any(|c| control(c) && c != '\n' && c != '\t') {
        return None;
    }
    Some(format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', "\\n").replace('\t', "\\t")))
}

/// The token for `v` of `kind`, keeping the quoting `old` used. None when it cannot be written as that type.
fn emit(kind: &str, v: &str, old: &str, flow: bool) -> Option<String> {
    let quote = old.chars().next().filter(|c| matches!(c, '"' | '\''));
    let sq = || format!("'{}'", v.replace('\'', "''"));
    let controls = v.chars().any(control);
    if kind != "text" {
        let (k, x) = scalar(v)?;
        if k != kind || x != v || controls {
            return None;
        }
        // a quoted number or boolean would read back as text
        return match quote {
            Some('\'') if kind == "date" => Some(sq()),
            Some(_) if kind == "date" => quote_double(v),
            _ => Some(v.into()),
        };
    }
    match quote {
        Some('\'') if !controls => return Some(sq()),
        Some('"') => return quote_double(v),
        _ => {}
    }
    let yaml11 = ["yes", "no", "on", "off", "y", "n"].iter().any(|w| v.eq_ignore_ascii_case(w));
    let plain = v == v.trim()
        && !controls
        && hash(v).is_none()
        && !(flow && v.contains([',', '[', ']', '{', '}']))
        && !yaml11
        && !v.starts_with(['"', '\''])
        && scalar(v).is_some_and(|(k, x)| x == v && (k == "text" || k == "date"));
    if plain { Some(v.into()) } else { quote_double(v) }
}

/// Tokens for a list; items that stay keep the spelling they had.
fn list_tokens(values: &[String], old: &[String], flow: bool) -> Option<Vec<String>> {
    let mut pool: Vec<&String> = old.iter().collect();
    values
        .iter()
        .map(|v| {
            let at = pool.iter().position(|t| {
                decoded(t) == *v && !(flow && !t.starts_with(['"', '\'']) && t.contains([',', '[', ']', '{', '}']))
            });
            match at {
                Some(i) => Some(pool.remove(i).clone()),
                None => emit("text", v, "", flow),
            }
        })
        .collect()
}

/// The front matter with `key` set to (type, value) or removed (None). None when it must not be changed: unreadable
/// block, read-only or duplicate key, a value that does not fit its type.
pub fn set(front: &str, key: &str, next: Option<(&str, &Value)>) -> Option<String> {
    let d = scan(front)?;
    let mut found = d.entries.iter().filter(|e| e.field.key == key);
    let e = found.next();
    if found.next().is_some() || e.is_some_and(|e| e.field.readonly) {
        return None;
    }
    let Some((kind, value)) = next else {
        let Some(e) = e else { return Some(front.into()) };
        let out: Vec<&str> = d.lines.iter().enumerate().filter(|(i, _)| *i < e.from || *i > e.to).map(|(_, l)| *l).collect();
        let empty = out.iter().all(|l| bare(l) == "---" || trim(bare(l)).is_empty());
        return Some(if empty { String::new() } else { out.concat() });
    };
    if e.is_some_and(|e| e.field.kind == kind && e.field.value == *value) {
        return Some(front.into());
    }
    if e.is_none() && !key_ok(key) {
        return None;
    }
    let nl = if front.starts_with("---\r\n") { "\r\n" } else { "\n" };
    let head = e.map_or_else(|| format!("{key}:"), |e| bare(d.lines[e.from])[..e.colon].to_owned());
    let gap = e.map(|e| e.gap.as_str()).filter(|g| !g.is_empty()).unwrap_or(" ");
    let comment = e.map_or("", |e| e.comment.as_str());
    let text = match (kind, value) {
        ("list", Value::Many(values)) => {
            let block = e.and_then(|e| e.block.as_deref());
            let tokens = list_tokens(values, e.map_or(&[], |e| &e.items), block.is_none())?;
            match (block, e) {
                (Some(indent), Some(e)) if !tokens.is_empty() => {
                    d.lines[e.from].to_owned() + &tokens.iter().map(|t| format!("{indent}- {t}{nl}")).collect::<String>()
                }
                _ => format!("{head}{}[{}]{comment}{nl}", if block.is_some() { " " } else { gap }, tokens.join(", ")),
            }
        }
        (_, Value::One(v)) if kind != "list" => {
            let token = emit(kind, v, e.map_or("", |e| &e.token), false)?;
            format!("{head}{gap}{token}{comment}{nl}")
        }
        _ => return None,
    };
    if e.is_none() && front.is_empty() {
        return Some(format!("---{nl}{text}---{nl}{nl}"));
    }
    let mut lines: Vec<&str> = d.lines.clone();
    match e {
        Some(e) => drop(lines.splice(e.from..=e.to, [text.as_str()])),
        None => lines.insert(d.close, &text),
    }
    Some(lines.concat())
}

/// Renames a key in place; the value is not touched. Only the frontend renames: here it is held to the same fixtures.
#[cfg(test)]
pub fn rename(front: &str, key: &str, to: &str) -> Option<String> {
    let d = scan(front)?;
    let mut found = d.entries.iter().filter(|e| e.field.key == key);
    let e = found.next()?;
    if found.next().is_some() || e.quoted || !key_ok(to) || d.entries.iter().any(|e| e.field.key == to) {
        return None;
    }
    let line = format!("{to}{}", &d.lines[e.from][key.len()..]);
    let mut lines = d.lines.clone();
    lines[e.from] = &line;
    Some(lines.concat())
}

/// Applies `change` to every editable text value (links to renamed notes). None when nothing changed.
pub fn map_values(front: &str, change: impl Fn(&str) -> Option<String>) -> Option<String> {
    let mut out = front.to_owned();
    for f in parse(front).1 {
        if f.readonly || !matches!(f.kind, "text" | "list") {
            continue;
        }
        let value = match &f.value {
            Value::One(v) => change(v).map(Value::One),
            Value::Many(all) => {
                let new: Vec<String> = all.iter().map(|v| change(v).unwrap_or_else(|| v.clone())).collect();
                (new != *all).then_some(Value::Many(new))
            }
        };
        if let Some(value) = value {
            if let Some(next) = set(&out, &f.key, Some((f.kind, &value))) {
                out = next;
            }
        }
    }
    (out != front).then_some(out)
}

/// (key, value) pairs for search, lowercase; a list gives one pair per item, a link gives its target.
pub fn pairs(front: &str) -> Vec<(String, String)> {
    if front.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::new();
    for f in parse(front).1 {
        if matches!(f.kind, "complex" | "empty") {
            continue;
        }
        let values = match f.value {
            Value::One(v) => vec![v],
            Value::Many(v) => v,
        };
        for v in values {
            let target = link_target(&v).unwrap_or(&v).to_lowercase();
            out.push((f.key.to_lowercase(), target));
        }
    }
    out
}

/// `[[Target]]` or `[[Target|alias]]` as a whole value.
pub fn link_target(v: &str) -> Option<&str> {
    let inner = v.strip_prefix("[[")?.strip_suffix("]]")?;
    let (target, alias) = inner.split_once('|').map_or((inner, ""), |(t, a)| (t, a));
    (!target.contains(']') && !alias.contains(']')).then_some(target)
}

/// Whether a property matches the search term `key:value`. Dates also match by prefix (`due:2026-01`).
pub fn matches(list: &[(String, String)], term: &str) -> bool {
    let Some((key, want)) = term.split_once(':') else { return false };
    if key.is_empty() || want.is_empty() {
        return false;
    }
    let by_prefix = matches!(want.len(), 4 | 7)
        && want.bytes().enumerate().all(|(i, c)| if i == 4 { c == b'-' } else { c.is_ascii_digit() });
    list.iter().any(|(k, v)| {
        k == key && (v == want || (by_prefix && v.strip_prefix(want).is_some_and(|rest| rest.starts_with('-'))))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn multibyte_first_characters() {
        for text in ["ü", "über alles", "🦀", "🦀 crab", "Привіт", "漢字", "-ü", "?🦀", ":Я"] {
            assert_eq!(scalar(text), Some(("text", text.to_owned())), "{text}");
            for front in [format!("---\nk: {text}\n---\n"), format!("---\n{text}: 1\n---\n"), format!("---\nk: [{text}, {text}]\n---\n"),
                format!("---\nk:\n  - {text}\n---\n"), format!("---\n\"{text}\": '{text}' # {text}\n---\n"), format!("---\n{text}\n---\n")] {
                let (_, fields) = parse(&front);
                for f in fields {
                    set(&front, &f.key, Some(("text", &Value::One(text.into()))));
                    set(&front, &f.key, None);
                    rename(&front, &f.key, "ü2");
                }
                pairs(&front);
            }
        }
    }

    /// The same cases as scripts/properties-test.mjs runs against the JavaScript port.
    #[test]
    fn shared_fixtures() {
        let cases: serde_json::Value = serde_json::from_str(include_str!("../../scripts/fixtures/front-matter.json")).unwrap();
        for (n, case) in cases.as_array().unwrap().iter().enumerate() {
            let front = case["front"].as_str().unwrap();
            let (ok, fields) = parse(front);
            let fields = serde_json::to_value(fields).unwrap();
            assert_eq!(ok, case["ok"].as_bool().unwrap(), "case {n}: {front:?}");
            assert_eq!(fields, case["fields"], "case {n}: {front:?}");
            assert_eq!(serde_json::to_value(pairs(front)).unwrap(), case["pairs"], "case {n}: {front:?}");
            for op in case["ops"].as_array().unwrap() {
                let key = op["key"].as_str().unwrap();
                let got = if let Some(to) = op["rename"].as_str() {
                    rename(front, key, to)
                } else {
                    let value: Option<Value> = serde_json::from_value(op["value"].clone()).unwrap();
                    set(front, key, value.as_ref().map(|v| (op["type"].as_str().unwrap(), v)))
                };
                assert_eq!(got.as_deref(), op["out"].as_str(), "case {n}: {front:?} {op}");
            }
        }
    }
}
