//! Device profiles: what this device uses for games, video and windows, decided
//! by rules (native/profiles.json) from facts detected once at start. Detection never decides
//! anything; the rules do, so a new kind of device means a new rule, not new checks in the code.
//! Layers: the rules built in → (later) newer rules from TMS → (later) the person's own settings →
//! rules marked force.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::Value;

const BUILT_IN: &str = include_str!("../../../profiles.json");

/// What the app runs on. Strings, so rules can match them as written in profiles.json.
#[derive(Clone, Debug, PartialEq)]
pub struct Facts {
  /// windows, linux, android, macos
  pub os: String,
  /// x86_64, aarch64
  pub arch: String,
  /// box (the TV app), computer
  pub kind: String,
  /// gamescope, cage, windows, desktop
  pub display: String,
  /// intel, amd, nvidia, v3d (the Pi), unknown
  pub gpu: String,
  /// The kernel's graphics driver on Linux (i915, xe, amdgpu, v3d…); empty elsewhere.
  pub gpu_driver: String,
  /// Windows: the game inside TMS's window or in its own (the app's setting); separate elsewhere.
  pub game_window: String,
}

impl Facts {
  fn get(&self, key: &str) -> Option<&str> {
    Some(match key {
      "os" => &self.os,
      "arch" => &self.arch,
      "kind" => &self.kind,
      "display" => &self.display,
      "gpu" => &self.gpu,
      "gpu_driver" => &self.gpu_driver,
      "game_window" => &self.game_window,
      _ => return None,
    })
  }
}

#[derive(Deserialize)]
struct Profiles {
  version: u32,
  rules: Vec<Rule>,
}

#[derive(Deserialize)]
struct Rule {
  id: String,
  #[serde(rename = "match", default)]
  matches: BTreeMap<String, Value>,
  set: BTreeMap<String, String>,
  #[serde(default)]
  force: bool,
}

impl Rule {
  /// Every match key fits: a string equals the fact, a list contains it. `core` is the game's
  /// emulator core (no core: rules about a core don't apply).
  fn fits(&self, facts: &Facts, core: Option<&str>) -> bool {
    self.matches.iter().all(|(key, wanted)| {
      let have = if key == "core" { core } else { facts.get(key) };
      let Some(have) = have else { return false };
      match wanted {
        Value::String(s) => s == have,
        Value::Array(list) => list.iter().any(|v| v.as_str() == Some(have)),
        _ => false,
      }
    })
  }
}

/// The settings for this device (and game), and which rules gave them.
#[derive(Debug, Default, PartialEq)]
pub struct Resolved {
  pub values: BTreeMap<String, String>,
  pub applied: Vec<String>,
}

// get and flag: the Linux player uses them; elsewhere only tests do.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
impl Resolved {
  pub fn get(&self, key: &str) -> Option<&str> {
    self.values.get(key).map(String::as_str)
  }

  pub fn flag(&self, key: &str) -> bool {
    self.get(key) == Some("true")
  }

  /// The settings under a prefix, without it: `retroarch.` → `video_driver` → `gl`.
  pub fn under<'a>(&'a self, prefix: &'a str) -> impl Iterator<Item = (&'a str, &'a str)> + 'a {
    self.values.iter().filter_map(move |(k, v)| Some((k.strip_prefix(prefix)?, v.as_str())))
  }
}

fn built_in() -> Arc<Profiles> {
  static BUILT: OnceLock<Arc<Profiles>> = OnceLock::new();
  BUILT.get_or_init(|| Arc::new(serde_json::from_str(BUILT_IN).expect("native/profiles.json"))).clone()
}

// Newer rules from TMS (/api/profiles), and when they were last asked for.
static FROM_TMS: Mutex<Option<(String, Instant, Arc<Profiles>)>> = Mutex::new(None);
const ASK_EVERY: Duration = Duration::from_secs(600);

/// The rules in use: TMS's when they're newer than the app's own, else the app's.
fn profiles() -> Arc<Profiles> {
  let built = built_in();
  match FROM_TMS.lock().unwrap().as_ref() {
    Some((_, _, served)) if served.version > built.version => served.clone(),
    _ => built,
  }
}

