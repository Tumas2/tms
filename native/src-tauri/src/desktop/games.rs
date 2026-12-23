//! Games on the desktop app and the TV box: the play page hands a game
//! to RetroArch, run as its own program with the pinned emulators TMS serves (/api/emulators), with
//! the same calls and events as Android's GameHost (games.rs). RetroArch is driven by its network commands (UDP on
//! localhost): pause, screenshot, save and load a state, quit.
//!
//! Windows parts (.dll cores, window focus) are behind cfg(windows). RetroArch itself is pinned too
//! (Windows and Linux): every app runs the same version, so save states move between the phone,
//! computers and the TV box.

use std::fs;
use std::io::{Read, Write};
use std::net::UdpSocket;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use base64::Engine;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

const COMMAND_PORT: u16 = 55355;
const STATUS_EVERY: Duration = Duration::from_millis(250);
const SAVE_CHECK_EVERY: Duration = Duration::from_secs(5);

// RetroArch's settings: the box's, shared by every desktop.
const RETROARCH_CFG: &str = include_str!("../../../../box/retroarch.cfg");
const CORE_OPTIONS: &str = include_str!("../../../../box/retroarch-core-options.cfg");

#[cfg(windows)]
const PLATFORM: &str = "windows-x86_64";
#[cfg(all(not(windows), not(target_arch = "aarch64")))]
const PLATFORM: &str = "linux-x86_64";
// Linux on ARM (the Pi): libretro's builds, and our own where it has none.
#[cfg(all(not(windows), target_arch = "aarch64"))]
const PLATFORM: &str = "linux-aarch64";
// RetroArch: libretro's stable release, from TMS's list (frontends.retroarch) and served by TMS;
// these for a TMS without it. Downloaded the first time. Windows unpacks it with its own tar.exe,
// which reads .7z; Linux with sevenz-rust2, then the AppImage inside is
// unpacked too (so FUSE isn't needed), as Eden is on the box.
#[cfg(any(windows, target_os = "linux"))]
const RETROARCH_VERSION: &str = "1.22.2";
#[cfg(windows)]
const RETROARCH_URL: &str = "https://buildbot.libretro.com/stable/1.22.2/windows/x86_64/RetroArch.7z";
#[cfg(windows)]
const RETROARCH_SHA256: &str = "b2139b1d0f9d4526dc6b5ce23cbb3efdc766096fa6f2c3df016818b486ac6372";
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
const RETROARCH_URL: &str = "https://buildbot.libretro.com/stable/1.22.2/linux/x86_64/RetroArch.7z";
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
const RETROARCH_SHA256: &str = "7d62da9a21397d6e1b9490785cedbeafd262781b50115076736fbe8a77ef30e9";
// Linux ARM: only from TMS's list (our own build; libretro has no stable one).
#[cfg(all(target_os = "linux", not(target_arch = "x86_64")))]
const RETROARCH_URL: &str = "";
#[cfg(all(target_os = "linux", not(target_arch = "x86_64")))]
const RETROARCH_SHA256: &str = "";
// Inside the Linux download: the AppImage, and RetroArch's own files next to it (core info, which
// GET_STATUS needs; controller layouts; menu assets).
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
const RETROARCH_LINUX_DIR: &str = "RetroArch-Linux-x86_64";
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
const RETROARCH_LINUX_FILES: &str = "RetroArch-Linux-x86_64.AppImage.home/.config/retroarch";
// Our ARM build: the program and, in files/, the core info and controller layouts from the x86 download.
#[cfg(all(target_os = "linux", not(target_arch = "x86_64")))]
const RETROARCH_LINUX_DIR: &str = "RetroArch-Linux-aarch64";
#[cfg(all(target_os = "linux", not(target_arch = "x86_64")))]
const RETROARCH_LINUX_FILES: &str = "files";

// EmulatorJS's console names (the page's `core`) the desktop plays until TMS's emulators list is
// known (it then decides, can_play); the cores always come from the list.
const CONSOLES: &[&str] = &["gb", "gba", "nds", "nes", "snes", "n64", "segaMS", "segaMD", "segaGG", "psx", "ps2"];
// Disc games start from these (a .cue needs its .bin files next to it).
const DISC_START: &[&str] = &[".m3u", ".cue", ".chd", ".pbp", ".iso"];
const ROM_EXTENSIONS: &[&str] =
  &[".gb", ".gbc", ".gba", ".nds", ".nes", ".sfc", ".smc", ".z64", ".n64", ".v64", ".sms", ".md", ".gen", ".smd", ".gg", ".bin"];

/// The emulators list of a server (GET /api/emulators), and where it came from.
#[derive(Clone)]
struct Emulators {
  origin: String,
  manifest: Value,
}

struct Running {
  session: u64,
  child: Child,
  game_dir: PathBuf,
  emulator: String,
  // Switch games run in Eden instead of RetroArch (desktop/switch.rs).
  switch: Option<SwitchRun>,
  // The page uploads this session's saves to TMS (false away from home: they're kept here, pending).
  uploads: bool,
}

/// A Switch game: paused by stopping Eden (SIGSTOP), so the menu has no picture; its save (a folder
/// in Eden's nand) goes to TMS as a zip when it pauses and when it closes. (Linux only; elsewhere unused.)
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
struct SwitchRun {
  log: PathBuf,
  sent: Option<String>,
  stopped: bool,
}

pub struct Games {
  app: AppHandle,
  root: PathBuf,
  sessions: AtomicU64,
  running: Mutex<Option<Running>>,
  emulators: Mutex<Option<Emulators>>,
  // Games kept here for playing away from home (index.json): one change at a time.
  index: Mutex<()>,
  // Downloads waiting, one at a time; the worker runs while there are any.
  queue: Mutex<Vec<Value>>,
  working: Mutex<bool>,
  last_change: Mutex<Option<Instant>>,
  // The TMS window is in front of the game (the menu shows).
  tms_on_top: Mutex<bool>,
  // When the menu closed last: the press that closed it doesn't open it again.
  menu_closed: Mutex<Option<Instant>>,
  // Windows: RetroArch's window inside TMS's (embed_windows.rs): (RetroArch's, TMS's)
  #[cfg(windows)]
  embedded: Mutex<Option<(isize, isize)>>,
  // Windows: the game's window.menu (windows-embedded or windows-separate), from the profile when
  // the game started, so changing the setting counts from the next game
  #[cfg(windows)]
  window_menu: Mutex<Option<String>>,
}

pub fn setup(app: &AppHandle) -> Result<(), String> {
  let root = app.path().app_data_dir().map_err(|e| e.to_string())?.join("games");
  fs::create_dir_all(&root).map_err(|e| e.to_string())?;
  app.manage(Arc::new(Games {
    app: app.clone(),
    root,
    sessions: AtomicU64::new(0),
    running: Mutex::new(None),
    emulators: Mutex::new(None),
    index: Mutex::new(()),
    queue: Mutex::new(Vec::new()),
    working: Mutex::new(false),
    last_change: Mutex::new(None),
    tms_on_top: Mutex::new(false),
    menu_closed: Mutex::new(None),
    #[cfg(windows)]
    embedded: Mutex::new(None),
    #[cfg(windows)]
    window_menu: Mutex::new(None),
  }));
  Ok(())
}

/// The page's call, answered like GamesPlugin.kt (games.rs reads the same keys). Blocking: games.rs
/// calls it off the async threads.
pub fn call(app: &AppHandle, method: &str, args: Value) -> Result<Value, String> {
  let games = app.try_state::<Arc<Games>>().ok_or("Games aren't available")?.inner().clone();
  match method {
    "canPlay" => Ok(json!({ "value": games.can_play(args["core"].as_str().unwrap_or_default()) })),
    "play" => games.play(&args["options"]).map(|session| json!({ "session": session })),
    "stop" => games.stop().map(|_| json!({})),
    "menu" => games.menu(args["open"].as_bool().unwrap_or(false)).map(|_| json!({})),
    "command" => games.command(args["name"].as_str().unwrap_or_default()).map(|_| json!({})),
    "emulatorId" => games.emulator_id(args["core"].as_str().unwrap_or_default()).map(|id| json!({ "value": id })),
    "stateSave" => games.state_save(&args["options"]),
    "stateLoad" => games.state_load(&args["options"]).map(|_| json!({})),
    "download" => games.download(&args["options"]).map(|_| json!({})),
    "list" => Ok(json!({ "games": games.list() })),
    "remove" => games.remove(args["fileId"].as_str().unwrap_or_default()).map(|_| json!({})),
    "offline" => Ok(json!({ "games": games.offline() })),
    "atHome" => {
      games.at_home(args["server"].as_str().unwrap_or_default());
      Ok(json!({}))
    }
    _ => Err("Not on this device".into()),
  }
}

/// RetroArch's program where it isn't pinned yet (a Mac): the system's. (Windows and Linux:
/// Games::pinned_retroarch.)
#[cfg(not(any(windows, target_os = "linux")))]
fn retroarch() -> Option<PathBuf> {
  let path = std::env::var_os("PATH")?;
  std::env::split_paths(&path).map(|d| d.join("retroarch")).find(|p| p.is_file())
}

/// Windows' own tar.exe (it reads .7z and .rar), not another tar on the PATH (Git's can't).
#[cfg(windows)]
fn tar() -> Command {
  let system = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
  let exe = system.join("System32").join("tar.exe");
  Command::new(if exe.is_file() { exe } else { PathBuf::from("tar") })
}

