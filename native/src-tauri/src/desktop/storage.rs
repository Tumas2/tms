//! Where each kind of download is kept on a computer or TV box: videos, books and podcasts, games,
//! emulators, each on a drive of its own choosing (a person may connect many different kinds of
//! storage). A kind on a drive lives in `<drive>/TMS/<kind>/`; by default, the app's own
//! folder as before. Chosen on the "This computer" / "This box" page (app_settings.rs); changing it
//! moves what's there. A chosen drive that isn't connected: new downloads go to the app's own folder.

use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

/// The kinds, as setting keys `location.<kind>`, with the page's label.
pub const KINDS: [(&str, &str); 4] = [("videos", "Videos"), ("audio", "Books and podcasts"), ("games", "Games"), ("emulators", "Emulators")];

/// The setting value for the app's own folder.
pub const OWN: &str = "own";

#[derive(Clone, Debug)]
pub struct Drive {
  /// The setting's value: the mount point (Linux) or drive root (Windows). Stable, unlike the label.
  pub path: PathBuf,
  pub name: String,
  pub free: u64,
}

// The drives, counted at most every few seconds (the page asks for the settings often).
static DRIVES: Mutex<Option<(Instant, Vec<Drive>)>> = Mutex::new(None);
// A move in progress: kind → percent.
static MOVING: Mutex<BTreeMap<String, u64>> = Mutex::new(BTreeMap::new());

pub fn drives() -> Vec<Drive> {
  let mut cached = DRIVES.lock().unwrap();
  if let Some((at, drives)) = cached.as_ref() {
    if at.elapsed() < Duration::from_secs(5) {
      return drives.clone();
    }
  }
  let found = find_drives();
  *cached = Some((Instant::now(), found.clone()));
  found
}

/// Linux: the mounted disks a person could plug in or add, from /proc/self/mountinfo: real file
/// systems, not the system's own folders (/, /boot, /var…), and only where this app may write.
#[cfg(target_os = "linux")]
fn find_drives() -> Vec<Drive> {
  let text = fs::read_to_string("/proc/self/mountinfo").unwrap_or_default();
  let mut drives: Vec<Drive> = parse_mountinfo(&text)
    .into_iter()
    .filter(|path| writable(path))
    .map(|path| Drive { name: drive_name(&path), free: fs4::available_space(&path).unwrap_or(0), path })
    .collect();
  drives.sort_by(|a, b| a.path.cmp(&b.path));
  drives
}

/// Windows: the fixed and removable drives (not network, CD or RAM drives) this app may write to,
/// named by letter and label ("D: Games"). The drive with the app's own folder is left out: that's
/// "This device" already.
#[cfg(windows)]
fn find_drives() -> Vec<Drive> {
  use windows_sys::Win32::Storage::FileSystem::{GetDriveTypeW, GetLogicalDrives, GetVolumeInformationW};
  use windows_sys::Win32::System::Diagnostics::Debug::{SetThreadErrorMode, SEM_FAILCRITICALERRORS};
  const DRIVE_REMOVABLE: u32 = 2;
  const DRIVE_FIXED: u32 = 3;
  let own = super::data_dir().and_then(|d| d.to_string_lossy().chars().next()).map(|c| c.to_ascii_uppercase());
  // An empty card reader: no "insert a disk" box from Windows while it's looked at
  let mut before = 0u32;
  unsafe { SetThreadErrorMode(SEM_FAILCRITICALERRORS, &mut before) };
  let mask = unsafe { GetLogicalDrives() };
  let mut drives = Vec::new();
  for number in 0..26u32 {
    let letter = (b'A' + number as u8) as char;
    if mask & (1 << number) == 0 || Some(letter) == own {
      continue;
    }
    let root = format!("{letter}:\\");
    let wide: Vec<u16> = root.encode_utf16().chain(Some(0)).collect();
    let kind = unsafe { GetDriveTypeW(wide.as_ptr()) };
    let path = PathBuf::from(&root);
    if (kind != DRIVE_FIXED && kind != DRIVE_REMOVABLE) || !writable(&path) {
      continue;
    }
    let mut label = [0u16; 261];
    let named = unsafe {
      GetVolumeInformationW(
        wide.as_ptr(),
        label.as_mut_ptr(),
        label.len() as u32,
        std::ptr::null_mut(),
        std::ptr::null_mut(),
        std::ptr::null_mut(),
        std::ptr::null_mut(),
        0,
      )
    } != 0;
    let label = String::from_utf16_lossy(&label[..label.iter().position(|&c| c == 0).unwrap_or(0)]);
    let name = if named && !label.trim().is_empty() { format!("{letter}: {}", label.trim()) } else { format!("{letter}:") };
    drives.push(Drive { name, free: fs4::available_space(&path).unwrap_or(0), path });
  }
  unsafe { SetThreadErrorMode(before, std::ptr::null_mut()) };
  drives
}

