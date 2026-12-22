use super::{config_file, default_vault, err, meta, App, Vault};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as V};
use std::{
    collections::{BTreeSet, HashMap, VecDeque},
    fs,
    io::{self, BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, State};

type Result<T> = std::result::Result<T, String>;
#[derive(Clone, Serialize, Deserialize)]
pub struct Permission {
    write: bool,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    read_only: bool,
    agents: HashMap<String, Permission>,
}
#[derive(Clone, Serialize, Deserialize)]
struct Settings {
    #[serde(default)]
    nonce: String,
    #[serde(default)]
    clients: HashMap<String, String>,
    token: String,
    port: u16,
    #[serde(flatten)]
    config: Config,
}
fn random() -> Result<String> {
    let mut bytes = [0; 16];
    getrandom::fill(&mut bytes).map_err(err)?;
    Ok(format!("{:032x}", u128::from_le_bytes(bytes)))
}
fn path() -> Result<PathBuf> {
    Ok(config_file()
        .ok_or("Missing config directory")?
        .with_file_name("agents.json"))
}
pub(super) fn atomic(file: &Path, data: &[u8]) -> Result<()> {
    let dir = file.parent().ok_or("Missing parent")?;
    fs::create_dir_all(dir).map_err(err)?;
    crate::files::write(dir, file, data, false).map_err(err)
}
impl Settings {
    fn load() -> Result<Self> {
        let file = path()?;
        if !file.try_exists().map_err(err)? {
            let s = Self {
                nonce: random()?,
                clients: HashMap::new(),
                token: random()?,
                port: 47615,
                config: Config::default(),
            };
            s.save()?;
            return Ok(s);
        }
        let s: Self = serde_json::from_slice(&fs::read(file).map_err(err)?).map_err(err)?;
        if s.token.len() != 32 || !s.token.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err("Invalid token".into());
        }
        Ok(s)
    }
    fn save(&self) -> Result<()> {
        atomic(&path()?, &serde_json::to_vec_pretty(self).map_err(err)?)
    }
    fn url(&self) -> String {
        format!("http://127.0.0.1:{}/mcp", self.port)
    }
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    id: u64,
    #[serde(skip)]
    generation: usize,
    pub(crate) agent: String,
    pub(crate) action: &'static str,
    note: Option<String>,
    note_id: Option<usize>,
    /// Characters of new text when the call changed a note body; the editor plays such edits back.
    chars: Option<usize>,
    at: u64,
}
#[cfg(test)]
impl Entry {
    pub(crate) fn test(agent: &str) -> Self {
        Self { id: 0, generation: 0, agent: agent.into(), action: "list", note: None, note_id: None, chars: None, at: 0 }
    }
}
#[derive(Default)]
struct Log {
    entries: VecDeque<Entry>,
    seen: HashMap<String, u64>,
    sessions: HashMap<String, (String, u64)>,
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
// The UI copy command uses the master credential. This unnamed agent
// follows the global write switch and its own switch in Settings.
const MASTER: &str = "unnamed agent";

fn identity(s: &Settings, auth: &str) -> Option<String> {
    if authorized(auth, &s.token) {
        return Some(MASTER.into());
    }
    s.clients
        .iter()
        .find(|(_, token)| authorized(auth, token))
        .map(|(id, _)| id.clone())
}

fn tools() -> V {
    let mut list = vec![];
    let mut add = |name: &str, description: &str, fields: &str| {
        let mut props = json!({});
        let mut required = vec![];
        let target = fields.contains('@');
        for field in fields.split_whitespace() {
            if field == "@" {
                props["title"] =
                    json!({"type":"string","description":"Exact title or Notebook/Title"});
                props["id"] = json!({"type":"integer","minimum":0});
                continue;
            }
            let key = field.trim_end_matches('?');
            if key == field {
                required.push(key)
            }
            props[key] = match key {
                "limit" => json!({"type":"integer","minimum":1,"default":20}),
                "tags" => json!({"type":"array","items":{"type":"string"}}),
                "status" => json!({"type":"integer","minimum":0,"maximum":4}),
                "pinned" => json!({"type":"boolean"}),
                "properties" => json!({"type":"object","description":"Front matter fields by name: text, number, boolean, YYYY-MM-DD or a list of strings; null removes one."}),
                _ => json!({"type":"string"}),
            };
        }
        let mut schema = json!({"type":"object","properties":props,"required":required,"additionalProperties":false});
        if target {
            schema["oneOf"] = json!([{"required":["title"]},{"required":["id"]}])
        }
        list.push(json!({"name":name,"description":description,"inputSchema":schema}))
    };
    add(
        "list_notebooks",
        "List notebook paths containing active notes. Empty string means vault root.",
        "",
    );
    add("list_templates", "List active notes in Templates.", "");
    add(
        "get_template",
        "Read a template including agent instructions.",
        "@",
    );
    add("list_tags", "List distinct tags in active notes.", "");
    add("search_notes","Find title or body substrings ignoring case, newest first. Optional exact notebook and tag filters.","query limit? notebook? tag?");
    add(
        "list_recent",
        "List most recently modified active notes with excerpts and IDs.",
        "limit?",
    );
    add(
        "read_note",
        "Read full Markdown body and metadata by title or current vault index.",
        "@",
    );
    add("create_note","Create Markdown in the root or a notebook. Notebook/Title accepted. Duplicate names get numbered.","title body? notebook? tags?");
    add(
        "append_to_note",
        "Append literal Markdown, including any desired leading newline.",
        "@ text",
    );
    add(
        "replace_note_body",
        "Replace the entire Markdown body, preserving metadata.",
        "@ body",
    );
    add(
        "edit_note",
        "Replace one exact passage of the body. old_text must occur exactly once; include surrounding lines to make it unique. To insert after a heading, repeat the heading in new_text followed by the addition. Preferred over replace_note_body.",
        "@ old_text new_text",
    );
    add(
        "set_note_meta",
        "Replace supplied fields only. Status 0 none, 1 active, 2 hold, 3 done, 4 dropped.",
        "@ tags? status? pinned? properties?",
    );
    add(
        "move_note",
        "Move to a notebook path, creating folders if needed. Empty string means root.",
        "@ notebook",
    );
    add(
        "trash_note",
        "Move an active note to recoverable trash.",
        "@",
    );
    crate::suggest::tools(&mut add);
    list.extend(crate::annot::tools());
    json!({"tools":list})
}

fn safe(v: &Vault, folder: &str) -> Result<()> {
    if folder.is_empty() {
        return Ok(());
    }
    let mut p = v.root.clone();
    for part in folder.split('/') {
        if !crate::paths::component(part) || part.trim() != part
            || part.is_empty()
            || part.starts_with('.')
            || part.contains(['\\', ':', '\0'])
            || part.ends_with('.')
        {
            return Err("Invalid notebook or title".into());
        }
        p.push(part);
        if crate::paths::linked(&p) {
            return Err("Symlinks not allowed".into());
        }
    }
    Ok(())
}
fn string<'a>(a: &'a V, k: &str) -> Result<&'a str> {
    a[k].as_str().ok_or_else(|| format!("Expected string {k}"))
}
fn set_properties(front: &str, props: &serde_json::Map<String, V>) -> Result<String> {
    use crate::front::Value;
    let mut out = front.to_owned();
    for (key, x) in props {
        if matches!(key.as_str(), "status" | "tags" | "pinned") {
            return Err(format!("Use the {key} argument"));
        }
        let value = match x {
            V::Null => None,
            V::Bool(b) => Some(("bool", Value::One(b.to_string()))),
            V::Number(n) => Some(("number", Value::One(n.to_string()))),
            V::String(s) => Some((if crate::front::date(s) { "date" } else { "text" }, Value::One(s.clone()))),
            V::Array(all) => Some(("list", Value::Many(
                all.iter().map(|x| x.as_str().map(String::from)).collect::<Option<_>>().ok_or("List properties hold strings")?,
            ))),
            V::Object(_) => return Err("Nested properties are not supported".into()),
        };
        out = crate::front::set(&out, key, value.as_ref().map(|(k, v)| (*k, v)))
            .ok_or_else(|| format!("Property {key} is read-only or cannot be written"))?;
    }
    Ok(out)
}
fn execute(v: &mut Vault, name: &str, a: &V, e: &mut Entry) -> Result<V> {
    let base_id = v.generation << 26;
    let schema = tools();
    let spec = schema["tools"]
        .as_array()
        .and_then(|l| l.iter().find(|t| t["name"] == name))
        .ok_or("Unknown tool")?;
    let fields = a.as_object().ok_or("Expected arguments object")?;
    for (k, x) in fields {
        let valid = match spec["inputSchema"]["properties"][k]["type"].as_str() {
            Some("string") => x.is_string(),
            Some("boolean") => x.is_boolean(),
            Some("integer") => x.is_u64(),
            Some("array") => x.is_array(),
            Some("object") => x.is_object(),
            _ => false,
        };
        if !valid {
            return Err(format!("Invalid argument {k}"));
        }
    }
    let folder = a["notebook"].as_str();
    safe(v, folder.unwrap_or_default())?;
    let active = || v.notes.iter().enumerate().filter(|(_, n)| !n.trashed);
    match name {
        "list_templates" => {
            return Ok(json!(active()
                .filter(|(_, n)| n.folder == "Templates")
                .map(|(i, n)| meta(base_id + i, n))
                .collect::<Vec<_>>()))
        }
        "list_notebooks" => {
            return Ok(json!(active()
                .map(|(_, n)| &n.folder)
                .collect::<BTreeSet<_>>()))
        }
        "list_tags" => {
            return Ok(json!(active()
                .flat_map(|(_, n)| n.tags())
                .collect::<BTreeSet<_>>()))
        }
        "search_notes" | "list_recent" => {
            let q = if name == "search_notes" {
                string(a, "query")?.to_lowercase()
            } else {
                String::new()
            };
            let limit = a["limit"].as_u64().unwrap_or(20);
            if limit == 0 {
                return Err("Expected positive limit".into());
            }
            let mut notes: Vec<_> = active()
                .filter(|(_, n)| {
                    folder.is_none_or(|f| n.folder == f)
                        && a["tag"]
                            .as_str()
                            .is_none_or(|t| n.tags().iter().any(|x| x == t))
                        && (q.is_empty()
                            || n.title.to_lowercase().contains(&q)
                            || n.body.to_lowercase().contains(&q))
                })
                .collect();
            notes.sort_by_key(|(_, n)| std::cmp::Reverse(n.modified));
            return Ok(json!(notes
                .into_iter()
                .take(limit as usize)
                .map(|(i, n)| meta(base_id + i, n))
                .collect::<Vec<_>>()));
        }
        _ => (),
    }
    let tags = a["tags"]
        .as_array()
        .map(|xs| {
            xs.iter()
                .map(|x| {
                    x.as_str()
                        .filter(|s| !s.contains(['\n', '\r']))
                        .map(String::from)
                        .ok_or("Invalid tag")
                })
                .collect::<std::result::Result<Vec<_>, _>>()
        })
        .transpose()?;
    let title = a["title"].as_str().unwrap_or_default();
    let (prefix, base) = title
        .rsplit_once('/')
        .map_or((None, title), |(f, b)| (Some(f), b));
    // Only the notebook part is a path. The note title itself is sanitised by the vault (":" becomes "-"),
    // so ordinary titles such as "Standup: 2026-01-05" must pass; it may still not escape or hide itself.
    safe(v, prefix.unwrap_or_default())?;
    if base.contains(['\\', '\0']) || matches!(base, "." | "..") {
        return Err("Invalid notebook or title".into());
    }
    let id = if name == "create_note" {
        if base.trim().is_empty() || prefix.is_some() && folder.is_some() {
            return Err("Provide a title and only one notebook".into());
        }
        let dest = prefix.or(folder).unwrap_or_default();
        let mut body = a["body"].as_str().unwrap_or_default().to_owned();
        if dest != "Templates" {
            body = crate::agent_activity::template_body(body);
        }
        v.create_with_content(dest, base, &body, tags.as_deref())
            .map_err(err)?
    } else if let Some(i) = a["id"].as_u64() {
        if a.get("title").is_some() {
            return Err("Use id or title".into());
        }
        let external = usize::try_from(i).map_err(err)?;
        if external >> 26 != v.generation {
            return Err("Vault changed, refresh note ids".into());
        }
        external - base_id
    } else {
        let mut matches =
            active().filter(|(_, n)| n.title == base && prefix.is_none_or(|p| p == n.folder));
        let i = matches.next().ok_or("Note not found")?.0;
        if matches.next().is_some() {
            return Err("Ambiguous title. Use Notebook/Title or id".into());
        }
        i
    };
    let n = v
        .notes
        .get(id)
        .filter(|n| !n.trashed)
        .ok_or("Unknown note")?;
    safe(v, &n.folder)?;
    if crate::paths::linked(&n.path) {
        return Err("Invalid note path".into());
    }
    e.note = Some(n.title.clone());
    e.note_id = Some(id);
    if name == "get_template" && n.folder != "Templates" {
        return Err("Not a template".into());
    }
    if matches!(name, "read_note" | "get_template") {
        let properties: serde_json::Map<String, V> = crate::front::parse(&n.front).1.into_iter()
            .filter(|f| !matches!(f.kind, "complex" | "empty") && !matches!(f.key.as_str(), "status" | "tags" | "pinned"))
            .map(|f| (f.key, json!(f.value)))
            .collect();
        return Ok(json!({"meta":meta(base_id + id,n),"properties":properties,"body":n.body}));
    }
    if crate::annot::handles(name) {
        return crate::annot::mcp(&v.root, n, name, a, &e.agent);
    }
    if let Some(result) = crate::suggest::tool(v, id, base_id + id, name, a, e) {
        return result;
    }
    let old = n.clone();
    let result = match name {
        "create_note" => Ok(()),
        "move_note" => v.move_to(id, string(a, "notebook")?),
        "trash_note" => {
            if crate::paths::linked(&v.root.join(".trash")) {
                return Err("Unsafe trash".into());
            }
            v.trash(id)
        }
        _ => {
            // properties are worked out first: a refused one leaves the note as it was
            let front = a["properties"].as_object().map(|p| set_properties(&v.notes[id].front, p)).transpose()?;
            if a["status"].as_u64().is_some_and(|s| s > 4) {
                return Err("Invalid status".into());
            }
            if let Some(front) = front {
                v.notes[id].front = front;
            }
            if let Some(s) = a["status"].as_u64() {
                v.notes[id].set_status(s as i32)
            }
            let before = v.notes[id].body.clone();
            match name {
                "append_to_note" => v.notes[id].body.push_str(string(a, "text")?),
                "replace_note_body" => v.notes[id].body = string(a, "body")?.into(),
                "edit_note" => {
                    v.notes[id].body = replace_once(&before, string(a, "old_text")?, string(a, "new_text")?)?
                }
                _ => (),
            }
            let saved = v.update_meta(id, tags.as_deref(), a["pinned"].as_bool());
            if saved.is_ok() && v.notes[id].body != before {
                // Agent edits go into the note's history like editor edits, so they can be undone from there.
                crate::history::report(crate::history::changed(&v.root, &v.notes[id].path, &before, &v.notes[id].body));
                e.chars = Some(inserted(&before, &v.notes[id].body));
            }
            saved
        }
    };
    if let Err(error) = result {
        v.notes[id] = old;
        return Err(err(error));
    }
    if name == "create_note" && !v.notes[id].body.is_empty() {
        e.chars = Some(v.notes[id].body.chars().count());
    }
    Ok(json!(meta(base_id + id, &v.notes[id])))
}

