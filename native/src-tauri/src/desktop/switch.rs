//! Switch games on the TV box, in Eden: the owner's keys from
//! TMS, the controller as Eden wants it, the game's save as a zip for TMS, and the firmware from the
//! game file.

use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use serde_json::{json, Map, Value};

const KEY_NAMES: [&str; 2] = ["prod.keys", "title.keys"];
// Eden's profiles.dat: 0x10 bytes, then 8 users of 0xC8 (uuid, uuid again, time, name of 0x20, 0x80 more).
const PROFILE_SIZE: usize = 0x10 + 8 * 0xC8;
const TMS_PROFILE: [u8; 16] = [0x5f, 0x2b, 0x0e, 0x6c, 0x9d, 0x3a, 0x4e, 0x1b, 0x8a, 0x7c, 0x6d, 0x5e, 0x4f, 0x3a, 0x2b, 0x1c];
pub const MAX_SAVE: usize = 60 * 1024 * 1024;

fn home() -> PathBuf {
  PathBuf::from(std::env::var_os("HOME").unwrap_or_default())
}

fn data_home() -> PathBuf {
  std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).unwrap_or_else(|| home().join(".local/share"))
}

fn config_home() -> PathBuf {
  std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).unwrap_or_else(|| home().join(".config"))
}

fn keys_dir() -> PathBuf {
  data_home().join("eden/keys")
}

fn nand() -> PathBuf {
  data_home().join("eden/nand")
}

/// SDL's controller list the box adds (libmanette's file; box/gamecontrollerdb).
pub fn controllers_file() -> PathBuf {
  config_home().join("libmanette/gamecontrollerdb")
}

/// eden-cli: next to the app's data (games/eden), or where the old box kept it (~/tms-kiosk/eden).
pub fn eden(games_root: &Path) -> Option<PathBuf> {
  [games_root.join("eden/squashfs-root/bin/eden-cli"), home().join("tms-kiosk/eden/squashfs-root/bin/eden-cli")]
    .into_iter()
    .find(|p| p.is_file())
}

/// Copies the owner's keys from TMS (only when they changed). Fails when there's no prod.keys.
pub fn install_keys(urls: &[String]) -> Result<(), String> {
  use std::os::unix::fs::PermissionsExt;
  let dir = keys_dir();
  std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
  let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
  let mut got = false;
  for url in urls {
    let name = crate::desktop::games::percent_decoded(url.rsplit('/').next().unwrap_or_default());
    let name = name.as_str();
    if !KEY_NAMES.contains(&name) {
      continue;
    }
    let mut data = Vec::new();
    ureq::get(url).call().map_err(|e| e.to_string())?.body_mut().as_reader().read_to_end(&mut data).map_err(|e| e.to_string())?;
    let path = dir.join(name);
    if std::fs::read(&path).ok().as_deref() != Some(&data[..]) {
      let tmp = path.with_extension("tmp");
      std::fs::write(&tmp, &data).map_err(|e| e.to_string())?;
      let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
      std::fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    }
    got |= name == "prod.keys";
  }
  if !got && !dir.join("prod.keys").is_file() {
    return Err("No Switch keys: add them in Manage › Libraries".into());
  }
  Ok(())
}

// --- The controller, as Eden wants it ---

#[repr(C)]
#[derive(Clone, Copy)]
struct Guid {
  data: [u8; 16],
}

#[repr(C)]
#[derive(Clone, Copy)]
struct HatBind {
  hat: i32,
  hat_mask: i32,
}

