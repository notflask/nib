/// First readable line of the body, markers stripped.
pub fn excerpt(body: &str) -> String {
    for line in body.lines() {
        if line.trim_start().starts_with('#') {
            continue;
        }
        let t = line.trim().trim_start_matches(['#', '>', '-', '*', ' ']).trim();
        let t = t.trim_start_matches("[ ]").trim_start_matches("[x]").trim();
        if t.is_empty() || t.starts_with("```") {
            continue;
        }
        return t.chars().filter(|c| !matches!(c, '`' | '*' | '_')).take(160).collect();
    }
    String::new()
}

/// (done, total) of the `- [ ]` / `- [x]` task items outside code fences.
pub fn tasks(body: &str) -> (usize, usize) {
    let (mut done, mut total, mut fenced) = (0, 0, false);
    for line in body.lines() {
        let t = line.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            fenced = !fenced;
            continue;
        }
        if fenced {
            continue;
        }
        let Some(rest) = t.strip_prefix(['-', '*', '+']) else { continue };
        let rest = rest.trim_start_matches(' ');
        if rest.len() == t.len() - 1 { continue; } // marker not followed by a space
        match rest.get(..3) {
            Some("[ ]") => total += 1,
            Some("[x]" | "[X]") => { total += 1; done += 1; }
            _ => {}
        }
    }
    (done, total)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_tasks_outside_code() {
        assert_eq!(tasks("- [x] a\n- [ ] b\n  * [X] c\n```\n- [ ] no\n```\n-[ ] no\n"), (2, 3));
        assert_eq!(tasks("plain"), (0, 0));
    }

    #[test]
    fn excerpt_skips_headings() {
        assert_eq!(excerpt(&"é".repeat(200)), "é".repeat(160));
        assert_eq!(excerpt("## Goals\n\n- [x] Ship it\n"), "Ship it");
    }
}
