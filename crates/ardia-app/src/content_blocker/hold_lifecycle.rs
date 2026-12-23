use std::sync::Weak;

use ardia_engine::{EngineProfileId, ProfileCommand, Services};
use ardia_ui::site::model::ContentBlockerCommand;

use crate::coordinator::AppCoordinator;

use super::{LAUNCH_READ_FOR, NAVIGATION_HOLD_FOR, SETTLE_AFTER_LAUNCH, delay, scripts, upgrade};

pub(super) async fn lists_settled(
    me: &Weak<AppCoordinator>,
    profile: EngineProfileId,
    generation: Option<u64>,
) -> Result<(), String> {
    let settled = {
        let coordinator = upgrade(me)?;
        let held = coordinator.bridge.lock().blocker.holds.generation(profile);
        if generation.is_none() || held != generation {
            return Ok(());
        }
        coordinator.blocker_call(profile, scripts::LISTS_SETTLED.into(), false)
    };
    settled
        .await
        .map(|_| ())
        .map_err(|error| format!("uBlock Origin's lists didn't finish reloading: {error}"))
}

pub(super) fn finish_switching(switching: Option<Weak<AppCoordinator>>, certain: bool) {
    if certain && let Some(me) = switching.and_then(|me| me.upgrade()) {
        me.bridge.lock().blocker.switches.finish();
    }
}

impl AppCoordinator {
    pub(super) fn start_switching(
        &self,
        command: &ContentBlockerCommand,
    ) -> Option<Weak<AppCoordinator>> {
        if !matches!(command, ContentBlockerCommand::SetEnabled(_)) {
            return None;
        }
        self.bridge.lock().blocker.switches.start();
        Some(self.weak())
    }

    pub(super) fn end_holds_once_loaded(&self, profile: EngineProfileId) {
        if self.configured_default_profile() == Some(profile) {
            self.end_holds_if_stored_off();
        }
    }

    pub(super) fn hold_blocker_navigations(&self, profile: EngineProfileId) {
        if self.blocker_extension().is_none() {
            return;
        }
        let Some(engine) = self.engine() else {
            return;
        };
        let Some(generation) = self.bridge.lock().blocker.holds.hold(profile) else {
            return;
        };
        let held = engine.profile_command(
            profile,
            ProfileCommand::HoldNavigationsUntilRulesetsOf {
                extension_id: scripts::EXTENSION_ID.into(),
            },
        );
        if let Err(problem) = held {
            self.bridge.lock().blocker.holds.release(profile);
            log::info!("[blocker] profile {profile} can't hold pages for uBlock Origin: {problem}");
            return;
        }
        let me = self.weak();
        let clock = self.clock();
        let due = clock.now() + NAVIGATION_HOLD_FOR;
        self.spawn(async move {
            if clock.sleep_until("ardia-blocker-hold", due).await.is_err() {
                return;
            }
            let Some(me) = me.upgrade() else {
                return;
            };
            if me.bridge.lock().blocker.holds.expire(profile, generation) {
                ardia_telemetry::counts::count("content_blocker_navigation_hold_timed_out");
                me.send_navigation_release(
                    profile,
                    Err("uBlock Origin wasn't ready in time".into()),
                );
            }
        });
        self.end_holds_if_stored_off();
    }

    pub(super) fn end_holds_if_stored_off(&self) {
        let Some(default) = self.configured_default_profile() else {
            return;
        };
        let (extension, holds, switches) = {
            let bridge = self.bridge.lock();
            let blocker = &bridge.blocker;
            let (Some(extension), Some(switches)) = (
                blocker.loaded.get(&default).cloned(),
                blocker.switches.idle(),
            ) else {
                return;
            };
            (extension, blocker.holds.all(), switches)
        };
        if holds.is_empty() {
            return;
        }
        let Some(engine) = self.engine() else {
            return;
        };
        let Some(info) = engine
            .profile_info(default)
            .ok()
            .filter(|info| !info.destroyed)
        else {
            return;
        };
        let stored = Services::new(engine.as_ref(), &info.path)
            .extensions()
            .component_storage(&extension, scripts::WHITELIST_KEY);
        let me = self.weak();
        self.spawn(async move {
            let off = stored
                .await
                .is_ok_and(|answer| scripts::stored_off(&answer));
            let Some(me) = me.upgrade().filter(|_| off) else {
                return;
            };
            if me.configured_default_profile() != Some(default)
                || me.bridge.lock().blocker.switches.idle() != Some(switches)
            {
                return;
            }
            for (profile, generation) in holds {
                me.finish_blocker_hold(profile, Some(generation), Ok(()));
            }
        });
    }

    pub(super) fn release_blocker_navigations(
        &self,
        profile: EngineProfileId,
        outcome: Result<(), String>,
    ) {
        if self.bridge.lock().blocker.holds.release(profile) {
            self.send_navigation_release(profile, outcome);
        }
    }

    pub(super) fn finish_blocker_hold(
        &self,
        profile: EngineProfileId,
        generation: Option<u64>,
        outcome: Result<(), String>,
    ) {
        let Some(generation) = generation else {
            return;
        };
        if self.bridge.lock().blocker.holds.expire(profile, generation) {
            self.send_navigation_release(profile, outcome);
        }
    }

    fn send_navigation_release(&self, profile: EngineProfileId, outcome: Result<(), String>) {
        let Some(engine) = self.engine() else {
            return;
        };
        let command = match outcome {
            Ok(()) => ProfileCommand::ReleaseNavigationHoldReady,
            Err(reason) => ProfileCommand::ReleaseNavigationHold { reason },
        };
        let _ = engine.profile_command(profile, command);
    }

    pub(super) fn warm_blocker(&self, profile: EngineProfileId) {
        let me = self.weak();
        let (deadline, pages_wait, generation) = {
            let now = self.clock_now();
            let mut bridge = self.bridge.lock();
            let blocker = &mut bridge.blocker;
            let deadline = if blocker.launch.settled() {
                blocker.launch_deadline
            } else {
                Some(*blocker.launch_deadline.get_or_insert(now + LAUNCH_READ_FOR))
            };
            (
                deadline,
                blocker.holds.any(),
                blocker.holds.generation(profile),
            )
        };
        let warm = self.blocker_call_with_submission(
            profile,
            scripts::LISTS_SETTLED.into(),
            true,
            None,
            deadline,
        );
        self.spawn(async move {
            if !pages_wait {
                let _ = delay(SETTLE_AFTER_LAUNCH).await;
            }
            let warmed = warm.await;
            if let Some(me) = me.upgrade() {
                me.finish_blocker_hold(
                    profile,
                    generation,
                    warmed
                        .map(|_| ())
                        .map_err(|error| format!("uBlock Origin didn't start: {error}")),
                );
                me.blocker_default_settled();
                me.follow_after_a_stand_in(profile);
            }
        });
    }

    fn follow_after_a_stand_in(&self, warmed: EngineProfileId) {
        if self.configured_default_profile() != Some(warmed)
            || !std::mem::take(&mut self.bridge.lock().blocker.stand_in)
        {
            return;
        }
        self.refresh_content_blocker();
        let follow = self.follow_default(None);
        self.spawn(async move {
            if let Err(error) = follow.await {
                log::warn!("[blocker] the other profiles didn't take the default profile's settings: {error}");
            }
        });
    }
}
