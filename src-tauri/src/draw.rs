use base64::{engine::general_purpose::STANDARD, Engine};

fn decode(kind: &str, data: &str) -> Option<Vec<u8>> {
    if data.len() > 32 << 20 {
        return None;
    }
    match kind {
        "png" => STANDARD
            .decode(data)
            .ok()
            .filter(|v| v.starts_with(b"\x89PNG\r\n\x1a\n")),
        "svg" => {
            let doc = roxmltree::Document::parse(data).ok()?;
            if !doc.root_element().has_tag_name("svg")
                || doc.descendants().any(|n| {
                    n.is_pi()
                        || (n.is_element()
                            && (!matches!(
                                n.tag_name().name(),
                                "svg" | "g" | "path" | "text" | "rect" | "ellipse" | "polygon"
                            ) || n.attributes().any(|a| {
                                !matches!(
                                    a.name(),
                                    "viewBox"
                                        | "width"
                                        | "height"
                                        | "x"
                                        | "y"
                                        | "rx"
                                        | "ry"
                                        | "cx"
                                        | "cy"
                                        | "d"
                                        | "points"
                                        | "fill"
                                        | "fill-opacity"
                                        | "stroke"
                                        | "stroke-width"
                                        | "stroke-linecap"
                                        | "stroke-linejoin"
                                        | "stroke-dasharray"
                                        | "font-size"
                                        | "font-family"
                                        | "textLength"
                                        | "lengthAdjust"
                                ) || a.value().to_lowercase().contains("url")
                            })))
                })
            {
                return None;
            }
            Some(data.as_bytes().to_vec())
        }
        // the database table's CSV export
        "csv" => Some(data.as_bytes().to_vec()),
        _ => None,
    }
}

#[tauri::command]
pub async fn export_drawing(kind: String, data: String) -> Result<(), String> {
    let bytes = decode(&kind, &data).ok_or("invalid")?;
    if let Some(file) = rfd::AsyncFileDialog::new()
        .set_file_name(format!("{}.{kind}", if kind == "csv" { "table" } else { "drawing" }))
        .add_filter(kind.clone(), &[&kind])
        .save_file()
        .await
    {
        if file.path().extension().and_then(|v| v.to_str()) != Some(kind.as_str()) {
            return Err("extension".into());
        }
        std::fs::write(file.path(), bytes).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restrict_exports() {
        assert!(decode("svg", "<svg><text>&lt;test&gt;</text></svg>").is_some());
        for s in [
            "<svg onload='x'/>",
            "<svg><script/></svg>",
            "<svg><path fill='url(x)'/></svg>",
        ] {
            assert!(decode("svg", s).is_none());
        }
        assert!(decode("png", "AAAA").is_none());
        assert!(decode("html", "").is_none());
    }
}
