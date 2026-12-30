mod terminal;

use serde::Serialize;
use std::fs::File;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::{LogicalPosition, LogicalSize, Manager, Position, RunEvent, Size};

const PREFERRED_PORT: u16 = 17420;

struct ManagedDaemon {
    child: Mutex<Option<Child>>,
    url: String,
    token: String,
    daemon_id: String,
    spawned: bool,
    saved_bounds: Mutex<Option<(u32, u32)>>,
    restore_bounds: Mutex<Option<(f64, f64, f64, f64)>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HostRuntimeInfo {
    platform: &'static str,
    arch: &'static str,
    transport_mode: &'static str,
    shell_version: &'static str,
    daemon_url: String,
    daemon_token: String,
    daemon_id: String,
    daemon_managed: bool,
}

/// Fail-closed cryptographic session token generator (CAX-025).
fn generate_session_token() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    let mut f = File::open("/dev/urandom").map_err(|e| format!("Failed to open /dev/urandom: {e}"))?;
    f.read_exact(&mut bytes).map_err(|e| format!("Failed to read entropy: {e}"))?;
    if bytes.iter().all(|&b| b == 0) {
        return Err("Entropy source returned all-zero bytes".to_string());
    }
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// Pick a free loopback port, failing closed if loopback bind fails (CAX-007, CAX-025).
fn pick_free_loopback_port() -> Result<u16, String> {
    if let Ok(l) = TcpListener::bind(("127.0.0.1", PREFERRED_PORT)) {
        drop(l);
        return Ok(PREFERRED_PORT);
    }
    let l = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| format!("Failed to bind ephemeral loopback port: {e}"))?;
    let port = l.local_addr().map_err(|e| format!("Failed to read bound port: {e}"))?.port();
    drop(l);
    Ok(port)
}

fn find_ryle_src_dir() -> Option<PathBuf> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(macos_dir) = exe.parent() {
            let bundled = macos_dir.join("../Resources/ryle-bundle/src");
            if bundled.join("ryle/daemon.py").is_file() {
                return Some(bundled);
            }
        }
    }
    let dev_src = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../src");
    if dev_src.join("ryle/daemon.py").is_file() {
        return Some(dev_src);
    }
    None
}

fn find_python3() -> PathBuf {
    if let Ok(home) = std::env::var("HOME") {
        let asdf = PathBuf::from(&home).join(".asdf/shims/python3");
        if asdf.is_file() {
            return asdf;
        }
    }
    for candidate in ["/opt/homebrew/bin/python3", "/usr/local/bin/python3"] {
        let p = PathBuf::from(candidate);
        if p.is_file() {
            return p;
        }
    }
    PathBuf::from("python3")
}

fn daemon_command(src_dir: PathBuf, port: u16, daemon_id: &str) -> Command {
    let mut cmd = Command::new(find_python3());
    let mut path_parts: Vec<String> = Vec::new();
    if let Ok(home) = std::env::var("HOME") {
        path_parts.push(format!("{home}/.asdf/shims"));
        path_parts.push(format!("{home}/.local/bin"));
        if PathBuf::from(&home).is_dir() {
            cmd.current_dir(&home);
        }
    }
    path_parts.push("/opt/homebrew/bin".to_string());
    path_parts.push("/usr/local/bin".to_string());
    if let Ok(cur_path) = std::env::var("PATH") {
        path_parts.push(cur_path);
    }
    cmd.arg("-m")
        .arg("ryle.cli")
        .arg("daemon")
        .arg("--port")
        .arg(port.to_string())
        .arg("--token-stdin")
        .env("PYTHONPATH", src_dir)
        .env("PYTHONDONTWRITEBYTECODE", "1")
        .env("PATH", path_parts.join(":"))
        .env("RYLE_DAEMON_ID", daemon_id)
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    cmd
}

/// Send the token through stdin: `ps` shows arguments and the starting environment to every process of this user.
fn spawn_with_token(mut cmd: Command, token: &str) -> Option<Child> {
    let mut child = cmd.env_remove("RYLE_DAEMON_TOKEN").stdin(Stdio::piped()).spawn().ok()?;
    // The pipe closes at the end of this statement, so nothing the daemon starts can wait on it
    let sent = child.stdin.take().is_some_and(|mut pipe| writeln!(pipe, "{token}").is_ok());
    if !sent {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    }
    Some(child)
}

