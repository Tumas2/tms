//! The picture size the TV box sends to the TV. The pages are drawn at 1080p and gamescope scales
//! them to the size sent; 4K can be too much for a small box's GPU (games at half speed), so 1080p is the default and bigger sizes are a choice on the "This box" page. The
//! sizes offered are the 16:9 ones from 720p up that the connected TV says it accepts.
//! `tms --tv-launch` starts gamescope around the app.

use std::path::PathBuf;

use serde_json::{json, Value};

const DRM: &str = "/sys/class/drm";
const DEFAULT: (u32, u32) = (1920, 1080);
// The pages are never drawn bigger than this.
const PAGE: (u32, u32) = (1920, 1080);

struct Screen {
  connector: String,
  name: Option<String>,
  internal: bool,
  sizes: Vec<(u32, u32)>,
}

fn config() -> PathBuf {
  let base = std::env::var_os("XDG_CONFIG_HOME")
    .map(PathBuf::from)
    .unwrap_or_else(|| PathBuf::from(std::env::var_os("HOME").unwrap_or_default()).join(".config"));
  base.join("tms-box").join("screen.json")
}

fn edid_name(edid: &[u8]) -> Option<String> {
  // The monitor name is one of the four 18-byte descriptors (tag 0xFC).
  if edid.len() < 128 {
    return None;
  }
  (54..126).step_by(18).find_map(|start| {
    let block = &edid[start..start + 18];
    (block[0..3] == [0, 0, 0] && block[3] == 0xFC).then(|| {
      let text = String::from_utf8_lossy(&block[5..18]);
      text.split('\n').next().unwrap_or_default().trim().to_string()
    })
  })
  .filter(|n| !n.is_empty())
}

/// The external screen (HDMI, DisplayPort) if one is plugged in, otherwise the built-in one.
fn connected_screen() -> Option<Screen> {
  let mut found = Vec::new();
  let mut entries: Vec<_> = std::fs::read_dir(DRM).into_iter().flatten().flatten().map(|e| e.path()).collect();
  entries.sort();
  for path in entries {
    let entry = path.file_name().unwrap_or_default().to_string_lossy().to_string();
    let Some((_, connector)) = entry.split_once('-') else { continue };
    if std::fs::read_to_string(path.join("status")).map(|s| s.trim() != "connected").unwrap_or(true) {
      continue;
    }
    let internal = ["eDP", "LVDS", "DSI"].iter().any(|p| connector.starts_with(p));
    let mut sizes: Vec<(u32, u32)> = std::fs::read_to_string(path.join("modes"))
      .unwrap_or_default()
      .split_whitespace()
      .filter_map(|line| line.split_once('x').and_then(|(w, h)| Some((w.parse().ok()?, h.trim_end_matches(|c: char| !c.is_ascii_digit()).parse().ok()?))))
      .collect();
    sizes.sort();
    sizes.dedup();
    let name = std::fs::read(path.join("edid")).ok().and_then(|e| edid_name(&e));
    found.push(Screen { connector: connector.to_string(), name, internal, sizes });
  }
  found.sort_by_key(|s| s.internal);
  found.into_iter().next()
}

/// 16:9 sizes from 720p up, smallest first.
fn choices(screen: &Screen) -> Vec<(u32, u32)> {
  screen.sizes.iter().copied().filter(|(w, h)| w * 9 == h * 16 && *h >= 720).collect()
}

fn default_size(options: &[(u32, u32)]) -> Option<(u32, u32)> {
  if options.contains(&DEFAULT) {
    return Some(DEFAULT);
  }
  options.iter().copied().filter(|s| s.1 <= DEFAULT.1).last().or_else(|| options.first().copied())
}

fn saved() -> Option<(u32, u32)> {
  let data: Value = serde_json::from_str(&std::fs::read_to_string(config()).ok()?).ok()?;
  let (w, h) = data["size"].as_str()?.split_once('x')?;
  Some((w.parse().ok()?, h.parse().ok()?))
}

fn label((_, h): (u32, u32)) -> String {
  if h == 2160 { "4K".into() } else { format!("{h}p") }
}