/// The body with its single occurrence of `old` replaced. Overlapping matches count as several.
pub(crate) fn replace_once(body: &str, old: &str, new: &str) -> Result<String> {
    let Some(first) = old.chars().next() else {
        return Err("old_text is empty. Use append_to_note to add text".into());
    };
    let at = body
        .find(old)
        .ok_or("old_text was not found. Read the note again and copy the passage exactly")?;
    if body[at + first.len_utf8()..].contains(old) {
        return Err("old_text matches more than once. Include more surrounding text".into());
    }
    Ok(format!("{}{new}{}", &body[..at], &body[at + old.len()..]))
}

/// Roughly how much text is new: what lies between the common start and end.
fn inserted(before: &str, after: &str) -> usize {
    let start = before.chars().zip(after.chars()).take_while(|(a, b)| a == b).count();
    let (b, a) = (before.chars().count(), after.chars().count());
    let end = before.chars().rev().zip(after.chars().rev()).take_while(|(a, b)| a == b).count();
    a - start - end.min(a.min(b) - start)
}

fn error(id: &V, code: i32, message: &str) -> V {
    json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})
}
struct Reply {
    body: Option<V>,
    session: Option<String>,
    entry: Option<Entry>,
    changed: bool,
}
fn handle(
    v: &mut Vault,
    s: &Settings,
    l: &mut Log,
    request: &[u8],
    session: &str,
    ua: &str,
) -> Reply {
    let mut reply = Reply {
        body: None,
        session: None,
        entry: None,
        changed: false,
    };
    let mut dispatch = || {
        let Ok(r) = serde_json::from_slice::<V>(request) else {
            return error(&V::Null, -32700, "Parse error");
        };
        let id = &r["id"];
        if r["jsonrpc"] != "2.0" || !r["method"].is_string() {
            return error(id, -32600, "Invalid request");
        }
        let p = &r["params"];
        let method = r["method"].as_str().unwrap_or_default();
        let at = now();
        let agent = ua.to_string();
        if let Some((owner, last)) = l.sessions.get_mut(session) {
            if owner == &agent {
                *last = at;
            }
        }
        if method == "initialize" {
            let Ok(key) = random() else {
                return error(id, -32603, "Session unavailable");
            };
            l.sessions
                .retain(|_, (_, last)| at.saturating_sub(*last) < 86_400_000);
            if l.sessions.len() >= 1024 {
                return error(id, -32000, "Session limit reached");
            }
            l.sessions.insert(key.clone(), (agent.clone(), at));
            reply.session = Some(key);
        }
        l.seen.retain(|_, t| at.saturating_sub(*t) < 300_000);
        if l.seen.len() < 1024 || l.seen.contains_key(&agent) {
            l.seen.insert(agent.clone(), at);
        }
        if r.get("id").is_none() {
            return V::Null;
        }
        let result = match method {
            "initialize" => {
                json!({"protocolVersion":if p["protocolVersion"]=="2024-11-05"{"2024-11-05"}else{"2025-03-26"},"capabilities":{"tools":{}},"serverInfo":{"name":"notes","version":env!("CARGO_PKG_VERSION")}})
            }
            "ping" => json!({}),
            "tools/list" => tools(),
            "tools/call" => {
                let name = p["name"].as_str().unwrap_or_default();
                if !tools()["tools"]
                    .as_array()
                    .is_some_and(|a| a.iter().any(|t| t["name"] == name))
                    || p.get("arguments").is_some_and(|a| !a.is_object())
                {
                    return error(id, -32602, "Invalid tool or arguments");
                }
                let action = match name {
                    "read_note" | "get_template" | "list_annotations" => "read",
                    "search_notes" => "search",
                    "create_note" => "create",
                    "append_to_note" | "replace_note_body" | "edit_note" | "move_note" | "set_note_meta" | "add_annotation" | "reply_annotation" | "resolve_annotation" => {
                        "write"
                    }
                    "suggest_edit" | "withdraw_suggestion" => "suggest",
                    "trash_note" => "delete",
                    _ => "list",
                };
                let write = !matches!(action, "list" | "read" | "search");
                let denied =
                    s.config.read_only || s.config.agents.get(&agent).is_some_and(|p| !p.write);
                let mut entry = Entry {
                    generation: v.generation,
                    id: l.entries.front().map_or(1, |e| e.id.wrapping_add(1)),
                    agent,
                    at,
                    action,
                    note: None,
                    note_id: None,
                    chars: None,
                };
                let outcome = if write && denied {
                    Err("Write denied by Notes permissions".into())
                } else {
                    execute(
                        v,
                        name,
                        p.get("arguments").unwrap_or(&json!({})),
                        &mut entry,
                    )
                };
                // a suggestion changes no note: nothing to reload, nothing unread
                let wrote = write && entry.action != "suggest";
                reply.changed = wrote && outcome.is_ok();
                if outcome.is_ok() && entry.note_id.is_some() {
                    if let Some(i) = entry.note_id.filter(|_| wrote) {
                        v.notes[i].unread = action != "delete";
                        crate::agent_activity::save(v);
                    }
                    l.entries.push_front(entry.clone());
                    l.entries.truncate(200);
                    reply.entry = Some(entry);
                }
                let failed = outcome.is_err();
                let text = outcome.map(|x| x.to_string()).unwrap_or_else(|e| e);
                json!({"isError":failed,"content":[{"type":"text","text":text}]})
            }
            _ => return error(id, -32601, "Method not found"),
        };
        json!({"jsonrpc":"2.0","id":id,"result":result})
    };
    let body = dispatch();
    reply.body = (!body.is_null()).then_some(body);
    reply
}
pub struct Server {
    settings: Mutex<Result<Settings>>,
    log: Mutex<Log>,
    running: bool,
}
fn authorized(value: &str, token: &str) -> bool {
    use subtle::ConstantTimeEq;
    value
        .strip_prefix("Bearer ")
        .is_some_and(|s| bool::from(s.as_bytes().ct_eq(token.as_bytes())))
}

