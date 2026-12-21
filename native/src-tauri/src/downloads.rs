//! Downloads to the device ("Download to phone"). One item at a time, in a background thread;
//! a dropped connection is retried and carries on where it stopped (see fetch.rs).

use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::fetch::{self, Cancelled, FetchError};
use crate::store::{Server, Store};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
  /// Another version: being made on the server (see `preparing`)
  Preparing,
  Queued,
  Downloading,
  Done,
  Failed,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Download {
  pub item_id: String,
  pub user_id: Option<String>,
  pub status: Status,
  pub added_at: u64,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub error: Option<String>,
  /// "full", "720p", "sdr" or "720p-sdr"
  #[serde(default = "full_quality")]
  pub quality: String,
  /// While the version is being made: { status, progress } from the server
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub preparing: Option<Value>,
  /// Kept lists ('playlist:<id>', kept.rs) it's on the device for
  #[serde(default, skip_serializing_if = "Vec::is_empty")]
  pub lists: Vec<String>,
  /// Downloaded on its own (a song, album, artist…): stays when its lists drop it. None: from
  /// before kept lists, where it came from isn't known.
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub own: Option<bool>,
  /// When it dropped off its last kept list (ms): removed a day later unless it's back in one
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub dropped_at: Option<u64>,
  /// When it last failed (ms): the background sync leaves it for a while (recently_failed)
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub failed_at: Option<u64>,
}

/// How long the background sync leaves a failed download before trying it again: one that can't
/// work (a podcast's file gone from its host) would otherwise hold up the others, retrying for 15
/// minutes, every run. Opening the app tries them all again, as before.
const FAILED_PAUSE_MS: u64 = 6 * 60 * 60 * 1000;

impl Download {
  pub fn recently_failed(&self, now: u64) -> bool {
    self.status == Status::Failed && self.failed_at.is_some_and(|at| now.saturating_sub(at) < FAILED_PAUSE_MS)
  }

  /// Removed by hand: whether that means "not on this device any more" (unwanted). Not when it was
  /// already going because its last kept list was let go (a playlist deleted from the phone: the page
  /// unkeeps it, then removes its songs), so downloading that playlist again brings them all back.
  pub fn unwanted_when_removed(&self) -> bool {
    !(self.lists.is_empty() && self.dropped_at.is_some())
  }
}

// Deleted by hand stays deleted, on that device only: deleting something means it isn't wanted on
// that device any more. Remembered per server in unwanted.json:
// no kept list downloads it again here (kept.rs, and the page's own list downloads); other devices
// and TMS are untouched. Downloading it again by hand, on its own, clears the mark.
const UNWANTED: &str = "unwanted.json";

pub fn unwanted(store: &Store) -> HashSet<String> {
  store.read::<Vec<String>>(UNWANTED).unwrap_or_default().into_iter().collect()
}

fn set_unwanted(store: &Store, item_id: &str, on: bool) {
  let mut all: Vec<String> = store.read(UNWANTED).unwrap_or_default();
  if all.iter().any(|id| id == item_id) == on {
    return;
  }
  if on {
    all.push(item_id.to_string());
  } else {
    all.retain(|id| id != item_id);
  }
  let _ = store.write(UNWANTED, &all);
}

fn full_quality() -> String {
  "full".into()
}

pub const SMALL: &str = "720p";
/// An HDR or 10-bit video's SDR copy, made on the server on request like 720p.
pub const SDR: &str = "sdr";
/// The two together: 720p in normal colours
pub const SMALL_SDR: &str = "720p-sdr";

/// Whether it's a version that the server may have to make first
fn is_made(quality: &str) -> bool {
  quality == SMALL || quality == SDR || quality == SMALL_SDR
}

/// How often a version being made is checked on
const PREPARING_CHECK: Duration = Duration::from_secs(30);

/// Items whose 720p version should be deleted from the server, kept until that's done
const SERVER_DELETES: &str = "server-deletes.json";

/// Versions made for a download here that this device has now, or doesn't want any more: the server is told, and
/// deletes its copy. Kept until that's done.
const SERVER_RELEASES: &str = "server-releases.json";

