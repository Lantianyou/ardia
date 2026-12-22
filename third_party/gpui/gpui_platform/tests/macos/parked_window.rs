use super::*;
use gpui::frame_stall::{Decision, FrameStall, threshold};
use std::time::{Duration, Instant};

const STEPS: u32 = 4;
const BETWEEN_CLICKS: Duration = Duration::from_millis(300);
const CLICKS_TO_RECOVER: usize = 12;
const TIME_TO_DRAW: Duration = Duration::from_millis(150);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Step {
    Hide,
    Show,
    Tell,
    ChangeScreen,
    Click,
}

const ALL: [Step; 5] = [
    Step::Hide,
    Step::Show,
    Step::Tell,
    Step::ChangeScreen,
    Step::Click,
];

#[derive(Default)]
struct Drawing {
    dirty: Cell<bool>,
    requested: Cell<usize>,
    presented: Cell<u64>,
}

struct World {
    host: Retained<AnyObject>,
    window: Rc<dyn PlatformWindow>,
    drawing: Rc<Drawing>,
    waker: Rc<dyn Fn()>,
    stall: FrameStall,
    now: Instant,
}

fn notify(host: &AnyObject, name: &CStr) {
    unsafe {
        let name = ns_string(name);
        let center: *mut AnyObject = msg_send![class!(NSNotificationCenter), defaultCenter];
        let _: () = msg_send![center, postNotificationName: &*name, object: host];
    }
}

impl World {
    fn open(platform: &Rc<dyn Platform>) -> Self {
        let host = display_link_host();
        let (window, _) = open_hosted(platform, 151, &host, None);
        let window: Rc<dyn PlatformWindow> = window.into();
        let drawing = Rc::new(Drawing::default());
        let mut scene = Scene::default();
        scene.insert_primitive(solid_quad(scaled(0., 0., 200., 200.), gpui::red()));
        scene.finish();
        window.on_request_frame(Box::new({
            let window = Rc::downgrade(&window);
            let drawing = drawing.clone();
            move |options| {
                drawing.requested.set(drawing.requested.get() + 1);
                if !drawing.dirty.get() && !options.require_presentation {
                    return;
                }
                if let Some(window) = window.upgrade()
                    && window.draw(&scene)
                {
                    drawing.dirty.set(false);
                    drawing.presented.set(drawing.presented.get() + 1);
                }
            }
        }));
        let waker = window.frame_waker().expect("the window wakes its frames");
        Self {
            host,
            window,
            drawing,
            waker,
            stall: FrameStall::default(),
            now: Instant::now(),
        }
    }

    fn change(&self) {
        if !self.drawing.dirty.replace(true) {
            (self.waker)();
        }
    }

    fn settle(&self) {
        run_main_queue(0.005);
        let give_up = Instant::now() + TIME_TO_DRAW;
        while HOST_VISIBLE.get() && self.drawing.dirty.get() && Instant::now() < give_up {
            run_main_queue(0.002);
        }
    }

    fn click(&mut self) {
        self.now += BETWEEN_CLICKS;
        self.change();
        self.settle();
        let owed = self
            .drawing
            .dirty
            .get()
            .then_some(self.drawing.presented.get());
        if self.stall.decide(owed, self.now, threshold(None)) != Decision::Restart {
            return;
        }
        let restarted = self.window.recover_frame_source();
        assert!(
            !restarted || HOST_VISIBLE.get(),
            "a window macOS calls hidden never restarts"
        );
        self.stall.restarted(restarted, self.now);
        if restarted {
            self.drawing.dirty.set(true);
            (self.waker)();
        }
    }

    fn parked(&self) -> bool {
        self.window.debug_state()["renderer"]["layer"]["drawable_size"]
            .as_array()
            .is_some_and(|size| size.iter().all(|side| side.as_f64() == Some(1.)))
    }