const MAX_BODY: usize = 16 * 1024 * 1024;
fn request(
    stream: &mut TcpStream,
    s: &Settings,
) -> std::result::Result<(Vec<u8>, String, String), u16> {
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    let mut read = |buf: &mut [u8]| {
        stream
            .set_read_timeout(Some(
                deadline.saturating_duration_since(std::time::Instant::now()),
            ))
            .map_err(|_| 408u16)?;
        match stream.read(buf) {
            Ok(0) => Err(400u16),
            Ok(n) => Ok(n),
            Err(_) => Err(408u16),
        }
    };
    let mut buf = [0; 16384];
    let mut used = 0;
    let mut headers = [httparse::EMPTY_HEADER; 64];
    let mut req = httparse::Request::new(&mut headers);
    loop {
        if used == buf.len() {
            return Err(431);
        }
        let old = used;
        used += read(&mut buf[used..])?;
        if buf[old.saturating_sub(3)..used]
            .windows(4)
            .any(|w| w == b"\r\n\r\n")
        {
            break;
        }
    }
    let httparse::Status::Complete(start) = req.parse(&buf[..used]).map_err(|_| 400u16)? else {
        return Err(400);
    };
    if req.path != Some("/mcp") {
        return Err(404);
    }
    if req.method != Some("POST") {
        return Err(405);
    }
    let header = |key: &str| {
        let mut values = req
            .headers
            .iter()
            .filter(|h| h.name.eq_ignore_ascii_case(key));
        let v = values
            .next()
            .map(|h| std::str::from_utf8(h.value))
            .transpose()
            .map_err(|_| 400u16)?;
        if values.next().is_some() {
            return Err(400u16);
        }
        Ok(v)
    };
    let host = header("Host")?.ok_or(400u16)?;
    if !(host == format!("127.0.0.1:{}", s.port) || host == format!("localhost:{}", s.port))
        || header("Origin")?.is_some()
    {
        return Err(403);
    }
    let agent = identity(s, header("Authorization")?.unwrap_or_default()).ok_or(401u16)?;
    if header("Transfer-Encoding")?.is_some() {
        return Err(400);
    }
    let len = header("Content-Length")?
        .ok_or(411u16)?
        .parse::<usize>()
        .map_err(|_| 400u16)?;
    if len > MAX_BODY {
        return Err(413);
    }
    let mut data = buf[start..used].to_vec();
    if data.len() > len {
        return Err(400);
    }
    let mut pos = data.len();
    data.resize(len, 0);
    while pos < len {
        pos += read(&mut data[pos..])?
    }
    Ok((
        data,
        header("Mcp-Session-Id")?.unwrap_or_default().into(),
        agent,
    ))
}
// Binary preface on the same socket as the subsequent HTTP request.
// Bind proofs to this listener so another port cannot serve as an oracle.
fn proof(s: &Settings, challenge: &[u8]) -> Result<[u8; 32]> {
    use hmac::{Hmac, KeyInit, Mac};
    if s.nonce.len() != 32 {
        return Err("Missing server nonce".into());
    }
    let mut mac = Hmac::<sha2::Sha256>::new_from_slice(s.nonce.as_bytes()).map_err(err)?;
    mac.update(&s.port.to_be_bytes());
    mac.update(challenge);
    Ok(mac.finalize().into_bytes().into())
}