fn send(command: &str) {
  if let Ok(socket) = UdpSocket::bind("127.0.0.1:0") {
    let _ = socket.send_to(command.as_bytes(), ("127.0.0.1", COMMAND_PORT));
  }
}

/// PS2 on ARM computers and boxes (the Pi): its states don't load here yet (see run()); saving does.
fn cant_load_states(core: &str) -> bool {
  core == "pcsx2" && cfg!(target_arch = "aarch64")
}
const STATES_NOT_HERE: &str = "PS2 states don't load on this device yet (they do on phones). It starts from the game's save";

/// A state from TMS, unpacked (some devices gzip them).
fn fetch_state(url: &str) -> Result<Vec<u8>, String> {
  let mut data = Vec::new();
  ureq::get(url).call().map_err(|e| e.to_string())?.body_mut().as_reader().read_to_end(&mut data).map_err(|e| e.to_string())?;
  if data.starts_with(&[0x1f, 0x8b]) {
    let mut plain = Vec::new();
    flate2::read::GzDecoder::new(&data[..]).read_to_end(&mut plain).map_err(|e| e.to_string())?;
    data = plain;
  }
  Ok(data)
}

/// What a save state is tagged with, so it's offered only where it loads: libretro:<core>:<snapshot>.
/// PS2's states also carry the processor (the x86_64 and arm64 builds of LRPS2 keep the CPU's state
/// differently, so a phone refuses a PC's states): …:x86_64 or …:aarch64, the same
/// on every app (the phone too).
fn emulator_tag(core: &str, snapshot: &str) -> String {
  if core == "pcsx2" {
    format!("libretro:{core}:{snapshot}:{}", std::env::consts::ARCH)
  } else {
    format!("libretro:{core}:{snapshot}")
  }
}

/// PS2: the memory card the emulator plays with, copied to the game's save when it differs. The card
/// it made for a game that had none is formatted, not progress: counted as already sent.
fn take_card(card: &Path, save_file: &Path, sent: Option<String>) -> Option<String> {
  let Ok(data) = fs::read(card) else { return sent };
  if fs::read(save_file).ok().as_deref() == Some(&data[..]) {
    return sent;
  }
  let first = !save_file.is_file();
  let tmp = save_file.with_extension("part");
  if fs::write(&tmp, &data).and_then(|_| fs::rename(&tmp, save_file)).is_err() {
    return sent;
  }
  if first { Some(sha256_hex(&data)) } else { sent }
}

/// A file name from the end of an address: TMS writes "SCPH-70012%2Ebin" for "SCPH-70012.bin".
pub fn percent_decoded(text: &str) -> String {
  let bytes = text.as_bytes();
  let mut out = Vec::with_capacity(bytes.len());
  let mut i = 0;
  while i < bytes.len() {
    let hex = |b: u8| (b as char).to_digit(16);
    if bytes[i] == b'%' && i + 2 < bytes.len() {
      if let (Some(h), Some(l)) = (hex(bytes[i + 1]), hex(bytes[i + 2])) {
        out.push((h * 16 + l) as u8);
        i += 3;
        continue;
      }
    }
    out.push(bytes[i]);
    i += 1;
  }
  String::from_utf8_lossy(&out).into_owned()
}

/// A game's save that's only erased memory (all 0xFF or all 0x00): what RetroArch writes for a game
/// that hasn't saved yet. Never sent, never pending.
fn blank_save(data: &[u8]) -> bool {
  data.iter().all(|&b| b == 0xFF) || data.iter().all(|&b| b == 0)
}

/// "GET_STATUS PAUSED game_boy_advance,…" → Some(true); PLAYING → Some(false); no game yet → None.
fn paused() -> Option<bool> {
  let socket = UdpSocket::bind("127.0.0.1:0").ok()?;
  socket.set_read_timeout(Some(Duration::from_millis(500))).ok()?;
  socket.send_to(b"GET_STATUS", ("127.0.0.1", COMMAND_PORT)).ok()?;
  let mut buf = [0u8; 512];
  let n = socket.recv(&mut buf).ok()?;
  let reply = String::from_utf8_lossy(&buf[..n]);
  if reply.starts_with("GET_STATUS PAUSED") {
    Some(true)
  } else if reply.starts_with("GET_STATUS PLAYING") {
    Some(false)
  } else {
    None
  }
}

fn modified(path: &Path) -> Option<SystemTime> {
  fs::metadata(path).and_then(|m| m.modified()).ok()
}

fn safe(id: &str) -> String {
  let s: String = id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
  if s.is_empty() { "x".into() } else { s }
}

fn origin_of(url: &str) -> Option<String> {
  let rest = url.split_once("://")?;
  let host = rest.1.split('/').next()?;
  Some(format!("{}://{}", rest.0, host))
}

fn sha256_hex(data: &[u8]) -> String {
  Sha256::digest(data).iter().map(|b| format!("{b:02x}")).collect()
}

/// Some cores are built asking for an executable stack, which newer glibc refuses to load ("cannot
/// enable executable stack as shared object requires"); none needs it: the flag is cleared (what
/// `patchelf --clear-execstack` does).
#[cfg(not(windows))]
fn clear_exec_stack(path: &Path) -> std::io::Result<()> {
  let mut data = fs::read(path)?;
  if data.len() < 64 || &data[..4] != b"\x7fELF" || data[4] != 2 {
    return Ok(());
  }
  let u64_at = |d: &[u8], o: usize| u64::from_le_bytes(d[o..o + 8].try_into().unwrap());
  let u16_at = |d: &[u8], o: usize| u16::from_le_bytes(d[o..o + 2].try_into().unwrap()) as usize;
  let (phoff, phentsize, phnum) = (u64_at(&data, 32) as usize, u16_at(&data, 54), u16_at(&data, 56));
  let mut changed = false;
  for i in 0..phnum {
    let at = phoff + i * phentsize;
    if at + 8 > data.len() {
      break;
    }
    let kind = u32::from_le_bytes(data[at..at + 4].try_into().unwrap());
    // PT_GNU_STACK: its flags lose PF_X.
    if kind == 0x6474_e551 && data[at + 4] & 1 != 0 {
      data[at + 4] &= !1;
      changed = true;
    }
  }
  if changed {
    fs::write(path, data)?;
  }
  Ok(())
}

/// A game is running (a kind's files can't move under it: app_settings.rs).
pub fn playing(app: &AppHandle) -> bool {
  app.try_state::<Arc<Games>>().is_some_and(|g| g.running.lock().unwrap().is_some())
}

impl Games {
  /// Where games' files are kept, and the emulators (cores, RetroArch, Eden): the app's games
  /// folder, or a drive chosen for each (storage.rs).
  fn roms(&self) -> PathBuf {
    super::storage::dir("games", &self.root).join("roms")
  }

  fn emulators_dir(&self) -> PathBuf {
    super::storage::dir("emulators", &self.root)
  }

  fn can_play(&self, core: &str) -> bool {
    if core == "switch" {
      #[cfg(target_os = "linux")]
      return crate::desktop::switch::eden(&self.emulators_dir()).is_some();
      #[cfg(not(target_os = "linux"))]
      return false;
    }
    // Windows and Linux get RetroArch with the first game
    #[cfg(any(windows, target_os = "linux"))]
    let ready = true;
    #[cfg(not(any(windows, target_os = "linux")))]
    let ready = retroarch().is_some();
    // TMS's emulators list says which consoles play and whether this platform has the emulator
    // (one list for every app); before it's been fetched, the consoles below.
    let listed = self.emulators.lock().unwrap().as_ref().map(|e| {
      let m = &e.manifest;
      m["consoles"][core].as_str().is_some_and(|c| m["cores"][c]["files"][PLATFORM]["url"].is_string())
    });
    listed.unwrap_or_else(|| CONSOLES.contains(&core)) && ready
  }

  fn emit(&self, session: u64, mut event: Value) {
    event["session"] = json!(session);
    let script = format!("window.dispatchEvent(new CustomEvent('tms-box-game', {{ detail: {event} }}))");
    for webview in self.app.webview_windows().values() {
      let _ = webview.eval(&script);
    }
  }

  /// The emulators list of the server the game comes from, fetched once per server.
  fn emulators(&self, origin: &str) -> Result<Emulators, String> {
    if let Some(known) = self.emulators.lock().unwrap().as_ref().filter(|e| e.origin == origin) {
      return Ok(known.clone());
    }
    // Kept on disk too: away from home the games kept here play with the list from last time.
    let saved = self.root.join("emulators.json");
    let fetched = ureq::get(&format!("{origin}/api/emulators")).call().map_err(|e| e.to_string()).and_then(|mut r| r.body_mut().read_to_string().map_err(|e| e.to_string()));
    let text = match fetched {
      Ok(text) => {
        let _ = fs::write(&saved, &text);
        text
      }
      Err(e) => fs::read_to_string(&saved).map_err(|_| format!("Couldn't get TMS's emulators: {e}"))?,
    };
    let manifest: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let found = Emulators { origin: origin.to_string(), manifest };
    *self.emulators.lock().unwrap() = Some(found.clone());
    Ok(found)
  }