#[derive(Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Release {
  item_id: String,
  quality: String,
}

/// This device's name for the server, made up once: a version two devices download is deleted when both have it.
fn device(store: &Store) -> String {
  if let Some(name) = store.read::<String>("device.json") {
    return name;
  }
  let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
  let name = format!("{nanos:x}");
  let _ = store.write("device.json", &name);
  name
}

pub fn pack_url(server: &Server, item_id: &str, user_id: Option<&str>, quality: &str) -> String {
  let mut query = Vec::new();
  if let Some(user) = user_id {
    query.push(format!("user={user}"));
  }
  if is_made(quality) {
    query.push(format!("quality={quality}"));
  }
  let mut url = format!("{}/api/offline/pack/{}", server.url, item_id);
  if !query.is_empty() {
    url += &format!("?{}", query.join("&"));
  }
  url
}

#[derive(Serialize, Deserialize)]
struct PackFile {
  path: String,
  from: String,
  size: Option<u64>,
}

/// How long a download keeps retrying a lost connection before it's marked failed.
/// Failed downloads start again the next time the app connects to the server.
const GIVE_UP_AFTER: Duration = Duration::from_secs(15 * 60);

#[derive(Default)]
struct State {
  store: Option<Arc<Store>>,
  /// The connected server. Nothing downloads without one.
  server: Option<Server>,
  items: Vec<Download>,
  /// Bumped to stop the transfer in progress (item removed, server changed)
  generation: u64,
  /// (item id, file path, bytes in that file so far)
  active: Option<(String, String, u64)>,
  /// Started by the background sync: no "Downloading to phone" notification for these
  quiet: HashSet<String>,
  /// The server was set by the background sync (not the app), which lets it go when it's done
  by_background: bool,
}

pub struct Downloads {
  /// None while only the background sync runs (no activity, Android's SyncWorker)
  app: Mutex<Option<AppHandle>>,
  state: Mutex<State>,
  wake: Condvar,
  last_notice: Mutex<Instant>,
}

static SHARED: OnceLock<Arc<Downloads>> = OnceLock::new();

impl Downloads {
  /// The one list of downloads in this process: the app's, and the background sync's when it runs
  /// with the app closed (both write downloads.json). The app attaches itself when it starts.
  pub fn shared() -> Arc<Downloads> {
    SHARED.get_or_init(Downloads::new).clone()
  }

  pub fn attach(&self, app: AppHandle) {
    *self.app.lock().unwrap() = Some(app);
  }

  fn new() -> Arc<Downloads> {
    let downloads = Arc::new(Downloads {
      app: Mutex::new(None),
      state: Mutex::new(State::default()),
      wake: Condvar::new(),
      last_notice: Mutex::new(Instant::now()),
    });
    let worker = downloads.clone();
    std::thread::spawn(move || worker.run());
    let checker = downloads.clone();
    std::thread::spawn(move || loop {
      std::thread::sleep(PREPARING_CHECK);
      checker.check_preparing();
    });
    downloads
  }

  /// Switches to a server's store. `server` is Some when connected (downloads may run),
  /// None when the app shows the offline pages.
  pub fn activate(&self, store: Arc<Store>, server: Option<Server>) {
    self.switch(store, server, false);
  }

  /// The background sync connects while the app isn't (background.rs)
  pub fn activate_background(&self, store: Arc<Store>, server: Server) {
    self.switch(store, Some(server), true);
  }

  /// The background sync is done: as it was before, unless the app connected meanwhile.
  pub fn release_background(&self, server_id: &str) {
    let store = {
      let s = self.state.lock().unwrap();
      if !s.by_background || s.server.as_ref().is_none_or(|x| x.id != server_id) {
        return;
      }
      s.store.clone()
    };
    if let Some(store) = store {
      self.activate(store, None);
    }
  }

