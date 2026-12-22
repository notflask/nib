//! Static HTML for ```` ```nib-table ```` blocks in the HTML export (the format is described in web/js/ext/table-model.js).
//! Lists every row with the visible columns in the view's sort order; anything unreadable stays a code block.
use pulldown_cmark::{CodeBlockKind, Event, Tag, TagEnd};
use serde_json::{Map, Value};
use std::cmp::Ordering;

const MAX_BYTES: usize = 1 << 20;
const MAX_ROWS: usize = 5000;

pub const CSS: &str = ".nt-static{border-collapse:collapse;width:100%;font-size:14px;margin:1em 0;display:block;overflow-x:auto}.nt-static caption{text-align:left;font-weight:600;padding:0 0 .4em}.nt-static th,.nt-static td{border:1px solid #ddd;padding:.35em .6em;text-align:left;vertical-align:top;white-space:pre-wrap}.nt-static .num{text-align:right}.nt-chip{display:inline-block;background:#eee;border-radius:9px;padding:0 .55em;margin:0 .2em .1em 0}";

type Object = Map<String, Value>;

fn parse(source: &str) -> Option<(Object, Vec<Object>, Vec<Object>, Value)> {
    if source.len() > MAX_BYTES {
        return None;
    }
    let (mut head, mut cols, mut rows, mut view) = (None, Vec::new(), Vec::new(), Value::Null);
    for line in source.lines().map(str::trim).filter(|l| !l.is_empty()) {
        let Value::Object(mut o) = serde_json::from_str(line).ok()? else {
            return None;
        };
        if head.is_none() {
            if o.get("table").and_then(Value::as_u64) != Some(1) {
                return None;
            }
            head = Some(o);
        } else if o.contains_key("col") {
            if cols.len() >= 40 || !o.get("col")?.is_string() || !o.get("name")?.is_string() || !o.get("type")?.is_string() {
                return None;
            }
            cols.push(o);
        } else if let Some(v) = o.remove("view") {
            view = v;
        } else {
            if rows.len() >= MAX_ROWS {
                return None;
            }
            rows.push(o);
        }
    }
    Some((head?, cols, rows, view))
}

fn text<'a>(o: &'a Object, key: &str) -> &'a str {
    o.get(key).and_then(Value::as_str).unwrap_or("")
}