/// What to start gamescope with: the output size (None: the screen's own), the page size, the screen.
fn pick() -> (Option<(u32, u32)>, (u32, u32), Option<Screen>) {
  let Some(screen) = connected_screen() else { return (None, PAGE, None) };
  if screen.internal {
    return (None, PAGE, Some(screen));
  }
  let options = choices(&screen);
  let size = saved().filter(|s| options.contains(s)).or_else(|| default_size(&options));
  let Some(size) = size else { return (None, PAGE, Some(screen)) };
  let page = if size.1 < PAGE.1 { size } else { PAGE };
  (Some(size), page, Some(screen))
}

// The size last set through wlr-randr (apply_with_wlr_randr), for the "This box" page.
static APPLIED: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// wlr-randr's list of outputs and their modes.
fn wlr_randr() -> String {
  std::process::Command::new("wlr-randr").output().map(|o| String::from_utf8_lossy(&o.stdout).to_string()).unwrap_or_default()
}

/// The size an output shows now ("1920x1080"), from wlr-randr's list: the mode marked current, in its block.
fn current_mode(listed: &str, connector: &str) -> Option<String> {
  let mut inside = false;
  for line in listed.lines() {
    if !line.starts_with(' ') {
      inside = line.split_whitespace().next() == Some(connector);
      continue;
    }
    if inside && line.contains("current") {
      return line.trim().split(" px").next().map(str::to_string);
    }
  }
  None
}

/// Sets the chosen size (or the default for this screen) through wlr-randr. True when it was set.
fn set_with_wlr_randr(listed: &str) -> bool {
  let (Some((w, h)), _, Some(screen)) = pick() else { return false };
  // The refresh rate nearest 60 Hz the screen has at that size (wlr-randr alone takes the highest:
  // 720p came up at 144 Hz; some screens have no 720p at 60 Hz at all).
  let size = format!("{w}x{h} px, ");
  let rate = listed
    .lines()
    .filter_map(|l| l.trim().strip_prefix(&size)?.split(' ').next()?.parse::<f64>().ok())
    .min_by(|a, b| (a - 60.0).abs().total_cmp(&(b - 60.0).abs()));
  let mode = match rate {
    Some(r) => format!("{w}x{h}@{r:.6}Hz"),
    None => format!("{w}x{h}"),
  };
  let done = std::process::Command::new("wlr-randr")
    .args(["--output", &screen.connector, "--mode", &mode])
    .status()
    .is_ok_and(|s| s.success());
  eprintln!("screen: {} {mode}: {}", screen.connector, if done { "set" } else { "not set (wlr-randr)" });
  if done {
    *APPLIED.lock().unwrap() = Some(format!("{w}x{h}"));
  }
  done
}

/// Where the profile says wlr-randr (cage on the Pi): the TV's picture size is set through
/// wlr-randr (cage takes it from Wayland's output management) instead of gamescope's -W/-H. Set at start, and
/// again after the screen changes: plugging a screen in, another screen, or a TV switching its inputs makes cage
/// go back to the screen's own preferred size (a TV can go to 4K after switching HDMI inputs, or a monitor come
/// back zoomed in, while the page says 1080p). The graphics driver announces each
/// change (a udev "change" event on drm, from HDMI's hot-plug wire); 3 seconds after the last one, when the screen
/// has settled, the size is checked and set only if it's wrong (setting the size a screen already has can blank
/// it for a moment). A TV that sends no event doesn't change the size either, so nothing else is needed (no
/// checking every 3 seconds).
pub fn apply_with_wlr_randr() {
  if super::profile::value("screen.size_by").as_deref() != Some("wlr-randr") {
    return;
  }
  set_with_wlr_randr(&wlr_randr());
  std::thread::spawn(|| {
    use std::io::BufRead;
    let child = std::process::Command::new("udevadm")
      .args(["monitor", "--kernel", "--subsystem-match=drm"])
      .stdout(std::process::Stdio::piped())
      .stderr(std::process::Stdio::null())
      .spawn();
    let Ok(mut child) = child else {
      eprintln!("screen: udevadm monitor didn't start; the size is only set at start");
      return;
    };
    let lines = std::io::BufReader::new(child.stdout.take().unwrap()).lines();
    let (send, receive) = std::sync::mpsc::channel::<()>();
    std::thread::spawn(move || {
      for line in lines.map_while(Result::ok) {
        if line.contains(" change ") && send.send(()).is_err() {
          break;
        }
      }
    });
    // Each event starts the 3 seconds again; the check runs once things are quiet.
    while receive.recv().is_ok() {
      while receive.recv_timeout(std::time::Duration::from_secs(3)).is_ok() {}
      check_size();
    }
  });
}