  fn switch(&self, store: Arc<Store>, server: Option<Server>, by_background: bool) {
    let mut s = self.state.lock().unwrap();
    s.by_background = by_background;
    let same_store = s.store.as_ref().is_some_and(|old| old.root == store.root);
    if !same_store {
      s.items = store.read("downloads.json").unwrap_or_default();
      s.generation += 1;
    }
    if server.is_none() {
      s.generation += 1;
    }
    s.store = Some(store);
    s.server = server;
    drop(s);
    self.wake.notify_all();
    self.notify(true);
  }

  pub fn store(&self) -> Option<Arc<Store>> {
    self.state.lock().unwrap().store.clone()
  }

  pub fn server(&self) -> Option<Server> {
    self.state.lock().unwrap().server.clone()
  }

  pub fn items(&self) -> Vec<Download> {
    self.state.lock().unwrap().items.clone()
  }

  /// [{ itemId, status, bytesDone, bytesTotal, addedAt, error?, pack }]
  pub fn list(&self) -> Vec<Value> {
    let s = self.state.lock().unwrap();
    let Some(store) = s.store.clone() else { return Vec::new() };
    s.items
      .iter()
      .map(|item| {
        let pack = store.pack(&item.item_id);
        let (mut done, total) = pack.as_ref().map(|p| bytes(&store, p)).unwrap_or((0, 0));
        if let Some((id, _, file_bytes)) = &s.active {
          if *id == item.item_id {
            done += file_bytes;
          }
        }
        let mut value = serde_json::to_value(item).unwrap();
        value["bytesDone"] = json!(done);
        value["bytesTotal"] = json!(total);
        value["pack"] = pack.unwrap_or(Value::Null);
        value
      })
      .collect()
  }

  /// Fetches the item's pack from the connected server and queues its files. For another version, asks
  /// the server to make it first; the item waits as 'preparing' until it's made.
  /// `list`: started for a kept list (kept.rs); without one it's downloaded on its own. `quiet`:
  /// started by the background sync.
  pub fn start(&self, item_id: &str, user_id: Option<String>, quality: &str, list: Option<&str>, quiet: bool) -> Result<(), String> {
    if quality != "full" && !is_made(quality) {
      return Err(format!("Unknown quality {quality}"));
    }
    let (store, server) = {
      let s = self.state.lock().unwrap();
      (s.store.clone(), s.server.clone())
    };
    let (Some(store), Some(server)) = (store, server) else {
      return Err("Not connected to the server".into());
    };
    match list {
      // Deleted by hand here: a list doesn't bring it back
      Some(_) if unwanted(&store).contains(item_id) => return Ok(()),
      Some(_) => {}
      None => set_unwanted(&store, item_id, false),
    }
    let agent = fetch::agent();

    // The other quality's files are at the same paths: start over
    if self.items().iter().any(|i| i.item_id == item_id && i.quality != quality) {
      self.remove(item_id, false);
    }

    if is_made(quality) {
      if quality == SMALL {
        unmark_server_delete(&store, item_id);
      }
      unmark_release(&store, item_id, quality);
      let ask = match quality {
        SMALL => "small",
        SDR => "sdr",
        _ => "small-sdr",
      };
      let url = format!("{}/api/offline/{}/{}?device={}", server.url, ask, item_id, device(&store));
      let (status, answer) = fetch::post_empty(&agent, &url)?;
      match status {
        200..=299 => {}
        400 if quality != SMALL => return Err("This has no SDR copy".into()),
        400 => return Err("This has no smaller version".into()),
        404 => return Err("Not found on the server".into()),
        s => return Err(answer["error"].as_str().map(String::from).unwrap_or(format!("The server answered {s}"))),
      }
    }

    let (status, pack) = fetch::get_json(&agent, &pack_url(&server, item_id, user_id.as_deref(), quality))?;
    let mut preparing = None;
    match (status, pack["preparing"].as_bool()) {
      (200, _) => store.save_pack(item_id, &pack)?,
      (409, Some(true)) => {
        if let Some(error) = preparing_failed(&pack) {
          return Err(error);
        }
        preparing = Some(json!({ "status": pack["status"], "progress": pack["progress"] }));
      }
      (409, _) => return Err("Not ready to download yet".into()),
      (404, _) => return Err("Not found on the server".into()),
      (s, _) => return Err(format!("The server answered {s}")),
    }
    let status = if preparing.is_some() { Status::Preparing } else { Status::Queued };
    // Made again: what's left of a download that failed is from the one before, and doesn't fit the new files
    if preparing.is_some() && store.pack(item_id).is_some() && self.items().iter().any(|i| i.item_id == item_id && i.status != Status::Done) {
      self.forget(item_id);
    }

    let mut s = self.state.lock().unwrap();
    if quiet {
      s.quiet.insert(item_id.to_string());
    } else {
      s.quiet.remove(item_id);
    }
    if let Some(item) = s.items.iter_mut().find(|i| i.item_id == item_id) {
      item.user_id = user_id;
      if let Some(list) = list {
        if !item.lists.iter().any(|x| x == list) {
          item.lists.push(list.to_string());
        }
        item.dropped_at = None;
      }
      let complete = preparing.is_none() && store.pack(item_id).is_some_and(|p| all_files_present(&store, &p));
      if item.status != Status::Done || !complete {
        item.status = status;
        item.error = None;
        item.preparing = preparing;
      }
    } else {
      s.items.push(Download {
        item_id: item_id.to_string(),
        user_id,
        status,
        added_at: now_ms(),
        error: None,
        quality: quality.to_string(),
        preparing,
        lists: list.map(String::from).into_iter().collect(),
        own: Some(list.is_none()),
        dropped_at: None,
        failed_at: None,
      });
    }
    save(&store, &s.items);
    drop(s);
    self.wake.notify_all();
    self.notify(true);
    Ok(())
  }