fn verified(s: &Settings) -> Result<TcpStream> {
    use subtle::ConstantTimeEq;
    let mut stream = connect(s.port).map_err(err)?;
    stream
        .set_read_timeout(Some(Duration::from_secs(2)))
        .map_err(err)?;
    stream
        .set_write_timeout(Some(Duration::from_secs(5)))
        .map_err(err)?;
    let challenge = format!("\0{}", random()?);
    stream.write_all(challenge.as_bytes()).map_err(err)?;
    let mut response = [0; 32];
    stream.read_exact(&mut response).map_err(err)?;
    if !bool::from(response.ct_eq(&proof(s, challenge.as_bytes())?)) {
        return Err("Unverified listener".into());
    }
    Ok(stream)
}

fn serve(
    state: &Server,
    app_state: &App,
    mut stream: TcpStream,
    emit: impl FnOnce(bool, Entry),
) -> Result<()> {
    stream
        .set_write_timeout(Some(Duration::from_secs(5)))
        .map_err(err)?;
    let settings = state
        .settings
        .lock()
        .map_err(err)?
        .as_ref()
        .map_err(Clone::clone)?
        .clone();
    stream
        .set_read_timeout(Some(Duration::from_secs(3)))
        .map_err(err)?;
    let mut marker = [0];
    if stream.peek(&mut marker).map_err(err)? == 1 && marker[0] == 0 {
        let mut challenge = [0; 33];
        stream.read_exact(&mut challenge).map_err(err)?;
        stream
            .write_all(&proof(&settings, &challenge)?)
            .map_err(err)?;
    }
    let (data, sid, ua) = match request(&mut stream, &settings) {
        Ok(r) => r,
        Err(code) => {
            return write!(
                stream,
                "HTTP/1.1 {code} Error\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"
            )
            .map_err(err)
        }
    };
    let reply = {
        let mut vault = app_state.vault.lock().map_err(err)?;
        let settings = state.settings.lock().map_err(err)?;
        let mut log = state.log.lock().map_err(err)?;
        handle(
            &mut vault,
            settings.as_ref().map_err(Clone::clone)?,
            &mut log,
            &data,
            &sid,
            &ua,
        )
    };
    if let Some(e) = reply.entry {
        emit(reply.changed, e)
    }
    let status = if reply.body.is_some() {
        "200 OK"
    } else {
        "202 Accepted"
    };
    let body = reply.body.map(|b| b.to_string()).unwrap_or_default();
    let session = reply
        .session
        .map(|s| format!("Mcp-Session-Id: {s}\r\n"))
        .unwrap_or_default();
    write!(stream,"HTTP/1.1 {status}\r\nConnection: close\r\n{session}Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",body.len()).map_err(err)
}
fn listen(s: &mut Settings) -> Result<TcpListener> {
    let listener = match TcpListener::bind(("127.0.0.1", s.port)) {
        Ok(listener) => listener,
        Err(_) => {
            s.token = random()?;
            TcpListener::bind(("127.0.0.1", 0)).map_err(err)?
        }
    };
    s.nonce = random()?;
    s.port = listener.local_addr().map_err(err)?.port();
    Ok(listener)
}
fn bind(s: &mut Settings) -> Result<TcpListener> {
    let listener = listen(s)?;
    s.save()?;
    Ok(listener)
}
pub fn start(app: AppHandle) {
    let mut settings = Settings::load();
    let http = settings
        .as_mut()
        .ok()
        .and_then(|s| bind(s).map_err(|e| eprintln!("MCP: {e}")).ok());
    app.manage(Server {
        settings: Mutex::new(settings),
        log: Mutex::default(),
        running: http.is_some(),
    });
    if let Some(http) = http {
        std::thread::spawn(move || {
            let slots = std::sync::Arc::new(());
            for req in http.incoming().flatten() {
                if std::sync::Arc::strong_count(&slots) > 16 {
                    continue;
                }
                let slot = slots.clone();
                let app = app.clone();
                let _ = std::thread::Builder::new().spawn(move || {
                    let _slot = slot;
                    let result = serve(
                        &app.state::<Server>(),
                        &app.state::<App>(),
                        req,
                        |changed, e| {
                            if e.action == "suggest" {
                                let _ = app.emit("agent-suggest", &e);
                            }
                            if changed {
                                if e.chars.is_some() {
                                    // before "vault-changed", so the editor knows who wrote when it reloads
                                    let _ = app.emit("agent-edit", &e);
                                }
                                let _ = app.emit("vault-changed", ());
                            }
                            let _ = app.emit("agent-activity", e);
                        },
                    );
                    if let Err(e) = result {
                        eprintln!("MCP: {e}")
                    }
                });
            }
        });
    }
}

pub fn running_port(app: &AppHandle) -> Option<u16> {
    let state = app.try_state::<Server>()?;
    if !state.running {
        return None;
    }
    let settings = state.settings.lock().ok()?;
    settings.as_ref().ok().map(|s| s.port)
}
#[tauri::command]
pub fn agents_info(state: State<Server>) -> Result<V> {
    let settings = state.settings.lock().map_err(err)?;
    let s = settings.as_ref().map_err(Clone::clone)?;
    let url = s.url();
    Ok(
        json!({"running":state.running,"port":s.port,"token":s.token,"url":url,"binary":std::env::current_exe().map_err(err)?,"commandHttp":{"claudeCode":format!("claude mcp add --transport http notes {url} --header \"Authorization: Bearer {}\"",s.token)},"readOnly":s.config.read_only}),
    )
}
#[tauri::command]
pub fn agents_activity(state: State<Server>, app: State<App>) -> Result<Vec<Entry>> {
    let generation = app.vault.lock().map_err(err)?.generation;
    Ok(state
        .log
        .lock()
        .map_err(err)?
        .entries
        .iter()
        .filter(|e| e.generation == generation)
        .cloned()
        .collect())
}
#[tauri::command]
pub fn agents_connected(state: State<Server>) -> Result<Vec<V>> {
    Ok(state
        .log
        .lock()
        .map_err(err)?
        .seen
        .iter()
        .filter(|(_, t)| now().saturating_sub(**t) < 300000)
        .map(|(agent, t)| json!({"agent":agent,"lastSeen":t}))
        .collect())
}
#[tauri::command]
pub fn agents_get_config(state: State<Server>) -> Result<Config> {
    Ok(state
        .settings
        .lock()
        .map_err(err)?
        .as_ref()
        .map_err(Clone::clone)?
        .config
        .clone())
}
#[tauri::command]
pub fn agents_set_config(
    state: State<Server>,
    read_only: bool,
    agents: HashMap<String, Permission>,
) -> Result<()> {
    let config = Config { read_only, agents };
    let mut settings = state.settings.lock().map_err(err)?;
    let s = settings.as_mut().map_err(|e| e.clone())?;
    let old = std::mem::replace(&mut s.config, config);
    if let Err(e) = s.save() {
        s.config = old;
        return Err(e);
    }
    Ok(())
}