fn spawn_local_daemon(port: u16, token: &str, daemon_id: &str) -> Option<Child> {
    spawn_with_token(daemon_command(find_ryle_src_dir()?, port, daemon_id), token)
}

#[tauri::command]
fn get_host_runtime_info(state: tauri::State<'_, ManagedDaemon>) -> HostRuntimeInfo {
    HostRuntimeInfo {
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        transport_mode: "local-loopback-bearer",
        shell_version: env!("CARGO_PKG_VERSION"),
        daemon_url: state.url.clone(),
        daemon_token: state.token.clone(),
        daemon_id: state.daemon_id.clone(),
        daemon_managed: state.spawned,
    }
}

#[tauri::command]
fn window_close(window: tauri::Window) {
    let _ = window.close();
}

#[tauri::command]
fn window_minimize(window: tauri::Window) {
    let _ = window.minimize();
}

fn is_effectively_maximized(win_w: f64, win_h: f64, work_w: f64, work_h: f64) -> bool {
    work_w > 0.0 && work_h > 0.0 && win_w >= work_w - 12.0 && win_h >= work_h - 12.0
}

fn current_logical_bounds(window: &tauri::Window) -> Option<(f64, f64, f64, f64)> {
    let scale = window.scale_factor().ok()?;
    let pos = window.outer_position().ok()?;
    let sz = window.outer_size().ok()?;
    Some((
        (pos.x as f64) / scale,
        (pos.y as f64) / scale,
        (sz.width as f64) / scale,
        (sz.height as f64) / scale,
    ))
}

fn monitor_work_area_logical(window: &tauri::Window) -> Option<(f64, f64, f64, f64)> {
    let mon = window.current_monitor().ok()??;
    let scale = mon.scale_factor();
    let wa = mon.work_area();
    Some((
        (wa.position.x as f64) / scale,
        (wa.position.y as f64) / scale,
        (wa.size.width as f64) / scale,
        (wa.size.height as f64) / scale,
    ))
}

#[tauri::command]
fn window_toggle_maximize(window: tauri::Window, state: tauri::State<'_, ManagedDaemon>) {
    if window.is_fullscreen().unwrap_or(false) {
        let _ = window.set_fullscreen(false);
        return;
    }
    let cur = current_logical_bounds(&window);
    let work = monitor_work_area_logical(&window);
    let covers_screen = match (cur, work) {
        (Some((_, _, w, h)), Some((_, _, ww, wh))) => is_effectively_maximized(w, h, ww, wh),
        _ => false,
    };
    let already_expanded = window.is_maximized().unwrap_or(false) || covers_screen;

    if already_expanded {
        let saved = state.restore_bounds.lock().ok().and_then(|mut g| g.take());
        let (rx, ry, rw, rh) = saved.unwrap_or_else(|| {
            if let Some((wx, wy, ww, wh)) = work {
                let rw = 1360.0_f64.min((ww - 80.0).max(620.0));
                let rh = 860.0_f64.min((wh - 60.0).max(560.0));
                (wx + (ww - rw) / 2.0, wy + (wh - rh) / 2.0, rw, rh)
            } else {
                (80.0, 60.0, 1360.0, 860.0)
            }
        });
        // Restore saved frame directly (avoiding tao's async zoom(None) race on macOS Overlay windows)
        let _ = window.set_size(Size::Logical(LogicalSize::new(rw, rh)));
        let _ = window.set_position(Position::Logical(LogicalPosition::new(rx, ry)));
    } else {
        if let Some(bounds) = cur {
            if let Ok(mut guard) = state.restore_bounds.lock() {
                *guard = Some(bounds);
            }
        }
        if let Some((wx, wy, ww, wh)) = work {
            let _ = window.set_position(Position::Logical(LogicalPosition::new(wx, wy)));
            let _ = window.set_size(Size::Logical(LogicalSize::new(ww, wh)));
        } else {
            let _ = window.maximize();
        }
    }
}

#[tauri::command]
fn window_start_drag(window: tauri::Window) {
    let _ = window.start_dragging();
}

