//! The native video player for the TV box: plays a video full screen in mpv, with the box's hardware
//! decoding, on top of TMS; when it closes, TMS is back. The video page starts it through
//! tmsApp.box.player and hears back how far it got ('tms-box-player' events). mpv's controls in TMS's look (box/mpv-tms.lua) and its keys
//! (box/mpv-input.conf) come with the app.

use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

const INPUT_CONF: &str = include_str!("../../../../box/mpv-input.conf");
const CONTROLS: &str = include_str!("../../../../box/mpv-tms.lua");
const FONT_REGULAR: &[u8] = include_bytes!("../../../../box/fonts/tms-figtree-latin-regular.ttf");
const FONT_BOLD: &[u8] = include_bytes!("../../../../box/fonts/tms-figtree-latin-bold.ttf");
// How often the position goes back to TMS while playing (it saves at most every 10 s anyway).
const REPORT_EVERY: f64 = 5.0;

pub struct Player {
  app: AppHandle,
  folder: PathBuf,
  socket: PathBuf,
  sessions: AtomicU64,
  current: Current,
}

/// The mpv that's playing, one at a time. Two starts at once (OK pressed twice) both ran before: the second took the
/// first one's place here, and the first played on behind it with nobody to stop it.
#[derive(Default)]
struct Current {
  // Held while a video starts or is stopped, so those come one after another.
  changing: Mutex<()>,
  process: Mutex<Option<(u64, Child)>>,
}

impl Current {
  /// Stops what plays, then starts the new one.
  fn replace(&self, start: impl FnOnce() -> Result<(u64, Child), String>) -> Result<u64, String> {
    let _changing = self.changing.lock().unwrap();
    self.kill();
    let (session, child) = start()?;
    *self.process.lock().unwrap() = Some((session, child));
    Ok(session)
  }

  fn stop(&self) {
    let _changing = self.changing.lock().unwrap();
    self.kill();
  }

  fn kill(&self) {
    if let Some((_, mut child)) = self.process.lock().unwrap().take() {
      let _ = child.kill();
      let _ = child.wait();
    }
  }

  /// Whether this session's mpv still runs (not another one's).
  fn alive(&self, session: u64) -> bool {
    self.process.lock().unwrap().as_mut().is_some_and(|(s, child)| *s == session && matches!(child.try_wait(), Ok(None)))
  }
}

