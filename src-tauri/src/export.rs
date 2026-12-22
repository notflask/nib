use crate::{err, files, history, images, table, vault, App, Note};
use base64::{engine::general_purpose::STANDARD, Engine};
use pulldown_cmark::{html, Event, Options, Parser, Tag};
use std::{
    collections::BTreeMap,
    io,
    path::{Path, PathBuf},
};
use tauri::{
    ipc::{InvokeBody, Request},
    State,
};

pub fn destination(root: &Path, target: &Path) -> io::Result<PathBuf> {
    let dst = target.canonicalize()?;
    let config = history::config()?.canonicalize()?;
    if !dst.is_dir()
        || dst.starts_with(root)
        || root.starts_with(&dst)
        || dst.starts_with(&config)
        || config.starts_with(&dst)
    {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    Ok(dst)
}
fn escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}
/// For exported pages: no block ids, and an embed becomes a note of what it pointed at (see web/js/refs.js).
fn degrade(body: &str) -> String {
    static ID: std::sync::LazyLock<regex::Regex> =
        std::sync::LazyLock::new(|| regex::Regex::new(r"(^|[ \t]+)\^[A-Za-z0-9-]+[ \t]*(\r?)$").unwrap());
    static EMBED: std::sync::LazyLock<regex::Regex> =
        std::sync::LazyLock::new(|| regex::Regex::new(r"!\[\[([^\]|\n]+)(?:\|[^\]\n]*)?\]\]").unwrap());
    let mut fenced = false;
    let lines: Vec<String> = body
        .split('\n')
        .map(|line| {
            if ["```", "~~~"].iter().any(|f| line.trim_start().starts_with(f)) {
                fenced = !fenced;
            } else if !fenced {
                return EMBED.replace_all(&ID.replace(line, "$2"), "↪ $1").into_owned();
            }
            line.to_owned()
        })
        .collect();
    lines.join("\n")
}
/// `rendered`: the body as the webview renders it (web/js/md-html.js), with `nib-asset:NAME` where an image goes.
/// Without it (nothing to render it) the body is converted here, plain Markdown only.
fn page(title: &str, body: &str, assets: &BTreeMap<String, String>, rendered: Option<&str>) -> String {
    let title = escape(title);
    let mut out = format!(
        r#"<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>{title}</title><style>body{{max-width:45rem;margin:4rem auto;padding:0 6%;font:17px/1.65 system-ui;color:#242424;background:white;overflow-wrap:anywhere}}img{{max-width:100%}}pre{{overflow:auto;background:#eee;padding:1em}}blockquote{{border-left:3px solid #ccc;padding-left:1em}}{css}</style><h1>{title}</h1>"#,
        css = table::CSS
    );
    if let Some(html) = rendered {
        let mut html = html.to_owned();
        for (name, data) in assets {
            html = html.replace(&format!("nib-asset:{name}"), data);
        }
        out.push_str(&html);
        return out;
    }
    let body = degrade(body);
    let events = Parser::new_ext(
        &body,
        Options::ENABLE_TASKLISTS | Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH,
    )
    .map(|mut event| {
        match &mut event {
            Event::Html(t) | Event::InlineHtml(t) => return Event::Text(t.clone()),
            Event::Start(Tag::Image { dest_url, .. }) => {
                let name = dest_url.rsplit_once(".attachments/").map_or("", |(_, n)| n);
                *dest_url = assets.get(name).cloned().unwrap_or_default().into();
            }
            Event::Start(Tag::Link { dest_url, .. })
                if !["https://", "http://", "mailto:", "#"]
                    .iter()
                    .any(|prefix| dest_url.starts_with(prefix)) =>
            {
                *dest_url = "#".into()
            }
            _ => (),
        }
        event
    });
    html::push_html(&mut out, table::render(events, escape).into_iter());
    out
}
pub fn copy_image(root: &Path, target: &Path, name: &str) -> io::Result<Vec<u8>> {
    let bytes = images::load(root, name)?;
    let path = target.join(".attachments").join(name);
    match files::write(target, &path, &bytes, true) {
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
            images::load(target, name)?;
        }
        result => result?,
    }
    Ok(bytes)
}
fn export_one(root: &Path, target: &Path, n: &Note, html: bool, rendered: Option<&str>) -> io::Result<()> {
    let path = target.join(n.path.strip_prefix(root).map_err(io::Error::other)?);
    let mut assets = BTreeMap::new();
    for name in images::candidates(&n.body) {
        // A mention of an attachment that is missing or fails verification must not abort the whole export.
        let data = match copy_image(root, target, &name) {
            Ok(d) => d,
            Err(e) if matches!(e.kind(), io::ErrorKind::NotFound | io::ErrorKind::InvalidData | io::ErrorKind::InvalidInput) => continue,
            Err(e) => return Err(e),
        };
        if html {
            let mime = match name.rsplit('.').next().unwrap() {
                "jpg" => "jpeg",
                "svg" => "svg+xml",
                ext => ext,
            };
            assets.insert(
                name.clone(),
                format!("data:image/{mime};base64,{}", STANDARD.encode(data)),
            );
        }
    }
    if html {
        files::write(
            target,
            &path.with_extension("html"),
            page(&n.title, &n.body, &assets, rendered).as_bytes(),
            true,
        )
    } else {
        files::write(
            target,
            &path,
            vault::read_note(root, &n.path)?.as_bytes(),
            true,
        )
    }
}
#[tauri::command]
pub async fn export_notes(
    app: State<'_, App>,
    id: Option<usize>,
    folder: Option<String>,
    html: bool,
    pages: Option<std::collections::HashMap<usize, String>>,
) -> Result<Option<String>, String> {
    let (root, notes) = crate::with(&app, |v| {
        Ok((
            v.root.clone(),
            v.notes
                .iter()
                .enumerate()
                .filter(|(i, n)| {
                    !n.trashed
                        && id.is_none_or(|x| x == *i)
                        && folder
                            .as_ref()
                            .is_none_or(|f| Path::new(&n.folder).starts_with(f))
                })
                .map(|(i, n)| (i, n.clone()))
                .collect::<Vec<_>>(),
        ))
    })?;
    let Some(dir) = rfd::AsyncFileDialog::new().pick_folder().await else {
        return Ok(None);
    };
    let target = dir.path().to_owned();
    tauri::async_runtime::spawn_blocking(move || -> io::Result<_> {
        let parent = target.canonicalize()?;
        if parent.starts_with(&root) {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let temp = tempfile::Builder::new()
            .prefix("Nib-")
            .tempdir_in(&parent)?;
        let dst = destination(&root, temp.path())?;
        let pages = pages.unwrap_or_default();
        for (i, n) in notes {
            export_one(&root, &dst, &n, html, pages.get(&i).map(String::as_str))?
        }
        Ok(Some(temp.keep().display().to_string()))
    })
    .await
    .map_err(err)?
    .map_err(err)
}
/// The PDF export: the bytes are typeset in the webview; here they only get a native save dialog.
#[tauri::command]
pub async fn save_pdf(request: Request<'_>) -> Result<Option<String>, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("binary".into());
    };
    if !bytes.starts_with(b"%PDF-") {
        return Err("invalid".into());
    }
    let name = request.headers().get("name").and_then(|v| STANDARD.decode(v).ok());
    let Some(file) = rfd::AsyncFileDialog::new()
        .set_file_name(pdf_name(&String::from_utf8_lossy(&name.unwrap_or_default())))
        .add_filter("PDF", &["pdf"])
        .save_file()
        .await
    else {
        return Ok(None);
    };
    let path = file.path();
    if !path
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
    {
        return Err("extension".into());
    }
    std::fs::write(path, bytes).map_err(err)?;
    Ok(Some(path.display().to_string()))
}
/// A note or notebook title as a file name.
fn pdf_name(title: &str) -> String {
    let clean: String = title
        .chars()
        .map(|c| {
            if c.is_control() || r#"\/:*?"<>|"#.contains(c) {
                '-'
            } else {
                c
            }
        })
        .take(80)
        .collect();
    let clean = clean.trim().trim_start_matches('.');
    format!("{}.pdf", if clean.is_empty() { "Nib" } else { clean })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nested_export_with_image() {
        let dir = tempfile::tempdir().unwrap();
        let dst = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let data = b"GIF89atest";
        let name = crate::images::save(&root, data).unwrap().unwrap();
        let body = format!("# Heading\n![pic](../../.attachments/{name})");
        let mut v = crate::Vault::load(&root).unwrap();
        let i = v.create_with_content("a/b", "Test", &body, None).unwrap();
        for html in [true, false] {
            export_one(&root, dst.path(), &v.notes[i], html, None).unwrap();
        }
        assert_eq!(images::load(dst.path(), &name).unwrap(), data);
        assert_eq!(
            history::read(dst.path(), &dst.path().join("a/b/Test.md")).unwrap(),
            body
        );
        let html = history::read(dst.path(), &dst.path().join("a/b/Test.html")).unwrap();
        assert!(html.contains("data:image/gif;base64,") && html.contains("<h1>Heading</h1>"));
    }
    #[test]
    fn pdf_file_names() {
        assert_eq!(pdf_name("../a/b: c"), "-a-b- c.pdf");
        assert_eq!(pdf_name("  "), "Nib.pdf");
        assert_eq!(pdf_name("Аналіз 1"), "Аналіз 1.pdf");
    }
    #[test]
    fn block_ids_and_embeds_degrade() {
        assert_eq!(degrade("a ^x1\n^y\n![[N#H|z]] x^2\n```\nb ^no\n```"), "a\n\n↪ N#H x^2\n```\nb ^no\n```");
    }
    #[test]
    fn rendered_pages_get_their_images() {
        let assets = BTreeMap::from([("a.png".to_owned(), "data:image/png;base64,xx".to_owned())]);
        let out = page("t", "ignored", &assets, Some("<img src=\"nib-asset:a.png\">"));
        assert!(out.contains("<img src=\"data:image/png;base64,xx\">") && !out.contains("ignored"));
    }
    #[test]
    fn safe_html() {
        let out = page(
            "</title>&\"",
            "<script>alert(1)</script>\n\n[x](javascript:alert) ![x](https://evil)",
            &BTreeMap::new(),
            None,
        );
        assert!(out.contains("&lt;/title&gt;&amp;&quot;"));
        assert!(
            !out.contains("<script")
                && !out.contains("javascript:")
                && !out.contains("https://evil")
        );
    }
}