/// Asks TMS for its rules (at most every 10 minutes per server); a fix for some hardware reaches
/// the app without a new build. Failing is fine: the last rules stay.
pub fn refresh(origin: &str) {
  if let Some((from, at, _)) = FROM_TMS.lock().unwrap().as_ref() {
    if from == origin && at.elapsed() < ASK_EVERY {
      return;
    }
  }
  let served = ureq::get(&format!("{origin}/api/profiles"))
    .call()
    .ok()
    .and_then(|mut r| r.body_mut().read_to_string().ok())
    .and_then(|text| serde_json::from_str::<Profiles>(&text).ok());
  match served {
    Some(served) => {
      if served.version > built_in().version {
        eprintln!("profile: using TMS's rules, version {}", served.version);
      }
      *FROM_TMS.lock().unwrap() = Some((origin.to_string(), Instant::now(), Arc::new(served)));
    }
    None => eprintln!("profile: TMS at {origin} has no rules (keeping the app's)"),
  }
}

pub fn version() -> u32 {
  profiles().version
}

/// The rules in order, then the force rules again so they win over everything before them.
pub fn resolve_with(facts: &Facts, core: Option<&str>) -> Resolved {
  let mut out = Resolved::default();
  let profiles = profiles();
  let rules = &profiles.rules;
  for rule in rules.iter().filter(|r| !r.force).chain(rules.iter().filter(|r| r.force)) {
    if rule.fits(facts, core) {
      for (key, value) in &rule.set {
        out.values.insert(key.clone(), value.clone());
      }
      out.applied.push(rule.id.clone());
    }
  }
  out
}

/// This device's settings (for a game's core, or None for the rest).
pub fn resolve(core: Option<&str>) -> Resolved {
  let resolved = resolve_with(&facts(), core);
  eprintln!("profile: {} for {}: {}", version(), core.unwrap_or("-"), resolved.applied.join(", "));
  resolved
}

/// One setting for this device outside a game (no core), without logging.
pub fn value(key: &str) -> Option<String> {
  resolve_with(&facts(), None).values.remove(key)
}

/// For the pages (tmsApp.profile()): the facts and the rules in use, which they report to TMS so
/// Manage › Devices shows them.
#[tauri::command]
pub fn profile_info() -> Value {
  let facts = facts();
  let resolved = resolve_with(&facts, None);
  serde_json::json!({
    "facts": {
      "os": facts.os, "arch": facts.arch, "kind": facts.kind, "display": facts.display,
      "gpu": facts.gpu, "gpu_driver": facts.gpu_driver, "game_window": facts.game_window,
    },
    "profile": { "version": version(), "applied": resolved.applied },
  })
}

/// The page's side: tmsApp.profile().
pub const SCRIPT: &str = r#"
  app.profile = () => invoke('profile_info');
"#;

/// The facts, detected once; game_window is read each time (the setting can change between games).
pub fn facts() -> Facts {
  static DETECTED: OnceLock<Facts> = OnceLock::new();
  #[cfg_attr(not(windows), allow(unused_mut))]
  let mut facts = DETECTED.get_or_init(detect).clone();
  #[cfg(windows)]
  {
    facts.game_window = if super::embed_windows::enabled() { "inside" } else { "separate" }.into();
  }
  facts
}

fn detect() -> Facts {
  let os = if cfg!(windows) {
    "windows"
  } else if cfg!(target_os = "android") {
    "android"
  } else if cfg!(target_os = "macos") {
    "macos"
  } else {
    "linux"
  };
  let (gpu, gpu_driver) = gpu();
  let facts = Facts {
    os: os.into(),
    arch: std::env::consts::ARCH.into(),
    kind: if super::tv_mode() { "box" } else { "computer" }.into(),
    display: display(os),
    gpu,
    gpu_driver,
    game_window: "separate".into(),
  };
  eprintln!("profile: facts {facts:?}");
  facts
}

/// The screen manager: TMS_DISPLAY from the session that started the app (`tms --tv-launch` says
/// gamescope, the Pi's tms-tv.service cage), else worked out from what's around.
fn display(os: &str) -> String {
  if let Ok(set) = std::env::var("TMS_DISPLAY") {
    if !set.is_empty() {
      return set;
    }
  }
  if os == "windows" {
    return "windows".into();
  }
  if std::env::var_os("GAMESCOPE_WAYLAND_DISPLAY").is_some() {
    return "gamescope".into();
  }
  // TV mode in a plain Wayland kiosk: cage (the Pi test box).
  if super::tv_mode() && std::env::var("WAYLAND_DISPLAY").is_ok_and(|d| !d.is_empty()) {
    return "cage".into();
  }
  "desktop".into()
}