/// Other systems (macOS later): no drives offered yet.
#[cfg(not(any(target_os = "linux", windows)))]
fn find_drives() -> Vec<Drive> {
  Vec::new()
}

#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
const REAL_FILE_SYSTEMS: [&str; 10] = ["ext4", "ext3", "btrfs", "xfs", "f2fs", "vfat", "exfat", "ntfs", "ntfs3", "fuseblk"];
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
const SYSTEM_PLACES: [&str; 12] = ["/", "/boot", "/var", "/usr", "/home", "/opt", "/srv", "/tmp", "/nix", "/snap", "/etc", "/root"];

/// The mount points worth offering, from mountinfo's lines ("… mount-point … - fstype source …").
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn parse_mountinfo(text: &str) -> Vec<PathBuf> {
  let mut found = Vec::new();
  for line in text.lines() {
    let Some((before, after)) = line.split_once(" - ") else { continue };
    let Some(mount) = before.split(' ').nth(4) else { continue };
    let fstype = after.split(' ').next().unwrap_or_default();
    let mount = mount.replace("\\040", " ");
    let system = SYSTEM_PLACES.iter().any(|p| mount == *p || (*p != "/" && mount.starts_with(&format!("{p}/"))));
    let virtual_place = ["/proc", "/sys", "/dev", "/run/user", "/var/lib"].iter().any(|p| mount.starts_with(p));
    if !REAL_FILE_SYSTEMS.contains(&fstype) || system || virtual_place {
      continue;
    }
    let path = PathBuf::from(mount);
    if !found.contains(&path) {
      found.push(path);
    }
  }
  found
}

fn drive_name(path: &Path) -> String {
  path.file_name().map(|n| n.to_string_lossy().to_string()).filter(|n| !n.is_empty()).unwrap_or_else(|| path.display().to_string())
}

fn writable(path: &Path) -> bool {
  let probe = path.join(".tms-write-test");
  let ok = fs::write(&probe, b"").is_ok();
  let _ = fs::remove_file(&probe);
  ok
}

fn chosen(kind: &str) -> Option<PathBuf> {
  super::app_settings::get(&format!("location.{kind}")).filter(|v| v != OWN).map(PathBuf::from)
}

fn connected(drive: &Path) -> bool {
  drives().iter().any(|d| d.path == drive)
}

/// Where a kind is kept now: `<drive>/TMS/<kind>` when its drive is chosen and connected, else
/// `own` (the app's own folder for it, as before).
pub fn dir(kind: &str, own: &Path) -> PathBuf {
  match chosen(kind) {
    Some(drive) if connected(&drive) => drive.join("TMS").join(kind),
    _ => own.to_path_buf(),
  }
}

// --- The settings on the "This computer" / "This box" page ---

fn size_label(bytes: u64) -> String {
  let gb = bytes as f64 / 1e9;
  if gb >= 1000.0 { format!("{:.1} TB free", gb / 1000.0) } else { format!("{:.0} GB free", gb) }
}

/// One setting per kind: "This device" or a drive, with free space (app_settings.rs lists them).
pub fn settings(own_free: u64) -> Vec<Value> {
  let drives = drives();
  KINDS
    .iter()
    .map(|(kind, label)| {
      let value = chosen(kind).map(|p| p.display().to_string()).unwrap_or_else(|| OWN.into());
      let mut options = vec![json!({ "value": OWN, "label": format!("This device · {}", size_label(own_free)) })];
      options.extend(drives.iter().map(|d| json!({ "value": d.path.display().to_string(), "label": format!("{} · {}", d.name, size_label(d.free)) })));
      let moving = MOVING.lock().unwrap().get(*kind).copied();
      let description = match (moving, chosen(kind)) {
        (Some(percent), _) => format!("Moving them… {percent}%"),
        (None, Some(drive)) if !connected(&drive) => format!("{} isn't connected: new downloads go to this device for now.", drive_name(&drive)),
        _ => "New downloads go here. Changing it moves the ones already here.".into(),
      };
      json!({ "key": format!("location.{kind}"), "label": label, "description": description, "value": value, "options": options })
    })
    .collect()
}

/// Folders a kind has in a place (`base` = the app's own folder, or `<drive>/TMS/<kind>`).
pub fn folders(kind: &str, base: &Path) -> Vec<PathBuf> {
  match kind {
    // Media: each server's files, by their server path (store.rs routes them).
    "videos" => server_dirs(base, &["stream"]),
    "audio" => server_dirs(base, &["original", "episode"]),
    "games" => vec![base.join("roms")],
    _ => ["cores", "retroarch", "eden"].iter().map(|f| base.join(f)).collect(),
  }
}