  /// The core for a console from the list, downloaded from TMS (checked) the first time: its path,
  /// its name in the list, and the snapshot.
  fn core(&self, origin: &str, console: &str) -> Result<(PathBuf, String, String), String> {
    let emulators = self.emulators(origin)?;
    let m = &emulators.manifest;
    let snapshot = m["snapshot"].as_str().ok_or("TMS's emulators list has no snapshot")?.to_string();
    let core = m["consoles"][console].as_str().ok_or("TMS has no emulator for this console")?.to_string();
    let file = &m["cores"][&core]["files"][PLATFORM];
    let folder = self.emulators_dir().join("cores").join(safe(&snapshot));
    #[cfg(windows)]
    let library = folder.join(format!("{core}_libretro.dll"));
    #[cfg(not(windows))]
    let library = folder.join(format!("{core}_libretro.so"));
    if library.is_file() {
      return Ok((library, core, snapshot));
    }
    let url = file["url"].as_str().ok_or("TMS doesn't have this emulator for this computer")?;
    let mut zipped = Vec::new();
    ureq::get(&format!("{origin}{url}"))
      .call()
      .map_err(|e| format!("Couldn't get the emulator: {e}"))?
      .body_mut()
      .as_reader()
      .read_to_end(&mut zipped)
      .map_err(|e| e.to_string())?;
    if Some(sha256_hex(&zipped).as_str()) != file["sha256"].as_str() {
      return Err("The emulator didn't arrive whole: try again".into());
    }
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(std::io::Cursor::new(zipped)).map_err(|e| e.to_string())?;
    archive.extract(&folder).map_err(|e| e.to_string())?;
    #[cfg(not(windows))]
    clear_exec_stack(&library).map_err(|e| e.to_string())?;
    if !library.is_file() {
      return Err("The emulator's file wasn't in its download".into());
    }
    Ok((library, core, snapshot))
  }