  /// Asks the server about every version being made. Made → its files are queued;
  /// failed → the download fails with the server's reason.
  pub fn check_preparing(&self) {
    let (store, server, waiting) = {
      let s = self.state.lock().unwrap();
      let waiting: Vec<Download> = s.items.iter().filter(|i| i.status == Status::Preparing).cloned().collect();
      (s.store.clone(), s.server.clone(), waiting)
    };
    let (Some(store), Some(server)) = (store, server) else { return };
    let agent = fetch::agent();
    for item in waiting {
      let url = pack_url(&server, &item.item_id, item.user_id.as_deref(), &item.quality);
      let Ok((status, answer)) = fetch::get_json(&agent, &url) else { continue };
      let change: (Status, Option<String>, Option<Value>) = match (status, answer["preparing"].as_bool()) {
        (200, _) => {
          if store.save_pack(&item.item_id, &answer).is_err() {
            continue;
          }
          (Status::Queued, None, None)
        }
        (409, Some(true)) => match preparing_failed(&answer) {
          Some(error) => (Status::Failed, Some(error), None),
          None => (
            Status::Preparing,
            None,
            Some(json!({ "status": answer["status"], "progress": answer["progress"] })),
          ),
        },
        (409, _) => (Status::Failed, Some("Not ready to download yet".into()), None),
        (404, _) => (Status::Failed, Some("Not found on the server".into()), None),
        _ => continue,
      };

      let mut s = self.state.lock().unwrap();
      // It may have been removed or started again meanwhile
      let Some(current) = s.items.iter_mut().find(|i| i.item_id == item.item_id && i.status == Status::Preparing)
      else {
        continue;
      };
      if current.status == change.0 && current.error == change.1 && current.preparing == change.2 {
        continue;
      }
      (current.status, current.error, current.preparing) = change;
      save(&store, &s.items);
      drop(s);
      self.wake.notify_all();
      self.notify(true);
    }
  }

  /// Stops the download (if running) and deletes the item's pack and files.
  /// Files another item still uses (a show's images) stay. With `delete_from_server`, the
  /// server's 720p version is deleted too (now, or on the next connect).
  /// The page's Delete (tmsApp.downloads.remove): also marks it unwanted on this device
  pub fn remove_by_hand(&self, item_id: &str, delete_from_server: bool) {
    if let (Some(item), Some(store)) = (self.items().into_iter().find(|i| i.item_id == item_id), self.store()) {
      if item.unwanted_when_removed() {
        set_unwanted(&store, item_id, true);
      }
    }
    self.remove(item_id, delete_from_server);
  }

