//! Native credentials scoped to Nib. Never serialize secrets into app settings.
use keyring::{Entry, Error, Result};

fn entry(account: &str) -> Result<Entry> {
    Entry::new("app.notes.desktop", account)
}

pub fn get(account: &str) -> Result<Option<String>> {
    load(&entry(account)?)
}

fn load(item: &Entry) -> Result<Option<String>> {
    match item.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(Error::NoEntry) => Ok(None),
        Err(error) => Err(error),
    }
}

pub fn set(account: &str, value: &str) -> Result<()> {
    entry(account)?.set_password(value)
}

pub fn delete(account: &str) -> Result<()> {
    remove(&entry(account)?)
}

fn remove(item: &Entry) -> Result<()> {
    match item.delete_credential() {
        Err(Error::NoEntry) => Ok(()),
        result => result,
    }
}

#[test]
fn credential_lifecycle() {
    let item = Entry::new_with_credential(Box::new(keyring::mock::MockCredential::default()));
    assert_eq!(load(&item).unwrap(), None);
    for value in ["first", "replacement"] {
        item.set_password(value).unwrap();
        assert_eq!(load(&item).unwrap().as_deref(), Some(value));
    }
    remove(&item).unwrap();
    remove(&item).unwrap();
    assert_eq!(load(&item).unwrap(), None);
}
