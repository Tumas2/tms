//! Watches the controllers while a game runs in RetroArch (Linux): holding Start for a second, or
//! Select + Start, opens TMS's game menu. RetroArch can only pause on a single button (Home), so the
//! app reads the controllers itself (Linux's evdev, read only: RetroArch still gets every press).

use std::collections::HashMap;
use std::fs::File;
use std::io::Read;
use std::os::unix::fs::OpenOptionsExt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

const EV_KEY: u16 = 1;
const BTN_SOUTH: u32 = 304;
const BTN_SELECT: u16 = 314;
const BTN_START: u16 = 315;
const BTN_MODE: u16 = 316; // Home
const START_HOLD: Duration = Duration::from_secs(1);
const RESCAN_EVERY: Duration = Duration::from_secs(2);
const O_NONBLOCK: i32 = 0o4000;
// struct input_event on 64-bit Linux: two i64 (time), u16 type, u16 code, i32 value.
const EVENT_SIZE: usize = 24;

fn is_gamepad(name: &str) -> bool {
  // The key capabilities are hex words, the last one holding bits 0-63.
  let Ok(text) = std::fs::read_to_string(format!("/sys/class/input/{name}/device/capabilities/key")) else { return false };
  let words: Vec<&str> = text.split_whitespace().collect();
  // BTN_SOUTH (304) is in the 5th word from the end (bits 256-319).
  let index = (BTN_SOUTH / 64) as usize;
  if words.len() <= index {
    return false;
  }
  let word = u64::from_str_radix(words[words.len() - 1 - index], 16).unwrap_or(0);
  word >> (BTN_SOUTH % 64) & 1 == 1
}

/// The name of a connected controller ("N64 Controller"), for the video player's button hints.
pub fn first_gamepad_name() -> Option<String> {
  let mut names: Vec<String> = std::fs::read_dir("/dev/input").into_iter().flatten().flatten().map(|e| e.file_name().to_string_lossy().to_string()).collect();
  names.sort();
  names
    .into_iter()
    .filter(|n| n.starts_with("event") && is_gamepad(n))
    .find_map(|n| std::fs::read_to_string(format!("/sys/class/input/{n}/device/name")).ok().map(|s| s.trim().to_string()))
}

struct Pad {
  file: File,
  start: Option<Instant>,
  select: bool,
  fired: bool,
}

pub struct Watcher {
  stopped: Arc<AtomicBool>,
}

impl Watcher {
  /// Calls `on_menu` (from its own thread) when a controller asks for the menu. `home`: Home asks too
  /// (for Eden, which has no menu of its own; RetroArch handles Home itself).
  pub fn start(home: bool, on_menu: impl Fn() + Send + 'static) -> Watcher {
    let stopped = Arc::new(AtomicBool::new(false));
    let flag = stopped.clone();
    std::thread::spawn(move || {
      let mut pads: HashMap<String, Pad> = HashMap::new();
      let mut next_scan = Instant::now();
      let mut buf = [0u8; EVENT_SIZE * 64];
      while !flag.load(Ordering::Relaxed) {
        if Instant::now() >= next_scan {
          next_scan = Instant::now() + RESCAN_EVERY;
          for entry in std::fs::read_dir("/dev/input").into_iter().flatten().flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            let path = format!("/dev/input/{name}");
            if name.starts_with("event") && !pads.contains_key(&path) && is_gamepad(&name) {
              if let Ok(file) = std::fs::OpenOptions::new().read(true).custom_flags(O_NONBLOCK).open(&path) {
                pads.insert(path, Pad { file, start: None, select: false, fired: false });
              }
            }
          }
        }
        let mut gone = Vec::new();
        for (path, pad) in pads.iter_mut() {
          loop {
            match pad.file.read(&mut buf) {
              Ok(0) => {
                gone.push(path.clone());
                break;
              }
              Ok(n) => {
                for event in buf[..n].chunks_exact(EVENT_SIZE) {
                  let kind = u16::from_le_bytes([event[16], event[17]]);
                  let code = u16::from_le_bytes([event[18], event[19]]);
                  let value = i32::from_le_bytes(event[20..24].try_into().unwrap());
                  if kind != EV_KEY || value == 2 {
                    continue;
                  }
                  if code == BTN_START {
                    pad.start = (value != 0).then(Instant::now);
                    pad.fired = false;
                    if value != 0 && pad.select {
                      pad.fired = true;
                      on_menu();
                    }
                  } else if code == BTN_SELECT {
                    pad.select = value != 0;
                  } else if code == BTN_MODE && value != 0 && home {
                    on_menu();
                  }
                }
              }
              Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => break,
              Err(_) => {
                // The controller is gone (turned off).
                gone.push(path.clone());
                break;
              }
            }
          }
          // Start held long enough (once per hold).
          if pad.start.is_some_and(|since| since.elapsed() >= START_HOLD) && !pad.fired {
            pad.fired = true;
            on_menu();
          }
        }
        for path in gone {
          pads.remove(&path);
        }
        std::thread::sleep(Duration::from_millis(50));
      }
    });
    Watcher { stopped }
  }
}

impl Drop for Watcher {
  fn drop(&mut self) {
    self.stopped.store(true, Ordering::Relaxed);
  }
}