impl Player {
  pub fn new(app: &AppHandle) -> Result<Arc<Player>, String> {
    let folder = app.path().app_data_dir().map_err(|e| e.to_string())?.join("player");
    std::fs::create_dir_all(folder.join("fonts")).map_err(|e| e.to_string())?;
    std::fs::write(folder.join("mpv-input.conf"), INPUT_CONF).map_err(|e| e.to_string())?;
    std::fs::write(folder.join("mpv-tms.lua"), CONTROLS).map_err(|e| e.to_string())?;
    std::fs::write(folder.join("fonts/tms-figtree-latin-regular.ttf"), FONT_REGULAR).map_err(|e| e.to_string())?;
    std::fs::write(folder.join("fonts/tms-figtree-latin-bold.ttf"), FONT_BOLD).map_err(|e| e.to_string())?;
    let runtime = std::env::var_os("XDG_RUNTIME_DIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/tmp"));
    Ok(Arc::new(Player { app: app.clone(), folder, socket: runtime.join("tms-mpv.sock"), sessions: AtomicU64::new(0), current: Current::default() }))
  }

  fn emit(&self, session: u64, mut event: Value) {
    event["session"] = json!(session);
    let script = format!("window.dispatchEvent(new CustomEvent('tms-box-player', {{ detail: {event} }}))");
    for webview in self.app.webview_windows().values() {
      let _ = webview.eval(&script);
    }
  }

  /// options: url, start (seconds), title, context (the show or channel), audio (the viewer's
  /// language as codes, e.g. ["en", "eng"]), pad (the controller's name), next ({label, title}),
  /// autoplay, subtitles [{url, label, language}]. → the session number.
  pub fn play(self: &Arc<Self>, options: &Value) -> Result<u64, String> {
    let session = self.current.replace(|| self.start(options))?;
    let subtitles = options["subtitles"].as_array().cloned().unwrap_or_default();
    let me = self.clone();
    std::thread::spawn(move || me.follow(session, subtitles));
    Ok(session)
  }

  fn start(&self, options: &Value) -> Result<(u64, Child), String> {
    let url = options["url"].as_str().filter(|u| u.starts_with("http://") || u.starts_with("https://")).ok_or("Only addresses on the network can be played")?;
    let start = options["start"].as_f64().unwrap_or(0.0).max(0.0);
    let title = options["title"].as_str().unwrap_or_default();
    let context = options["context"].as_str().unwrap_or_default();
    let audio: Vec<String> = options["audio"].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|c| c.chars().all(char::is_alphabetic)).map(str::to_string).collect();
    let pad = options["pad"].as_str().filter(|p| !p.is_empty()).map(str::to_string).or_else(super::pads::first_gamepad_name).unwrap_or_default();
    let next = &options["next"];
    let _ = std::fs::remove_file(&self.socket);
    // Decoding and how mpv reads TMS's video: this device's profile (native/profiles.json). The Pi's
    // FFmpeg 7.1 can't seek in TMS's HLS lists, so there mpv gets the files themselves (direct_files).
    if let Some(end) = url.find("://").and_then(|i| url[i + 3..].find('/').map(|j| i + 3 + j)) {
      super::profile::refresh(&url[..end]);
    }
    // Downloads played away from home come from the app's offline server, which wants its key.
    let cookie = crate::local_cookie(&self.app.state::<crate::AppState>(), url);
    let profile = super::profile::resolve(None);
    // An HDR or 10-bit video's SDR copy, when the page gives one and this device plays those badly (mpv.prefer_sdr:
    // the Pi 4 draws 10-bit at about 19 frames a second).
    let url = match options["sdr"].as_str().filter(|u| u.starts_with("http://") || u.starts_with("https://")) {
      Some(sdr) if profile.flag("mpv.prefer_sdr") => sdr,
      _ => url,
    };
    let hwdec = format!("--hwdec={}", profile.get("mpv.hwdec").unwrap_or("auto-safe"));
    // How it draws (vo) and mpv's own profile (the Pi: gpu-next, fast), when the profile says.
    let drawing: Vec<String> = [("mpv.vo", "--vo"), ("mpv.profile", "--profile")]
      .iter()
      .filter_map(|(key, flag)| profile.get(key).map(|v| format!("{flag}={v}")))
      .collect();
    let (url, audio_files) = match profile.flag("mpv.direct_files").then(|| direct_files(url, cookie.as_deref())).flatten() {
      Some((video, audio)) => (video, audio),
      None => (url.to_string(), Vec::new()),
    };
    // Every video's own log, kept, so a stutter or an error can be looked into afterwards:
    // <app data>/player/logs/<unix time>.log.
    let logs = self.folder.join("logs");
    let _ = std::fs::create_dir_all(&logs);
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let log_file = logs.join(format!("{stamp}.log"));
    let child = Command::new("mpv")
      .args(audio_files.iter().map(|a| format!("--audio-file={a}")))
      .args(&drawing)
      .args(cookie.iter().map(|c| format!("--http-header-fields=Cookie: {c}")))
      .args(["--no-config", "--fs", &hwdec, "--force-window=immediate", "--keep-open=no", "--idle=no", "--input-default-bindings=no"])
      .arg(format!("--input-conf={}", self.folder.join("mpv-input.conf").display()))
      .arg("--input-gamepad=yes")
      .arg(format!("--input-ipc-server={}", self.socket.display()))
      .arg(format!("--force-media-title={title}"))
      .arg("--background-color=#16171a")
      // mpv's own messages and controls are off (its controls showed over TMS's when the mouse moved);
      // mpv-tms.lua draws the controls. The mouse pointer hides after 2 s still (kept for people with a mouse).
      .args(["--osd-level=0", "--osc=no", "--cursor-autohide=2000"])
      .arg(format!("--script={}", self.folder.join("mpv-tms.lua").display()))
      .arg(format!("--osd-fonts-dir={}", self.folder.join("fonts").display()))
      .arg("--sub-font-size=46")
      .args(["--cache=yes".to_string(), format!("--demuxer-max-bytes={}MiB", buffer_mib(&url))])
      // Prepared files end with an index (app/media/mp4-index.ts): read it instead of the whole piece list, so a film
      // starts in about 2 s rather than 30 (a long film on the Pi).
      .arg("--demuxer-lavf-o=use_mfra_for=pts")
      .arg(format!("--log-file={}", log_file.display()))
      .arg(format!("--start=+{start:.1}"))
      .arg(&url)
      .env("TMS_TITLE", title)
      .env("TMS_CONTEXT", context)
      .env("TMS_AUDIO_LANG", audio.join(","))
      .env("TMS_PAD", pad)
      .env("TMS_NEXT_LABEL", next["label"].as_str().unwrap_or_default())
      .env("TMS_NEXT_TITLE", next["title"].as_str().unwrap_or_default())
      .env("TMS_LENGTH", options["length"].as_f64().map(|l| format!("{l:.3}")).unwrap_or_default())
      .env("TMS_AUTOPLAY", if options["autoplay"] == json!(false) { "no" } else { "yes" })
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .spawn()
      .map_err(|e| format!("The player didn't start: {e}"))?;
    Ok((self.sessions.fetch_add(1, Ordering::SeqCst) + 1, child))
  }

  pub fn stop(&self) {
    self.current.stop();
  }

  /// Talks to mpv over its socket: adds the subtitles, follows the position, and says when it ends.
  fn follow(&self, session: u64, subtitles: Vec<Value>) {
    let mut stream = None;
    for _ in 0..100 {
      if !self.current.alive(session) {
        break;
      }
      if let Ok(s) = UnixStream::connect(&self.socket) {
        // The next video uses the same socket.
        stream = self.current.alive(session).then_some(s);
        break;
      }
      std::thread::sleep(Duration::from_millis(100));
    }
    let (mut position, mut duration, mut ended) = (0.0f64, None::<f64>, false);
    if let Some(stream) = stream {
      let mut writer = stream.try_clone().expect("socket");
      let mut send = |command: Value| {
        let _ = writer.write_all(format!("{}\n", json!({ "command": command })).as_bytes());
      };
      send(json!(["observe_property", 1, "time-pos"]));
      send(json!(["observe_property", 2, "duration"]));
      send(json!(["observe_property", 3, "pause"]));
      let mut reported = 0.0f64;
      for line in BufReader::new(stream).lines() {
        let Ok(line) = line else { break };
        let Ok(message) = serde_json::from_str::<Value>(&line) else { continue };
        let name = message["name"].as_str().unwrap_or_default();
        match message["event"].as_str().unwrap_or_default() {
          "property-change" => {
            if name == "time-pos" {
              if let Some(p) = message["data"].as_f64() {
                position = p;
                if (position - reported).abs() >= REPORT_EVERY {
                  reported = position;
                  self.emit(session, json!({ "type": "progress", "position": position, "duration": duration }));
                }
              }
            } else if name == "duration" {
              duration = message["data"].as_f64().or(duration);
            } else if name == "pause" && message["data"] == json!(true) {
              self.emit(session, json!({ "type": "progress", "position": position, "duration": duration, "paused": true }));
            }
          }
          // Subtitles can only be added once the video is loaded. "auto": added, not shown (as in
          // the browser's player); s, or X on a controller, turns them on.
          "file-loaded" => {
            for sub in &subtitles {
              if let Some(url) = sub["url"].as_str() {
                send(json!(["sub-add", url, "auto", sub["label"].as_str().unwrap_or_default(), sub["language"].as_str().unwrap_or_default()]));
              }
            }
          }
          "client-message" if message["args"] == json!(["tms-next"]) => {
            self.emit(session, json!({ "type": "next", "position": position, "duration": duration }));
          }
          "end-file" => {
            ended = message["reason"] == json!("eof");
            if message["reason"] == json!("error") {
              let text = message["file_error"].as_str().unwrap_or("Playback failed");
              self.emit(session, json!({ "type": "error", "position": position, "duration": duration, "message": text }));
            }
          }
          _ => {}
        }
      }
    }
    while self.current.alive(session) {
      std::thread::sleep(Duration::from_millis(50));
    }
    if ended {
      self.emit(session, json!({ "type": "ended", "position": duration.unwrap_or(position), "duration": duration }));
    }
    self.emit(session, json!({ "type": "closed", "position": position, "duration": duration, "ended": ended }));
  }
}

