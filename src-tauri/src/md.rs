/// First readable line of the body, markers stripped.
pub fn excerpt(body: &str) -> String {
    for line in body.lines() {
        if line.trim_start().starts_with('#') {
            continue;
        }
        let t = line.trim().trim_start_matches(|c| matches!(c, '#' | '>' | '-' | '*' | ' ')).trim();
        let t = t.trim_start_matches("[ ]").trim_start_matches("[x]").trim();
        if t.is_empty() || t.starts_with("```") {
            continue;
        }
        let t: String = t.chars().filter(|c| !matches!(c, '`' | '*' | '_')).collect();
        return t.chars().take(160).collect();
    }
    String::new()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn excerpt_skips_headings() {
        assert_eq!(excerpt("## Goals\n\n- [x] Ship it\n"), "Ship it");
    }
}