  /// PlayStation 2: the owner's BIOS from TMS (the page's keyUrls), into the core's
  /// BIOS folder (system/pcsx2/bios), kept there for playing away from home.
  fn ps2_bios(&self, options: &Value) -> Result<(), String> {
    let dir = self.root.join("system").join("pcsx2").join("bios");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    for url in options["keyUrls"].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|u| u.starts_with("http")) {
      let name = percent_decoded(url.rsplit('/').next().unwrap_or_default());
      if name.is_empty() || name.contains(['%', '/', '\\']) || name.starts_with('.') {
        continue;
      }
      let path = dir.join(&name);
      let mut data = Vec::new();
      // Away from home the one here does.
      let Ok(mut response) = ureq::get(url).call() else { continue };
      if response.body_mut().as_reader().take(16 << 20).read_to_end(&mut data).is_err() || data.is_empty() {
        continue;
      }
      if fs::read(&path).ok().as_deref() != Some(&data[..]) {
        let tmp = path.with_extension("part");
        fs::write(&tmp, &data).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
      }
    }
    // The BIOS itself is 4 MB.
    let has = fs::read_dir(&dir).into_iter().flatten().flatten().any(|e| e.metadata().is_ok_and(|m| m.len() == 4 << 20));
    if has { Ok(()) } else { Err("PS2 games need the BIOS from your own PS2: add it in Manage › Libraries".into()) }
  }

  fn emulator_id(&self, console: &str) -> Result<String, String> {
    let origin = self
      .emulators
      .lock()
      .unwrap()
      .as_ref()
      .map(|e| e.origin.clone())
      .or_else(|| self.app.state::<crate::AppState>().server_origin.lock().unwrap().clone())
      .ok_or("Not connected to TMS")?;
    let emulators = self.emulators(&origin)?;
    let snapshot = emulators.manifest["snapshot"].as_str().unwrap_or_default();
    let core = emulators.manifest["consoles"][console].as_str().ok_or("No emulator for this console")?;
    Ok(emulator_tag(core, snapshot))
  }

  fn play(self: &Arc<Self>, options: &Value) -> Result<u64, String> {
    self.stop()?;
    let rom_url = options["romUrl"].as_str().ok_or("No game given")?.to_string();
    let console = options["core"].as_str().ok_or("No console given")?.to_string();
    if !self.can_play(&console) {
      return Err("This console doesn't play natively here".into());
    }
    let file_id = safe(options["fileId"].as_str().unwrap_or("game"));
    let save = match options["save"].as_str() {
      Some(data) => Some(base64::engine::general_purpose::STANDARD.decode(data).map_err(|e| e.to_string())?),
      None => None,
    };
    let resume_url = options["resumeUrl"].as_str().map(str::to_string);
    // Away from home the page can't upload saves (GameHost.kt does the same on the phone).
    let uploads = options["uploads"].as_bool().unwrap_or(true);
    let session = self.sessions.fetch_add(1, Ordering::SeqCst) + 1;
    let games = self.clone();
    #[cfg(target_os = "linux")]
    if console == "switch" {
      let keys: Vec<String> = options["keyUrls"].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|u| u.starts_with("http")).map(str::to_string).collect();
      std::thread::spawn(move || {
        if let Err(message) = games.run_switch(session, &rom_url, &file_id, &keys, save) {
          games.emit(session, json!({ "type": "error", "message": message }));
          games.emit(session, json!({ "type": "closed" }));
        }
      });
      return Ok(session);
    }
    let kept = options.clone();
    std::thread::spawn(move || {
      if let Err(message) = games.run(session, &rom_url, &file_id, &console, save, resume_url, uploads, &kept) {
        games.emit(session, json!({ "type": "error", "message": message }));
        games.emit(session, json!({ "type": "closed" }));
      }
    });
    Ok(session)
  }

  /// The game's file in the cache, downloaded (and unpacked) the first time: what RetroArch starts.
  fn rom(&self, session: u64, rom_url: &str, file_id: &str) -> Result<PathBuf, String> {
    self.rom_with(rom_url, file_id, &mut |percent, total| {
      // How far, for the page ("Copying the game …: 42%"), on big games only.
      if total > 64 << 20 {
        self.emit(session, json!({ "type": "progress", "percent": percent }));
      }
    })
  }

  /// The game's file, downloaded (and unpacked) the first time; `progress(percent, total bytes)`.
  fn rom_with(&self, rom_url: &str, file_id: &str, progress: &mut dyn FnMut(u64, u64)) -> Result<PathBuf, String> {
    let folder = self.roms().join(file_id);
    if let Ok(start) = fs::read_to_string(folder.join("start")) {
      let path = folder.join(start.trim());
      if path.is_file() {
        return Ok(path);
      }
    }
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let download = folder.join("download.part");
    {
      let mut response = ureq::get(rom_url).call().map_err(|e| format!("Couldn't get the game: {e}"))?;
      let total: u64 = response.headers().get("content-length").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()).unwrap_or(0);
      let mut reader = response.body_mut().as_reader();
      let mut out = fs::File::create(&download).map_err(|e| e.to_string())?;
      let (mut done, mut shown) = (0u64, u64::MAX);
      let mut buf = vec![0u8; 1 << 20];
      loop {
        let n = reader.read(&mut buf).map_err(|e| format!("The game's download stopped: {e}"))?;
        if n == 0 {
          break;
        }
        out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        done += n as u64;
        if total > 0 && done * 100 / total != shown {
          shown = done * 100 / total;
          progress(shown, total);
        }
      }
    }
    let name = rom_url.split('?').next().unwrap_or_default();
    let extension = Path::new(name).extension().map(|e| format!(".{}", e.to_string_lossy().to_lowercase())).unwrap_or_default();
    let is_zip = fs::File::open(&download).ok().and_then(|mut f| {
      let mut magic = [0u8; 4];
      f.read_exact(&mut magic).ok().map(|_| &magic == b"PK\x03\x04")
    }) == Some(true);
    let target = if is_zip || extension == ".7z" || extension == ".rar" {
      // Everything is unpacked (a disc's .cue needs its .bin files).
      let unpacked = folder.join("unpacked");
      fs::create_dir_all(&unpacked).map_err(|e| e.to_string())?;
      if is_zip {
        let file = fs::File::open(&download).map_err(|e| e.to_string())?;
        zip::ZipArchive::new(file).and_then(|mut a| a.extract(&unpacked)).map_err(|e| e.to_string())?;
      } else {
        unpack_with_tool(&download, &unpacked, &extension)?;
      }
      let _ = fs::remove_file(&download);
      let mut found = Vec::new();
      walk(&unpacked, &mut found);
      found.sort();
      let start = DISC_START
        .iter()
        .chain(ROM_EXTENSIONS)
        .find_map(|ext| found.iter().find(|f| f.to_string_lossy().to_lowercase().ends_with(ext)).cloned())
        .ok_or("No game inside the archive")?;
      // Its files stay next to it; the game is renamed (RetroArch names the save after it).
      let start_ext = start.extension().map(|e| format!(".{}", e.to_string_lossy().to_lowercase())).unwrap_or_default();
      let target = start.with_file_name(format!("game{start_ext}"));
      fs::rename(&start, &target).map_err(|e| e.to_string())?;
      target
    } else {
      let target = folder.join(format!("game{}", if extension.is_empty() { ".rom" } else { &extension }));
      fs::rename(&download, &target).map_err(|e| e.to_string())?;
      target
    };
    let relative = target.strip_prefix(&folder).unwrap_or(&target).to_string_lossy().to_string();
    fs::write(folder.join("start"), relative).map_err(|e| e.to_string())?;
    Ok(target)
  }

  #[allow(clippy::too_many_arguments)]
  fn run(
    self: &Arc<Self>,
    session: u64,
    rom_url: &str,
    file_id: &str,
    console: &str,
    save: Option<Vec<u8>>,
    resume_url: Option<String>,
    uploads: bool,
    options: &Value,
  ) -> Result<(), String> {
    let origin = origin_of(rom_url).ok_or("The game's address isn't a web address")?;
    let (library, core, snapshot) = self.core(&origin, console)?;
    // A word from the device's profile (e.g. PS2 on a Pi: likely slow), on the game's page while it
    // gets ready (a TV box's game covers the page after).
    if let Some(note) = crate::desktop::profile::resolve(Some(&core)).get("game.note") {
      self.emit(session, json!({ "type": "note", "message": note }));
    }
    let rom = self.rom(session, rom_url, file_id)?;
    // A game played here stays here, as a downloaded one (as on the phone).
    self.keep(options, "ready", None);
    #[cfg(any(windows, target_os = "linux"))]
    let retroarch = self.pinned_retroarch(session, &origin)?;
    #[cfg(not(any(windows, target_os = "linux")))]
    let retroarch = retroarch().ok_or("RetroArch isn't installed")?;

    let game_dir = self.root.join("play").join(file_id);
    let (saves, states, shots) = (game_dir.join("saves"), game_dir.join("states"), self.root.join("menu-pictures"));
    for dir in [&saves, &states, &shots] {
      fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    // The player's save from TMS replaces the one here (TMS has the newest, from any device), except
    // one made here away from home and not sent yet (pending): that's newer, it's kept and goes to
    // TMS at once when this session uploads (as on the phone).
    let save_file = saves.join("game.srm");
    // A blank one isn't progress (an offline session without saving can leave one marked pending):
    // not kept as pending.
    if fs::read(&save_file).is_ok_and(|d| blank_save(&d)) {
      let _ = fs::remove_file(saves.join("pending"));
    }
    let mut pending = saves.join("pending").is_file() && save_file.is_file();
    // Two saves, the newest wins: one another device saved to TMS after this one was made away from
    // home replaces it (people should play on their own accounts).
    if pending && save.is_some() {
      let tms_at = options["saveSavedAt"].as_u64();
      let here_at = modified(&save_file).and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64);
      if let (Some(tms_at), Some(here_at)) = (tms_at, here_at) {
        if tms_at > here_at {
          eprintln!("games: TMS's save is newer than the one made away from home; that one is dropped");
          let _ = fs::remove_file(saves.join("pending"));
          pending = false;
        }
      }
    }
    if let Some(data) = &save {
      if !pending {
        fs::write(&save_file, data).map_err(|e| e.to_string())?;
      }
    }
    // What TMS already has: its save, or (away from home, or none on TMS) the one here, so an
    // unchanged copy isn't sent or marked pending.
    let sent = if pending && uploads { None } else { save.as_deref().or(fs::read(&save_file).ok().as_deref()).map(sha256_hex) };
    let config = self.root.join("retroarch.cfg");
    fs::write(&config, RETROARCH_CFG).map_err(|e| e.to_string())?;
    let core_options = self.root.join("retroarch-core-options.cfg");
    if !core_options.is_file() {
      fs::write(&core_options, CORE_OPTIONS).map_err(|e| e.to_string())?;
    }
    let system = self.root.join("system");
    fs::create_dir_all(&system).map_err(|e| e.to_string())?;
    // PlayStation 2: LRPS2 keeps one memory card for every game (system/pcsx2/memcards/Mcd001.ps2).
    // This game's card (its save, game.srm here) goes in before it starts, and comes back as it
    // changes (follow), so on TMS each game has its own card.
    let card = (core == "pcsx2").then(|| system.join("pcsx2").join("memcards").join("Mcd001.ps2"));
    if let Some(card) = &card {
      self.ps2_bios(options)?;
      fs::create_dir_all(card.parent().unwrap()).map_err(|e| e.to_string())?;
      if save_file.is_file() {
        fs::copy(&save_file, card).map_err(|e| e.to_string())?;
      } else {
        let _ = fs::remove_file(card);
      }
    }
    let q = |p: &Path| p.to_string_lossy().replace('"', "");
    let mut override_cfg = format!(
      "savefile_directory = \"{}\"\nsavestate_directory = \"{}\"\nsystem_directory = \"{}\"\ncore_options_path = \"{}\"\nglobal_core_options = \"true\"\nlibretro_directory = \"{}\"\n\
       savefiles_in_content_dir = \"false\"\nsavestates_in_content_dir = \"false\"\nsort_savefiles_enable = \"false\"\nsort_savestates_enable = \"false\"\n\
       screenshot_directory = \"{}\"\nnetwork_cmd_enable = \"true\"\nnetwork_cmd_port = \"{COMMAND_PORT}\"\n",
      q(&saves),
      q(&states),
      q(&system),
      q(&core_options),
      // RetroArch 1.22 crashes answering GET_STATUS when the core's folder isn't its libretro folder
      // (the old box set it too).
      q(library.parent().unwrap_or(Path::new("."))),
      q(&shots)
    );
    // What this device uses (graphics, sound, full screen…): its profile's rules, in
    // native/profiles.json, written last so they win over retroarch.cfg.
    crate::desktop::profile::refresh(&origin);
    let profile = crate::desktop::profile::resolve(Some(&core));
    for (key, value) in profile.under("retroarch.") {
      override_cfg.push_str(&format!("{key} = \"{}\"\n", value.replace('"', "")));
    }
    // Windows: RetroArch's own info files (GET_STATUS needs them).
    #[cfg(windows)]
    override_cfg.push_str(&format!("libretro_info_path = \"{}\"\n", q(&retroarch.parent().unwrap_or(Path::new(".")).join("info"))));
    // Linux: RetroArch's own files from its download, not the system's (which may not be there)
    #[cfg(target_os = "linux")]
    if let Some(files) = retroarch.ancestors().find(|p| p.ends_with(RETROARCH_LINUX_DIR)).map(|d| d.join(RETROARCH_LINUX_FILES)) {
      override_cfg.push_str(&format!(
        "libretro_info_path = \"{}\"\njoypad_autoconfig_dir = \"{}\"\nassets_directory = \"{}\"\n",
        q(&files.join("cores")),
        q(&files.join("autoconfig")),
        q(&files.join("assets"))
      ));
    }
    // PS2 on ARM (the Pi): a state loaded into the running game crashes RetroArch there (LRPS2's
    // arm64 recompiler write-protects the game's RAM, and the load writes into it from a thread its
    // fault handler doesn't cover; the phone app patches its frontend), and one loaded as the
    // game starts (RetroArch's auto-load) left it black. Not loaded here until it's fixed.
    let resume_url = match resume_url {
      Some(_) if cant_load_states(&core) => {
        self.emit(session, json!({ "type": "resume-failed", "message": STATES_NOT_HERE }));
        None
      }
      other => other,
    };
    let override_file = game_dir.join("folders.cfg");
    fs::write(&override_file, override_cfg).map_err(|e| e.to_string())?;
    let log = fs::File::create(game_dir.join("retroarch.log")).map_err(|e| e.to_string())?;
    let child = Command::new(retroarch)
      .arg("--config")
      .arg(&config)
      .arg("--appendconfig")
      .arg(&override_file)
      .arg("-L")
      .arg(&library)
      .arg(&rom)
      .stdout(Stdio::null())
      .stderr(log)
      .spawn()
      .map_err(|e| format!("RetroArch didn't start: {e}"))?;

    let pid = child.id();
    #[cfg(windows)]
    {
      *self.window_menu.lock().unwrap() = crate::desktop::profile::value("window.menu");
    }
    *self.running.lock().unwrap() =
      Some(Running { session, child, game_dir: game_dir.clone(), emulator: emulator_tag(&core, &snapshot), switch: None, uploads });
    *self.tms_on_top.lock().unwrap() = false;
    if let Some(url) = resume_url {
      let games = self.clone();
      std::thread::spawn(move || games.resume_when_running(session, &url));
    }
    // Hold Start or Select + Start, or a remote's Back or Menu: the menu (a controller's Home and Escape pause in
    // RetroArch itself).
    #[cfg(target_os = "linux")]
    let _watcher = {
      let games = self.clone();
      crate::desktop::pads::Watcher::start(false, move || games.ask_menu())
    };
    self.follow(session, pid, &save_file, sent, &shots, card.as_deref());
    Ok(())
  }

  /// Follows the game while it runs: the menu when RetroArch pauses, the game again when it plays
  /// on, and the save whenever RetroArch has written a new one.
  fn follow(&self, session: u64, pid: u32, save_file: &Path, mut sent: Option<String>, shots: &Path, card: Option<&Path>) {
    let mut was_paused = false;
    // On the TV nothing else says how to get out of a game.
    let mut say_menu = crate::desktop::tv_mode().then(|| Instant::now() + Duration::from_secs(4));
    let mut next_save_check = Instant::now() + SAVE_CHECK_EVERY;
    loop {
      std::thread::sleep(STATUS_EVERY);
      let alive = {
        let mut running = self.running.lock().unwrap();
        match running.as_mut().filter(|r| r.session == session) {
          Some(r) => match r.child.try_wait() {
            Ok(None) => true,
            other => {
              eprintln!("games: RetroArch ended: {other:?}");
              false
            }
          },
          None => {
            eprintln!("games: session {session} no longer running");
            false
          }
        }
      };
      if !alive {
        break;
      }
      #[cfg(windows)]
      self.embed(pid);
      let now_paused = paused();
      if now_paused == Some(true) && !was_paused {
        let image = picture(shots);
        self.tms_on_top(true);
        self.emit(session, json!({ "type": "menu", "image": image, "hasQuickSave": false }));
      } else if now_paused == Some(false) && was_paused {
        self.game_on_top(pid);
        self.emit(session, json!({ "type": "resumed" }));
      }
      if let Some(p) = now_paused {
        was_paused = p;
      }
      if now_paused == Some(false) && say_menu.is_some_and(|at| Instant::now() >= at) {
        say_menu = None;
        send("SHOW_MSG Menu and Quit: hold Start, or Back on the remote");
      }
      if Instant::now() >= next_save_check {
        next_save_check = Instant::now() + SAVE_CHECK_EVERY;
        if let Some(card) = card {
          sent = take_card(card, save_file, sent);
        }
        sent = self.send_if_changed(session, save_file, sent);
      }
    }
    if let Some(card) = card {
      sent = take_card(card, save_file, sent);
    }
    self.send_if_changed(session, save_file, sent);
    *self.tms_on_top.lock().unwrap() = false;
    #[cfg(windows)]
    {
      *self.embedded.lock().unwrap() = None;
      crate::desktop::embed_windows::forget();
    }
    let mut running = self.running.lock().unwrap();
    if running.as_ref().is_some_and(|r| r.session == session) {
      *running = None;
    }
    drop(running);
    self.tms_on_top(true);
    self.emit(session, json!({ "type": "closed" }));
  }

  fn send_if_changed(&self, session: u64, save_file: &Path, sent: Option<String>) -> Option<String> {
    let Ok(data) = fs::read(save_file) else { return sent };
    let digest = sha256_hex(&data);
    if sent.as_deref() == Some(digest.as_str()) || blank_save(&data) {
      return sent;
    }
    self.emit(session, json!({ "type": "save", "data": base64::engine::general_purpose::STANDARD.encode(&data) }));
    // Away from home it isn't uploaded: kept as pending until a session at home sends it.
    let uploads = self.running.lock().unwrap().as_ref().filter(|r| r.session == session).is_none_or(|r| r.uploads);
    let mark = save_file.with_file_name("pending");
    if uploads {
      let _ = fs::remove_file(&mark);
    } else {
      let _ = fs::write(&mark, "1");
    }
    self.games_changed();
    Some(digest)
  }

  /// The TMS window in front of the game (the menu), or the game in front again.
  fn tms_on_top(&self, on_top: bool) {
    *self.tms_on_top.lock().unwrap() = on_top;
    if !on_top {
      return;
    }
    #[cfg(windows)]
    match self.window_menu.lock().unwrap().as_deref() {
      // RetroArch inside TMS's window: hidden, so the page (the menu) shows; the page gets the
      // keyboard (embed_windows::show)
      Some("windows-embedded") => {
        if let Some((child, parent)) = *self.embedded.lock().unwrap() {
          crate::desktop::embed_windows::show(&self.app, child, parent, false);
        }
      }
      // windows-separate: TMS's window comes in front through set_focus below (Windows lets it
      // with tao's Alt-key workaround)
      _ => {}
    }
    // How TMS's window comes in front: this device's profile (window.menu).
    #[cfg(target_os = "linux")]
    match crate::desktop::profile::value("window.menu").as_deref() {
      // cage (the Pi) shows the newest window and can't raise one: TMS's window hidden and shown
      // again is the newest; hidden again (game_on_top), the game shows.
      Some("cage") => {
        for window in self.app.webview_windows().values() {
          let _ = window.hide();
          let _ = window.show();
          let _ = window.set_focus();
        }
        return;
      }
      // gamescope shows the window mapped last: TMS's own window mapped again (X11) is on top. Not
      // GTK's hide and show: that made the old box's TV app spin at full CPU.
      Some("gamescope-x11") => {
        crate::desktop::windows::bring_to_front(std::process::id());
      }
      _ => {}
    }
    for window in self.app.webview_windows().values() {
      let _ = window.set_focus();
    }
  }

  fn game_on_top(&self, pid: u32) {
    if !*self.tms_on_top.lock().unwrap() {
      return;
    }
    *self.tms_on_top.lock().unwrap() = false;
    *self.menu_closed.lock().unwrap() = Some(Instant::now());
    #[cfg(target_os = "linux")]
    match crate::desktop::profile::value("window.menu").as_deref() {
      Some("cage") => {
        for window in self.app.webview_windows().values() {
          let _ = window.hide();
        }
      }
      // gamescope, and an X11 desktop: the game's window mapped again comes in front.
      _ => {
        crate::desktop::windows::bring_to_front(pid);
      }
    }
    #[cfg(windows)]
    {
      let embedded = *self.embedded.lock().unwrap();
      match (self.window_menu.lock().unwrap().as_deref(), embedded) {
        // RetroArch inside TMS's window: shown, with the keyboard
        (Some("windows-embedded"), Some((child, parent))) => crate::desktop::embed_windows::show(&self.app, child, parent, true),
        // windows-separate (or not inside yet): RetroArch's own window in front; TMS's is, so
        // Windows allows it
        _ => bring_to_front(pid),
      }
    }
    #[cfg(not(any(target_os = "linux", windows)))]
    let _ = pid;
  }

  /// Windows: RetroArch's window into TMS's once it has one, then kept covering it (every 250 ms,
  /// from follow()).
  #[cfg(windows)]
  fn embed(&self, pid: u32) {
    use crate::desktop::embed_windows as embed;
    if self.window_menu.lock().unwrap().as_deref() != Some("windows-embedded") {
      return;
    }
    let mut embedded = self.embedded.lock().unwrap();
    match *embedded {
      Some((child, parent)) => embed::fit(child, parent, false),
      None => {
        let (Some(child), Some(parent)) = (embed::find(pid), embed::tms_window(&self.app)) else { return };
        embed::adopt(&self.app, child, parent);
        *embedded = Some((child, parent));
        let menu = *self.tms_on_top.lock().unwrap();
        drop(embedded);
        embed::show(&self.app, child, parent, !menu);
      }
    }
  }

  fn resume_when_running(&self, session: u64, url: &str) {
    let deadline = Instant::now() + Duration::from_secs(600);
    while Instant::now() < deadline {
      std::thread::sleep(Duration::from_millis(100));
      if self.running.lock().unwrap().as_ref().map(|r| r.session) != Some(session) {
        continue;
      }
      if paused() == Some(false) {
        break;
      }
    }
    // A moment for the core to settle on its first frames.
    std::thread::sleep(Duration::from_secs(1));
    if let Err(e) = self.state_load(&json!({ "url": url })) {
      self.emit(session, json!({ "type": "resume-failed", "message": format!("That state didn't load ({e}), so it starts from the game's save") }));
    }
  }

  /// A controller or remote asks for the menu, unless it's open or was closed just now (the page gets the same press).
  #[cfg(target_os = "linux")]
  fn ask_menu(&self) {
    let just_closed = self.menu_closed.lock().unwrap().is_some_and(|at| at.elapsed() < Duration::from_millis(700));
    if !*self.tms_on_top.lock().unwrap() && !just_closed {
      let _ = self.menu(true);
    }
  }

  fn menu(&self, open: bool) -> Result<(), String> {
    let (pid, switch) = match self.running.lock().unwrap().as_ref() {
      Some(r) => (r.child.id(), r.switch.is_some()),
      None => return Ok(()),
    };
    #[cfg(target_os = "linux")]
    if switch {
      return self.switch_menu(open, pid);
    }
    let _ = switch;
    let now = paused();
    if open && now == Some(false) {
      send("PAUSE_TOGGLE");
    } else if !open {
      self.game_on_top(pid);
      if now == Some(true) {
        send("PAUSE_TOGGLE");
      }
    }
    Ok(())
  }

  fn command(&self, name: &str) -> Result<(), String> {
    if self.running.lock().unwrap().is_none() {
      return Err("No game is running".into());
    }
    match name {
      #[cfg(target_os = "linux")]
      "quit" if self.running.lock().unwrap().as_ref().is_some_and(|r| r.switch.is_some()) => {
        // Eden sometimes doesn't close when asked: killed after 5 s.
        self.switch_continue();
        if let Some(r) = self.running.lock().unwrap().as_ref() {
          let pid = r.child.id() as i32;
          unsafe { libc::kill(pid, libc::SIGTERM) };
          std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(5));
            unsafe { libc::kill(pid, libc::SIGKILL) };
          });
        }
        Ok(())
      }
      "quit" => {
        send("QUIT");
        Ok(())
      }
      _ => Err("Quick saves are save states now".into()),
    }
  }

  fn stop(&self) -> Result<(), String> {
    let taken = self.running.lock().unwrap().take();
    if taken.is_some() {
      eprintln!("games: stopped by the page");
    }
    if let Some(mut running) = taken {
      #[cfg(target_os = "linux")]
      if running.switch.is_some() {
        unsafe { libc::kill(running.child.id() as i32, libc::SIGCONT) };
        unsafe { libc::kill(running.child.id() as i32, libc::SIGTERM) };
      }
      // RetroArch writes the game's save when it's asked to quit.
      send("QUIT");
      let deadline = Instant::now() + Duration::from_secs(5);
      while Instant::now() < deadline && matches!(running.child.try_wait(), Ok(None)) {
        std::thread::sleep(Duration::from_millis(100));
      }
      let _ = running.child.kill();
      let _ = running.child.wait();
    }
    Ok(())
  }

  fn state_file(&self) -> Result<(PathBuf, String), String> {
    let running = self.running.lock().unwrap();
    let r = running.as_ref().ok_or("No game is running")?;
    if r.switch.is_some() {
      return Err("No save states for Switch games".into());
    }
    Ok((r.game_dir.join("states").join("game.state"), r.emulator.clone()))
  }

  /// { url, pictureUrl }: a state of the running game, gzipped, to a slot on TMS. The picture is the
  /// menu's, which the page has (pictureSent: false).
  fn state_save(&self, options: &Value) -> Result<Value, String> {
    let url = options["url"].as_str().ok_or("Save states are kept on TMS: connect to it first")?;
    let (state, emulator) = self.state_file()?;
    let before = modified(&state);
    send("SAVE_STATE");
    let deadline = Instant::now() + Duration::from_secs(5);
    while modified(&state) == before {
      if Instant::now() > deadline {
        return Err("The state wasn't saved".into());
      }
      std::thread::sleep(Duration::from_millis(100));
    }
    // RetroArch writes it in parts, in the background: on the Pi a PS1 state took long enough that
    // reading it 0.2 s after it changed sent TMS a cut-off state, which then wouldn't load. Read once it has stopped growing (the same size and time for 0.6 s).
    let mut last = (fs::metadata(&state).map(|m| m.len()).unwrap_or(0), modified(&state));
    let mut steady_since = Instant::now();
    loop {
      std::thread::sleep(Duration::from_millis(150));
      let now = (fs::metadata(&state).map(|m| m.len()).unwrap_or(0), modified(&state));
      if now != last {
        last = now;
        steady_since = Instant::now();
      } else if steady_since.elapsed() >= Duration::from_millis(600) {
        break;
      }
      if Instant::now() > deadline + Duration::from_secs(10) {
        return Err("The state wasn't saved".into());
      }
    }
    let data = fs::read(&state).map_err(|e| e.to_string())?;
    let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::new(5));
    gz.write_all(&data).map_err(|e| e.to_string())?;
    let body = gz.finish().map_err(|e| e.to_string())?;
    ureq::post(url)
      .header("content-type", "application/octet-stream")
      .header("x-tms-device", if crate::desktop::tv_mode() { "tv" } else { "computer" })
      .header("x-tms-emulator", &emulator)
      .send(&body[..])
      .map_err(|e| format!("TMS didn't take the state: {e}"))?;
    Ok(json!({ "emulator": emulator, "picture": null, "pictureSent": false }))
  }

  /// RetroArch: the version in TMS's list, else the one pinned here. The first time (about 200 MB)
  /// it's downloaded, checked, and unpacked into the app's data, and other versions go. Its progress
  /// shows like a game's.
  #[cfg(any(windows, target_os = "linux"))]
  fn pinned_retroarch(&self, session: u64, origin: &str) -> Result<PathBuf, String> {
    let listed = self.emulators(origin).ok().and_then(|e| {
      let frontend = &e.manifest["frontends"]["retroarch"];
      let file = &frontend["files"][PLATFORM];
      Some((frontend["version"].as_str()?.to_string(), format!("{origin}{}", file["url"].as_str()?), file["sha256"].as_str()?.to_string()))
    });
    let (version, url, sha256) =
      listed.unwrap_or_else(|| (RETROARCH_VERSION.to_string(), RETROARCH_URL.to_string(), RETROARCH_SHA256.to_string()));
    if url.is_empty() {
      return Err("This TMS has no RetroArch for this computer yet".into());
    }
    let version: String = version.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '.').collect();
    let parent = self.emulators_dir().join("retroarch");
    let folder = parent.join(&version);
    #[cfg(windows)]
    let exe = folder.join("RetroArch-Win64").join("retroarch.exe");
    #[cfg(target_os = "linux")]
    let exe = if cfg!(target_arch = "x86_64") {
      folder.join(RETROARCH_LINUX_DIR).join("squashfs-root").join("AppRun")
    } else {
      folder.join(RETROARCH_LINUX_DIR).join("retroarch")
    };
    if exe.is_file() {
      return Ok(exe);
    }
    fs::create_dir_all(&parent).map_err(|e| e.to_string())?;
    let part = parent.join("RetroArch.7z.part");
    {
      let mut response = ureq::get(&url).call().map_err(|e| format!("Couldn't get RetroArch: {e}"))?;
      let total: u64 = response.headers().get("content-length").and_then(|v| v.to_str().ok()).and_then(|v| v.parse().ok()).unwrap_or(0);
      let mut reader = response.body_mut().with_config().limit(u64::MAX).reader();
      let mut out = fs::File::create(&part).map_err(|e| e.to_string())?;
      let mut hash = Sha256::new();
      let (mut done, mut shown) = (0u64, u64::MAX);
      let mut buf = vec![0u8; 1 << 20];
      loop {
        let n = reader.read(&mut buf).map_err(|e| format!("RetroArch's download stopped: {e}"))?;
        if n == 0 {
          break;
        }
        out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        hash.update(&buf[..n]);
        done += n as u64;
        if total > 0 && done * 100 / total != shown {
          shown = done * 100 / total;
          self.emit(session, json!({ "type": "progress", "percent": shown }));
        }
      }
      let digest: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
      if digest != sha256.to_lowercase() {
        drop(out);
        let _ = fs::remove_file(&part);
        return Err("RetroArch didn't arrive whole: try again".into());
      }
    }
    // Unpacked next to where it goes, then moved there, so a half-unpacked one is never used
    let unpacking = parent.join(format!("{version}.unpacking"));
    let _ = fs::remove_dir_all(&unpacking);
    fs::create_dir_all(&unpacking).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
      let status = tar().arg("-xf").arg(&part).arg("-C").arg(&unpacking).status().map_err(|e| format!("Couldn't unpack RetroArch: {e}"))?;
      if !status.success() {
        return Err("RetroArch didn't unpack".into());
      }
    }
    #[cfg(target_os = "linux")]
    {
      sevenz_rust2::decompress_file(&part, &unpacking).map_err(|e| format!("Couldn't unpack RetroArch: {e}"))?;
      use std::os::unix::fs::PermissionsExt;
      let dir = unpacking.join(RETROARCH_LINUX_DIR);
      if cfg!(target_arch = "x86_64") {
        // The AppImage unpacks itself (next to it, as squashfs-root), then isn't needed.
        let image = dir.join("RetroArch-Linux-x86_64.AppImage");
        fs::set_permissions(&image, fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
        let status = Command::new(&image)
          .arg("--appimage-extract")
          .current_dir(&dir)
          .stdout(Stdio::null())
          .stderr(Stdio::null())
          .status()
          .map_err(|e| format!("Couldn't unpack RetroArch: {e}"))?;
        if !status.success() {
          return Err("RetroArch didn't unpack".into());
        }
        let _ = fs::remove_file(&image);
      } else {
        // Our ARM build: a plain program (7z doesn't keep its mode).
        fs::set_permissions(dir.join("retroarch"), fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
      }
    }
    let _ = fs::remove_dir_all(&folder);
    fs::rename(&unpacking, &folder).map_err(|e| e.to_string())?;
    let _ = fs::remove_file(&part);
    for other in fs::read_dir(&parent).into_iter().flatten().flatten() {
      if other.path() != folder && other.path().is_dir() {
        let _ = fs::remove_dir_all(other.path());
      }
    }
    if exe.is_file() { Ok(exe) } else { Err("RetroArch wasn't in its download".into()) }
  }

  /// { url }: a state on TMS (gzipped or not; every loader checks) into the running game.
  fn state_load(&self, options: &Value) -> Result<(), String> {
    let url = options["url"].as_str().ok_or("No save state given")?;
    let (state, emulator) = self.state_file()?;
    if cant_load_states(emulator.split(':').nth(1).unwrap_or_default()) {
      return Err(STATES_NOT_HERE.into());
    }
    let data = fetch_state(url)?;
    let tmp = state.with_extension("state.tmp");
    fs::write(&tmp, &data).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &state).map_err(|e| e.to_string())?;
    // Loaded running, not paused: RetroArch puts a paused game's pause back when the load finishes,
    // so the menu's resume, sent meanwhile, could be undone and the game stay paused. The menu closing next finds it running and leaves it so.
    if paused() == Some(true) {
      send("PAUSE_TOGGLE");
      for _ in 0..20 {
        if paused() != Some(true) {
          break;
        }
        std::thread::sleep(Duration::from_millis(50));
      }
    }
    send("LOAD_STATE");
    Ok(())
  }
}