  pub fn remove(&self, item_id: &str, delete_from_server: bool) {
    let item = self.items().into_iter().find(|i| i.item_id == item_id);
    self.forget(item_id);
    let (Some(store), server) = (self.store(), self.server()) else { return };
    if delete_from_server {
      mark_server_delete(&store, item_id);
    }
    // Stopped before it was all here: the server needn't make or keep it for this device
    let release = item.filter(|i| is_made(&i.quality) && i.status != Status::Done);
    if let Some(item) = &release {
      mark_release(&store, item_id, &item.quality);
    }
    if let (true, Some(server)) = (delete_from_server || release.is_some(), server) {
      std::thread::spawn(move || send_server_deletes(&fetch::agent(), &store, &server));
    }
  }

  /// Takes the item off the device, without telling the server anything.
  fn forget(&self, item_id: &str) {
    let mut s = self.state.lock().unwrap();
    let Some(store) = s.store.clone() else { return };
    if s.active.as_ref().is_some_and(|(id, _, _)| id == item_id) {
      s.generation += 1;
    }
    s.items.retain(|i| i.item_id != item_id);
    save(&store, &s.items);

    let still_used: HashSet<String> = s
      .items
      .iter()
      .filter_map(|i| store.pack(&i.item_id))
      .flat_map(|p| pack_files(&p).into_iter().map(|f| f.path))
      .collect();
    if let Some(pack) = store.pack(item_id) {
      for file in pack_files(&pack) {
        if !still_used.contains(&file.path) {
          store.remove_file(&file.path);
        }
      }
    }
    store.remove_pack(item_id);
    drop(s);
    self.notify(true);
  }

  /// Changes a download's kept lists (kept.rs); false if it isn't on the device.
  pub fn set_lists(&self, item_id: &str, lists: Vec<String>, own: Option<bool>, dropped_at: Option<u64>) -> bool {
    let mut s = self.state.lock().unwrap();
    let Some(store) = s.store.clone() else { return false };
    let Some(item) = s.items.iter_mut().find(|i| i.item_id == item_id) else { return false };
    if item.lists == lists && item.own == own && item.dropped_at == dropped_at {
      return true;
    }
    item.lists = lists;
    item.own = own;
    item.dropped_at = dropped_at;
    save(&store, &s.items);
    true
  }

  /// Whether anything is downloading or queued (the background sync waits for it).
  pub fn busy(&self) -> bool {
    let s = self.state.lock().unwrap();
    s.server.is_some() && s.items.iter().any(|i| matches!(i.status, Status::Queued | Status::Downloading))
  }

  /// Queues again what failed or is missing files (after reconnecting). `background`: not what
  /// failed recently (FAILED_PAUSE_MS).
  pub fn requeue_unfinished(&self, background: bool) {
    let mut s = self.state.lock().unwrap();
    let Some(store) = s.store.clone() else { return };
    let now = now_ms();
    for item in s.items.iter_mut() {
      if background && item.recently_failed(now) {
        continue;
      }
      let complete = store.pack(&item.item_id).is_some_and(|p| all_files_present(&store, &p));
      // A version that failed on the server has no pack: it stays failed
      let has_pack = store.pack(&item.item_id).is_some();
      if (item.status == Status::Failed && has_pack) || (item.status == Status::Done && !complete) {
        item.status = Status::Queued;
        item.error = None;
      }
    }
    save(&store, &s.items);
    drop(s);
    self.wake.notify_all();
    self.notify(true);
  }

  /// A DOM event with details, on every page (e.g. 'tms-sync').
  pub fn emit_event(&self, name: &str, detail: &Value) {
    let script = format!("window.dispatchEvent(new CustomEvent({}, {{ detail: {detail} }}))", serde_json::to_string(name).unwrap());
    let Some(app) = self.app.lock().unwrap().clone() else { return };
    for webview in app.webview_windows().values() {
      let _ = webview.eval(&script);
    }
  }

