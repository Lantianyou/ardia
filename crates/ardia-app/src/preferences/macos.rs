use std::path::Path;

use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{class, msg_send};
use objc2_foundation::{NSBundle, NSString};

pub(crate) fn bundle_id() -> Option<String> {
    NSBundle::mainBundle()
        .bundleIdentifier()
        .map(|id| id.to_string())
}

pub(crate) fn own() -> Option<Retained<AnyObject>> {
    if cfg!(test) || bundle_id().is_none() {
        return None;
    }
    unsafe { msg_send![class!(NSUserDefaults), standardUserDefaults] }
}

pub(crate) fn at(path: &Path) -> Option<Retained<AnyObject>> {
    let name = NSString::from_str(&path.to_string_lossy());
    unsafe {
        let alloc: *mut AnyObject = msg_send![class!(NSUserDefaults), alloc];
        let made: *mut AnyObject = msg_send![alloc, initWithSuiteName: &*name];
        Retained::from_raw(made)
    }
}