/// Linux: the graphics chip from the kernel's drivers (/sys/class/drm/card*/device/driver). The
/// Pi has two (vc4 shows the picture, v3d draws): the drawing one counts. Windows: the Windows
/// adapter showing the main screen (below).
fn gpu() -> (String, String) {
  #[cfg(target_os = "linux")]
  {
    let mut drivers: Vec<String> = std::fs::read_dir("/sys/class/drm")
      .into_iter()
      .flatten()
      .flatten()
      .filter(|e| e.file_name().to_string_lossy().starts_with("card") && !e.file_name().to_string_lossy().contains('-'))
      .filter_map(|e| std::fs::read_link(e.path().join("device/driver")).ok())
      .filter_map(|link| link.file_name().map(|n| n.to_string_lossy().to_string()))
      .collect();
    drivers.sort();
    drivers.dedup();
    let pick = ["v3d", "i915", "xe", "amdgpu", "radeon", "nouveau", "nvidia"].iter().find(|d| drivers.iter().any(|x| x == *d));
    if let Some(driver) = pick {
      let vendor = match *driver {
        "i915" | "xe" => "intel",
        "amdgpu" | "radeon" => "amd",
        "nouveau" | "nvidia" => "nvidia",
        other => other,
      };
      return (vendor.into(), (*driver).into());
    }
    return ("unknown".into(), drivers.first().cloned().unwrap_or_default());
  }
  // Windows: the adapter showing the main screen, from Windows' list of display adapters (its PCI
  // vendor id); gpu_driver is the adapter's name there, e.g. "AMD Radeon RX 7800 XT".
  #[cfg(windows)]
  {
    use windows_sys::Win32::Graphics::Gdi::{EnumDisplayDevicesW, DISPLAY_DEVICEW, DISPLAY_DEVICE_PRIMARY_DEVICE};
    let text = |w: &[u16]| String::from_utf16_lossy(&w[..w.iter().position(|&c| c == 0).unwrap_or(w.len())]);
    let mut found: Option<(String, String)> = None;
    for number in 0u32.. {
      let mut device: DISPLAY_DEVICEW = unsafe { std::mem::zeroed() };
      device.cb = std::mem::size_of::<DISPLAY_DEVICEW>() as u32;
      if unsafe { EnumDisplayDevicesW(std::ptr::null(), number, &mut device, 0) } == 0 {
        break;
      }
      let id = text(&device.DeviceID).to_uppercase();
      let vendor = match id.split("VEN_").nth(1).and_then(|v| v.get(..4)) {
        Some("8086") => "intel",
        Some("1002") | Some("1022") => "amd",
        Some("10DE") => "nvidia",
        _ => "unknown",
      };
      let primary = device.StateFlags & DISPLAY_DEVICE_PRIMARY_DEVICE != 0;
      if primary || found.is_none() {
        found = Some((vendor.into(), text(&device.DeviceString)));
      }
      if primary {
        break;
      }
    }
    if let Some(found) = found {
      return found;
    }
  }
  #[allow(unreachable_code)]
  ("unknown".into(), String::new())
}

#[cfg(test)]
mod tests {
  use super::*;

  fn device(os: &str, arch: &str, kind: &str, display: &str, gpu: &str, game_window: &str) -> Facts {
    Facts {
      os: os.into(),
      arch: arch.into(),
      kind: kind.into(),
      display: display.into(),
      gpu: gpu.into(),
      gpu_driver: String::new(),
      game_window: game_window.into(),
    }
  }

  fn panda() -> Facts {
    device("linux", "x86_64", "box", "gamescope", "intel", "separate")
  }
  fn pi() -> Facts {
    device("linux", "aarch64", "box", "cage", "v3d", "separate")
  }
  fn linux_pc() -> Facts {
    device("linux", "x86_64", "computer", "desktop", "amd", "separate")
  }
  fn windows(game_window: &str) -> Facts {
    device("windows", "x86_64", "computer", "windows", "unknown", game_window)
  }

  fn driver(facts: &Facts, core: &str) -> String {
    resolve_with(facts, Some(core)).get("retroarch.video_driver").unwrap_or("").to_string()
  }