fn connect(port: u16) -> io::Result<TcpStream> {
    TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_secs(2))
}
fn proxy(mut stream: TcpStream, s: &Settings, sid: &mut String, line: &str) -> Result<String> {
    stream
        .set_read_timeout(Some(Duration::from_secs(30)))
        .map_err(err)?;
    write!(stream,"POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: Bearer {}\r\nMcp-Session-Id: {}\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",s.port,s.token,sid,line.len(),line).map_err(err)?;
    let mut reader = BufReader::new(stream.take(8 * 1024 * 1024 + 1));
    let mut headers = reader.by_ref().lines();
    let status = headers
        .next()
        .ok_or("Missing HTTP response")?
        .map_err(err)?;
    if !matches!(status.split_whitespace().nth(1), Some("200" | "202")) {
        return Err(status);
    }
    for h in headers {
        let h = h.map_err(err)?;
        if h.is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            if k.eq_ignore_ascii_case("Mcp-Session-Id") {
                *sid = v.trim().into()
            }
        }
    }
    let mut body = String::new();
    reader.read_to_string(&mut body).map_err(err)?;
    if reader.get_ref().limit() == 0 {
        return Err("Response too large".into());
    }
    Ok(body)
}
// Legacy configs must be reinstalled. Never silently upgrade a missing
// client token to the UI's master credential.
fn stdio_agent(s: &Settings, token: Option<&str>) -> Result<String> {
    let token = token.ok_or("Missing NOTES_MCP_TOKEN. Reinstall Notes in the client.")?;
    s.clients
        .iter()
        .find(|(_, value)| value.as_str() == token)
        .map(|(id, _)| id.clone())
        .ok_or_else(|| "Unknown client credential".into())
}
/// On Windows the `--mcp` process has no console, so errors on stderr vanish and the client only reports "Transport closed".
/// Keep the reason in `mcp-stdio.log` next to the agent settings.
pub fn log_failure(what: &str) {
    let Some(file) = config_file().map(|f| f.with_file_name("mcp-stdio.log")) else { return };
    let old = fs::read_to_string(&file).unwrap_or_default();
    let keep = if old.len() > 32_768 { &old[old.len() - 16_384..] } else { &old[..] };
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let exe = std::env::current_exe().map(|p| p.display().to_string()).unwrap_or_default();
    let _ = fs::write(&file, format!("{keep}[{secs}] {what} (exe: {exe}, version {})\n", env!("CARGO_PKG_VERSION")));
}
pub fn stdio() -> Result<()> {
    let credential = std::env::var("NOTES_MCP_TOKEN").ok();
    let mut log = Log::default();
    let mut sid = String::new();
    let mut vault = None;
    let mut proxied = false;
    let mut stdin = io::stdin().lock();
    loop {
        let mut line = String::new();
        let n = stdin
            .by_ref()
            .take(MAX_BODY as u64 + 1)
            .read_line(&mut line)
            .map_err(err)?;
        if n == 0 {
            if !proxied && vault.is_none() {
                log_failure("client closed stdin before sending any request");
            }
            break;
        }
        if n > MAX_BODY {
            return Err("Request too large".into());
        }
        if line.trim().is_empty() {
            continue;
        }
        let mut s = Settings::load()?;
        let agent = stdio_agent(&s, credential.as_deref())?;
        s.token = s.clients[&agent].clone();
        if vault.is_none() {
            if let Ok(stream) = verified(&s) {
                let body = match proxy(stream, &s, &mut sid, &line) {
                    Ok(body) => body,
                    Err(message) => {
                        let request = serde_json::from_str::<V>(&line).unwrap_or_default();
                        if let Some(id) = request.get("id") {
                            println!("{}", error(id, -32603, &message))
                        }
                        continue;
                    }
                };
                proxied = true;
                if !body.is_empty() {
                    println!("{body}")
                }
                continue;
            }
            // Indices and session permissions belong to the server that initialized us.
            if proxied {
                return Err("Notes disconnected. Reconnect MCP to reopen the vault.".into());
            }
            vault = Some(Vault::load(&default_vault()).map_err(err)?)
        }
        if let Some(v) = &mut vault {
            v.rescan(None);
            let reply = handle(v, &s, &mut log, line.as_bytes(), &sid, &agent);
            if let Some(key) = reply.session {
                sid = key
            }
            if let Some(body) = reply.body {
                println!("{body}")
            }
        }
    }
    Ok(())
}

const CLIENTS: [(&str, &str, &str); 5] = [
    ("claude-code", "Claude Code", ".claude.json"),
    (
        "claude-desktop",
        "Claude Desktop",
        "Library/Application Support/Claude/claude_desktop_config.json",
    ),
    ("codex", "Codex", ".codex/config.toml"),
    (
        "antigravity",
        "Antigravity",
        ".gemini/config/mcp_config.json",
    ),
    ("cursor", "Cursor", ".cursor/mcp.json"),
];
fn client_path(client: &str) -> Result<PathBuf> {
    let (_, _, relative) = CLIENTS
        .iter()
        .find(|x| x.0 == client)
        .ok_or("Unknown client")?;
    if client == "claude-desktop" {
        if let Some(base) = std::env::var_os("APPDATA") {
            return Ok(PathBuf::from(base).join("Claude/claude_desktop_config.json"));
        }
    }
    Ok(std::env::home_dir()
        .ok_or("No home directory")?
        .join(relative.replace('/', std::path::MAIN_SEPARATOR_STR)))
}
// An app started from the Finder or Start menu gets a short PATH, without ~/.local/bin, Homebrew or npm.
// Look in the usual install folders too.
fn search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).collect();
    if let Some(home) = std::env::home_dir() {
        for d in [".local/bin", ".claude/local", ".npm-global/bin", ".bun/bin", ".cargo/bin", ".volta/bin", "bin", "AppData/Roaming/npm"] {
            dirs.push(home.join(d));
        }
    }
    for d in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
        dirs.push(PathBuf::from(d));
    }
    dirs
}
fn binary_found(name: &str) -> bool {
    search_dirs().into_iter().any(|p| {
        p.join(format!("{name}{}", std::env::consts::EXE_SUFFIX)).is_file()
            || (cfg!(windows) && p.join(format!("{name}.cmd")).is_file())
    })
}
// None inspects, Some(true) installs and Some(false) removes. Only manage
// entries pointing to our executable with the stdio argument.
fn merge(file: &Path, change: Option<bool>) -> Result<bool> {
    configure(file, change, None)
}
fn configure(file: &Path, change: Option<bool>, token: Option<&str>) -> Result<bool> {
    let exe = std::env::current_exe()
        .map_err(err)?
        .to_string_lossy()
        .into_owned();
    configure_exe(file, change, token, &exe)
}