// --- Games kept here for playing away from home, like GameHost.kt on the phone ---
//
// A game played or downloaded here stays until it's removed: its file (roms/<fileId>), its cover
// (covers/<fileId>), the emulator list (emulators.json), its core and RetroArch. index.json lists them
// for the page (list(), offline()). Saves made away from home are kept as pending (play/<id>/saves).

impl Games {
  fn index_file(&self) -> PathBuf {
    self.root.join("index.json")
  }

  fn read_index(&self) -> serde_json::Map<String, Value> {
    fs::read_to_string(self.index_file()).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
  }

  fn update_index(&self, change: impl FnOnce(&mut serde_json::Map<String, Value>)) {
    let _lock = self.index.lock().unwrap();
    let mut index = self.read_index();
    change(&mut index);
    let tmp = self.index_file().with_extension("json.part");
    if fs::write(&tmp, Value::Object(index).to_string()).is_ok() {
      let _ = fs::rename(&tmp, self.index_file());
    }
  }

  /// Tells the page the list changed ('tms-games'), progress at most once a second.
  fn games_changed(&self) {
    {
      let mut last = self.last_change.lock().unwrap();
      if last.is_some_and(|t| t.elapsed() < Duration::from_secs(1)) {
        return;
      }
      *last = Some(Instant::now());
    }
    for webview in self.app.webview_windows().values() {
      let _ = webview.eval("window.dispatchEvent(new Event('tms-games'))");
    }
  }