#[repr(C)]
#[derive(Clone, Copy)]
union BindValue {
  button: i32,
  axis: i32,
  hat: HatBind,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct Bind {
  bind_type: i32,
  value: BindValue,
}

const BIND_BUTTON: i32 = 1;
const BIND_AXIS: i32 = 2;
const BIND_HAT: i32 = 3;
// Switch button → SDL's (by position, as Eden's own automatic mapping: Switch A is on the right).
// Home isn't given to the game: on the box it opens TMS's menu.
const BUTTONS: [(&str, i32); 14] = [
  ("a", 1), ("b", 0), ("x", 3), ("y", 2), ("lstick", 7), ("rstick", 8), ("l", 9), ("r", 10), ("plus", 6), ("minus", 4),
  ("dleft", 13), ("dup", 11), ("dright", 14), ("ddown", 12),
];
const TRIGGERS: [(&str, i32); 2] = [("zl", 4), ("zr", 5)];
const STICKS: [(&str, i32, i32); 2] = [("lstick", 0, 1), ("rstick", 2, 3)];

fn param(guid: &str, values: &[(&str, String)]) -> String {
  let mut parts = vec!["engine:sdl".to_string(), "port:0".to_string(), format!("guid:{guid}")];
  parts.extend(values.iter().map(|(k, v)| format!("{k}:{v}")));
  parts.join(",")
}

fn bind_param(guid: &str, bind: Bind) -> Option<String> {
  unsafe {
    match bind.bind_type {
      BIND_BUTTON => Some(param(guid, &[("button", bind.value.button.to_string())])),
      BIND_AXIS => Some(param(guid, &[("axis", bind.value.axis.to_string()), ("threshold", "0.5".into()), ("invert", "+".into())])),
      BIND_HAT => {
        let direction = match bind.value.hat.hat_mask {
          1 => "up",
          2 => "right",
          4 => "down",
          8 => "left",
          _ => return None,
        };
        Some(param(guid, &[("hat", bind.value.hat.hat.to_string()), ("direction", direction.into())]))
      }
      _ => None,
    }
  }
}

/// The first controller's bindings ({"button_a": "engine:sdl,…", "lstick": …}), or {} without one.
/// Run in its own process (`tms --switch-mapping`), as SDL shouldn't start inside the app.
pub fn controller_mapping() -> Map<String, Value> {
  type Init = unsafe extern "C" fn(u32) -> i32;
  type Quit = unsafe extern "C" fn();
  type RwFromFile = unsafe extern "C" fn(*const std::ffi::c_char, *const std::ffi::c_char) -> *mut std::ffi::c_void;
  type AddMappings = unsafe extern "C" fn(*mut std::ffi::c_void, i32) -> i32;
  type NumJoysticks = unsafe extern "C" fn() -> i32;
  type IsController = unsafe extern "C" fn(i32) -> i32;
  type Open = unsafe extern "C" fn(i32) -> *mut std::ffi::c_void;
  type GetJoystick = unsafe extern "C" fn(*mut std::ffi::c_void) -> *mut std::ffi::c_void;
  type GetGuid = unsafe extern "C" fn(*mut std::ffi::c_void) -> Guid;
  type BindFor = unsafe extern "C" fn(*mut std::ffi::c_void, i32) -> Bind;
  let mut mapping = Map::new();
  unsafe {
    let Ok(sdl) = libloading::Library::new("libSDL2-2.0.so.0") else { return mapping };
    let get = |name: &[u8]| sdl.get::<*const ()>(name).ok().map(|s| *s);
    let (Some(init), Some(quit), Some(rw), Some(add), Some(num), Some(is_controller), Some(open), Some(joystick), Some(guid_of), Some(button_bind), Some(axis_bind)) = (
      get(b"SDL_Init\0"),
      get(b"SDL_Quit\0"),
      get(b"SDL_RWFromFile\0"),
      get(b"SDL_GameControllerAddMappingsFromRW\0"),
      get(b"SDL_NumJoysticks\0"),
      get(b"SDL_IsGameController\0"),
      get(b"SDL_GameControllerOpen\0"),
      get(b"SDL_GameControllerGetJoystick\0"),
      get(b"SDL_JoystickGetGUID\0"),
      get(b"SDL_GameControllerGetBindForButton\0"),
      get(b"SDL_GameControllerGetBindForAxis\0"),
    ) else {
      return mapping;
    };
    let init: Init = std::mem::transmute(init);
    let quit: Quit = std::mem::transmute(quit);
    let rw: RwFromFile = std::mem::transmute(rw);
    let add: AddMappings = std::mem::transmute(add);
    let num: NumJoysticks = std::mem::transmute(num);
    let is_controller: IsController = std::mem::transmute(is_controller);
    let open: Open = std::mem::transmute(open);
    let joystick: GetJoystick = std::mem::transmute(joystick);
    let guid_of: GetGuid = std::mem::transmute(guid_of);
    let button_bind: BindFor = std::mem::transmute(button_bind);
    let axis_bind: BindFor = std::mem::transmute(axis_bind);
    // SDL_INIT_GAMECONTROLLER | SDL_INIT_JOYSTICK
    if init(0x2000 | 0x200) != 0 {
      return mapping;
    }
    let db = controllers_file();
    if db.is_file() {
      let path = std::ffi::CString::new(db.to_string_lossy().as_bytes()).unwrap();
      add(rw(path.as_ptr(), c"rb".as_ptr()), 1);
    }
    for index in 0..num() {
      if is_controller(index) == 0 {
        continue;
      }
      let controller = open(index);
      if controller.is_null() {
        continue;
      }
      let mut raw = guid_of(joystick(controller)).data;
      // Eden leaves out the name's checksum (bytes 2 and 3).
      raw[2] = 0;
      raw[3] = 0;
      let guid: String = raw.iter().map(|b| format!("{b:02x}")).collect();
      for (name, button) in BUTTONS {
        if let Some(p) = bind_param(&guid, button_bind(controller, button)) {
          mapping.insert(format!("button_{name}"), json!(p));
        }
      }
      for (name, axis) in TRIGGERS {
        if let Some(p) = bind_param(&guid, axis_bind(controller, axis)) {
          mapping.insert(format!("button_{name}"), json!(p));
        }
      }
      for (name, x, y) in STICKS {
        let (bx, by) = (axis_bind(controller, x), axis_bind(controller, y));
        if bx.bind_type == BIND_AXIS && by.bind_type == BIND_AXIS {
          let values = [
            ("axis_x", bx.value.axis.to_string()),
            ("axis_y", by.value.axis.to_string()),
            ("offset_x", "0.000000".into()),
            ("offset_y", "0.000000".into()),
            ("invert_x", "+".into()),
            ("invert_y", "+".into()),
            ("deadzone", "0.150000".into()),
            ("range", "1.000000".into()),
          ];
          mapping.insert(name.to_string(), json!(param(&guid, &values)));
        }
      }
      break;
    }
    quit();
  }
  mapping
}

fn settings() -> PathBuf {
  config_home().join("eden/sdl2-config.ini")
}

/// Eden's own settings file (its -c option crashes in 0.2.1): made by starting Eden once without a
/// game when it's missing, then the first controller's bindings are written into it for player 1.
/// Without a controller it's left as it is. True when a controller was found.
pub fn write_config(eden: &Path) -> bool {
  if !settings().is_file() {
    let _ = std::process::Command::new(eden).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).status();
  }
  let output = std::env::current_exe().ok().and_then(|me| {
    let mut command = std::process::Command::new(me);
    command.arg("--switch-mapping");
    if controllers_file().is_file() {
      command.env("SDL_GAMECONTROLLERCONFIG_FILE", controllers_file());
    }
    command.output().ok()
  });
  let mapping: Map<String, Value> = output.and_then(|o| serde_json::from_slice(&o.stdout).ok()).unwrap_or_default();
  if mapping.is_empty() || !settings().is_file() {
    return false;
  }
  let Ok(text) = std::fs::read_to_string(settings()) else { return false };
  let mut lines: Vec<String> = text.split('\n').map(str::to_string).collect();
  for (name, param) in &mapping {
    let key = format!("player_0_{name}");
    lines.retain(|line| !line.starts_with(&format!("{key}=")) && !line.starts_with(&format!("{key}\\default=")));
    let at = match lines.iter().position(|l| l.trim() == "[Controls]") {
      Some(i) => i + 1,
      None => {
        lines.push("[Controls]".into());
        lines.len()
      }
    };
    lines.insert(at, format!("{key}=\"{}\"", param.as_str().unwrap_or_default()));
    lines.insert(at, format!("{key}\\default=false"));
  }
  let tmp = settings().with_extension("tmp");
  std::fs::write(&tmp, lines.join("\n")).is_ok() && std::fs::rename(&tmp, settings()).is_ok()
}

