//! Real terminals for the user's own command line apps. Only the app window can reach these commands, never the daemon.
use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Write};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::path::PathBuf;
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const MAX_SESSIONS: usize = 12;

struct Session {
    master: File,
    child: Mutex<Child>,
}

#[derive(Default)]
pub struct Terminals {
    next_id: AtomicU32,
    sessions: Mutex<HashMap<u32, Arc<Session>>>,
}

/// Fixed programs only. The quotes stop a shell alias from adding flags, such as one that skips permission prompts.
fn program(tool: &str) -> Result<&'static str, String> {
    match tool {
        "codex" => Ok("exec 'codex'"),
        "agy" => Ok("exec 'agy'"),
        "claude" => Ok("exec 'claude'"),
        "shell" => Ok("exec \"$SHELL\" -l"),
        _ => Err("Unknown terminal program.".into()),
    }
}

fn folder(raw: &str) -> Result<PathBuf, String> {
    let raw = raw.trim();
    let home = std::env::var("HOME").unwrap_or_default();
    let path = match raw.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with('/') => PathBuf::from(format!("{home}{rest}")),
        _ => PathBuf::from(raw),
    };
    if !path.is_absolute() || !path.is_dir() {
        return Err(format!("This folder does not exist on this Mac: {raw}"));
    }
    Ok(path)
}

fn size(cols: u16, rows: u16) -> libc::winsize {
    libc::winsize { ws_row: rows.clamp(2, 500), ws_col: cols.clamp(2, 1000), ws_xpixel: 0, ws_ypixel: 0 }
}

/// The user's login shell starts the program, so PATH and variables are the same as in Terminal.
fn command(line: &str, cwd: PathBuf) -> Command {
    let shell = std::env::var("SHELL").ok().filter(|s| s.starts_with('/')).unwrap_or_else(|| "/bin/zsh".into());
    let mut cmd = Command::new(&shell);
    cmd.args(["-l", "-i", "-c", line])
        .current_dir(cwd)
        .env("SHELL", &shell)
        .env("TERM", "xterm-256color")
        .env("COLORTERM", "truecolor")
        .env("TERM_PROGRAM", "Ryle")
        .env_remove("RYLE_DAEMON_TOKEN");
    if std::env::var_os("LANG").is_none() {
        cmd.env("LANG", "en_US.UTF-8");
    }
    cmd
}