  /// Tells every page that the list changed (the DOM event 'tms-downloads').
  /// Progress updates are limited to two a second.
  pub fn notify(&self, always: bool) {
    {
      let mut last = self.last_notice.lock().unwrap();
      if !always && last.elapsed() < Duration::from_millis(500) {
        return;
      }
      *last = Instant::now();
    }
    self.update_keep_alive();
    let Some(app) = self.app.lock().unwrap().clone() else { return };
    for webview in app.webview_windows().values() {
      let _ = webview.eval("window.dispatchEvent(new Event('tms-downloads'))");
    }
  }

  /// Keeps the app awake (Android foreground service) while connected and anything is
  /// downloading, queued, or being made on the server; with the screen off the app would
  /// otherwise be frozen and never notice that a version is ready. Not for what the background
  /// sync started: it should show no notifications, and its worker keeps the app awake.
  fn update_keep_alive(&self) {
    let Some(app) = self.app.lock().unwrap().clone() else { return };
    let notice = {
      let s = self.state.lock().unwrap();
      let busy = |status: Status| s.items.iter().any(|i| i.status == status && !s.quiet.contains(&i.item_id));
      if s.server.is_none() {
        None
      } else if busy(Status::Downloading) || busy(Status::Queued) {
        Some("Downloading to phone".to_string())
      } else if let Some(item) = s.items.iter().find(|i| i.status == Status::Preparing) {
        let progress = item.preparing.as_ref().and_then(|p| p["progress"].as_f64());
        Some(match progress {
          Some(p) => format!("Preparing on the server · {}%", (p * 100.0).round() as u32),
          None => "Waiting to be prepared on the server".to_string(),
        })
      } else {
        None
      }
    };
    crate::keep_alive(&app, notice);
  }

  // --- Worker ---

  fn run(self: Arc<Self>) {
    loop {
      let (store, server, item_id, generation) = {
        let mut s = self.state.lock().unwrap();
        loop {
          let next = s
            .items
            .iter()
            .filter(|i| matches!(i.status, Status::Queued | Status::Downloading))
            .min_by_key(|i| (i.status != Status::Downloading, i.added_at))
            .map(|i| i.item_id.clone());
          match (s.store.clone(), s.server.clone(), next) {
            (Some(store), Some(server), Some(id)) => break (store, server, id, s.generation),
            _ => {
              drop(s);
              self.update_keep_alive();
              s = self.wake.wait(self.state.lock().unwrap()).unwrap();
            }
          }
        }
      };

      self.set_status(&store, &item_id, Status::Downloading, None);
      let result = self.download_item(&store, &server, &item_id, generation);
      let mut s = self.state.lock().unwrap();
      s.active = None;
      drop(s);
      match result {
        Ok(()) => {
          self.set_status(&store, &item_id, Status::Done, None);
          self.release_made(&store, &server, &item_id);
        }
        Err(FetchError::Cancelled) => {}
        Err(e) => self.set_status(&store, &item_id, Status::Failed, Some(e.message())),
      }
    }
  }

  /// It's all here now: a version made for this download can go from the server.
  fn release_made(&self, store: &Arc<Store>, server: &Server, item_id: &str) {
    let Some(item) = self.items().into_iter().find(|i| i.item_id == item_id && i.status == Status::Done) else { return };
    if store.pack(item_id).is_none_or(|p| p["temporary"].as_bool() != Some(true)) {
      return;
    }
    mark_release(store, item_id, &item.quality);
    let (store, server) = (store.clone(), server.clone());
    std::thread::spawn(move || send_server_deletes(&fetch::agent(), &store, &server));
  }

