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
#[derive(Serialize, Deserialize)]
struct Settings {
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
fn atomic(file: &Path, data: &[u8]) -> Result<()> {
    let dir = file.parent().ok_or("Missing parent")?;
    fs::create_dir_all(dir).map_err(err)?;
    let mut f = tempfile::NamedTempFile::new_in(dir).map_err(err)?;
    f.write_all(data).map_err(err)?;
    f.persist(file).map_err(err)?;
    Ok(())
}
impl Settings {
    fn load() -> Result<Self> {
        let file = path()?;
        if !file.try_exists().map_err(err)? {
            let s = Self {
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
    agent: String,
    action: &'static str,
    note: Option<String>,
    note_id: Option<usize>,
    at: u64,
}
#[derive(Default)]
struct Log {
    entries: VecDeque<Entry>,
    seen: HashMap<String, u64>,
    sessions: HashMap<String, String>,
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn display(name: &str) -> String {
    let name = name.trim();
    match name
        .split('/')
        .next()
        .unwrap_or_default()
        .to_lowercase()
        .as_str()
    {
        "claude-code" | "claude-cli" => "Claude Code",
        "claude-ai" | "claude-desktop" => "Claude Desktop",
        n if n.starts_with("codex") => "Codex",
        "antigravity" | "agy" | "gemini-cli" => "Antigravity",
        "cursor" => "Cursor",
        "" => "agent",
        _ => name,
    }
    .into()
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
        "set_note_meta",
        "Replace supplied fields only. Status 0 none, 1 active, 2 hold, 3 done, 4 dropped.",
        "@ tags? status? pinned?",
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
    json!({"tools":list})
}

fn safe(v: &Vault, folder: &str) -> Result<()> {
    if folder.is_empty() {
        return Ok(());
    }
    let mut p = v.root.clone();
    for part in folder.split('/') {
        if part.trim() != part
            || part.is_empty()
            || part.starts_with('.')
            || part.contains(['\\', ':', '\0'])
            || part.ends_with('.')
        {
            return Err("Invalid notebook or title".into());
        }
        p.push(part);
        if p.is_symlink() {
            return Err("Symlinks not allowed".into());
        }
    }
    Ok(())
}
fn string<'a>(a: &'a V, k: &str) -> Result<&'a str> {
    a[k].as_str().ok_or_else(|| format!("Expected string {k}"))
}
fn execute(v: &mut Vault, name: &str, a: &V, e: &mut Entry) -> Result<V> {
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
                .map(|(i, n)| meta(i, n))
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
    safe(v, title)?;
    let (prefix, base) = title
        .rsplit_once('/')
        .map_or((None, title), |(f, b)| (Some(f), b));
    let id = if name == "create_note" {
        if base.trim().is_empty() || prefix.is_some() && folder.is_some() {
            return Err("Provide a title and only one notebook".into());
        }
        v.create_with_content(
            prefix.or(folder).unwrap_or_default(),
            base,
            a["body"].as_str().unwrap_or_default(),
            tags.as_deref(),
        )
        .map_err(err)?
    } else if let Some(i) = a["id"].as_u64() {
        if a.get("title").is_some() {
            return Err("Use id or title".into());
        }
        usize::try_from(i).map_err(err)?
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
    if n.path.is_symlink() {
        return Err("Invalid note path".into());
    }
    e.note = Some(n.title.clone());
    e.note_id = Some(id);
    if name == "read_note" {
        return Ok(json!({"meta":meta(id,n),"body":n.body}));
    }
    let old = n.clone();
    let result = match name {
        "create_note" => Ok(()),
        "move_note" => v.move_to(id, string(a, "notebook")?),
        "trash_note" => {
            if v.root.join(".trash").is_symlink() {
                return Err("Unsafe trash".into());
            }
            v.trash(id)
        }
        _ => {
            if let Some(s) = a["status"].as_u64() {
                if s > 4 {
                    return Err("Invalid status".into());
                }
                v.notes[id].set_status(s as i32)
            }
            match name {
                "append_to_note" => v.notes[id].body.push_str(string(a, "text")?),
                "replace_note_body" => v.notes[id].body = string(a, "body")?.into(),

                _ => (),
            }
            v.update_meta(id, tags.as_deref(), a["pinned"].as_bool())
        }
    };
    if let Err(error) = result {
        v.notes[id] = old;
        return Err(err(error));
    }
    Ok(json!(meta(id, &v.notes[id])))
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
        let mut agent = l
            .sessions
            .get(session)
            .cloned()
            .unwrap_or_else(|| display(ua));
        if method == "initialize" {
            agent = display(
                p["clientInfo"]["name"]
                    .as_str()
                    .filter(|n| !n.trim().is_empty())
                    .unwrap_or(ua),
            );
            let Ok(key) = random() else {
                return error(id, -32603, "Session unavailable");
            };
            l.sessions.insert(key.clone(), agent.clone());
            reply.session = Some(key);
        }
        let at = now();
        l.seen.retain(|_, t| at.saturating_sub(*t) < 300_000);
        l.seen.insert(agent.clone(), at);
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
                let action = match name {
                    "read_note" => "read",
                    "search_notes" => "search",
                    "create_note" => "create",
                    "append_to_note" | "replace_note_body" => "edit",
                    "move_note" => "move",
                    "trash_note" => "trash",
                    "set_note_meta" => "meta",
                    _ => "list",
                };
                let write = !matches!(action, "list" | "read" | "search");
                let denied = s.config.read_only
                    || s.config
                        .agents
                        .iter()
                        .any(|(n, a)| display(n) == agent && !a.write);
                let mut entry = Entry {
                    id: l.entries.front().map_or(1, |e| e.id + 1),
                    agent,
                    at,
                    action,
                    note: None,
                    note_id: None,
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
                reply.changed = write && outcome.is_ok();
                l.entries.push_front(entry.clone());
                l.entries.truncate(200);
                reply.entry = Some(entry);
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
    value.strip_prefix("Bearer ") == Some(token)
}
fn serve(
    state: &Server,
    app_state: &App,
    mut req: tiny_http::Request,
    emit: impl FnOnce(bool, Entry),
) -> Result<()> {
    use tiny_http::Response;

    let header = |key: &'static str| {
        req.headers()
            .iter()
            .find(|h| h.field.equiv(key))
            .map(|h| h.value.as_str().to_owned())
            .unwrap_or_default()
    };
    let token = state
        .settings
        .lock()
        .map_err(err)?
        .as_ref()
        .map_err(Clone::clone)?
        .token
        .clone();
    let status = if req.url() != "/mcp" {
        404
    } else if req.method() != &tiny_http::Method::Post {
        405
    } else if !authorized(&header("Authorization"), &token) {
        401
    } else {
        200
    };
    if status != 200 {
        return req.respond(Response::empty(status)).map_err(err);
    }
    let sid = header("Mcp-Session-Id");
    let ua = header("User-Agent");
    let mut data = vec![];
    req.as_reader()
        .take(16_777_217)
        .read_to_end(&mut data)
        .map_err(err)?;
    if data.len() > 16_777_216 {
        return req.respond(Response::empty(413)).map_err(err);
    }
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
    let Some(body) = reply.body else {
        return req.respond(Response::empty(202)).map_err(err);
    };
    let mut response = Response::from_string(body.to_string())
        .with_chunked_threshold(usize::MAX)
        .with_header(
            tiny_http::Header::from_bytes("Content-Type", "application/json")
                .map_err(|_| "Invalid header")?,
        );
    if let Some(key) = reply.session {
        response.add_header(
            tiny_http::Header::from_bytes("Mcp-Session-Id", key).map_err(|_| "Invalid session")?,
        )
    }
    req.respond(response).map_err(err)
}
fn bind(s: &mut Settings) -> Result<tiny_http::Server> {
    let listener = TcpListener::bind(("127.0.0.1", s.port))
        .or_else(|_| TcpListener::bind(("127.0.0.1", 0)))
        .map_err(err)?;
    s.port = listener.local_addr().map_err(err)?.port();
    s.save()?;
    tiny_http::Server::from_listener(listener, None).map_err(err)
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
            for req in http.incoming_requests() {
                let result = serve(
                    &app.state::<Server>(),
                    &app.state::<App>(),
                    req,
                    |changed, e| {
                        if changed {
                            let _ = app.emit("vault-changed", ());
                        }
                        let _ = app.emit("agent-activity", e);
                    },
                );
                if let Err(e) = result {
                    eprintln!("MCP: {e}")
                }
            }
        });
    }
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
pub fn agents_activity(state: State<Server>) -> Result<Vec<Entry>> {
    Ok(state
        .log
        .lock()
        .map_err(err)?
        .entries
        .iter()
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
    let mut reader = BufReader::new(stream);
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
    Ok(body)
}
pub fn stdio() -> Result<()> {
    let mut log = Log::default();
    let mut sid = String::new();
    let mut vault = None;
    let mut proxied = false;
    for line in io::stdin().lock().lines() {
        let line = line.map_err(err)?;
        if line.trim().is_empty() {
            continue;
        }
        let s = Settings::load()?;
        if vault.is_none() {
            if let Ok(stream) = connect(s.port) {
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
            let reply = handle(v, &s, &mut log, line.as_bytes(), &sid, "");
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
        .join(relative))
}
fn binary_found(name: &str) -> bool {
    std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()).any(|p| {
        p.join(format!("{name}{}", std::env::consts::EXE_SUFFIX))
            .is_file()
    })
}
// None inspects, Some(true) installs and Some(false) removes. Only manage
// entries pointing to our executable with the stdio argument.
fn merge(file: &Path, change: Option<bool>) -> Result<bool> {
    let exe = std::env::current_exe()
        .map_err(err)?
        .to_string_lossy()
        .into_owned();
    let exists = file.try_exists().map_err(err)?;
    let raw = if exists {
        fs::read_to_string(file).map_err(err)?
    } else {
        String::new()
    };
    let check = |present: bool, ours: bool| -> Result<Option<bool>> {
        if change.is_some() && present && !ours {
            return Err("Another server already uses the name notes".into());
        }
        Ok(change.filter(|install| *install != ours))
    };
    let output = if file.extension().is_some_and(|x| x == "toml") {
        use toml_edit::{value, Array, DocumentMut, Table};
        let mut doc = raw.parse::<DocumentMut>().map_err(err)?;
        let current = doc.get("mcp_servers").and_then(|t| t.get("notes"));
        let ours = current.is_some_and(|n| {
            n.get("command").and_then(|v| v.as_str()) == Some(&exe)
                && n.get("args").and_then(|v| v.as_array()).is_some_and(|a| {
                    a.len() == 1 && a.get(0).and_then(|v| v.as_str()) == Some("--mcp")
                })
        });
        let Some(install) = check(current.is_some(), ours)? else {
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
        let Some(install) = check(current.is_some(), ours)? else {
            return Ok(ours);
        };
        if install {
            servers.insert("notes".into(), json!({"command":exe,"args":["--mcp"]}));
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
pub fn agents_install(client: String) -> Result<String> {
    merge(&client_path(&client)?, Some(true))?;
    Ok(format!(
        "Notes is configured for {client}. Restart the client to connect."
    ))
}
#[tauri::command]
pub fn agents_uninstall(client: String) -> Result<String> {
    merge(&client_path(&client)?, Some(false))?;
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
            handle(&mut v, s, &mut l, r.as_bytes(), &sid, "other")
                .body
                .unwrap()["result"]
                .clone()
        };
        assert_eq!(
            run(&s, rpc("tools/list", json!({})))["tools"]
                .as_array()
                .unwrap()
                .len(),
            11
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
            .insert("Claude Code".into(), Permission { write: false });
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
        assert_eq!(l.entries.len(), 6);
        assert_eq!(l.entries[0].agent, "Claude Code");
        assert_eq!(l.entries[0].note_id, Some(0));
        assert_eq!(l.entries[0].action, "edit");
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
            assert!(!merge(&file, Some(false)).unwrap());
            let raw = fs::read_to_string(&file).unwrap();
            assert!(raw.contains("existing") && !raw.contains("--mcp"));
        }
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
        remote.token = s.token.clone();
        remote.port = s.port;
        let http = tiny_http::Server::from_listener(listener, None).unwrap();
        let thread = std::thread::spawn(move || {
            let server = Server {
                settings: Mutex::new(Ok(remote)),
                running: true,
                log: Mutex::default(),
            };
            for req in http.incoming_requests().take(5) {
                serve(&server, &app, req, |_, e| assert_eq!(e.agent, "Codex")).unwrap()
            }
        });
        let mut sid = String::new();
        let mut send = |line: String| proxy(connect(s.port).unwrap(), &s, &mut sid, &line);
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
        assert!(send(call("read_note", json!({"id":0})))
            .unwrap()
            .contains(&"x".repeat(40000)));
        s.token = random().unwrap();
        assert!(proxy(connect(s.port).unwrap(), &s, &mut sid, "{}")
            .unwrap_err()
            .contains("401"));
        thread.join().unwrap()
    }
}