/// After a screen change: sets the chosen size (or this screen's default) if the screen isn't at it.
fn check_size() {
  let (Some((w, h)), _, Some(screen)) = pick() else { return };
  let wanted = format!("{w}x{h}");
  let listed = wlr_randr();
  match current_mode(&listed, &screen.connector) {
    Some(now) if now == wanted => {}
    now => {
      eprintln!("screen: {} changed, at {}, wanted {wanted}", screen.connector, now.as_deref().unwrap_or("?"));
      set_with_wlr_randr(&listed);
    }
  }
}

/// For the "This box" page (tmsApp.box.screen.state()).
pub fn state() -> Value {
  let current = std::env::var("TMS_SCREEN_SIZE").ok().or_else(|| APPLIED.lock().unwrap().clone());
  let Some(screen) = connected_screen() else {
    return json!({ "screen": null, "options": [], "current": current, "default": null, "internal": false });
  };
  let options = if screen.internal { Vec::new() } else { choices(&screen) };
  let default = default_size(&options);
  json!({
    "screen": screen.name.clone().unwrap_or(screen.connector.clone()),
    "internal": screen.internal,
    "options": options.iter().map(|&(w, h)| json!({ "size": format!("{w}x{h}"), "label": label((w, h)) })).collect::<Vec<_>>(),
    "current": current,
    "default": default.map(|(w, h)| format!("{w}x{h}")),
  })
}

/// Saves the size; the TV app then restarts with it (the service starts it again).
pub fn choose(size: &str) -> Result<(), String> {
  let screen = connected_screen().ok_or("No screen connected")?;
  let wanted = size.split_once('x').and_then(|(w, h)| Some((w.parse::<u32>().ok()?, h.parse::<u32>().ok()?))).ok_or("Not a size")?;
  if !choices(&screen).contains(&wanted) {
    return Err("The TV doesn't take that size".into());
  }
  let path = config();
  std::fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
  let mut data: Value = std::fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({}));
  data["size"] = json!(size);
  let tmp = path.with_extension("tmp");
  std::fs::write(&tmp, data.to_string()).map_err(|e| e.to_string())?;
  std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

/// `tms --tv-launch`: gamescope full screen with this app in TV mode, at the chosen picture size.
pub fn launch() -> ! {
  use std::os::unix::process::CommandExt;
  let (size, page, screen) = pick();
  let me = std::env::current_exe().expect("own path");
  let mut command = std::process::Command::new("gamescope");
  command.arg("-f");
  if let Some((w, h)) = size {
    command.args(["-W", &w.to_string(), "-H", &h.to_string()]);
    command.env("TMS_SCREEN_SIZE", format!("{w}x{h}"));
  }
  command.args(["-w", &page.0.to_string(), "-h", &page.1.to_string()]);
  let mut preferred: Vec<String> = screen.map(|s| vec![s.connector]).unwrap_or_default();
  for fallback in ["HDMI-A-1", "eDP-1"] {
    if !preferred.iter().any(|p| p == fallback) {
      preferred.push(fallback.into());
    }
  }
  command.args(["--prefer-output", &preferred.join(",")]);
  // The app's profile: it runs in gamescope.
  command.env("TMS_DISPLAY", "gamescope");
  command.arg("--").arg(&me).arg("--tv");
  // Anything after --tv-launch goes to the app (e.g. --server).
  let rest: Vec<String> = std::env::args().skip_while(|a| a != "--tv-launch").skip(1).collect();
  command.args(rest);
  eprintln!("tv-launch: {command:?}");
  let error = command.exec();
  panic!("gamescope didn't start: {error}");
}

#[cfg(test)]
mod tests {
  use super::current_mode;

  #[test]
  fn reads_the_current_mode_of_one_output() {
    let listed = "HDMI-A-1 \"Samsung TV\"\n  Enabled: yes\n  Modes:\n    3840x2160 px, 30.000000 Hz (preferred, current)\n    1920x1080 px, 60.000000 Hz\nHDMI-A-2 \"Other\"\n  Modes:\n    1280x720 px, 60.000000 Hz (current)\n";
    assert_eq!(current_mode(listed, "HDMI-A-1").as_deref(), Some("3840x2160"));
    assert_eq!(current_mode(listed, "HDMI-A-2").as_deref(), Some("1280x720"));
    assert_eq!(current_mode(listed, "DP-1"), None);
  }
}