  fn download_item(&self, store: &Store, server: &Server, item_id: &str, generation: u64) -> Result<(), FetchError> {
    let pack = store.pack(item_id).ok_or_else(|| FetchError::Fatal("No pack".into()))?;
    let agent = fetch::agent();
    for file in pack_files(&pack) {
      if store.has_file(&file.path) {
        continue;
      }
      let dest = store
        .file_path(&file.path)
        .ok_or_else(|| FetchError::Fatal(format!("Bad path {}", file.path)))?;
      let url = if file.from.starts_with("http://") || file.from.starts_with("https://") {
        file.from.clone()
      } else {
        format!("{}{}", server.url, file.from)
      };

      let mut failing_since: Option<Instant> = None;
      let mut wait = Duration::from_secs(2);
      loop {
        let mut progress = |bytes: u64| -> Result<(), Cancelled> {
          let mut s = self.state.lock().unwrap();
          if s.generation != generation {
            return Err(Cancelled);
          }
          s.active = Some((item_id.to_string(), file.path.clone(), bytes));
          let had_error = s.items.iter().any(|i| i.item_id == item_id && i.error.is_some());
          drop(s);
          if had_error && bytes > 0 {
            self.set_error(item_id, None);
          }
          self.notify(false);
          Ok(())
        };
        match fetch::download(&agent, &url, &dest, &mut progress) {
          Ok(()) => break,
          // A picture the server doesn't have (deleted, or a copy of the data without its images)
          // doesn't stop the download: the offline pages go without it
          Err(FetchError::Fatal(message)) if file.path.starts_with("/images/") => {
            log::warn!("download {item_id}: no {} ({message})", file.path);
            break;
          }
          Err(FetchError::Retry(message)) => {
            let since = *failing_since.get_or_insert_with(Instant::now);
            if since.elapsed() > GIVE_UP_AFTER {
              return Err(FetchError::Retry(message));
            }
            self.set_error(item_id, Some(format!("Retrying: {message}")));
            self.sleep(wait, generation)?;
            wait = (wait * 2).min(Duration::from_secs(60));
          }
          Err(e) => return Err(e),
        }
      }
      self.set_error(item_id, None);
    }
    Ok(())
  }

  /// Sleeps, but wakes up early if the download is cancelled.
  fn sleep(&self, time: Duration, generation: u64) -> Result<(), FetchError> {
    let deadline = Instant::now() + time;
    let mut s = self.state.lock().unwrap();
    while Instant::now() < deadline {
      if s.generation != generation {
        return Err(FetchError::Cancelled);
      }
      s = self.wake.wait_timeout(s, deadline - Instant::now()).unwrap().0;
    }
    if s.generation != generation {
      return Err(FetchError::Cancelled);
    }
    Ok(())
  }

  fn set_status(&self, store: &Store, item_id: &str, status: Status, error: Option<String>) {
    let mut s = self.state.lock().unwrap();
    if let Some(item) = s.items.iter_mut().find(|i| i.item_id == item_id) {
      item.status = status;
      item.error = error;
      item.failed_at = (status == Status::Failed).then(now_ms);
    }
    save(store, &s.items);
    drop(s);
    self.notify(true);
  }

  fn set_error(&self, item_id: &str, error: Option<String>) {
    let mut s = self.state.lock().unwrap();
    if let Some(item) = s.items.iter_mut().find(|i| i.item_id == item_id) {
      if item.error == error {
        return;
      }
      item.error = error;
    }
    drop(s);
    self.notify(true);
  }
}

/// Bytes of the pack's files already on the device, and its total.
/// Files of unknown size count once they're complete.
fn bytes(store: &Store, pack: &Value) -> (u64, u64) {
  let (mut done, mut total) = (0, 0);
  for file in pack_files(pack) {
    let on_disk = store
      .file_path(&file.path)
      .and_then(|p| fs::metadata(p).ok())
      .map(|m| m.len());
    total += file.size.or(on_disk).unwrap_or(0);
    done += on_disk.unwrap_or(0);
  }
  (done, total)
}

fn pack_files(pack: &Value) -> Vec<PackFile> {
  serde_json::from_value(pack["files"].clone()).unwrap_or_default()
}

fn all_files_present(store: &Store, pack: &Value) -> bool {
  pack_files(pack).iter().all(|f| store.has_file(&f.path))
}

pub fn pack_paths(pack: &Value) -> HashSet<String> {
  pack_files(pack).into_iter().map(|f| f.path).collect()
}