// --- Saves: nand/user/save/0000000000000000/<profile>/<title id>/, kept by TMS as a zip ---

/// The first profile's save folder; a fresh Eden has none until a game runs, so TMS makes one ("TMS").
fn profile_dir() -> PathBuf {
  let profiles = nand().join("system/save/8000000000000010/su/avators/profiles.dat");
  let data = std::fs::read(&profiles).unwrap_or_default();
  let mut uuid: Vec<u8> = if data.len() >= 0x20 { data[0x10..0x20].to_vec() } else { Vec::new() };
  if uuid.iter().all(|&b| b == 0) {
    uuid = TMS_PROFILE.to_vec();
    let mut raw = vec![0u8; PROFILE_SIZE];
    raw[0x10..0x20].copy_from_slice(&uuid);
    raw[0x20..0x30].copy_from_slice(&uuid);
    raw[0x38..0x3B].copy_from_slice(b"TMS");
    let _ = std::fs::create_dir_all(profiles.parent().unwrap());
    let _ = std::fs::write(&profiles, raw);
  }
  // The folder is named after the uuid read backwards, in capitals.
  let name: String = uuid.iter().rev().map(|b| format!("{b:02X}")).collect();
  nand().join("user/save/0000000000000000").join(name)
}

/// The game's title id, from Eden's log once it has started ("…title_id=0100A0F00DA68000").
pub fn title_id_from_log(log: &Path) -> Option<String> {
  let text = std::fs::read_to_string(log).ok()?;
  let at = text.find("title_id=")? + "title_id=".len();
  let id = text.get(at..at + 16)?;
  id.chars().all(|c| c.is_ascii_hexdigit()).then(|| id.to_uppercase())
}