  /// Adds or updates a game in the list, from the page's options (as for play and download).
  fn keep(&self, options: &Value, status: &str, percent: Option<u64>) {
    let Some(file_id) = options["fileId"].as_str().map(safe) else { return };
    let now = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0);
    self.update_index(|index| {
      let mut game = index.get(&file_id).cloned().unwrap_or_else(|| json!({}));
      for key in ["saveId", "gameId", "title", "console", "core", "romUrl"] {
        if let Some(value) = options[key].as_str() {
          game[key] = json!(value);
        }
      }
      game["fileId"] = json!(file_id);
      game["kind"] = json!("downloaded");
      game["status"] = json!(status);
      game["percent"] = json!(percent);
      if status != "failed" {
        game["error"] = Value::Null;
      }
      if status == "ready" && options.get("playing").is_none_or(|p| p != &json!(false)) {
        game["playedAt"] = json!(now);
      }
      index.insert(file_id.clone(), game);
    });
    self.games_changed();
  }

  fn fail(&self, file_id: &str, error: &str) {
    self.update_index(|index| {
      if let Some(game) = index.get_mut(file_id) {
        game["status"] = json!("failed");
        game["error"] = json!(error);
      }
    });
    self.games_changed();
  }

  /// Queues a game to keep here (its file, cover, core and RetroArch), without starting it.
  fn download(self: &Arc<Self>, options: &Value) -> Result<(), String> {
    let console = options["core"].as_str().ok_or("No console given")?;
    if !self.can_play(console) || console == "switch" {
      return Err("This game can't be kept on this device".into());
    }
    let mut options = options.clone();
    options["playing"] = json!(false);
    self.keep(&options, "downloading", Some(0));
    self.queue.lock().unwrap().push(options);
    self.start_worker();
    Ok(())
  }

  fn start_worker(self: &Arc<Self>) {
    {
      let mut working = self.working.lock().unwrap();
      if *working {
        return;
      }
      *working = true;
    }
    let games = self.clone();
    std::thread::spawn(move || {
      loop {
        let next = {
          let mut queue = games.queue.lock().unwrap();
          if queue.is_empty() {
            *games.working.lock().unwrap() = false;
            break;
          }
          queue.remove(0)
        };
        let file_id = next["fileId"].as_str().map(safe).unwrap_or_default();
        if let Err(error) = games.fetch_for_offline(&next) {
          eprintln!("games: keeping {file_id} failed: {error}");
          games.fail(&file_id, &error);
        }
      }
    });
  }

  fn fetch_for_offline(&self, options: &Value) -> Result<(), String> {
    let file_id = options["fileId"].as_str().map(safe).ok_or("No game file")?;
    let rom_url = options["romUrl"].as_str().ok_or("No game given")?;
    let console = options["core"].as_str().ok_or("No console given")?;
    let origin = origin_of(rom_url).ok_or("The game's address isn't a web address")?;
    // Room for it, with some to spare.
    let free = fs4::available_space(&self.root).unwrap_or(u64::MAX);
    if free < 500 << 20 {
      return Err("Not enough free space on this device".into());
    }
    // What it needs to play without TMS: the emulator for this platform, and RetroArch.
    let (_, core, _) = self.core(&origin, console)?;
    #[cfg(any(windows, target_os = "linux"))]
    self.pinned_retroarch(0, &origin)?;
    if core == "pcsx2" {
      self.ps2_bios(options)?;
    }
    if let Some(cover) = options["coverUrl"].as_str().filter(|u| u.starts_with("http")) {
      if let Ok(mut response) = ureq::get(cover).call() {
        let mut bytes = Vec::new();
        if response.body_mut().as_reader().take(8 << 20).read_to_end(&mut bytes).is_ok() && !bytes.is_empty() {
          let covers = self.root.join("covers");
          let _ = fs::create_dir_all(&covers);
          let _ = fs::write(covers.join(&file_id), bytes);
        }
      }
    }
    self.rom_with(rom_url, &file_id, &mut |percent, _| {
      self.update_index(|index| {
        if let Some(game) = index.get_mut(&file_id) {
          game["percent"] = json!(percent);
        }
      });
      self.games_changed();
    })?;
    self.keep(options, "ready", None);
    Ok(())
  }

  fn playable(&self, file_id: &str) -> bool {
    let folder = self.roms().join(file_id);
    fs::read_to_string(folder.join("start")).is_ok_and(|start| folder.join(start.trim()).is_file())
  }

  /// Every game kept here, being downloaded, or whose download failed (phone-games.tsx's PhoneGame).
  fn list(&self) -> Vec<Value> {
    let mut games: Vec<Value> = self
      .read_index()
      .into_iter()
      .map(|(file_id, mut game)| {
        let folder = self.roms().join(&file_id);
        let saves = self.root.join("play").join(&file_id).join("saves");
        let cover_file = self.root.join("covers").join(&file_id);
        let size = dir_size(&folder) + fs::metadata(&cover_file).map(|m| m.len()).unwrap_or(0) + dir_size(&saves);
        if game["status"] == json!("ready") && !self.playable(&file_id) {
          game["status"] = json!("failed");
          game["error"] = json!("Its file is gone");
        }
        game["size"] = json!(size);
        game["cover"] = json!(fs::read(&cover_file).ok().map(|bytes| data_url(&bytes)));
        game["saveId"] = game.get("saveId").cloned().unwrap_or_else(|| json!(file_id));
        game["hasQuickSave"] = json!(false);
        game["pendingSave"] = json!(saves.join("pending").is_file());
        game
      })
      .collect();
    games.sort_by_key(|g| std::cmp::Reverse(g["playedAt"].as_u64().unwrap_or(0)));
    games
  }

  /// The games that play without the network, newest played first (offline/games.tsx).
  fn offline(&self) -> Vec<Value> {
    self.list().into_iter().filter(|g| g["status"] == json!("ready")).collect()
  }

  /// Deletes a game kept here (not while it's playing). A save not yet sent to TMS stays.
  fn remove(&self, file_id: &str) -> Result<(), String> {
    let file_id = safe(file_id);
    if self.running.lock().unwrap().as_ref().is_some_and(|r| r.game_dir.ends_with(&file_id)) {
      return Err("It's playing: quit the game first".into());
    }
    self.queue.lock().unwrap().retain(|o| o["fileId"].as_str().map(safe).as_deref() != Some(file_id.as_str()));
    let _ = fs::remove_dir_all(self.roms().join(&file_id));
    let _ = fs::remove_file(self.root.join("covers").join(&file_id));
    let play = self.root.join("play").join(&file_id);
    if !play.join("saves").join("pending").is_file() {
      let _ = fs::remove_dir_all(&play);
    }
    self.update_index(|index| {
      index.remove(&file_id);
    });
    self.games_changed();
    Ok(())
  }

  /// Connected to TMS at `origin`: the emulator list again, and unfinished downloads carry on.
  /// (Pending saves go to TMS at the start of the game's next session at home.)
  fn at_home(self: &Arc<Self>, origin: &str) {
    if !origin.is_empty() {
      self.emulators.lock().unwrap().take();
      let _ = self.emulators(origin);
    }
    let unfinished: Vec<Value> =
      self.read_index().into_values().filter(|g| g["status"] != json!("ready") || !self.playable(g["fileId"].as_str().unwrap_or_default())).collect();
    for game in unfinished {
      let mut options = game.clone();
      options["playing"] = json!(false);
      let queued = self.queue.lock().unwrap().iter().any(|o| o["fileId"] == game["fileId"]);
      if !queued {
        self.queue.lock().unwrap().push(options);
      }
    }
    self.start_worker();
  }
}