    fn take(&mut self, step: Step) {
        match step {
            Step::Hide => HOST_VISIBLE.set(false),
            Step::Show => HOST_VISIBLE.set(true),
            Step::Tell => notify(&self.host, c"NSWindowDidChangeOcclusionStateNotification"),
            Step::ChangeScreen => notify(&self.host, c"NSWindowDidChangeScreenNotification"),
            Step::Click => self.click(),
        }
        self.settle();
    }

    fn start_over(&mut self) {
        set_host_visible(&self.host, false);
        set_host_visible(&self.host, true);
        self.change();
        assert!(
            run_main_queue_until(|| !self.drawing.dirty.get()),
            "a window that was told it can be seen draws: {}",
            self.window.debug_state()
        );
        assert!(!self.parked(), "{}", self.window.debug_state());
        self.stall = FrameStall::default();
    }

    fn stays_quiet_while_hidden(&mut self, path: &[Step]) {
        self.take(Step::Tell);
        run_main_queue(0.02);
        let before = (self.drawing.requested.get(), self.drawing.presented.get());
        for _ in 0..3 {
            self.take(Step::Click);
        }
        assert_eq!(
            (self.drawing.requested.get(), self.drawing.presented.get()),
            before,
            "clicks ask a hidden window for nothing: {path:?}"
        );
        assert!(self.parked(), "a hidden window stays parked: {path:?}");
    }

    fn draws_again_when_clicked(&mut self, path: &[Step]) -> bool {
        let before = self.drawing.presented.get();
        for _ in 0..CLICKS_TO_RECOVER {
            self.take(Step::Click);
            if self.drawing.presented.get() > before && !self.drawing.dirty.get() {
                break;
            }
        }
        if self.drawing.presented.get() == before || self.parked() {
            return false;
        }
        run_main_queue(0.02);
        let recoveries = self.recoveries();
        for _ in 0..3 {
            self.take(Step::Click);
        }
        assert!(
            !self.parked(),
            "it doesn't go back and forth: {path:?} {}",
            self.window.debug_state()
        );
        assert_eq!(
            self.recoveries(),
            recoveries,
            "a window that draws isn't restarted again: {path:?}"
        );
        true
    }

    fn recoveries(&self) -> u64 {
        self.window.debug_state()["renderer"]["health"]["stall_recoveries"]
            .as_u64()
            .expect("the window counts its restarts")
    }
}

fn paths() -> Vec<Vec<Step>> {
    let mut paths = vec![Vec::new()];
    let mut from = 0;
    for _ in 0..STEPS {
        let until = paths.len();
        for index in from..until {
            for step in ALL {
                let mut path: Vec<Step> = paths[index].clone();
                let visible = path
                    .iter()
                    .rev()
                    .find(|step| matches!(step, Step::Hide | Step::Show))
                    != Some(&Step::Hide);
                if step == Step::Hide && !visible || step == Step::Show && visible {
                    continue;
                }
                path.push(step);
                paths.push(path);
            }
        }
        from = until;
    }
    paths
}

pub(super) fn run() {
    let platform = MacPlatform::new_attached();
    let mut world = World::open(&platform);
    let paths = paths();
    let mut stuck = Vec::new();
    let mut hidden = 0;
    for path in &paths {
        world.start_over();
        for step in path {
            world.take(*step);
        }
        if HOST_VISIBLE.get() {
            if !world.draws_again_when_clicked(path) {
                stuck.push(path.clone());
            }
        } else {
            hidden += 1;
            world.stays_quiet_while_hidden(path);
        }
    }
    assert!(hidden > 0 && hidden < paths.len());
    assert!(
        stuck.is_empty(),
        "a window that can be seen draws again when clicked, but {} of {} orders left it stuck, such as {:?}",
        stuck.len(),
        paths.len(),
        &stuck[..stuck.len().min(6)]
    );
    println!(
        "attached_macos: a parked window recovers, {} orders, {hidden} of them end hidden",
        paths.len()
    );
    set_host_visible(&world.host, false);
    drop(world);
    drain_window_teardown(platform.as_ref());
}