fn walk(dir: &Path, found: &mut Vec<PathBuf>) {
  for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
    let path = entry.path();
    if path.is_dir() {
      walk(&path, found);
    } else {
      found.push(path);
    }
  }
}

/// The save as a zip of "<title id>/…", or None (no save yet, or too big for TMS).
pub fn pack_save(title_id: &str) -> Option<Vec<u8>> {
  let folder = profile_dir().join(title_id);
  let mut files = Vec::new();
  walk(&folder, &mut files);
  if files.is_empty() {
    return None;
  }
  files.sort();
  let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
  let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
  for path in files {
    let name = format!("{title_id}/{}", path.strip_prefix(&folder).ok()?.to_string_lossy());
    zip.start_file(name, options).ok()?;
    zip.write_all(&std::fs::read(&path).ok()?).ok()?;
  }
  let data = zip.finish().ok()?.into_inner();
  (data.len() <= MAX_SAVE).then_some(data)
}

/// Puts a save from TMS in place of the box's own (only "<title id>/…" paths are taken).
pub fn unpack_save(data: &[u8]) -> Result<String, String> {
  let mut archive = zip::ZipArchive::new(std::io::Cursor::new(data)).map_err(|e| e.to_string())?;
  let names: Vec<String> = archive
    .file_names()
    .filter(|n| n.len() > 17 && n.as_bytes()[16] == b'/' && n[..16].chars().all(|c| c.is_ascii_hexdigit()) && !n.split('/').any(|p| p == ".."))
    .map(str::to_string)
    .collect();
  let titles: std::collections::HashSet<String> = names.iter().map(|n| n[..16].to_uppercase()).collect();
  if titles.len() != 1 {
    return Err("Not a Switch save".into());
  }
  let title_id = titles.into_iter().next().unwrap();
  let folder = profile_dir().join(&title_id);
  let _ = std::fs::remove_dir_all(&folder);
  std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
  for name in names {
    if name.ends_with('/') {
      continue;
    }
    let target = folder.join(&name[17..]);
    std::fs::create_dir_all(target.parent().unwrap()).map_err(|e| e.to_string())?;
    let mut entry = archive.by_name(&name).map_err(|e| e.to_string())?;
    let mut out = std::fs::File::create(&target).map_err(|e| e.to_string())?;
    std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
  }
  Ok(title_id)
}

// --- Firmware, from the game files ---
// A cartridge dump (.xci) carries the system update the game needs, in its "update" partition (a
// folder of .nca files). Eden installs firmware by emptying nand/system/Contents/registered and
// copying the .nca files in, so the box does the same, from the game being started when its
// firmware looks newer than the installed one: newer firmware has more files.

