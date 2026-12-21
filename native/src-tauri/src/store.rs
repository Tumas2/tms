//! Downloads kept on the device, one folder per server id:
//!
//! servers/<serverId>/
//!   server.json     { id, name, url } as last connected
//!   app.json        the offline pages manifest { version, bridge, index, files } (GET /api/offline/app)
//!   downloads.json  the download list (see downloads.rs)
//!   progress.json   progress saved while away, not yet sent to the server
//!   packs/<itemId>.json
//!   files/...       every downloaded file at its server path, e.g. files/stream/<fileId>/master.m3u8
//!                   (plus <file>.type with its Content-Type, and <file>.part while downloading)

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Server {
  pub id: String,
  pub name: String,
  /// Origin, e.g. http://tms.lan:4100
  pub url: String,
}

/// GET /api/offline/app
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct AppManifest {
  pub version: String,
  /// The bridge level the pages are built for; missing = 1
  #[serde(default = "level_one")]
  pub bridge: u32,
  pub index: String,
  pub files: Vec<String>,
}

fn level_one() -> u32 {
  1
}

pub struct Store {
  pub root: PathBuf,
}

impl Store {
  pub fn open(app_data: &Path, server_id: &str) -> Result<Store, String> {
    if !safe_segment(server_id) {
      return Err("bad server id".into());
    }
    let root = app_data.join("servers").join(server_id);
    fs::create_dir_all(root.join("packs")).map_err(|e| e.to_string())?;
    fs::create_dir_all(root.join("files")).map_err(|e| e.to_string())?;
    Ok(Store { root })
  }

  pub fn read<T: DeserializeOwned>(&self, name: &str) -> Option<T> {
    let text = fs::read_to_string(self.root.join(name)).ok()?;
    serde_json::from_str(&text).ok()
  }

  /// Writes through a temporary file, so a crash never leaves half a file.
  pub fn write<T: Serialize>(&self, name: &str, value: &T) -> Result<(), String> {
    write_json(&self.root.join(name), value)
  }

  pub fn server(&self) -> Option<Server> {
    self.read("server.json")
  }

  pub fn app_manifest(&self) -> Option<AppManifest> {
    self.read("app.json")
  }

  // --- Packs ---

  pub fn pack(&self, item_id: &str) -> Option<Value> {
    if !safe_segment(item_id) {
      return None;
    }
    self.read(&format!("packs/{item_id}.json"))
  }

  pub fn save_pack(&self, item_id: &str, pack: &Value) -> Result<(), String> {
    if !safe_segment(item_id) {
      return Err("bad item id".into());
    }
    self.write(&format!("packs/{item_id}.json"), pack)
  }

  pub fn remove_pack(&self, item_id: &str) {
    if safe_segment(item_id) {
      let _ = fs::remove_file(self.root.join(format!("packs/{item_id}.json")));
    }
  }

  // --- Files ---

  /// The files folder for a server path. On a computer or TV box, videos (/stream/…) and books and
  /// podcasts (/original/…, /episode/…) may be kept on a drive of their own (desktop/storage.rs):
  /// `<place>/servers/<id>/files`. Everything else stays here.
  fn files_root(&self, top: &str) -> PathBuf {
    #[cfg(desktop)]
    {
      let kind = match top {
        "stream" => Some("videos"),
        "original" | "episode" => Some("audio"),
        _ => None,
      };
      if let (Some(kind), Some(servers), Some(id)) = (kind, self.root.parent(), self.root.file_name()) {
        if let Some(app_data) = servers.parent() {
          return crate::desktop::storage::dir(kind, app_data).join("servers").join(id).join("files");
        }
      }
    }
    let _ = top;
    self.root.join("files")
  }

  /// Where a server path is kept, or None if the path isn't safe (e.g. "..").
  pub fn file_path(&self, url_path: &str) -> Option<PathBuf> {
    let rest = url_path.strip_prefix('/')?;
    let mut path = self.files_root(rest.split('/').next().unwrap_or_default());
    for segment in rest.split('/') {
      if !safe_segment(segment) {
        return None;
      }
      path.push(segment);
    }
    Some(path)
  }

  /// The downloaded file and its Content-Type, if it's complete.
  pub fn file(&self, url_path: &str) -> Option<(PathBuf, String)> {
    let path = self.file_path(url_path)?;
    if !path.is_file() {
      return None;
    }
    let kind = fs::read_to_string(sidecar(&path, "type")).unwrap_or_else(|_| guess_type(&path).into());
    Some((path, kind))
  }

  pub fn has_file(&self, url_path: &str) -> bool {
    self.file_path(url_path).is_some_and(|p| p.is_file())
  }

  pub fn remove_file(&self, url_path: &str) {
    if let Some(path) = self.file_path(url_path) {
      let _ = fs::remove_file(&path);
      let _ = fs::remove_file(sidecar(&path, "type"));
      let _ = fs::remove_file(sidecar(&path, "part"));
      // Tidy empty folders up to files/
      let files = self.files_root(url_path.trim_start_matches('/').split('/').next().unwrap_or_default());
      let mut dir = path.parent().map(Path::to_path_buf);
      while let Some(d) = dir {
        if d == files || fs::remove_dir(&d).is_err() {
          break;
        }
        dir = d.parent().map(Path::to_path_buf);
      }
    }
  }

  /// Bytes used by this server's downloads (here, and on drives chosen for videos or books)
  pub fn used_bytes(&self) -> u64 {
    let own = self.root.join("files");
    let elsewhere: u64 = ["stream", "original"]
      .iter()
      .map(|top| self.files_root(top))
      .filter(|files| *files != own)
      .collect::<std::collections::BTreeSet<_>>()
      .iter()
      .map(|files| dir_size(files))
      .sum();
    dir_size(&self.root) + elsewhere
  }
}

pub fn sidecar(path: &Path, ext: &str) -> PathBuf {
  let mut name = path.as_os_str().to_owned();
  name.push(".");
  name.push(ext);
  PathBuf::from(name)
}

pub fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
  let tmp = sidecar(path, "tmp");
  let mut file = fs::File::create(&tmp).map_err(|e| e.to_string())?;
  file
    .write_all(&serde_json::to_vec(value).map_err(|e| e.to_string())?)
    .map_err(|e| e.to_string())?;
  file.sync_all().map_err(|e| e.to_string())?;
  fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// One path segment or id: no separators, no "." or "..", nothing odd.
pub fn safe_segment(s: &str) -> bool {
  !s.is_empty()
    && s != "."
    && s != ".."
    && s.len() <= 200
    && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.~%".contains(c))
}

fn guess_type(path: &Path) -> &'static str {
  match path.extension().and_then(|e| e.to_str()) {
    Some("m3u8") => "application/vnd.apple.mpegurl",
    Some("m4s") | Some("mp4") => "video/mp4",
    Some("vtt") => "text/vtt",
    Some("html") => "text/html; charset=utf-8",
    Some("js") => "text/javascript",
    Some("wasm") => "application/wasm",
    Some("svg") => "image/svg+xml",
    Some("woff2") => "font/woff2",
    Some("json") => "application/json",
    _ => "application/octet-stream",
  }
}

fn dir_size(dir: &Path) -> u64 {
  let Ok(entries) = fs::read_dir(dir) else { return 0 };
  entries
    .flatten()
    .map(|e| match e.metadata() {
      Ok(m) if m.is_dir() => dir_size(&e.path()),
      Ok(m) => m.len(),
      Err(_) => 0,
    })
    .sum()
}