fn save(store: &Store, items: &[Download]) {
  if let Err(e) = store.write("downloads.json", &items) {
    log::error!("saving downloads.json: {e}");
  }
}

pub fn now_ms() -> u64 {
  SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Free space where the downloads are kept
pub fn free_bytes(app: &AppHandle) -> u64 {
  let Ok(dir) = app.path().app_data_dir() else { return 0 };
  free_bytes_at(&dir)
}

/// Free space for downloads, with the app's data folder at `dir`
pub fn free_bytes_at(dir: &Path) -> u64 {
  // Where videos go, when a drive is chosen for them (desktop/storage.rs): what fills up first.
  #[cfg(desktop)]
  let dir = crate::desktop::storage::dir("videos", dir);
  fs4::available_space(dir).unwrap_or(0)
}

/// The 409 from pack?quality=… means it won't come: failed, or gone from the server's queue.
fn preparing_failed(answer: &Value) -> Option<String> {
  match answer["status"].as_str() {
    Some("failed") | Some("none") => Some(
      answer["error"]
        .as_str()
        .map(String::from)
        .unwrap_or_else(|| "The version couldn't be made on the server".into()),
    ),
    _ => None,
  }
}

fn mark_server_delete(store: &Store, item_id: &str) {
  let mut ids: Vec<String> = store.read(SERVER_DELETES).unwrap_or_default();
  if !ids.iter().any(|i| i == item_id) {
    ids.push(item_id.to_string());
    let _ = store.write(SERVER_DELETES, &ids);
  }
}

fn unmark_server_delete(store: &Store, item_id: &str) {
  let mut ids: Vec<String> = store.read(SERVER_DELETES).unwrap_or_default();
  if ids.iter().any(|i| i == item_id) {
    ids.retain(|i| i != item_id);
    let _ = store.write(SERVER_DELETES, &ids);
  }
}

pub fn has_server_deletes(store: &Store) -> bool {
  !store.read::<Vec<String>>(SERVER_DELETES).unwrap_or_default().is_empty() || !releases(store).is_empty()
}

fn releases(store: &Store) -> Vec<Release> {
  store.read(SERVER_RELEASES).unwrap_or_default()
}

fn mark_release(store: &Store, item_id: &str, quality: &str) {
  let mut all = releases(store);
  let release = Release { item_id: item_id.to_string(), quality: quality.to_string() };
  if !all.contains(&release) {
    all.push(release);
    let _ = store.write(SERVER_RELEASES, &all);
  }
}

fn unmark_release(store: &Store, item_id: &str, quality: &str) {
  let mut all = releases(store);
  let before = all.len();
  all.retain(|r| r.item_id != item_id || r.quality != quality);
  if all.len() != before {
    let _ = store.write(SERVER_RELEASES, &all);
  }
}

/// POST /api/offline/small/:id/delete for each remembered item, and /api/offline/downloaded/:id for each version the
/// server can let go; the ones that worked are forgotten.
pub fn send_server_deletes(agent: &ureq::Agent, store: &Store, server: &Server) {
  let ids: Vec<String> = store.read(SERVER_DELETES).unwrap_or_default();
  for id in ids {
    let url = format!("{}/api/offline/small/{}/delete", server.url, id);
    match fetch::post_empty(agent, &url) {
      Ok((200..=299, _)) | Ok((404, _)) => unmark_server_delete(store, &id),
      Ok((status, _)) => log::warn!("deleting the 720p version of {id}: HTTP {status}"),
      Err(e) => log::warn!("deleting the 720p version of {id}: {e}"),
    }
  }
  for release in releases(store) {
    let url = format!("{}/api/offline/downloaded/{}?quality={}&device={}", server.url, release.item_id, release.quality, device(store));
    match fetch::post_empty(agent, &url) {
      Ok((200..=299, _)) | Ok((404, _)) => unmark_release(store, &release.item_id, &release.quality),
      Ok((status, _)) => log::warn!("letting go of the {} version of {}: HTTP {status}", release.quality, release.item_id),
      Err(e) => log::warn!("letting go of the {} version of {}: {e}", release.quality, release.item_id),
    }
  }
}
