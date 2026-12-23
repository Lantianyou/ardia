use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::thread::JoinHandle;
use std::time::Duration;

const GIVES_UP_AFTER: Duration = Duration::from_secs(3);

pub(crate) struct SlowFile {
    path: PathBuf,
    answers: mpsc::Sender<()>,
    other_end: JoinHandle<(bool, String)>,
    _folder: tempfile::TempDir,
}

impl SlowFile {
    fn new(other_end: impl FnOnce(&Path) -> String + Send + 'static) -> SlowFile {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("slow");
        let name = std::ffi::CString::new(path.as_os_str().as_encoded_bytes()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
        let (answers, asked) = mpsc::channel();
        let pipe = path.clone();
        SlowFile {
            path,
            answers,
            other_end: std::thread::spawn(move || {
                let in_time = asked.recv_timeout(GIVES_UP_AFTER).is_ok();
                (in_time, other_end(&pipe))
            }),
            _folder: folder,
        }
    }

    pub(crate) fn holding(text: &'static str) -> SlowFile {
        SlowFile::new(move |pipe| {
            std::fs::write(pipe, text).unwrap();
            String::new()
        })
    }

    #[cfg(not(target_os = "macos"))]
    pub(crate) fn empty() -> SlowFile {
        SlowFile::new(|pipe| std::fs::read_to_string(pipe).unwrap())
    }

    pub(crate) fn path(&self) -> PathBuf {
        self.path.clone()
    }

    pub(crate) fn answer(self) -> String {
        let _ = self.answers.send(());
        let (in_time, text) = self.other_end.join().unwrap();
        assert!(in_time, "the main thread waited for the file");
        text
    }
}