fn dir_size(dir: &Path) -> u64 {
  let mut found = Vec::new();
  walk(dir, &mut found);
  found.iter().filter_map(|f| fs::metadata(f).ok()).map(|m| m.len()).sum()
}

fn data_url(bytes: &[u8]) -> String {
  let kind = if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
    "image/png"
  } else if bytes.starts_with(b"RIFF") {
    "image/webp"
  } else {
    "image/jpeg"
  };
  format!("data:{kind};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))
}

// --- Switch games, in Eden (desktop/switch.rs) ---

#[cfg(target_os = "linux")]
impl Games {
  fn run_switch(self: &Arc<Self>, session: u64, rom_url: &str, file_id: &str, keys: &[String], save: Option<Vec<u8>>) -> Result<(), String> {
    use crate::desktop::switch;
    let eden = switch::eden(&self.emulators_dir()).ok_or("Eden isn't installed on this box")?;
    switch::install_keys(keys).map_err(|e| format!("Couldn't get the game ready: {e}"))?;
    // The person's save from TMS replaces the box's own (none from TMS: the box's stays).
    if let Some(data) = &save {
      switch::unpack_save(data).map_err(|e| format!("Couldn't get the game ready: {e}"))?;
    }
    let rom = self.rom(session, rom_url, file_id).map_err(|e| format!("Couldn't get the game ready: {e}"))?;
    let game_dir = self.root.join("play").join(file_id);
    fs::create_dir_all(&game_dir).map_err(|e| e.to_string())?;
    match switch::install_firmware(&rom) {
      Ok(true) => eprintln!("games: switch firmware installed from {file_id}"),
      Ok(false) => {}
      Err(e) => eprintln!("games: switch firmware not installed: {e}"),
    }
    let mapped = switch::write_config(&eden);
    eprintln!("games: switch controller {}", if mapped { "mapped" } else { "not found (keyboard)" });
    // Eden's log (its standard output) also tells which game it is (title id), for its save.
    let log = game_dir.join("eden.log");
    let out = fs::File::create(&log).map_err(|e| e.to_string())?;
    let mut command = Command::new(&eden);
    // Full screen on the TV box; in a window on a computer.
    if crate::desktop::tv_mode() {
      command.arg("-f");
    }
    command.arg(&rom).stdout(out.try_clone().map_err(|e| e.to_string())?).stderr(out);
    if switch::controllers_file().is_file() {
      command.env("SDL_GAMECONTROLLERCONFIG_FILE", switch::controllers_file());
    }
    let child = command.spawn().map_err(|e| format!("Eden didn't start: {e}"))?;
    let sent = save.as_deref().map(sha256_hex);
    *self.running.lock().unwrap() = Some(Running {
      session,
      child,
      game_dir,
      emulator: String::new(),
      switch: Some(SwitchRun { log, sent, stopped: false }),
      uploads: true,
    });
    *self.tms_on_top.lock().unwrap() = false;
    self.emit(session, json!({ "type": "progress", "percent": 100 }));
    // Home, hold Start or Select + Start, or a remote's Back: the menu (Eden has no pause of its own to follow).
    let games = self.clone();
    let _watcher = crate::desktop::pads::Watcher::start(true, move || games.ask_menu());
    loop {
      std::thread::sleep(STATUS_EVERY);
      let mut running = self.running.lock().unwrap();
      let alive = running.as_mut().filter(|r| r.session == session).is_some_and(|r| matches!(r.child.try_wait(), Ok(None)));
      if !alive {
        break;
      }
    }
    self.send_switch_save(session);
    let mut running = self.running.lock().unwrap();
    if running.as_ref().is_some_and(|r| r.session == session) {
      *running = None;
    }
    drop(running);
    self.tms_on_top(true);
    self.emit(session, json!({ "type": "closed" }));
    Ok(())
  }