fn configure_exe(file: &Path, change: Option<bool>, token: Option<&str>, exe: &str) -> Result<bool> {
    if crate::paths::linked(file) {
        return Err("Refusing symlinked client configuration".into());
    }
    let exists = file.try_exists().map_err(err)?;
    let raw = if exists {
        fs::read_to_string(file).map_err(err)?
    } else {
        String::new()
    };
    // `family`: an entry written by a Nib build in another place (moved app, dev build): safe to replace or remove.
    let check = |present: bool, ours: bool, family: bool| -> Result<Option<bool>> {
        if change.is_some() && present && !ours && !family {
            return Err("Another server already uses the name notes".into());
        }
        Ok(change.filter(|install| *install != ours || token.is_some() || (!*install && present)))
    };
    let output = if file.extension().is_some_and(|x| x == "toml") {
        use toml_edit::{value, Array, DocumentMut, Table};
        let mut doc = raw.parse::<DocumentMut>().map_err(err)?;
        let current = doc.get("mcp_servers").and_then(|t| t.get("notes"));
        let ours = current.is_some_and(|n| {
            n.get("command").and_then(|v| v.as_str()) == Some(exe)
                && n.get("args").and_then(|v| v.as_array()).is_some_and(|a| {
                    a.len() == 1 && a.get(0).and_then(|v| v.as_str()) == Some("--mcp")
                })
        });
        let family = current.is_some_and(|n| {
            n.get("args").and_then(|v| v.as_array()).is_some_and(|a| {
                a.len() == 1 && a.get(0).and_then(|v| v.as_str()) == Some("--mcp")
            })
        });
        let Some(install) = check(current.is_some(), ours, family)? else {
            return Ok(ours);
        };
        let servers = doc
            .entry("mcp_servers")
            .or_insert_with(|| {
                let mut t = Table::new();
                t.set_implicit(true);
                t.into()
            })
            .as_table_mut()
            .ok_or("Expected mcp_servers table")?;
        if install {
            let mut t = Table::new();
            t["command"] = value(exe);
            let mut args = Array::new();
            args.push("--mcp");
            t["args"] = value(args);
            if let Some(token) = token {
                let mut env = Table::new();
                env["NOTES_MCP_TOKEN"] = value(token);
                t["env"] = env.into();
            }
            servers.insert("notes", t.into());
        } else {
            servers.remove("notes");
        }
        doc.to_string()
    } else {
        let mut doc: V = if exists {
            serde_json::from_str(&raw).map_err(err)?
        } else {
            json!({})
        };
        let servers = doc
            .as_object_mut()
            .ok_or("Expected JSON object")?
            .entry("mcpServers")
            .or_insert(json!({}))
            .as_object_mut()
            .ok_or("Expected mcpServers object")?;
        let current = servers.get("notes");
        let ours = current.is_some_and(|n| n["command"] == exe && n["args"] == json!(["--mcp"]));
        let family = current.is_some_and(|n| n["args"] == json!(["--mcp"]));
        let Some(install) = check(current.is_some(), ours, family)? else {
            return Ok(ours);
        };
        if install {
            let mut entry = json!({"command":exe,"args":["--mcp"]});
            if let Some(token) = token {
                entry["env"] = json!({"NOTES_MCP_TOKEN":token});
            }
            servers.insert("notes".into(), entry);
        } else {
            servers.remove("notes");
        }
        serde_json::to_string_pretty(&doc).map_err(err)?
    };
    if exists {
        let mut backup = file.as_os_str().to_owned();
        backup.push(".bak");
        atomic(Path::new(&backup), raw.as_bytes())?;
    }
    atomic(file, output.as_bytes())?;
    Ok(change == Some(true))
}
#[tauri::command]
pub fn agents_detect() -> Result<Vec<V>> {
    let mut clients = Vec::new();
    for (client, label, _) in CLIENTS {
        let file = client_path(client)?;
        let found = match client {
            "claude-code" => binary_found("claude"),
            "antigravity" => binary_found("agy"),
            _ => file.is_file(),
        };
        let installed = merge(&file, None).unwrap_or(false);
        clients.push(json!({"client":client,"label":label,"found":found,"installed":installed}));
    }
    Ok(clients)
}
#[tauri::command]
pub fn agents_install(state: State<Server>, client: String) -> Result<String> {
    let file = client_path(&client)?;
    let mut guard = state.settings.lock().map_err(err)?;
    let s = guard.as_mut().map_err(|e| e.clone())?;
    let mut next = s.clone();
    let token = random()?;
    next.clients.insert(client.clone(), token.clone());
    next.save()?;
    if let Err(e) = configure(&file, Some(true), Some(&token)) {
        s.save()?;
        return Err(e);
    }
    *s = next;
    Ok(format!(
        "Notes is configured for {client}. Restart the client to connect."
    ))
}
#[tauri::command]
pub fn agents_uninstall(state: State<Server>, client: String) -> Result<String> {
    let mut guard = state.settings.lock().map_err(err)?;
    let s = guard.as_mut().map_err(|e| e.clone())?;
    merge(&client_path(&client)?, Some(false))?;
    s.clients.remove(&client);
    s.save()?;
    Ok(format!(
        "Notes is unconfigured for {client}. Restart the client to disconnect."
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn settings() -> Settings {
        Settings {
            port: 0,
            nonce: random().unwrap(),
            clients: HashMap::new(),
            token: random().unwrap(),
            config: Config::default(),
        }
    }
    fn rpc(method: &str, params: V) -> String {
        json!({"jsonrpc":"2.0","id":1,"method":method,"params":params}).to_string()
    }
    fn call(name: &str, args: V) -> String {
        rpc("tools/call", json!({"name":name,"arguments":args}))
    }
    #[test]
    fn stdio_cannot_inherit_master() {
        let mut s = settings();
        s.clients.insert("cursor".into(), "secret".into());
        assert!(stdio_agent(&s, None).is_err());
        assert!(stdio_agent(&s, Some(&s.token)).is_err());
        assert_eq!(stdio_agent(&s, Some("secret")).unwrap(), "cursor");
    }
    #[test]
    fn token_beats_claimed_name() {
        let mut s = settings();
        s.clients.insert("cursor".into(), "secret".into());
        let agent = identity(&s, "Bearer secret").unwrap();
        assert_eq!(agent, "cursor");
        s.config
            .agents
            .insert(agent.clone(), Permission { write: false });
        let dir = tempfile::tempdir().unwrap();
        let mut v = Vault::load(dir.path()).unwrap();
        let mut l = Log::default();
        let init = rpc("initialize", json!({"clientInfo":{"name":"fake"}}));
        let sid = handle(&mut v, &s, &mut l, init.as_bytes(), "", &agent)
            .session
            .unwrap();
        for session in ["", &sid] {
            let r = handle(
                &mut v,
                &s,
                &mut l,
                call("create_note", json!({"title":"x"})).as_bytes(),
                session,
                &agent,
            );
            assert_eq!(r.body.unwrap()["result"]["isError"], true);
        }
        assert!(l.seen.contains_key("cursor"));
    }
    #[test]
    fn switched_vault_rejects_ids() {
        let dir = tempfile::tempdir().unwrap();
        let old = Vault::load(dir.path()).unwrap().generation << 26;
        let mut v = Vault::load(dir.path()).unwrap();
        v.create("").unwrap();
        let request = call("trash_note", json!({"id":old}));
        let reply = handle(
            &mut v,
            &settings(),
            &mut Log::default(),
            request.as_bytes(),
            "",
            "",
        );
        assert!(reply.body.unwrap().to_string().contains("Vault changed"));
        assert!(!v.notes[0].trashed);
    }
    #[test]
    fn activity_ring() {
        let dir = tempfile::tempdir().unwrap();
        let mut v = Vault::load(dir.path()).unwrap();
        v.create_titled("Templates", "Test").unwrap();
        let mut l = Log::default();
        let s = settings();
        for _ in 0..205 {
            handle(
                &mut v,
                &s,
                &mut l,
                call("get_template", json!({"title":"Test"})).as_bytes(),
                "",
                "client",
            );
        }
        assert_eq!(l.entries.len(), 200);
        assert_eq!(l.entries[0].id, 205);
        assert_eq!(l.entries[199].id, 6);
        assert!(!v.notes[0].unread);
    }
    #[test]
    fn roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let mut v = Vault::load(dir.path()).unwrap();
        let mut s = settings();
        let mut l = Log::default();
        let init = handle(
            &mut v,
            &s,
            &mut l,
            rpc(
                "initialize",
                json!({"protocolVersion":"2024-11-05","clientInfo":{"name":"claude-code"}}),
            )
            .as_bytes(),
            "",
            "",
        );
        assert_eq!(
            init.body.unwrap()["result"]["protocolVersion"],
            "2024-11-05"
        );
        let sid = init.session.unwrap();
        let mut run = |s: &Settings, r: String| {
            handle(&mut v, s, &mut l, r.as_bytes(), &sid, "claude-code")
                .body
                .unwrap()["result"]
                .clone()
        };
        assert_eq!(
            run(&s, rpc("tools/list", json!({})))["tools"]
                .as_array()
                .unwrap()
                .len(),
            17 + crate::annot::tools().len()
        );
        let create = call(
            "create_note",
            json!({"title":"Work/Test","body":"hello","tags":["abc"]}),
        );
        s.config.read_only = true;
        assert_eq!(run(&s, create.clone())["isError"], true);
        s.config.read_only = false;
        s.config
            .agents
            .insert("claude-code".into(), Permission { write: false });
        assert_eq!(run(&s, create.clone())["isError"], true);
        s.config.agents.clear();
        assert_eq!(
            run(&s, call("create_note", json!({"title":"../x"})))["isError"],
            true
        );
        assert_eq!(run(&s, create)["isError"], false);
        assert!(run(
            &s,
            call("search_notes", json!({"query":"HELLO","tag":"abc"}))
        )["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("Test"));
        assert_eq!(
            run(
                &s,
                call("append_to_note", json!({"title":"Work/Test","text":"!"}))
            )["isError"],
            false
        );
        assert_eq!(Vault::load(dir.path()).unwrap().notes[0].body, "hello!");
        assert_eq!(l.entries.len(), 2);
        assert_eq!(l.entries[0].agent, "claude-code");
        assert_eq!(l.entries[0].note_id, Some(0));
        assert_eq!(l.entries[0].action, "write");
    }
    #[test]
    fn annotation_tools() {
        let dir = tempfile::tempdir().unwrap();
        let mut v = Vault::load(dir.path()).unwrap();
        v.create_with_content("Work", "Plan", "Ship the beta on Friday.\n", None).unwrap();
        let mut s = settings();
        let mut l = Log::default();
        let note = std::fs::read(dir.path().join("Work/Plan.md")).unwrap();
        let mut run = |s: &Settings, name: &str, args: V| {
            let r = handle(&mut v, s, &mut l, call(name, args).as_bytes(), "", "claude-code").body.unwrap()["result"].clone();
            (r["isError"] == true, r["content"][0]["text"].as_str().unwrap_or_default().to_owned())
        };
        let (failed, text) = run(&s, "add_annotation", json!({"title":"Work/Plan","quote":"the beta","comment":"Which build?","color":"green"}));
        assert!(!failed, "{text}");
        let id = serde_json::from_str::<V>(&text).unwrap()["annotation"].as_str().unwrap().to_owned();
        assert!(run(&s, "add_annotation", json!({"title":"Plan","quote":"not in it"})).0);
        assert!(!run(&s, "reply_annotation", json!({"title":"Plan","annotation":id,"text":"The nightly."})).0);
        assert!(!run(&s, "resolve_annotation", json!({"title":"Plan","annotation":id})).0);
        let listed: V = serde_json::from_str(&run(&s, "list_annotations", json!({"title":"Plan"})).1).unwrap();
        assert_eq!(listed[0]["author"], "claude-code");
        assert_eq!(listed[0]["resolved"], true);
        assert_eq!(listed[0]["in_note"], true);
        assert_eq!(listed[0]["replies"][0]["text"], "The nightly.");
        s.config.read_only = true;
        for (name, args) in [
            ("add_annotation", json!({"title":"Plan","quote":"Friday"})),
            ("reply_annotation", json!({"title":"Plan","annotation":id,"text":"x"})),
            ("resolve_annotation", json!({"title":"Plan","annotation":id,"resolved":false})),
        ] {
            let (failed, text) = run(&s, name, args);
            assert!(failed && text.contains("denied"), "{name}: {text}");
        }
        assert!(!run(&s, "list_annotations", json!({"title":"Plan"})).0);
        assert_eq!(std::fs::read(dir.path().join("Work/Plan.md")).unwrap(), note, "the note's text is never touched");
    }
    #[test]
    #[cfg(unix)]
    fn private_config() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("config.json");
        atomic(&p, b"{}").unwrap();
        assert_eq!(p.metadata().unwrap().permissions().mode() & 0o777, 0o600);
        let link = d.path().join("other.json");
        symlink(&p, &link).unwrap();
        assert!(merge(&link, Some(true)).is_err());
        assert!(client_path("../x").is_err());
    }
    #[test]
    fn stale_nib_entry_is_replaced_but_foreign_is_not() {
        let dir = tempfile::tempdir().unwrap();
        let toml = dir.path().join("deep/er/config.toml");
        fs::create_dir_all(toml.parent().unwrap()).unwrap();
        fs::write(&toml, "[mcp_servers.notes]\ncommand = \"/old/place/notes\"\nargs = [\"--mcp\"]\n").unwrap();
        assert!(!merge(&toml, None).unwrap());
        assert!(merge(&toml, Some(true)).unwrap());
        assert!(merge(&toml, None).unwrap());
        let json = dir.path().join("x/new.json");
        configure(&json, Some(true), Some("t")).unwrap();
        assert!(merge(&json, None).unwrap());
        let old = dir.path().join("old.json");
        fs::write(&old, r#"{"mcpServers":{"notes":{"command":"/old/notes","args":["--mcp"]}}}"#).unwrap();
        assert!(merge(&old, Some(true)).unwrap());
        assert!(!merge(&old, Some(false)).unwrap());
        let foreign = dir.path().join("foreign.json");
        fs::write(&foreign, r#"{"mcpServers":{"notes":{"command":"someone-else","args":["serve"]}}}"#).unwrap();
        assert!(merge(&foreign, Some(true)).is_err());
        assert!(merge(&foreign, Some(false)).is_err());
    }
    #[test]
    fn client_files() {
        let dir = tempfile::tempdir().unwrap();
        for (name, original) in [
            (
                "config.toml",
                "[mcp_servers.other]\ncommand = \"existing\"\n",
            ),
            (
                "config.json",
                r#"{"mcpServers":{"other":{"command":"existing"}}}"#,
            ),
        ] {
            let file = dir.path().join(name);
            fs::write(&file, original).unwrap();
            assert!(merge(&file, Some(true)).unwrap());
            assert!(merge(&file, Some(true)).unwrap());
            assert_eq!(
                fs::read_to_string(dir.path().join(format!("{name}.bak"))).unwrap(),
                original
            );
            assert_eq!(
                fs::read_to_string(&file).unwrap().matches("--mcp").count(),
                1
            );
            configure(&file, Some(true), Some("private-client")).unwrap();
            assert!(fs::read_to_string(&file)
                .unwrap()
                .contains("private-client"));
            assert!(!merge(&file, Some(false)).unwrap());
            let raw = fs::read_to_string(&file).unwrap();
            assert!(raw.contains("existing") && !raw.contains("--mcp"));
        }
    }
    #[test]
    fn edit_note_replaces_exactly_one_passage() {
        let dir = tempfile::tempdir().unwrap();
        let mut v = Vault::load(dir.path()).unwrap();
        v.create_with_content("", "Doc", "# Title\nalpha\nbeta\nbeta\naaa\n", None).unwrap();
        let mut s = settings();
        let mut l = Log::default();
        let mut run = |s: &Settings, old: &str, new: &str| {
            let r = call("edit_note", json!({"title":"Doc","old_text":old,"new_text":new}));
            let reply = handle(&mut v, s, &mut l, r.as_bytes(), "", "codex");
            let body = reply.body.unwrap()["result"].clone();
            (body["isError"] == true, body["content"][0]["text"].as_str().unwrap().to_owned(), reply.entry, v.notes[0].body.clone())
        };
        let original = "# Title\nalpha\nbeta\nbeta\naaa\n";
        for (old, why) in [("", "empty"), ("gamma", "not found"), ("beta", "more than once"), ("aa", "more than once")] {
            let (failed, message, entry, body) = run(&s, old, "x");
            assert!(failed && message.contains(why), "{old}: {message}");
            assert!(entry.is_none());
            assert_eq!(body, original);
        }
        s.config.read_only = true;
        assert!(run(&s, "alpha", "x").1.contains("denied"));
        s.config.read_only = false;
        s.config.agents.insert("codex".into(), Permission { write: false });
        assert!(run(&s, "alpha", "x").1.contains("denied"));
        s.config.agents.clear();
        let (failed, _, entry, body) = run(&s, "# Title\n", "# Title\n\ninserted\n");
        assert!(!failed);
        assert_eq!(body, "# Title\n\ninserted\nalpha\nbeta\nbeta\naaa\n");
        let entry = entry.unwrap();
        assert_eq!((entry.action, entry.chars), ("write", Some(10)));
        assert!(v.notes[0].unread);
        assert_eq!(Vault::load(dir.path()).unwrap().notes[0].body, body);
    }
    #[test]
    fn inserted_counts_only_new_text() {
        assert_eq!(inserted("abc", "abXc"), 1);
        assert_eq!(inserted("aaaa", "aaaaaa"), 2);
        assert_eq!(inserted("hello", "hell"), 0);
        assert_eq!(inserted("", "äöü"), 3);
    }
    #[test]
    fn unknown_tool_is_invalid_params() {
        let d = tempfile::tempdir().unwrap();
        let mut v = Vault::load(d.path()).unwrap();
        let r = handle(
            &mut v,
            &settings(),
            &mut Log::default(),
            call("unknown", json!({})).as_bytes(),
            "",
            "",
        );
        assert_eq!(r.body.unwrap()["error"]["code"], -32602);
        assert!(r.entry.is_none());
    }
    #[test]
    fn rejects_unsafe_http() {
        let s = settings();
        for (host, extra, len, code) in [
            ("evil", "", 0, 403),
            ("127.0.0.1", "Origin: null\r\n", 0, 403),
            ("localhost", "Host: evil\r\n", 0, 400),
            ("localhost", "", MAX_BODY + 1, 413),
        ] {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            let mut c = TcpStream::connect(l.local_addr().unwrap()).unwrap();
            write!(c,"POST /mcp HTTP/1.1\r\nHost: {host}:{}\r\n{extra}Authorization: Bearer {}\r\nContent-Length: {len}\r\n\r\n",s.port,s.token).unwrap();
            assert_eq!(request(&mut l.accept().unwrap().0, &s).unwrap_err(), code);
        }
    }
    #[test]
    fn response_limit() {
        let mut s = settings();
        let listener = listen(&mut s).unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            // Take the whole request first: closing a socket with unread input resets the connection.
            let (mut request, mut buf) = (Vec::new(), [0; 1024]);
            while !request.ends_with(b"\r\n\r\n{}") {
                let n = stream.read(&mut buf).unwrap();
                assert!(n > 0);
                request.extend_from_slice(&buf[..n]);
            }
            stream.write_all(b"HTTP/1.1 200 OK\r\n\r\n").unwrap();
            let _ = stream.write_all(&vec![b'x'; 8 * 1024 * 1024]);
        });
        let result = proxy(connect(s.port).unwrap(), &s, &mut String::new(), "{}");
        assert_eq!(result.unwrap_err(), "Response too large");
        server.join().unwrap();
    }
    #[test]
    fn impostor_and_rebind() {
        let mut s = settings();
        let listener = listen(&mut s).unwrap();
        let old = s.token.clone();
        let thread = std::thread::spawn(move || {
            let (mut fake, _) = listener.accept().unwrap();
            let mut challenge = [0; 33];
            fake.read_exact(&mut challenge).unwrap();
            fake.write_all(&[0; 32]).unwrap();
            assert_eq!(fake.read(&mut challenge).unwrap(), 0);
            listener
        });
        assert!(verified(&s).is_err());
        let _occupied = thread.join().unwrap();
        let _real = listen(&mut s).unwrap();
        assert_ne!(s.token, old);
    }
    #[test]
    fn loopback() {
        let dir = tempfile::tempdir().unwrap();
        let app = App {
            vault: Mutex::new(Vault::load(dir.path()).unwrap()),
        };
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let mut s = settings();
        s.port = listener.local_addr().unwrap().port();
        let mut remote = settings();
        remote.nonce = s.nonce.clone();
        remote.token = s.token.clone();
        remote.port = s.port;
        let id = app.vault.lock().unwrap().generation << 26;
        let http = listener;
        let thread = std::thread::spawn(move || {
            let server = Server {
                settings: Mutex::new(Ok(remote)),
                running: true,
                log: Mutex::default(),
            };
            for req in http.incoming().flatten().take(5) {
                serve(&server, &app, req, |_, e| assert_eq!(e.agent, MASTER)).unwrap()
            }
        });
        let mut sid = String::new();
        let mut send = |line: String| proxy(verified(&s).unwrap(), &s, &mut sid, &line);
        assert!(send(rpc(
            "initialize",
            json!({"clientInfo":{"name":"codex-cli"}})
        ))
        .unwrap()
        .contains("2025-03-26"));
        assert!(
            send(json!({"jsonrpc":"2.0","method":"notifications/initialized"}).to_string())
                .unwrap()
                .is_empty()
        );
        assert!(send(call(
            "create_note",
            json!({"title":"Test","body":"x".repeat(40000)})
        ))
        .unwrap()
        .contains("\"isError\":false"));
        assert!(send(call("read_note", json!({"id":id})))
            .unwrap()
            .contains(&"x".repeat(40000)));
        s.token = random().unwrap();
        // the server may close right after sending 401, so a reset on the client side also counts as a refusal
        let refused = proxy(verified(&s).unwrap(), &s, &mut sid, "{}").unwrap_err();
        assert!(
            refused.contains("401")
                || refused.to_lowercase().contains("reset")
                || refused.to_lowercase().contains("broken pipe"),
            "unexpected: {refused}"
        );
        thread.join().unwrap()
    }
}

#[test]
fn windows_client_paths_round_trip() {
    let dir = tempfile::tempdir().unwrap();
    let exe = r"C:\Program Files\Nib\notes.exe";
    for name in [".claude.json", "mcp.json", "config.toml"] {
        let path = dir.path().join(name);
        configure_exe(&path, Some(true), Some("test"), exe).unwrap();
        assert!(configure_exe(&path, None, None, exe).unwrap());
        assert!(!configure_exe(&path, Some(false), None, exe).unwrap());
    }
}