fn spawn(mut cmd: Command, cols: u16, rows: u16) -> Result<Session, String> {
    let fail = |e: std::io::Error| format!("The terminal could not start: {e}");
    let (mut master, mut slave) = (-1, -1);
    let mut ws = size(cols, rows);
    // SAFETY: all pointers are valid, and each descriptor gets exactly one owner right after the call
    let (master, slave) = unsafe {
        if libc::openpty(&mut master, &mut slave, std::ptr::null_mut(), std::ptr::null_mut(), &mut ws) != 0 {
            return Err(fail(std::io::Error::last_os_error()));
        }
        (OwnedFd::from_raw_fd(master), OwnedFd::from_raw_fd(slave))
    };
    // SAFETY: both descriptors are owned above. Without this, later children of the app would keep the terminal open
    unsafe {
        libc::fcntl(master.as_raw_fd(), libc::F_SETFD, libc::FD_CLOEXEC);
        libc::fcntl(slave.as_raw_fd(), libc::F_SETFD, libc::FD_CLOEXEC);
    }
    cmd.stdin(Stdio::from(slave.try_clone().map_err(fail)?))
        .stdout(Stdio::from(slave.try_clone().map_err(fail)?))
        .stderr(Stdio::from(slave));
    // SAFETY: only async-signal-safe calls between fork and exec
    unsafe {
        cmd.pre_exec(|| {
            // An app started in the background ignores Ctrl+C and passes that on, so every signal starts fresh here
            for sig in [libc::SIGINT, libc::SIGQUIT, libc::SIGTERM, libc::SIGHUP, libc::SIGTSTP, libc::SIGTTIN, libc::SIGTTOU, libc::SIGCHLD] {
                libc::signal(sig, libc::SIG_DFL);
            }
            if libc::setsid() < 0 || libc::ioctl(0, libc::TIOCSCTTY as libc::c_ulong, 0) < 0 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
    let child = cmd.spawn().map_err(fail)?;
    Ok(Session { master: File::from(master), child: Mutex::new(child) })
}

fn exit_code(status: ExitStatus) -> Option<i32> {
    status.code().or(status.signal().map(|n| 128 + n))
}

impl Session {
    /// Waits for output. An empty result means the program has ended.
    fn read(&self) -> Vec<u8> {
        let mut buf = vec![0u8; 65536];
        loop {
            match (&self.master).read(&mut buf) {
                Ok(n) => {
                    buf.truncate(n);
                    return buf;
                }
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                Err(_) => return Vec::new(), // a closed terminal can also be reported as an error
            }
        }
    }

    /// Like closing a Terminal window: ask first, then force. A program that has already ended keeps its own exit code.
    fn stop(&self) -> Option<i32> {
        let mut child = self.child.lock().ok()?;
        let pid = child.id() as i32;
        let started = Instant::now();
        let mut sent = 0;
        while started.elapsed() < Duration::from_secs(4) {
            if let Ok(Some(status)) = child.try_wait() {
                return exit_code(status);
            }
            let next = match started.elapsed().as_millis() {
                0..=99 => 0,
                100..=1499 => libc::SIGHUP,
                _ => libc::SIGKILL,
            };
            // SAFETY: the child is not reaped yet, so its process group id cannot belong to anyone else
            unsafe {
                if next != sent {
                    libc::killpg(pid, next);
                    sent = next;
                }
                // macOS keeps an ending program alive until its last output is read, and nobody reads it any more
                libc::tcflush(self.master.as_raw_fd(), libc::TCIOFLUSH);
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        None
    }
}

impl Terminals {
    fn get(&self, id: u32) -> Result<Arc<Session>, String> {
        self.sessions.lock().map_err(|e| e.to_string())?.get(&id).cloned().ok_or_else(|| "This terminal is closed.".into())
    }

    pub fn stop_all(&self) {
        let all: Vec<_> = self.sessions.lock().map(|mut s| s.drain().map(|(_, v)| v).collect()).unwrap_or_default();
        std::thread::scope(|scope| {
            for s in &all {
                scope.spawn(|| s.stop());
            }
        });
    }
}

#[tauri::command(async)]
pub fn terminal_open(state: tauri::State<'_, Terminals>, tool: String, cwd: String, cols: u16, rows: u16) -> Result<u32, String> {
    let cmd = command(program(&tool)?, folder(&cwd)?);
    let mut sessions = state.sessions.lock().map_err(|e| e.to_string())?;
    if sessions.len() >= MAX_SESSIONS {
        return Err(format!("At most {MAX_SESSIONS} terminals can be open. Close one first."));
    }
    let session = spawn(cmd, cols, rows)?;
    let id = state.next_id.fetch_add(1, Ordering::Relaxed);
    sessions.insert(id, Arc::new(session));
    Ok(id)
}

/// The window asks again after it has drawn each piece, so a fast program can never flood it.
#[tauri::command]
pub async fn terminal_read(state: tauri::State<'_, Terminals>, id: u32) -> Result<tauri::ipc::Response, String> {
    let session = state.get(id)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || session.read()).await.map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub async fn terminal_write(state: tauri::State<'_, Terminals>, id: u32, data: String) -> Result<(), String> {
    let session = state.get(id)?;
    tauri::async_runtime::spawn_blocking(move || (&session.master).write_all(data.as_bytes()).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command(async)]
pub fn terminal_resize(state: tauri::State<'_, Terminals>, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    let session = state.get(id)?;
    let ws = size(cols, rows);
    // SAFETY: the descriptor stays open while this session is held, and ws outlives the call
    unsafe { libc::ioctl(session.master.as_raw_fd(), libc::TIOCSWINSZ, &ws) };
    Ok(())
}

#[tauri::command(async)]
pub fn terminal_close(state: tauri::State<'_, Terminals>, id: u32) -> Result<Option<i32>, String> {
    let session = state.sessions.lock().map_err(|e| e.to_string())?.remove(&id);
    Ok(session.and_then(|s| s.stop()))
}

/// A reloaded window has lost its terminals, so their programs must not keep running unseen.
#[tauri::command(async)]
pub fn terminal_close_all(state: tauri::State<'_, Terminals>) {
    state.stop_all();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sh(script: &str) -> Session {
        let mut cmd = Command::new("/bin/sh");
        cmd.args(["-c", script]);
        spawn(cmd, 91, 33).unwrap()
    }

    fn read_until(s: &Session, want: &str) -> String {
        let mut out = String::new();
        while !out.contains(want) {
            let part = s.read();
            assert!(!part.is_empty(), "ended before {want:?}: {out}");
            out.push_str(&String::from_utf8_lossy(&part));
        }
        out
    }

    #[test]
    fn program_gets_a_real_terminal_with_size_input_and_exit_code() {
        let s = sh("test -t 0 && test -t 1 && stty size && read x && echo got-$x && stty size && exit 7");
        read_until(&s, "33 91");
        let ws = size(120, 40);
        unsafe { libc::ioctl(s.master.as_raw_fd(), libc::TIOCSWINSZ, &ws) };
        (&s.master).write_all("hello\r".as_bytes()).unwrap();
        assert!(read_until(&s, "40 120").contains("got-hello"));
        while !s.read().is_empty() {}
        assert_eq!(s.stop(), Some(7));
    }

    #[test]
    fn ctrl_c_reaches_the_program() {
        let s = sh("trap 'echo interrupted; exit 3' INT; echo ready; while :; do sleep 0.05; done");
        read_until(&s, "ready");
        (&s.master).write_all(b"\x03").unwrap();
        read_until(&s, "interrupted");
        while !s.read().is_empty() {}
        assert_eq!(s.stop(), Some(3));
    }

    #[test]
    fn closing_stops_a_program_that_ignores_the_request_and_wakes_the_reader() {
        let s = Arc::new(sh("trap '' HUP; echo ready; while :; do sleep 0.05; done"));
        read_until(&s, "ready");
        let reader = {
            let s = s.clone();
            std::thread::spawn(move || while !s.read().is_empty() {})
        };
        assert_eq!(s.stop(), Some(128 + libc::SIGKILL));
        reader.join().unwrap();
    }

    #[test]
    fn closing_works_when_nobody_reads_the_last_output() {
        let s = sh("trap 'echo goodbye; exit 0' HUP; echo ready; while :; do sleep 0.05; done");
        read_until(&s, "ready");
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || tx.send(s.stop()));
        assert_eq!(rx.recv_timeout(Duration::from_secs(5)).expect("closing hangs"), Some(0));
    }

    #[test]
    fn only_known_programs_and_existing_folders_are_accepted() {
        assert!(program("codex; echo extra").is_err());
        assert!(program("codex").unwrap().contains("'codex'")); // quoted, so an alias cannot add flags
        assert!(folder("relative").is_err());
        assert!(folder("/no/such/folder").is_err());
        assert!(folder("github.com/acme/web").is_err());
        assert!(folder("~/").is_ok() && folder("~").is_ok());
    }
}