#[tauri::command]
fn window_set_widget_mode(window: tauri::Window, state: tauri::State<'_, ManagedDaemon>, enabled: bool) {
    if enabled {
        if let (Ok(sz), Ok(scale)) = (window.inner_size(), window.scale_factor()) {
            let lw = ((sz.width as f64) / scale).round().max(620.0) as u32;
            let lh = ((sz.height as f64) / scale).round().max(560.0) as u32;
            if let Ok(mut guard) = state.saved_bounds.lock() {
                *guard = Some((lw, lh));
            }
        }
        let _ = window.unmaximize();
        let _ = window.set_min_size(Some(Size::Logical(LogicalSize::new(320.0, 420.0))));
        let _ = window.set_size(Size::Logical(LogicalSize::new(360.0, 500.0)));
        let _ = window.set_always_on_top(true);
    } else {
        let _ = window.set_always_on_top(false);
        let _ = window.set_min_size(Some(Size::Logical(LogicalSize::new(620.0, 560.0))));
        let (rw, rh) = state
            .saved_bounds
            .lock()
            .ok()
            .and_then(|g| *g)
            .unwrap_or((1360, 860));
        let _ = window.set_size(Size::Logical(LogicalSize::new(rw as f64, rh as f64)));
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let token = generate_session_token().expect("fail-closed: unable to generate cryptographic daemon token");
    let daemon_id = generate_session_token()
        .map(|s| s[..16].to_string())
        .expect("fail-closed: unable to generate daemon identity");
    let port = pick_free_loopback_port().expect("fail-closed: unable to bind loopback port");
    let url = format!("http://127.0.0.1:{port}");
    let child = spawn_local_daemon(port, &token, &daemon_id);
    let spawned = child.is_some();

    let app = tauri::Builder::default()
        .manage(ManagedDaemon {
            child: Mutex::new(child),
            url,
            token,
            daemon_id,
            spawned,
            saved_bounds: Mutex::new(None),
            restore_bounds: Mutex::new(None),
        })
        .manage(terminal::Terminals::default())
        .invoke_handler(tauri::generate_handler![
            get_host_runtime_info,
            window_close,
            window_minimize,
            window_toggle_maximize,
            window_start_drag,
            window_set_widget_mode,
            terminal::terminal_open,
            terminal::terminal_read,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_close,
            terminal::terminal_close_all
        ])
        .build(tauri::generate_context!())
        .expect("error while building Ryle desktop application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            app_handle.state::<terminal::Terminals>().stop_all();
            if let Some(state) = app_handle.try_state::<ManagedDaemon>() {
                if let Ok(mut guard) = state.child.lock() {
                    if let Some(mut proc_child) = guard.take() {
                        let _ = proc_child.kill();
                        let _ = proc_child.wait();
                    }
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn daemon_command_asks_for_stdin_and_carries_no_token() {
        let cmd = daemon_command(PathBuf::from("/src"), 17420, "id-1");
        assert!(cmd.get_args().any(|a| a == "--token-stdin"));
        assert!(cmd.get_envs().all(|(key, _)| key != "RYLE_DAEMON_TOKEN"));
    }

    #[test]
    fn token_arrives_on_stdin_only_and_the_pipe_closes() {
        let mut cmd = Command::new("/bin/sh");
        // cat ends only when the pipe is closed, so this also proves that nothing stays open
        cmd.args(["-c", "cat; env"]).env("RYLE_DAEMON_TOKEN", "from-parent").stdout(Stdio::piped());
        let out = spawn_with_token(cmd, "tok-123").unwrap().wait_with_output().unwrap();
        let text = String::from_utf8(out.stdout).unwrap();
        assert!(text.starts_with("tok-123\n"));
        assert_eq!(text.matches("tok-123").count(), 1);
        assert!(!text.contains("RYLE_DAEMON_TOKEN"));
    }

    #[test]
    fn missing_program_is_reported_as_not_started() {
        assert!(spawn_with_token(Command::new("/no/such/program"), "t").is_none());
    }

    #[test]
    fn effectively_maximized_detects_overlay_zoom_bounds() {
        assert!(is_effectively_maximized(1512.0, 949.0, 1512.0, 949.0));
        assert!(is_effectively_maximized(1504.0, 944.0, 1512.0, 949.0));
        assert!(!is_effectively_maximized(1360.0, 860.0, 1512.0, 949.0));
        assert!(!is_effectively_maximized(1512.0, 700.0, 1512.0, 949.0));
    }
}