/// TMS's prepared video as its files: the picture's and each sound track's (every HLS list is one
/// fMP4 file read in byte ranges). None when it isn't laid out that way.
fn direct_files(master_url: &str, cookie: Option<&str>) -> Option<(String, Vec<String>)> {
  let base = &master_url[..master_url.rfind('/')? + 1];
  let get = |url: &str| {
    let mut request = ureq::get(url);
    if let Some(cookie) = cookie {
      request = request.header("Cookie", cookie);
    }
    request.call().ok()?.body_mut().read_to_string().ok()
  };
  // The one file a list reads from: its EXT-X-MAP, and every part from the same file.
  let file_of = |list: &str| -> Option<String> {
    let text = get(&format!("{base}{list}"))?;
    let map = text.lines().find_map(|l| l.strip_prefix("#EXT-X-MAP:URI=\"")?.split('"').next())?.to_string();
    let parts_elsewhere = text.lines().any(|l| !l.is_empty() && !l.starts_with('#') && l != map);
    (!map.contains('/') && !parts_elsewhere).then(|| format!("{base}{map}"))
  };
  let master = get(master_url)?;
  let mut lines = master.lines();
  let mut video = None;
  let mut audio = Vec::new();
  while let Some(line) = lines.next() {
    if line.starts_with("#EXT-X-MEDIA:") && line.contains("TYPE=AUDIO") {
      let uri = line.split("URI=\"").nth(1)?.split('"').next()?;
      audio.push(file_of(uri)?);
    } else if line.starts_with("#EXT-X-STREAM-INF:") && video.is_none() {
      video = Some(file_of(lines.next()?)?);
    }
  }
  Some((video?, audio))
}

