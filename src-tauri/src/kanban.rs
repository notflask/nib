pub fn enabled(value: Option<&str>) -> bool {
    value.is_some_and(|s| s.eq_ignore_ascii_case("true"))
}

#[test]
fn board_flag() {
    assert!(enabled(Some("true")));
    assert!(!enabled(None));
    assert!(!enabled(Some("false")));
}