fn hfs0(f: &mut std::fs::File, offset: u64) -> Result<Vec<(String, u64, u64)>, String> {
  f.seek(SeekFrom::Start(offset)).map_err(|e| e.to_string())?;
  let mut head = [0u8; 16];
  f.read_exact(&mut head).map_err(|e| e.to_string())?;
  if &head[..4] != b"HFS0" {
    return Err("Not a Switch game file".into());
  }
  let count = u32::from_le_bytes(head[4..8].try_into().unwrap()) as u64;
  let names_size = u32::from_le_bytes(head[8..12].try_into().unwrap()) as usize;
  let mut entries = Vec::new();
  for _ in 0..count {
    let mut e = [0u8; 0x40];
    f.read_exact(&mut e).map_err(|e| e.to_string())?;
    entries.push((u64::from_le_bytes(e[0..8].try_into().unwrap()), u64::from_le_bytes(e[8..16].try_into().unwrap()), u32::from_le_bytes(e[16..20].try_into().unwrap()) as usize));
  }
  let mut names = vec![0u8; names_size];
  f.read_exact(&mut names).map_err(|e| e.to_string())?;
  let data = offset + 16 + 0x40 * count + names_size as u64;
  Ok(entries
    .into_iter()
    .map(|(off, size, name_at)| {
      let end = names[name_at..].iter().position(|&b| b == 0).map(|p| name_at + p).unwrap_or(names.len());
      (String::from_utf8_lossy(&names[name_at..end]).to_string(), data + off, size)
    })
    .collect())
}

fn xci_firmware(path: &Path) -> Result<Vec<(String, u64, u64)>, String> {
  let mut f = std::fs::File::open(path).map_err(|e| e.to_string())?;
  let mut magic = [0u8; 4];
  f.seek(SeekFrom::Start(0x100)).map_err(|e| e.to_string())?;
  f.read_exact(&mut magic).map_err(|e| e.to_string())?;
  if &magic != b"HEAD" {
    return Ok(Vec::new());
  }
  let mut root = [0u8; 8];
  f.seek(SeekFrom::Start(0x130)).map_err(|e| e.to_string())?;
  f.read_exact(&mut root).map_err(|e| e.to_string())?;
  let partitions = hfs0(&mut f, u64::from_le_bytes(root))?;
  let Some((_, offset, size)) = partitions.into_iter().find(|p| p.0 == "update") else { return Ok(Vec::new()) };
  if size == 0 {
    return Ok(Vec::new());
  }
  Ok(hfs0(&mut f, offset)?.into_iter().filter(|e| e.0.ends_with(".nca")).collect())
}

/// Installs the game's firmware when it looks newer. True when it installed it.
pub fn install_firmware(game: &Path) -> Result<bool, String> {
  if !game.extension().is_some_and(|e| e.eq_ignore_ascii_case("xci")) {
    return Ok(false);
  }
  let files = xci_firmware(game)?;
  let note = nand().parent().unwrap().join("tms-firmware.json");
  let installed = std::fs::read_to_string(&note).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()).and_then(|v| v["files"].as_u64()).unwrap_or(0);
  if files.len() as u64 <= installed {
    return Ok(false);
  }
  let registered = nand().join("system/Contents/registered");
  let temp = registered.with_extension("tmp");
  let _ = std::fs::remove_dir_all(&temp);
  std::fs::create_dir_all(&temp).map_err(|e| e.to_string())?;
  let mut source = std::fs::File::open(game).map_err(|e| e.to_string())?;
  for (name, offset, size) in &files {
    source.seek(SeekFrom::Start(*offset)).map_err(|e| e.to_string())?;
    let base = Path::new(name).file_name().unwrap_or_default();
    let mut out = std::fs::File::create(temp.join(base)).map_err(|e| e.to_string())?;
    let copied = std::io::copy(&mut (&mut source).take(*size), &mut out).map_err(|e| e.to_string())?;
    if copied != *size {
      return Err("The game file ended early".into());
    }
  }
  let _ = std::fs::remove_dir_all(&registered);
  std::fs::rename(&temp, &registered).map_err(|e| e.to_string())?;
  let from = game.parent().and_then(|p| p.file_name()).map(|n| n.to_string_lossy().to_string());
  let _ = std::fs::write(&note, json!({ "files": files.len(), "from": from }).to_string());
  Ok(true)
}
