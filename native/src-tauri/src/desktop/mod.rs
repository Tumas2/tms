//! The desktop app (Windows, Linux; Mac later) and the TV box, which is the Linux app in TV mode.
//! Android's code lives in gen/android and games.rs.

use std::path::PathBuf;

pub mod app_settings;
pub mod app_update;
pub mod box_api;
#[cfg(windows)]
pub mod embed_windows;
pub mod games;
#[cfg(target_os = "linux")]
pub mod bluetooth;
#[cfg(target_os = "linux")]
pub mod keys;
#[cfg(target_os = "linux")]
pub mod screen;
#[cfg(target_os = "linux")]
pub mod sound;
#[cfg(target_os = "linux")]
pub mod switch;
#[cfg(target_os = "linux")]
pub mod wifi;
#[cfg(target_os = "linux")]
pub mod pads;
#[cfg(target_os = "linux")]
pub mod player;
pub mod profile;
pub mod storage;
pub mod test_channel;
#[cfg(target_os = "linux")]
pub mod windows;

/// TV mode: the TMS box. Full screen, and the pages get `tmsApp.box`. Started with
/// `--tv` or `TMS_TV=1`.
pub fn tv_mode() -> bool {
  std::env::args().any(|a| a == "--tv") || std::env::var("TMS_TV").is_ok_and(|v| v == "1")
}

/// This device for TMS (save states per device): an id made once and kept in the
/// app's data folder, the computer's name, and its kind ("box" in TV mode, else "computer").
pub struct Device {
  pub id: String,
  pub name: String,
  pub kind: &'static str,
}

/// The app's data folder, as Tauri names it (its identifier under the system's data folder),
/// before the app has started.
pub(crate) fn data_dir() -> Option<PathBuf> {
  #[cfg(windows)]
  let base = std::env::var_os("APPDATA").map(PathBuf::from);
  #[cfg(not(windows))]
  let base = std::env::var_os("XDG_DATA_HOME")
    .map(PathBuf::from)
    .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")));
  base.map(|b| b.join("se.tums.tms"))
}

fn random_hex(bytes: usize) -> String {
  let mut buf = vec![0u8; bytes];
  getrandom::fill(&mut buf).expect("random bytes");
  buf.iter().map(|b| format!("{b:02x}")).collect()
}

fn host_name() -> String {
  #[cfg(windows)]
  let name = std::env::var("COMPUTERNAME").ok();
  #[cfg(not(windows))]
  let name = std::fs::read_to_string("/etc/hostname").ok().map(|s| s.trim().to_string());
  name.filter(|n| !n.is_empty()).unwrap_or_else(|| "This computer".into())
}

pub fn device() -> Device {
  let tv = tv_mode();
  let prefix = if tv { "box" } else { "desktop" };
  let file = data_dir().map(|d| d.join(if tv { "tv-device-id" } else { "device-id" }));
  let saved = file.as_ref().and_then(|f| std::fs::read_to_string(f).ok()).map(|s| s.trim().to_string());
  let id = match saved {
    Some(id) if !id.is_empty() => id,
    _ => {
      let id = format!("{prefix}-{}", random_hex(16));
      if let Some(f) = &file {
        let _ = std::fs::create_dir_all(f.parent().unwrap());
        let _ = std::fs::write(f, &id);
      }
      id
    }
  };
  Device { id, name: host_name(), kind: if tv { "box" } else { "computer" } }
}

/// A server to open at start: `--server <address>` or `TMS_SERVER`, for testing (the Pi test box,
/// hidden tests). Normally there's none: the app's start page uses the server it remembers, or finds
/// one on the network and asks (the TV box too, like the phone and computer, with a way to set it
/// yourself on the "This box" page).
pub fn start_server() -> Option<String> {
  let args: Vec<String> = std::env::args().collect();
  let server = args
    .iter()
    .position(|a| a == "--server")
    .and_then(|i| args.get(i + 1).cloned())
    .or_else(|| std::env::var("TMS_SERVER").ok())
    .filter(|s| s.starts_with("http://") || s.starts_with("https://"));
  // After a restart for a new picture size (box_api.rs), the page that was open (on the given
  // server, if one was given).
  if tv_mode() {
    let reopen = std::fs::read_to_string(reopen_file()).ok();
    let _ = std::fs::remove_file(reopen_file());
    let origin = |url: &str| url.splitn(4, '/').take(3).collect::<Vec<_>>().join("/");
    let page = reopen.map(|p| p.trim().to_string()).filter(|p| p.starts_with("http"));
    if let Some(page) = page.filter(|p| server.as_ref().is_none_or(|s| origin(p) == origin(s))) {
      return Some(page);
    }
  }
  server
}

/// A server for the first start only: `TMS_DEFAULT_SERVER`. A box that carries its own TMS
/// (`http://localhost:4100`) opens it while it remembers no server; after that the server it
/// remembers wins (otherwise every restart would go back to the box's own TMS).
pub fn default_server() -> Option<String> {
  std::env::var("TMS_DEFAULT_SERVER").ok().filter(|s| s.starts_with("http://") || s.starts_with("https://"))
}

/// Where the TV app keeps the page to open again after it restarts itself.
pub fn reopen_file() -> PathBuf {
  std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from).unwrap_or_else(std::env::temp_dir).join("tms-tv-reopen")
}

/// TV mode, at start: the window full screen; and controllers that are gone don't hang the app.
pub fn setup_tv(app: &tauri::AppHandle) {
  use tauri::Manager;
  if !tv_mode() {
    return;
  }
  for window in app.webview_windows().values() {
    let _ = window.set_fullscreen(true);
    let _ = window.set_decorations(false);
  }
  #[cfg(target_os = "linux")]
  silence_dead_controllers();
  #[cfg(target_os = "linux")]
  screen::apply_with_wlr_randr();
  #[cfg(target_os = "linux")]
  sound::start();
}

/// WebKit's controller support (libmanette) sometimes keeps a controller's device open after the
/// controller is gone (an 8BitDo N64 controller turned off and on again during a game):
/// the dead device then wakes the main loop all the time and the app runs at full CPU. Such a device
/// is swapped for a pipe that never has anything to read; the controller's new device is picked up
/// as usual. The pipe answers "nothing now" at once, as a device does: libmanette reads it from the main loop, and one
/// that waits froze the whole app (no game menu any more) as soon as a controller was unplugged.
#[cfg(target_os = "linux")]
fn silence_dead_controllers() {
  std::thread::spawn(|| {
    let mut fds = [0i32; 2];
    if unsafe { libc::pipe2(fds.as_mut_ptr(), libc::O_NONBLOCK | libc::O_CLOEXEC) } != 0 {
      return;
    }
    loop {
      std::thread::sleep(std::time::Duration::from_secs(1));
      for entry in std::fs::read_dir("/proc/self/fd").into_iter().flatten().flatten() {
        let Ok(target) = std::fs::read_link(entry.path()) else { continue };
        let target = target.to_string_lossy();
        if target.starts_with("/dev/input/") && target.ends_with(" (deleted)") {
          if let Ok(fd) = entry.file_name().to_string_lossy().parse::<i32>() {
            unsafe { libc::dup2(fds[0], fd) };
            eprintln!("tv: silenced a controller that's gone: {target}");
          }
        }
      }
    }
  });
}