/// How much video mpv keeps loaded ahead, in MiB (on a box whose TMS is elsewhere, Wi-Fi at the TV can be too little
/// for a 12 Mbit/s Blu-ray copy). A quarter of the memory, so a
/// 2 GB Pi keeps about 500 MiB (≈ 5 minutes of such a film) and a 4 GB one about 1 GiB, leaving room for the app, TMS
/// and any converting; at most 2 GiB. TMS on this same box: no network in between, so the old 200 MiB is plenty.
fn buffer_mib(url: &str) -> u64 {
  let local = ["//localhost", "//127.0.0.1", "//[::1]"].iter().any(|host| url.contains(host));
  if local {
    return 200;
  }
  buffer_for_memory(total_memory_mib())
}

fn buffer_for_memory(total_mib: Option<u64>) -> u64 {
  match total_mib {
    Some(total) => (total / 4).clamp(200, 2048),
    None => 200,
  }
}

/// MemTotal from /proc/meminfo, in MiB.
fn total_memory_mib() -> Option<u64> {
  let text = std::fs::read_to_string("/proc/meminfo").ok()?;
  let kib: u64 = text.lines().find(|l| l.starts_with("MemTotal:"))?.split_whitespace().nth(1)?.parse().ok()?;
  Some(kib / 1024)
}

#[cfg(test)]
mod current_tests {
  use super::Current;
  use std::process::Command;
  use std::sync::Arc;

  fn running(pid: u32) -> bool {
    std::path::Path::new(&format!("/proc/{pid}")).exists()
  }

  #[test]
  fn two_starts_at_once_leave_one_playing_and_stop_leaves_none() {
    let current = Arc::new(Current::default());
    let starts: Vec<_> = (1..=4u64)
      .map(|session| {
        let current = current.clone();
        std::thread::spawn(move || {
          let mut pid = 0;
          current
            .replace(|| {
              // As long as a real start takes to ask TMS for the video's files.
              std::thread::sleep(std::time::Duration::from_millis(50));
              let child = Command::new("sleep").arg("30").spawn().map_err(|e| e.to_string())?;
              pid = child.id();
              Ok((session, child))
            })
            .unwrap();
          (session, pid)
        })
      })
      .collect();
    let started: Vec<_> = starts.into_iter().map(|t| t.join().unwrap()).collect();
    let alive: Vec<_> = started.iter().filter(|(_, pid)| running(*pid)).collect();
    assert_eq!(alive.len(), 1);
    assert!(started.iter().all(|(session, _)| current.alive(*session) == (*session == alive[0].0)));
    current.stop();
    assert!(started.iter().all(|(_, pid)| !running(*pid)));
  }
}

#[cfg(test)]
mod buffer_tests {
  use super::{buffer_for_memory, buffer_mib};

  #[test]
  fn a_quarter_of_the_memory_between_200_mib_and_2_gib() {
    assert_eq!(buffer_for_memory(Some(1850)), 462);
    assert_eq!(buffer_for_memory(Some(3795)), 948);
    assert_eq!(buffer_for_memory(Some(7800)), 1950);
    assert_eq!(buffer_for_memory(Some(16000)), 2048);
    assert_eq!(buffer_for_memory(Some(512)), 200);
    assert_eq!(buffer_for_memory(None), 200);
  }

  #[test]
  fn tms_on_this_box_keeps_the_small_buffer() {
    assert_eq!(buffer_mib("http://localhost:4100/stream/x/master.m3u8"), 200);
    assert_eq!(buffer_mib("http://127.0.0.1:4100/stream/x/master.m3u8"), 200);
  }
}

