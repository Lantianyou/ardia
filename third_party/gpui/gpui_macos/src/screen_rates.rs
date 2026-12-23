use crate::{MacDisplay, main_thread_marker};
use core_graphics::display::{CGDirectDisplayID, CGDisplay};
use dispatch2::{DispatchQoS, DispatchQueue, GlobalQueueIdentifier, MainThreadBound};
use objc2::{Message, rc::Retained, runtime::AnyObject, sel};
use objc2_app_kit::NSScreen;
use objc2_foundation::NSObjectProtocol;
use std::cell::RefCell;

const MOST_KNOWN: usize = 16;

thread_local! {
    static RATES: RefCell<ScreenRates> = RefCell::default();
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct ScreenRate {
    pub shortest_interval: f64,
    pub highest_hertz: f64,
}

struct Question {
    id: CGDirectDisplayID,
    screen: Retained<NSScreen>,
}

unsafe impl Send for Question {}

#[derive(Default)]
struct ScreenRates {
    known: Vec<(CGDirectDisplayID, ScreenRate)>,
    asking: bool,
    ask_after_this: bool,
}

struct Finished {
    differs: bool,
    ask_again: bool,
}

impl ScreenRates {
    fn known(&self, id: CGDirectDisplayID) -> Option<ScreenRate> {
        self.known
            .iter()
            .find(|(known, _)| *known == id)
            .map(|(_, rate)| *rate)
    }

    fn learn(&mut self, id: CGDirectDisplayID, rate: ScreenRate) -> bool {
        if rate.highest_hertz <= 0.0 {
            return false;
        }
        if let Some((_, known)) = self.known.iter_mut().find(|(known, _)| *known == id) {
            return std::mem::replace(known, rate) != rate;
        }
        if self.known.len() == MOST_KNOWN {
            self.known.remove(0);
        }
        self.known.push((id, rate));
        false
    }

    fn begin(&mut self) -> bool {
        self.ask_after_this = self.asking;
        !std::mem::replace(&mut self.asking, true)
    }

    fn finish(&mut self, answers: &[(CGDirectDisplayID, ScreenRate)]) -> Finished {
        self.asking = false;
        Finished {
            differs: answers.iter().fold(false, |differs, (id, rate)| {
                self.learn(*id, *rate) | differs
            }),
            ask_again: std::mem::take(&mut self.ask_after_this),
        }
    }
}

pub(crate) fn rate_of(id: CGDirectDisplayID) -> ScreenRate {
    if let Some(rate) = RATES.with_borrow(|rates| rates.known(id)) {
        return rate;
    }
    let mut rate = MacDisplay(id)
        .get_nsscreen()
        .map_or_else(ScreenRate::default, |screen| ask(&screen));
    if rate.highest_hertz <= 0.0 {
        rate.highest_hertz = CGDisplay::new(id)
            .display_mode()
            .map_or(0.0, |mode| mode.refresh_rate());
    }
    RATES.with_borrow_mut(|rates| rates.learn(id, rate));
    rate
}

pub(crate) fn ask_again(delegate: &AnyObject) {
    if !RATES.with_borrow_mut(ScreenRates::begin) {
        return;
    }
    let main_thread = main_thread_marker().expect("displays require the main thread");
    let questions = NSScreen::screens(main_thread)
        .into_iter()
        .filter_map(|screen| {
            let id = crate::window::display_id_for_screen(
                Retained::as_ptr(&screen).cast_mut().cast::<AnyObject>(),
            )?;
            Some(Question { id, screen })
        })
        .collect::<Vec<_>>();
    let delegate = MainThreadBound::new(delegate.retain(), main_thread);
    DispatchQueue::global_queue(GlobalQueueIdentifier::QualityOfService(
        DispatchQoS::UserInitiated,
    ))
    .exec_async(move || {
        let answers = questions
            .iter()
            .map(|question| (question.id, ask(&question.screen)))
            .collect::<Vec<_>>();
        DispatchQueue::main().exec_async(move || {
            let main_thread = main_thread_marker().expect("the main queue runs on the main thread");
            let delegate = delegate.into_inner(main_thread);
            let finished = RATES.with_borrow_mut(|rates| rates.finish(&answers));
            if finished.ask_again {
                ask_again(&delegate);
            }
            if finished.differs {
                crate::platform::report_displays_changed(&delegate);
            }
        });
    });
}

fn ask(screen: &NSScreen) -> ScreenRate {
    ScreenRate {
        shortest_interval: screen.minimumRefreshInterval(),
        highest_hertz: if screen.respondsToSelector(sel!(maximumFramesPerSecond)) {
            screen.maximumFramesPerSecond() as f64
        } else {
            0.0
        },
    }
}

#[cfg(test)]
mod tests {
    use super::{ScreenRate, ScreenRates};

    const SCREEN: u32 = 7;
    const STEPS: u32 = 8;

    fn rate(hertz: u32) -> ScreenRate {
        ScreenRate {
            shortest_interval: 1.0 / f64::from(hertz),
            highest_hertz: f64::from(hertz),
        }
    }

    fn notice(rates: &mut ScreenRates, asked: &mut Option<Option<u32>>) {
        if rates.begin() {
            assert!(asked.replace(None).is_none(), "one question at a time");
        }
    }

    fn answer(rates: &mut ScreenRates, asked: &mut Option<Option<u32>>, now: u32) {
        let Some(seen) = asked.take() else { return };
        let before = rates.known(SCREEN);
        let finished = rates.finish(&[(SCREEN, rate(seen.unwrap_or(now)))]);
        assert_eq!(finished.differs, before != rates.known(SCREEN));
        if finished.ask_again {
            notice(rates, asked);
        }
    }

    #[test]
    fn every_order_of_notices_and_late_answers_ends_on_the_newest_rate() {
        for order in 0..3_u32.pow(STEPS) {
            let mut rates = ScreenRates::default();
            let mut now = 60;
            let mut asked = None;
            rates.learn(SCREEN, rate(now));
            for step in 0..STEPS {
                match order / 3_u32.pow(step) % 3 {
                    0 => {
                        now += 1;
                        notice(&mut rates, &mut asked);
                    }
                    1 => {
                        if let Some(seen @ None) = &mut asked {
                            *seen = Some(now);
                        }
                    }
                    _ => answer(&mut rates, &mut asked, now),
                }
                assert!(rates.known(SCREEN).is_some());
            }
            while asked.is_some() {
                answer(&mut rates, &mut asked, now);
            }
            assert_eq!(rates.known(SCREEN), Some(rate(now)), "order {order}");
        }
    }

    #[test]
    fn a_screen_that_gives_no_rate_keeps_its_last_one() {
        let mut rates = ScreenRates::default();
        rates.learn(SCREEN, rate(120));
        assert!(!rates.learn(SCREEN, ScreenRate::default()));
        assert_eq!(rates.known(SCREEN), Some(rate(120)));
    }
}
