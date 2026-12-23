use super::cycle::APP;
use super::view::{default_profile_id, live_profiles, visible};
use crate::js;
use ardia_sync_merge::{IndexMap, ScopeState, pull_settled};
use ardia_sync_protocol::spaces::{
    COMPUTER, COMPUTER_SPACES, DELETED, HELD, OTHER_COMPUTERS, SPACES_SCOPE,
};
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;

const ACCEPTED: &str = "deletedSpaces";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeletedSpace {
    pub space_id: String,
    pub record: String,
    pub fallback: Option<String>,
}

fn accepted(app: &ScopeState) -> Option<&Map<String, Value>> {
    app.other.get(ACCEPTED).and_then(Value::as_object)
}

fn strings<'a>(record: &'a Value, name: &str) -> Option<Vec<&'a str>> {
    let list = js::field(record, name)?.as_array()?;
    list.iter().map(Value::as_str).collect()
}

fn accounted_for(said: &ScopeState, id: &str) -> bool {
    let record = said.records.get(&format!("{COMPUTER_SPACES}{id}"));
    record.is_some_and(|record| !record.v.is_null())
}

fn all_arrived(state: &ScopeState) -> bool {
    state.joined && pull_settled(state) && state.extra.values().all(Vec::is_empty)
}

fn every_computer_said(app: &ScopeState, said: &ScopeState) -> bool {
    all_arrived(app)
        && all_arrived(said)
        && app.records.iter().all(|(key, device)| {
            let Some(id) = key.strip_prefix("dev:") else {
                return true;
            };
            if device.v.is_null() {
                return accounted_for(said, id);
            }
            js::as_str(js::field(&device.v, "k")) == Some("phone")
                || js::as_str(js::field(&device.v, COMPUTER))
                    .is_some_and(|id| accounted_for(said, id))
        })
        && visible(said, COMPUTER_SPACES).all(|(_, record)| {
            strings(record, HELD).is_some()
                && strings(record, OTHER_COMPUTERS)
                    .is_some_and(|others| others.iter().all(|id| accounted_for(said, id)))
        })
}

fn is_held(said: &ScopeState, space: &str) -> bool {
    visible(said, COMPUTER_SPACES)
        .filter_map(|(_, record)| strings(record, HELD))
        .any(|held| held.contains(&space))
}

fn deletions(said: &ScopeState) -> BTreeMap<&str, String> {
    let mut computers: Vec<_> = visible(said, COMPUTER_SPACES).collect();
    computers.sort_by_key(|(key, _)| *key);
    let mut deletions: BTreeMap<&str, String> = BTreeMap::new();
    for (key, record) in computers {
        let deleted = js::field(record, DELETED).and_then(Value::as_object);
        for (space, at) in deleted.into_iter().flatten() {
            let record = deletions.entry(space).or_default();
            for part in [key, "=", &at.to_string(), ";"] {
                record.push_str(part);
            }
        }
    }
    deletions
}

pub(super) fn computers_say_what_they_have(scopes: &IndexMap<String, ScopeState>) -> bool {
    scopes.contains_key(SPACES_SCOPE)
        || scopes.get(APP).is_some_and(|app| {
            visible(app, "dev:").any(|(_, device)| js::field(device, COMPUTER).is_some())
        })
}

pub(super) fn note_deleted_spaces(scopes: &mut IndexMap<String, ScopeState>) {
    let (Some(app), Some(said)) = (scopes.get(APP), scopes.get(SPACES_SCOPE)) else {
        return;
    };
    let certain = every_computer_said(app, said);
    let mut next = Map::new();
    for (space, record) in deletions(said) {
        let known = accepted(app).and_then(|before| before.get(space));
        if (certain || known.is_some()) && !is_held(said, space) {
            let entry = known.cloned().unwrap_or(json!({ "h": record }));
            next.insert(space.to_owned(), entry);
        }
    }
    let Some(app) = scopes.get_mut(APP) else {
        return;
    };
    app.other.remove(ACCEPTED);
    if live_profiles(Some(app))
        .keys()
        .any(|space| !next.contains_key(space))
        && !next.is_empty()
    {
        app.other.insert(ACCEPTED.to_owned(), Value::Object(next));
    }
}

pub(super) fn is_deleted(app: &ScopeState, space: &str) -> bool {
    accepted(app).is_some_and(|accepted| accepted.contains_key(space))
}

pub(super) fn waits_to_be_cleared(app: Option<&ScopeState>, space: Option<&String>) -> bool {
    let entry = app
        .and_then(accepted)
        .and_then(|accepted| accepted.get(space?));
    entry.is_some_and(|entry| js::field(entry, "done").is_none())
}

pub(super) fn spaces_to_clear(app: Option<&ScopeState>) -> Vec<DeletedSpace> {
    let fallback = default_profile_id(&live_profiles(app));
    let accepted = app.and_then(accepted).into_iter().flatten();
    accepted
        .filter(|(space, _)| waits_to_be_cleared(app, Some(space)))
        .map(|(space, entry)| DeletedSpace {
            space_id: space.clone(),
            record: js::str_or(js::field(entry, "h"), "").to_owned(),
            fallback: fallback.clone(),
        })
        .collect()
}

pub(super) fn cleared(app: &mut ScopeState, space: &DeletedSpace) {
    if let Some(Value::Object(accepted)) = app.other.get_mut(ACCEPTED)
        && let Some(entry) = accepted.get_mut(&space.space_id)
        && js::as_str(js::field(entry, "h")) == Some(space.record.as_str())
    {
        *entry = json!({ "h": space.record, "done": true });
    }
}
