use std::path::Path;

use objc2::msg_send;
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2_foundation::NSString;

use super::BOOK;
use crate::platform::preferences;

pub fn use_defaults_dir(dir: Option<&Path>) {
    BOOK.with(|book| {
        let mut book = book.borrow_mut();
        book.defaults_dir = dir.map(Path::to_path_buf);
        book.defaults = None;
    });
}

fn defaults() -> Option<Retained<AnyObject>> {
    if let Some(known) = BOOK.with(|book| book.borrow().defaults.clone()) {
        return Some(known);
    }
    let dir = BOOK.with(|book| book.borrow().defaults_dir.clone());
    let made = match dir {
        Some(dir) => {
            let id = preferences::bundle_id().unwrap_or_else(|| "dev.ardia.browser".into());
            preferences::at(&dir.join("Preferences").join(id))?
        }
        None => preferences::own()?,
    };
    BOOK.with(|book| book.borrow_mut().defaults = Some(made.clone()));
    Some(made)
}

pub(super) fn saved_string(key: &str) -> Option<Retained<NSString>> {
    let defaults = defaults()?;
    let key = NSString::from_str(key);
    unsafe { msg_send![&*defaults, stringForKey: &*key] }
}

pub(super) fn save_string(key: &str, value: &NSString) {
    let Some(defaults) = defaults() else {
        return;
    };
    let key = NSString::from_str(key);
    unsafe {
        let _: () = msg_send![&*defaults, setObject: value, forKey: &*key];
    }
}