  /// The menu: the game is paused by stopping Eden (SIGSTOP), and TMS's page comes on top.
  fn switch_menu(&self, open: bool, pid: u32) -> Result<(), String> {
    let (session, stopped) = {
      let running = self.running.lock().unwrap();
      let r = running.as_ref().ok_or("No game is running")?;
      (r.session, r.switch.as_ref().is_some_and(|s| s.stopped))
    };
    if open && !stopped {
      unsafe { libc::kill(pid as i32, libc::SIGSTOP) };
      if let Some(s) = self.running.lock().unwrap().as_mut().and_then(|r| r.switch.as_mut()) {
        s.stopped = true;
      }
      self.send_switch_save(session);
      self.tms_on_top(true);
      self.emit(session, json!({ "type": "menu", "image": null, "hasQuickSave": false }));
    } else if !open {
      self.game_on_top(pid);
      self.switch_continue();
      self.emit(session, json!({ "type": "resumed" }));
    }
    Ok(())
  }

  fn switch_continue(&self) {
    let mut running = self.running.lock().unwrap();
    if let Some(r) = running.as_mut() {
      let pid = r.child.id() as i32;
      if let Some(s) = r.switch.as_mut().filter(|s| s.stopped) {
        unsafe { libc::kill(pid, libc::SIGCONT) };
        s.stopped = false;
      }
    }
  }

  /// The game's save to TMS, when it changed since it was last sent (or came from TMS).
  fn send_switch_save(&self, session: u64) {
    let log = match self.running.lock().unwrap().as_ref().and_then(|r| r.switch.as_ref()) {
      Some(s) => s.log.clone(),
      None => return,
    };
    let Some(title_id) = crate::desktop::switch::title_id_from_log(&log) else { return };
    let Some(data) = crate::desktop::switch::pack_save(&title_id) else { return };
    let digest = sha256_hex(&data);
    {
      let mut running = self.running.lock().unwrap();
      let Some(s) = running.as_mut().and_then(|r| r.switch.as_mut()) else { return };
      if s.sent.as_deref() == Some(digest.as_str()) {
        return;
      }
      s.sent = Some(digest);
    }
    self.emit(session, json!({ "type": "save", "data": base64::engine::general_purpose::STANDARD.encode(&data) }));
  }
}

fn walk(dir: &Path, found: &mut Vec<PathBuf>) {
  for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
    let path = entry.path();
    if path.is_dir() {
      walk(&path, found);
    } else {
      found.push(path);
    }
  }
}

/// 7z and RAR (Linux: 7z built in, unrar for RAR; Windows: tar.exe).
fn unpack_with_tool(archive: &Path, into: &Path, extension: &str) -> Result<(), String> {
  #[cfg(windows)]
  let status = tar().arg("-xf").arg(archive).arg("-C").arg(into).status();
  #[cfg(target_os = "linux")]
  if extension == ".7z" {
    return sevenz_rust2::decompress_file(archive, into).map_err(|e| format!("The game's archive didn't unpack ({e})"));
  }
  #[cfg(not(windows))]
  let status = if extension == ".rar" && Command::new("unrar").arg("--help").stdout(Stdio::null()).stderr(Stdio::null()).status().is_ok() {
    Command::new("unrar").args(["x", "-o+", "-inul"]).arg(archive).arg(format!("{}/", into.display())).status()
  } else {
    Command::new("7z").args(["x", "-y", "-bso0", "-bsp0"]).arg(format!("-o{}", into.display())).arg(archive).status()
  };
  let _ = extension;
  match status {
    Ok(s) if s.success() => Ok(()),
    Ok(_) => Err("The game's archive didn't unpack".into()),
    Err(e) => Err(format!("No tool to unpack the game ({e})")),
  }
}

/// The paused game's picture (RetroArch's screenshot), for behind the menu: a data: URL.
fn picture(shots: &Path) -> Option<String> {
  for entry in fs::read_dir(shots).into_iter().flatten().flatten() {
    let _ = fs::remove_file(entry.path());
  }
  send("SCREENSHOT");
  for _ in 0..20 {
    std::thread::sleep(Duration::from_millis(50));
    let png = fs::read_dir(shots).into_iter().flatten().flatten().map(|e| e.path()).find(|p| p.extension().is_some_and(|x| x == "png"));
    if let Some(path) = png {
      // Some cores write it in the background: wait until it's complete.
      let mut size = 0;
      for _ in 0..20 {
        std::thread::sleep(Duration::from_millis(50));
        let now = fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        if now == size && now > 0 {
          break;
        }
        size = now;
      }
      let data = fs::read(&path).ok()?;
      let _ = fs::remove_file(&path);
      if !data.ends_with(b"IEND\xaeB`\x82") {
        return None;
      }
      return Some(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(data)));
    }
  }
  None
}

/// Windows: RetroArch's window (found by its program) in front again, after TMS's menu. TMS's
/// window is in front then, so Windows allows it.
#[cfg(windows)]
fn bring_to_front(pid: u32) {
  use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
  use windows_sys::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetForegroundWindow, ShowWindow, SW_RESTORE,
  };

  struct Found {
    pid: u32,
    window: HWND,
  }

  unsafe extern "system" fn each(window: HWND, data: LPARAM) -> BOOL {
    unsafe {
      let found = &mut *(data as *mut Found);
      let mut owner = 0u32;
      GetWindowThreadProcessId(window, &mut owner);
      if owner == found.pid && IsWindowVisible(window) != 0 {
        found.window = window;
        return 0;
      }
      1
    }
  }

  let mut found = Found { pid, window: std::ptr::null_mut() };
  unsafe {
    EnumWindows(Some(each), &mut found as *mut Found as LPARAM);
    if !found.window.is_null() {
      if IsIconic(found.window) != 0 {
        ShowWindow(found.window, SW_RESTORE);
      }
      SetForegroundWindow(found.window);
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn blank_saves_are_not_progress() {
    assert!(blank_save(&[0xFF; 32768]));
    assert!(blank_save(&[0; 8192]));
    let mut real = vec![0xFF; 32768];
    real[100] = 7;
    assert!(!blank_save(&real));
  }

  #[test]
  fn ps2_states_name_the_processor() {
    assert_eq!(emulator_tag("mgba", "emulators-2"), "libretro:mgba:emulators-2");
    assert!(emulator_tag("pcsx2", "emulators-2").starts_with("libretro:pcsx2:emulators-2:"));
    assert!(["x86_64", "aarch64"].iter().any(|a| emulator_tag("pcsx2", "e").ends_with(a)));
  }

  #[test]
  fn names_from_addresses() {
    assert_eq!(percent_decoded("SCPH-70012_BIOS_V12_USA_200%2Ebin"), "SCPH-70012_BIOS_V12_USA_200.bin");
    assert_eq!(percent_decoded("prod%2Ekeys"), "prod.keys");
    assert_eq!(percent_decoded("a%20b%2"), "a b%2");
  }
}