fn server_dirs(base: &Path, tops: &[&str]) -> Vec<PathBuf> {
  let servers = base.join("servers");
  fs::read_dir(&servers)
    .into_iter()
    .flatten()
    .flatten()
    .flat_map(|server| tops.iter().map(move |top| server.path().join("files").join(top)).collect::<Vec<_>>())
    .collect()
}

fn size_of(path: &Path) -> u64 {
  if path.is_file() {
    return fs::metadata(path).map(|m| m.len()).unwrap_or(0);
  }
  fs::read_dir(path).into_iter().flatten().flatten().map(|e| size_of(&e.path())).sum()
}

/// Moves a kind's files from `from` to `to` (both bases for that kind), in the background, then
/// says done (`then`). Same disk: renamed; else copied, then the old ones deleted.
pub fn move_kind(kind: &str, from: PathBuf, to: PathBuf, then: impl FnOnce(Result<(), String>) + Send + 'static) -> Result<(), String> {
  if from == to {
    then(Ok(()));
    return Ok(());
  }
  let sources: Vec<PathBuf> = folders(kind, &from).into_iter().filter(|p| p.exists()).collect();
  let total: u64 = sources.iter().map(|p| size_of(p)).sum();
  fs::create_dir_all(&to).map_err(|e| format!("Can't write there: {e}"))?;
  if fs4::available_space(&to).unwrap_or(u64::MAX) < total + (200 << 20) {
    return Err("Not enough free space there".into());
  }
  {
    let mut moving = MOVING.lock().unwrap();
    if moving.contains_key(kind) {
      return Err("Already moving them".into());
    }
    moving.insert(kind.to_string(), 0);
  }
  let kind = kind.to_string();
  std::thread::spawn(move || {
    let mut done = 0u64;
    let mut result = Ok(());
    for source in &sources {
      let relative = source.strip_prefix(&from).unwrap_or(source);
      let target = to.join(relative);
      if let Err(e) = move_tree(source, &target, &mut |bytes| {
        done += bytes;
        if total > 0 {
          MOVING.lock().unwrap().insert(kind.clone(), done * 100 / total);
        }
      }) {
        result = Err(e);
        break;
      }
    }
    MOVING.lock().unwrap().remove(&kind);
    eprintln!("storage: moved {kind} to {}: {result:?}", to.display());
    then(result);
  });
  Ok(())
}

fn move_tree(source: &Path, target: &Path, progress: &mut dyn FnMut(u64)) -> Result<(), String> {
  if let Some(parent) = target.parent() {
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
  }
  if !target.exists() && fs::rename(source, target).is_ok() {
    progress(size_of(target));
    return Ok(());
  }
  if source.is_dir() {
    fs::create_dir_all(target).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(source).map_err(|e| e.to_string())?.flatten() {
      move_tree(&entry.path(), &target.join(entry.file_name()), progress)?;
    }
    let _ = fs::remove_dir(source);
  } else {
    fs::copy(source, target).map_err(|e| format!("Copying failed: {e}"))?;
    progress(fs::metadata(target).map(|m| m.len()).unwrap_or(0));
    fs::remove_file(source).map_err(|e| e.to_string())?;
  }
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;

  // This machine's drives: cargo test --lib storage -- --ignored --nocapture
  #[test]
  #[ignore]
  fn this_machine() {
    for drive in drives() {
      println!("{} {} ({} GB free)", drive.path.display(), drive.name, drive.free >> 30);
    }
  }

  #[test]
  fn offers_added_disks_not_the_system() {
    let text = "\
22 1 259:3 / / rw,relatime shared:1 - btrfs /dev/mmcblk0p3 rw
23 22 259:2 / /boot rw - ext4 /dev/mmcblk0p2 rw
24 22 0:5 / /dev rw - devtmpfs devtmpfs rw
25 22 0:22 / /run/user/1000 rw - tmpfs tmpfs rw
26 22 259:1 / /mnt/data rw - ext4 /dev/nvme0n1p1 rw
27 22 8:1 / /run/media/tms/USB\\040STICK rw - exfat /dev/sda1 rw
28 22 259:3 /home /home rw - btrfs /dev/mmcblk0p3 rw
29 22 0:30 / /var/lib/containers/storage/overlay rw - overlay overlay rw
30 22 8:17 / /media/films rw - ntfs3 /dev/sdb1 rw";
    assert_eq!(
      parse_mountinfo(text),
      vec![PathBuf::from("/mnt/data"), PathBuf::from("/run/media/tms/USB STICK"), PathBuf::from("/media/films")]
    );
  }

  #[test]
  fn kinds_have_their_folders() {
    let base = Path::new("/d/TMS/games");
    assert_eq!(folders("games", base), vec![base.join("roms")]);
    assert_eq!(folders("emulators", Path::new("/e")).len(), 3);
  }
}
