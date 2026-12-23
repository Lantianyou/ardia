use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use ardia_state::IdGen;
use ardia_sync::store::RealFs;
use ardia_sync::store::migrate::current_doc;
use ardia_ui::UiHost;
use ardia_ui::sync_api::{NOT_SYNCING, PhraseText, SyncAction, SyncAnswer, SyncReply, SyncState};

use super::paused::Load;
use super::{running, shared_folders, status};
use crate::coordinator::AppCoordinator;

fn started(dir: &Path, launch: &str) -> Arc<AppCoordinator> {
    let app = AppCoordinator::new(
        Arc::new(crate::test_fixtures::fresh_store(IdGen::with_launch(
            launch,
        ))),
        Arc::new(ardia_engine::MockBrowserEngine::started()),
        crate::CoordinatorConfig {
            data_dir: Some(dir.to_owned()),
            scratch: true,
            ..Default::default()
        },
    );
    app.start();
    app
}

fn pump_until(app: &AppCoordinator, what: &str, done: impl Fn() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(20);
    while !done() {
        assert!(Instant::now() < deadline, "{what} never happened");
        app.pump();
        app.poll_parked();
        std::thread::sleep(Duration::from_millis(5));
    }
}

fn answer(app: &AppCoordinator, reply: SyncReply) -> SyncAnswer {
    let reply = std::cell::RefCell::new(reply);
    let got = std::cell::RefCell::new(None);
    pump_until(app, "an answer", || {
        if let Some(answer) = reply.borrow_mut().try_recv().expect("an answer") {
            got.replace(Some(answer));
        }
        got.borrow().is_some()
    });
    got.into_inner().unwrap()
}

fn setups(folder: &Path) -> BTreeSet<PathBuf> {
    let entries = std::fs::read_dir(folder.join("Ardia Sync"));
    let entries = entries.into_iter().flatten().flatten();
    entries
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|entry| entry.path())
        .collect()
}

fn set_up(dir: &Path, folder: &Path) -> String {
    let app = started(dir, "sets-up");
    pump_until(&app, "sync loading", || running(&app).is_some());
    let folder = folder.join("Ardia Sync").to_string_lossy().into_owned();
    let on = answer(&app, app.sync_action(SyncAction::TurnOn { folder }));
    assert!(matches!(on, SyncAnswer::Done), "{on:?}");
    pump_until(&app, "the first round", || {
        status(&app).engine.state == SyncState::Updated
    });
    let words = running(&app).unwrap().recovery_words().unwrap();
    app.begin_shutdown();
    words.join(" ")
}

fn as_an_old_document(from: &Path, to: &Path) {
    let doc = current_doc(&RealFs, from).unwrap().unwrap();
    std::fs::write(to.join("sync.json"), doc.to_value().to_string()).unwrap();
    let key = format!("sync-key-{}", doc.device_id.as_deref().unwrap());
    std::fs::copy(from.join(&key), to.join(&key)).unwrap();
}

fn assert_off(app: &AppCoordinator, folder: &Path, case: &str) {
    let shown = status(app);
    assert!(!running(app).unwrap().enabled(), "{case}: sync runs");
    assert!(!shown.enabled, "{case}: Settings says that sync is on");
    assert_eq!(shown.engine.state, SyncState::Off, "{case}");
    assert_eq!(setups(folder), BTreeSet::new(), "{case}: data came back");
}

fn click_during_a_deletion(old_document: bool) {
    for click in ["Sync Now", "Turn On", "the recovery phrase"] {
        let case = format!("{click}, old document: {old_document}");
        let _scope = crate::control_scope::ControlScope::isolated();
        let [first, second, folder] = [(); 3].map(|()| tempfile::tempdir().unwrap());
        let words = set_up(first.path(), folder.path());
        assert_eq!(setups(folder.path()).len(), 1, "{case}");
        let dir = if old_document {
            as_an_old_document(first.path(), second.path());
            second.path()
        } else {
            first.path()
        };
        std::fs::write(dir.join("launch-sync.json"), r#"{"unfinishedLoads":2}"#).unwrap();
        let app = started(dir, "paused");
        pump_until(&app, "the paused start", || shared_folders(&app).is_some());

        let drain_save = app.bridge.lock().sync_init.drain_save.clone();
        let before_the_write = drain_save.lock();
        let deletion = app.sync_action(SyncAction::Stop { delete_data: true });
        let shared = folder.path().join("Ardia Sync");
        let shared = shared.to_string_lossy().into_owned();
        let clicked = app.sync_action(match click {
            "Sync Now" => SyncAction::SyncNow,
            "Turn On" => SyncAction::TurnOn { folder: shared },
            _ => SyncAction::EnterPhrase {
                folder: shared,
                phrase: PhraseText(words),
            },
        });
        assert_eq!(
            app.bridge.lock().sync_init.load,
            Load::Paused,
            "{case}: the click ended the pause"
        );
        let clicked = answer(&app, clicked);
        assert!(
            matches!(&clicked, SyncAnswer::Failed(why) if why == NOT_SYNCING),
            "{case}: {clicked:?}"
        );
        assert!(running(&app).is_none(), "{case}: sync was loaded");
        drop(before_the_write);

        let deleted = answer(&app, deletion);
        assert!(matches!(deleted, SyncAnswer::Done), "{case}: {deleted:?}");
        pump_until(&app, "sync loading", || running(&app).is_some());
        assert_off(&app, folder.path(), &case);
        for _ in 0..2 {
            answer(&app, app.sync_action(SyncAction::SyncNow));
            let until = Instant::now() + Duration::from_secs(1);
            while Instant::now() < until {
                app.pump();
                app.poll_parked();
                std::thread::sleep(Duration::from_millis(5));
            }
            assert_off(&app, folder.path(), &case);
        }
        app.begin_shutdown();

        let app = started(dir, "after");
        pump_until(&app, "the next start", || running(&app).is_some());
        assert_off(&app, folder.path(), &format!("{case}, the next start"));
        app.begin_shutdown();
    }
}

#[test]
fn no_click_during_a_deletion_brings_sync_back() {
    click_during_a_deletion(false);
}

#[test]
fn no_click_during_a_deletion_of_an_old_document_brings_sync_back() {
    click_during_a_deletion(true);
}
