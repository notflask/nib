use std::collections::BTreeMap;

pub type Fields = BTreeMap<&'static str, String>;

pub fn fields(folder: &str, front: &str) -> Option<Fields> {
    if folder != "Templates" {
        return None;
    }
    let mut fields = Fields::new();
    for line in front.lines() {
        let Some((key, raw)) = line.split_once(':') else {
            continue;
        };
        if let Some(key) = ["name", "category", "description"]
            .into_iter()
            .find(|k| *k == key)
        {
            let value = raw.trim();
            let value = ['"', '\'']
                .iter()
                .find_map(|&q| value.strip_prefix(q)?.strip_suffix(q))
                .unwrap_or(value);
            if !value.is_empty() {
                fields.insert(key, value.to_owned());
            }
        }
    }
    Some(fields)
}

#[test]
fn template_fields_only() {
    let front = "---\r\nname: 'Test'\r\ncategory: Work\ndescription: Phase: two\ntags: secret\n---";
    assert!(fields("Work", front).is_none());
    let data = fields("Templates", front).unwrap();
    assert_eq!(data.len(), 3);
    assert_eq!(data["name"], "Test");
    assert_eq!(data["category"], "Work");
    assert_eq!(data["description"], "Phase: two");
}