fn plain(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Array(a) => a.iter().map(plain).collect::<Vec<_>>().join(", "),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

fn number(col: &Object, n: f64) -> String {
    let format = text(col, "fmt");
    let fixed = col.get("dec").and_then(Value::as_u64).filter(|d| *d <= 6).map(|d| d as usize);
    let value = if format == "percent" { n * 100.0 } else { n };
    let symbol = match format {
        "eur" => "€",
        "usd" => "$",
        "gbp" => "£",
        "chf" => "CHF ",
        "uah" => "₴",
        _ => "",
    };
    let mut digits = match fixed.or_else(|| (!symbol.is_empty()).then_some(2)) {
        Some(d) => format!("{:.*}", d, value.abs()),
        None => ((value.abs() * 1e10).round() / 1e10).to_string(),
    };
    if format == "comma" || !symbol.is_empty() {
        let at = digits.find('.').unwrap_or(digits.len());
        let mut i = at;
        while i > 3 {
            i -= 3;
            digits.insert(i, ',');
        }
    }
    let sign = if value < 0.0 { "-" } else { "" };
    let percent = if format == "percent" { "%" } else { "" };
    format!("{sign}{symbol}{digits}{percent}")
}

fn safe_url(s: &str) -> Option<&str> {
    let lower = s.to_ascii_lowercase();
    (["http://", "https://", "mailto:"].iter().any(|p| lower.starts_with(p)) && !s.contains(|c: char| c.is_whitespace() || c.is_control())).then_some(s)
}

fn cell(col: &Object, v: Option<&Value>, escape: fn(&str) -> String) -> String {
    let kind = text(col, "type");
    if kind == "checkbox" {
        return if v == Some(&Value::Bool(true)) { "☑".into() } else { "☐".into() };
    }
    let Some(v) = v.filter(|v| !v.is_null()) else {
        return String::new();
    };
    match (kind, v) {
        ("number", Value::Number(n)) => escape(&number(col, n.as_f64().unwrap_or(0.0))),
        ("select" | "multi" | "status", _) => {
            let names = match v {
                Value::Array(a) => a.iter().map(plain).collect(),
                _ => vec![plain(v)],
            };
            names.iter().filter(|n| !n.is_empty()).map(|n| format!("<span class=\"nt-chip\">{}</span>", escape(n))).collect()
        }
        ("url", Value::String(s)) => match safe_url(s) {
            Some(u) => format!("<a href=\"{}\">{}</a>", escape(u), escape(s)),
            None => escape(s),
        },
        ("link", Value::String(s)) => {
            let inner = s.strip_prefix("[[").and_then(|x| x.strip_suffix("]]"));
            escape(inner.map_or(s.as_str(), |x| x.split(['|', '#']).next().unwrap_or(x)))
        }
        _ => escape(&plain(v)),
    }
}

/// Empty values sort last in both directions; selections sort by the order of their options.
fn compare(col: &Object, a: Option<&Value>, b: Option<&Value>, descending: bool) -> Ordering {
    let kind = text(col, "type");
    let key = |v: Option<&Value>| -> Option<(f64, String)> {
        if kind == "checkbox" {
            return Some((f64::from(u8::from(v == Some(&Value::Bool(true)))), String::new()));
        }
        let v = v.filter(|v| !v.is_null() && !plain(v).is_empty())?;
        match kind {
            "number" => v.as_f64().map(|n| (n, String::new())),
            "select" | "multi" | "status" => {
                let first = v.as_array().map_or_else(|| plain(v), |a| a.first().map(plain).unwrap_or_default());
                let options = col.get("options").and_then(Value::as_array);
                let at = options.and_then(|o| o.iter().position(|x| x.get("n").and_then(Value::as_str) == Some(first.as_str())));
                Some((at.unwrap_or(options.map_or(0, Vec::len)) as f64, String::new()))
            }
            _ => Some((0.0, plain(v).to_lowercase())),
        }
    };
    match (key(a), key(b)) {
        (None, None) => Ordering::Equal,
        (None, _) => Ordering::Greater,
        (_, None) => Ordering::Less,
        (Some(x), Some(y)) => {
            let order = x.0.total_cmp(&y.0).then_with(|| x.1.cmp(&y.1));
            if descending { order.reverse() } else { order }
        }
    }
}

pub fn html(source: &str, escape: fn(&str) -> String) -> Option<String> {
    let (head, cols, mut rows, view) = parse(source)?;
    let sorts: Vec<(&Object, bool)> = view
        .get("sort")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .take(8)
        .filter_map(|s| {
            let id = s.get("col")?.as_str()?;
            Some((cols.iter().find(|c| text(c, "col") == id)?, s.get("dir").and_then(Value::as_str) == Some("desc")))
        })
        .collect();
    if !sorts.is_empty() {
        rows.sort_by(|a, b| {
            sorts.iter().fold(Ordering::Equal, |order, (col, desc)| {
                order.then_with(|| compare(col, a.get(text(col, "col")), b.get(text(col, "col")), *desc))
            })
        });
    }
    let visible: Vec<&Object> = cols.iter().filter(|c| c.get("hidden").and_then(Value::as_bool) != Some(true)).collect();
    let mut out = String::from("<table class=\"nt-static\">");
    if !text(&head, "name").is_empty() {
        out += &format!("<caption>{}</caption>", escape(text(&head, "name")));
    }
    out += "<thead><tr>";
    for c in &visible {
        out += &format!("<th scope=\"col\">{}</th>", escape(text(c, "name")));
    }
    out += "</tr></thead><tbody>";
    for row in &rows {
        out += "<tr>";
        for c in &visible {
            let class = if text(c, "type") == "number" { " class=\"num\"" } else { "" };
            out += &format!("<td{class}>{}</td>", cell(c, row.get(text(c, "col")), escape));
        }
        out += "</tr>";
    }
    out += "</tbody></table>";
    Some(out)
}

/// Swap readable table blocks in a Markdown event stream for their static table.
pub fn render<'a>(events: impl Iterator<Item = Event<'a>>, escape: fn(&str) -> String) -> Vec<Event<'a>> {
    let mut out = Vec::new();
    let mut block: Option<(usize, String)> = None;
    for event in events {
        match (&event, &mut block) {
            (Event::Start(Tag::CodeBlock(CodeBlockKind::Fenced(info))), None) if info.split_whitespace().next() == Some("nib-table") => {
                block = Some((out.len(), String::new()));
                out.push(event);
            }
            (Event::Text(t), Some((_, source))) => {
                source.push_str(t);
                out.push(event);
            }
            (Event::End(TagEnd::CodeBlock), Some((at, source))) => {
                if let Some(table) = html(source, escape) {
                    out.truncate(*at);
                    out.push(Event::Html(table.into()));
                } else {
                    out.push(event);
                }
                block = None;
            }
            _ => out.push(event),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    fn esc(s: &str) -> String {
        s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;")
    }
    const SOURCE: &str = r#"{"table":1,"name":"T<1>"}
{"col":"a","name":"Name","type":"text"}
{"col":"n","name":"Price","type":"number","fmt":"eur"}
{"col":"u","name":"Site","type":"url"}
{"col":"h","name":"Secret","type":"text","hidden":true}
{"view":{"sort":[{"col":"n","dir":"desc"}]}}
{"a":"<script>x</script>","n":2,"u":"javascript:alert(1)","h":"no"}
{"a":"[[Note]]","n":1234.5,"u":"https://example.com/\"q"}
{"a":"empty"}
"#;

    #[test]
    fn static_table_is_escaped_sorted_and_hides_columns() {
        let out = html(SOURCE, esc).unwrap();
        assert!(out.contains("<caption>T&lt;1&gt;</caption>") && out.contains("&lt;script&gt;") && !out.contains("<script"));
        assert!(out.contains("€1,234.50") && !out.contains("Secret") && !out.contains("href=\"javascript"));
        assert!(out.contains("href=\"https://example.com/&quot;q\""));
        let (first, second, last) = (out.find("€1,234.50").unwrap(), out.find("€2.00").unwrap(), out.find("empty").unwrap());
        assert!(first < second && second < last);
    }

    #[test]
    fn unreadable_blocks_stay_code() {
        for bad in ["nope", "{\"table\":2}", "{\"table\":1}\n<<<<<<< HEAD", "[1]"] {
            assert!(html(bad, esc).is_none());
        }
        let events = render(pulldown_cmark::Parser::new("```nib-table\nnope\n```\n"), esc);
        let mut out = String::new();
        pulldown_cmark::html::push_html(&mut out, events.into_iter());
        assert!(out.contains("<pre><code class=\"language-nib-table\">nope"));
    }
}
