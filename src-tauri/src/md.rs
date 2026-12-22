/// First readable line of the body, markers stripped.
pub fn excerpt(body: &str) -> String {
    let mut data = false; // drawings, handwriting and database tables are data, not text
    for line in body.lines() {
        let fence = line.trim();
        if data {
            data = !(fence.starts_with("```") && fence.trim_start_matches('`').is_empty());
            continue;
        }
        if fence.starts_with("```") && matches!(fence.trim_start_matches('`').split_whitespace().next(), Some("nib-draw" | "nib-table")) {
            data = true;
            continue;
        }
        if line.trim_start().starts_with('#') {
            continue;
        }
        let t = line.trim().trim_start_matches(['#', '>', '-', '*', ' ']).trim();
        let t = t.trim_start_matches("[ ]").trim_start_matches("[x]").trim();
        // a callout's `[!note]` marker is not text; its title is
        let t = match t.strip_prefix("[!").and_then(|r| r.split_once(']')) {
            Some((kind, rest)) if kind.chars().all(|c| c.is_ascii_alphabetic()) => rest.trim_start_matches(['+', '-']).trim(),
            _ => t,
        };
        if t.is_empty() || t.starts_with("```") || t.eq_ignore_ascii_case("[toc]") || t.starts_with(":::") || t == "+++" {
            continue;
        }
        return t.chars().filter(|c| !matches!(c, '`' | '*' | '_')).take(160).collect();
    }
    String::new()
}

/// (done, total) of the task items (`- [ ]`, `1. [x]`, inside quotes too), as the preview renders them:
/// not in code fences or indented code, and only when the box is followed by a space.
pub fn tasks(body: &str) -> (usize, usize) {
    let (mut done, mut total) = (0, 0);
    let mut fence: Option<(char, usize)> = None;
    for line in body.lines() {
        let indent = line.len() - line.trim_start_matches(' ').len();
        let t = line.trim_start();
        let run = |c: char| t.chars().take_while(|&x| x == c).count();
        if let Some((c, n)) = fence {
            if indent < 4 && run(c) >= n && t.trim_start_matches(c).trim().is_empty() { fence = None; }
            continue;
        }
        if indent < 4 {
            for c in ['`', '~'] {
                if run(c) >= 3 { fence = Some((c, run(c))); }
            }
            if fence.is_some() { continue; }
        }
        if indent >= 4 { continue; }
        let mut t = t;
        while let Some(rest) = t.strip_prefix('>') { t = rest.trim_start(); }
        let rest = if let Some(r) = t.strip_prefix(['-', '*', '+']) {
            r
        } else {
            let digits = t.chars().take_while(char::is_ascii_digit).count();
            match t.get(digits..).and_then(|r| r.strip_prefix(['.', ')'])) {
                Some(r) if (1..=9).contains(&digits) => r,
                _ => continue,
            }
        };
        let Some(rest) = rest.strip_prefix(' ') else { continue };
        let rest = rest.trim_start();
        let boxed = rest.get(..3);
        let after = rest.get(3..).and_then(|r| r.chars().next());
        if !after.is_some_and(char::is_whitespace) { continue; }
        match boxed {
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
        assert_eq!(tasks("~~~\n```\n- [x] example\n~~~\n- [ ] real"), (0, 1));
        assert_eq!(tasks("- [x](url)\n    - [x] code\n"), (0, 0));
        assert_eq!(tasks("1. [x] ordered\n> - [ ] quoted\n- [x]\n- [x] done"), (2, 3));
        assert_eq!(tasks("plain"), (0, 0));
    }

    #[test]
    fn excerpt_skips_headings() {
        assert_eq!(excerpt("```nib-draw\n{\"ink\":1}\n```\nAfter\n"), "After");
        assert_eq!(excerpt(&"é".repeat(200)), "é".repeat(160));
        assert_eq!(excerpt("## Goals\n\n- [x] Ship it\n"), "Ship it");
        assert_eq!(excerpt("> [!tip]- Read me\n> x"), "Read me");
        assert_eq!(excerpt("> [!NOTE]\n> Body"), "Body");
        assert_eq!(excerpt("[toc]\n\nText"), "Text");
        assert_eq!(excerpt("::: columns\n+++\nText\n:::"), "Text");
        assert_eq!(excerpt("```nib-table\n{\"table\":1}\n```\nAfter"), "After");
    }
}