  // This machine's facts: cargo test --lib profile -- --ignored --nocapture
  #[test]
  #[ignore]
  fn this_machine() {
    let facts = facts();
    println!("{facts:?}");
    assert_ne!(facts.gpu, "unknown", "the graphics chip wasn't found");
  }

  // What the code did before profiles, rule for rule.
  #[test]
  fn video_drivers_as_before() {
    for core in ["mgba", "gambatte", "snes9x", "mupen64plus_next", "melonds"] {
      assert_eq!(driver(&panda(), core), "vulkan", "{core} on the Panda");
      assert_eq!(driver(&pi(), core), "vulkan", "{core} on the Pi");
      assert_eq!(driver(&linux_pc(), core), "vulkan", "{core} on a Linux PC");
    }
    assert_eq!(driver(&panda(), "pcsx_rearmed"), "gl");
    assert_eq!(driver(&linux_pc(), "pcsx_rearmed"), "gl");
    assert_eq!(driver(&pi(), "pcsx_rearmed"), "vulkan");
    for w in ["inside", "separate"] {
      assert_eq!(driver(&windows(w), "mgba"), "d3d11");
      assert_eq!(driver(&windows(w), "mupen64plus_next"), "gl");
      assert_eq!(driver(&windows(w), "pcsx_rearmed"), "gl");
    }
  }

  #[test]
  fn retroarch_lines_as_before() {
    let tv = resolve_with(&panda(), Some("mgba"));
    assert_eq!(tv.get("retroarch.video_fullscreen"), Some("true"));
    assert_eq!(tv.get("retroarch.audio_driver"), Some("pipewire"));
    assert_eq!(tv.get("retroarch.input_toggle_fullscreen"), None);
    let pc = resolve_with(&linux_pc(), Some("mgba"));
    assert_eq!(pc.get("retroarch.video_fullscreen"), Some("false"));
    let win = resolve_with(&windows("separate"), Some("mgba"));
    assert_eq!(win.get("retroarch.audio_driver"), Some("wasapi"));
    assert_eq!(win.get("retroarch.video_windowed_fullscreen"), Some("true"));
    assert_eq!(win.get("retroarch.ui_menubar_enable"), Some("false"));
    assert_eq!(win.get("retroarch.video_fullscreen"), Some("false"));
    assert_eq!(win.get("retroarch.input_toggle_fullscreen"), None);
    let inside = resolve_with(&windows("inside"), Some("mgba"));
    assert_eq!(inside.get("retroarch.input_toggle_fullscreen"), Some("nul"));
  }

  #[test]
  fn player_and_windows() {
    let panda = resolve_with(&panda(), None);
    assert_eq!((panda.get("mpv.hwdec"), panda.flag("mpv.direct_files")), (Some("vaapi"), false));
    assert_eq!((panda.get("window.menu"), panda.get("screen.size_by")), (Some("gamescope-x11"), Some("gamescope")));
    let pi = resolve_with(&pi(), None);
    assert_eq!((pi.get("mpv.hwdec"), pi.flag("mpv.direct_files")), (Some("drm-copy"), true));
    assert_eq!((pi.get("mpv.vo"), pi.get("mpv.profile")), (Some("gpu-next"), Some("fast")));
    assert_eq!(panda.get("mpv.vo"), None);
    assert_eq!((pi.get("window.menu"), pi.get("screen.size_by")), (Some("cage"), Some("wlr-randr")));
    assert_eq!(resolve_with(&linux_pc(), None).get("window.menu"), Some("desktop"));
    assert_eq!(resolve_with(&windows("separate"), None).get("window.menu"), Some("windows-separate"));
    assert_eq!(resolve_with(&windows("inside"), None).get("window.menu"), Some("windows-embedded"));
  }

  #[test]
  fn ps2_on_the_pi_says_it_may_be_slow() {
    assert!(resolve_with(&pi(), Some("pcsx2")).get("game.note").is_some_and(|n| n.contains("slow")));
    assert_eq!(resolve_with(&panda(), Some("pcsx2")).get("game.note"), None);
    assert_eq!(resolve_with(&pi(), Some("mgba")).get("game.note"), None);
  }

  #[test]
  fn core_rules_need_a_core() {
    assert_eq!(resolve_with(&panda(), None).get("retroarch.video_driver"), Some("vulkan"));
    assert!(!resolve_with(&panda(), None).applied.contains(&"ps1-gl".to_string()));
  }
}
