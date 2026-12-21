//! Keeping downloads up to date while connected: progress saved away from home goes to the
//! server, packs are fetched again (new rows, new files), and the offline pages are updated.

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::Write;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};

use crate::downloads::{has_server_deletes, pack_paths, pack_url, send_server_deletes, Downloads, Status};
use crate::fetch::{self, FetchError};
use crate::store::{sidecar, AppManifest, Server, Store};

/// Runs in the background after connecting to a server.
pub fn after_connect(downloads: Arc<Downloads>, store: Arc<Store>, server: Server) {
  std::thread::spawn(move || {
    let agent = fetch::agent();
    // 720p versions deleted on the phone while away
    if has_server_deletes(&store) {
      send_server_deletes(&agent, &store, &server);
    }
    // Nothing downloaded: still keep the offline pages, for games played on the phone
    if !downloads.items().is_empty() {
      downloads.check_preparing();
      refresh_packs(&agent, &downloads, &store, &server);
    }
    if let Err(e) = update_offline_pages(&agent, &store, &server) {
      log::warn!("offline pages: {e}");
    }
    downloads.requeue_unfinished(false);
    // Kept lists too: in power saving mode Android doesn't run the background sync at all, so opening
    // the app at home is the time
    let free = || crate::downloads::free_bytes_at(&store.root);
    let changes = crate::kept::sync_lists(&agent, &downloads, &store, &server, &free);
    if changes.adopted + changes.added + changes.dropped + changes.removed > 0 {
      sync_log(
        &store,
        &format!(
          "on connect: {} playlist(s) from before kept, {} kept list(s): {} added, {} dropped off, {} removed",
          changes.adopted, changes.lists, changes.added, changes.dropped, changes.removed
        ),
      );
    }
  });
}

// Sending progress saved away from home, so it can't get lost when a single send fails: first before
// TMS's pages open, so they show the right spot; then every 10 s, a few times, telling the person if
// it still can't; again whenever the app comes back to the front or the phone back online (sync_now).
// What happens goes into the server's sync.log on the device, so it can be looked at later on any
// phone too.
const QUICK: Duration = Duration::from_secs(5);
const RETRY_EVERY: Duration = Duration::from_secs(10);
const RETRIES: u32 = 6;
static RETRYING: AtomicBool = AtomicBool::new(false);
// One send at a time: two pages (or frames) coming back together each ask (seen on the phone, twice in
// the same second).
static SENDING: AtomicBool = AtomicBool::new(false);

fn quick_agent() -> ureq::Agent {
  ureq::Agent::config_builder()
    .http_status_as_error(false)
    .timeout_global(Some(QUICK))
    .build()
    .into()
}

/// Whether progress saved away from home is waiting to be sent.
pub fn progress_waiting(store: &Store) -> bool {
  !store.read::<Vec<Value>>("progress.json").unwrap_or_default().is_empty()
    || store.root.join(AUDIO_ROWS).is_file()
    || store.root.join(AUDIO_SENDING).is_file()
}

/// On connecting: one quick try now (the start page waits for it), then retries in the background
/// if it didn't go. `tell`: say so on the page when it gives up.
pub fn send_progress_on_connect(downloads: Arc<Downloads>, store: Arc<Store>, server: Server) {
  if !progress_waiting(&store) {
    return;
  }
  match send_progress(&quick_agent(), &downloads, &store, &server) {
    Ok(n) => sync_log(&store, &format!("sent {n} progress row(s) on connecting")),
    Err(e) => {
      sync_log(&store, &format!("couldn't send progress on connecting: {e}"));
      retry_progress(downloads, store, server, true);
    }
  }
}

/// Every 10 s, up to 6 times (one at a time); then, when `tell`, a word on the page.
pub fn retry_progress(downloads: Arc<Downloads>, store: Arc<Store>, server: Server, tell: bool) {
  if RETRYING.swap(true, Ordering::SeqCst) {
    return;
  }
  std::thread::spawn(move || {
    let agent = fetch::agent();
    let mut sent = false;
    for attempt in 1..=RETRIES {
      std::thread::sleep(RETRY_EVERY);
      if !progress_waiting(&store) {
        sent = true;
        break;
      }
      match send_progress(&agent, &downloads, &store, &server) {
        Ok(n) => {
          sync_log(&store, &format!("sent {n} progress row(s), try {attempt}"));
          sent = true;
          break;
        }
        Err(e) => sync_log(&store, &format!("couldn't send progress, try {attempt} of {RETRIES}: {e}")),
      }
    }
    RETRYING.store(false, Ordering::SeqCst);
    if !sent {
      sync_log(&store, "gave up sending progress until the app connects again");
      if tell {
        downloads.emit_event("tms-sync", &json!({ "type": "progress-unsent" }));
      }
    }
  });
}

/// The app came back to the front, or the phone back online (the pages ask, sync_now): one quiet
/// try in the background; away from home it simply fails.
pub fn send_progress_now(downloads: Arc<Downloads>, store: Arc<Store>, server: Server) {
  if !progress_waiting(&store) || RETRYING.load(Ordering::SeqCst) || SENDING.swap(true, Ordering::SeqCst) {
    return;
  }
  std::thread::spawn(move || {
    match send_progress(&quick_agent(), &downloads, &store, &server) {
      Ok(n) => sync_log(&store, &format!("sent {n} progress row(s) on coming back")),
      Err(e) => sync_log(&store, &format!("couldn't send progress on coming back: {e}")),
    }
    SENDING.store(false, Ordering::SeqCst);
  });
}

/// The background sync (background.rs): what's waiting goes up, and the latest progress for what's
/// on the device comes down, even with nothing waiting. Not while another send runs.
pub fn send_progress_background(agent: &ureq::Agent, downloads: &Downloads, store: &Store, server: &Server) -> Result<usize, String> {
  if RETRYING.load(Ordering::SeqCst) || SENDING.swap(true, Ordering::SeqCst) {
    return Err("another send is running".into());
  }
  let result = send_progress(agent, downloads, store, server);
  SENDING.store(false, Ordering::SeqCst);
  result
}

/// A line in sync.log (the server's folder on the device), the last 300 lines kept; and in the app's
/// own log.
pub fn sync_log(store: &Store, line: &str) {
  log::info!("sync: {line}");
  let path = store.root.join("sync.log");
  let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
  let mut lines: Vec<String> = fs::read_to_string(&path).unwrap_or_default().lines().map(str::to_string).collect();
  lines.push(format!("{stamp} {line}"));
  let keep = lines.len().saturating_sub(300);
  if let Ok(mut file) = fs::File::create(&path) {
    let _ = writeln!(file, "{}", lines[keep..].join("\n"));
  }
}

/// Progress saved while away → POST /api/offline/progress, once per user. The answer (the
/// server's progress after the merge) goes into the packs, and what was sent is cleared.
// The phone's own audio player (Android, tmsApp.audio) keeps the rows it saved away from home in a
// file of its own, written only by it; a send takes the file over first (renamed), so the player
// starts a new one meanwhile and nothing is written by both.
const AUDIO_ROWS: &str = "audio-progress.json";
const AUDIO_SENDING: &str = "audio-progress.sending";

/// The audio player's rows, taken over for sending (with any left from a send that failed).
fn take_audio_rows(store: &Store) -> Vec<Value> {
  let fresh = store.root.join(AUDIO_ROWS);
  let mut rows: Vec<Value> = store.read(AUDIO_SENDING).unwrap_or_default();
  if fresh.is_file() {
    let newer: Vec<Value> = fs::read_to_string(&fresh).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    let _ = fs::remove_file(&fresh);
    rows.extend(newer);
    let _ = store.write(AUDIO_SENDING, &rows);
  }
  rows
}

/// Newest row per user and item.
fn newest_rows(rows: Vec<Value>) -> Vec<Value> {
  let mut by: BTreeMap<(String, String), Value> = BTreeMap::new();
  for row in rows {
    let (Some(user), Some(item)) = (row["user_id"].as_str(), row["item_id"].as_str()) else { continue };
    let key = (user.to_string(), item.to_string());
    let newer = by.get(&key).is_none_or(|old| row["updated_at"].as_f64().unwrap_or(0.0) >= old["updated_at"].as_f64().unwrap_or(0.0));
    if newer {
      by.insert(key, row);
    }
  }
  by.into_values().collect()
}

fn send_progress(agent: &ureq::Agent, downloads: &Downloads, store: &Store, server: &Server) -> Result<usize, String> {
  let pages: Vec<Value> = store.read("progress.json").unwrap_or_default();
  let audio = take_audio_rows(store);
  let saved = newest_rows(pages.iter().cloned().chain(audio.iter().cloned()).collect());
  let items = downloads.items();
  // Every user with rows waiting (an item removed meanwhile included), and every user with downloads
  // (for the server's answer).
  let mut users: BTreeMap<String, Vec<String>> = BTreeMap::new();
  for row in &saved {
    if let Some(user) = row["user_id"].as_str() {
      users.entry(user.to_string()).or_default();
    }
  }
  for item in &items {
    if let Some(user) = &item.user_id {
      users.entry(user.clone()).or_default().push(item.item_id.clone());
    }
  }
  let mut sent = Vec::new();
  for (user, item_ids) in users {
    let rows: Vec<&Value> = saved.iter().filter(|r| r["user_id"].as_str() == Some(&user)).collect();
    let answer = fetch::post_json(
      agent,
      &format!("{}/api/offline/progress", server.url),
      &json!({ "userId": user, "rows": rows, "items": item_ids }),
    )?;
    for row in answer["progress"].as_array().into_iter().flatten() {
      apply_progress(store, row);
    }
    sent.extend(rows.into_iter().cloned());
  }

  // Clear what was sent; keep anything saved meanwhile
  let now: Vec<Value> = store.read("progress.json").unwrap_or_default();
  let left: Vec<Value> = now.into_iter().filter(|r| !pages.contains(r)).collect();
  store.write("progress.json", &left)?;
  let _ = fs::remove_file(store.root.join(AUDIO_SENDING));
  Ok(sent.len())
}

/// Puts a progress row into its item's pack (replacing that user's row).
pub fn apply_progress(store: &Store, row: &Value) {
  let (Some(item_id), Some(user_id)) = (row["item_id"].as_str(), row["user_id"].as_str()) else { return };
  let Some(mut pack) = store.pack(item_id) else { return };
  let rows = pack["rows"]["progress"].as_array().cloned().unwrap_or_default();
  let mut rows: Vec<Value> = rows.into_iter().filter(|r| r["user_id"].as_str() != Some(user_id)).collect();
  rows.push(row.clone());
  pack["rows"]["progress"] = Value::Array(rows);
  let _ = store.save_pack(item_id, &pack);
}

/// Fetches every downloaded item's pack again. Files no longer in the pack are deleted (unless
/// another item uses them); new files are picked up by requeue_unfinished.
fn refresh_packs(agent: &ureq::Agent, downloads: &Downloads, store: &Store, server: &Server) {
  for item in downloads.items() {
    if item.status == Status::Preparing {
      continue;
    }
    // In its own quality. A 720p version deleted on the server answers 409: the phone keeps
    // the pack and files it has, and doesn't ask for it again.
    let url = pack_url(server, &item.item_id, item.user_id.as_deref(), &item.quality);
    let Ok((200, pack)) = fetch::get_json(agent, &url) else { continue };
    let old = store.pack(&item.item_id).map(|p| pack_paths(&p)).unwrap_or_default();
    if store.save_pack(&item.item_id, &pack).is_err() {
      continue;
    }
    let new = pack_paths(&pack);
    let used_elsewhere: HashSet<String> = downloads
      .items()
      .iter()
      .filter(|i| i.item_id != item.item_id)
      .filter_map(|i| store.pack(&i.item_id))
      .flat_map(|p| pack_paths(&p))
      .collect();
    for path in old.difference(&new) {
      if !used_elsewhere.contains(path) {
        store.remove_file(path);
      }
    }
  }
}

// One update of the offline pages at a time (on connecting, a first download, coming back)
static UPDATING_PAGES: Mutex<()> = Mutex::new(());

/// The app came back to the front, or the phone back online (sync_now): newer offline pages, for
/// when TMS was updated while the app stayed open (it connects only when started); otherwise the
/// phone keeps pages from before a new TMS feature and can't use it away from home. Only the version is asked for when nothing
/// changed; away from home it fails quietly. Skipped while another update runs.
pub fn update_offline_pages_now(store: Arc<Store>, server: Server) {
  std::thread::spawn(move || {
    let Ok(_running) = UPDATING_PAGES.try_lock() else { return };
    if let Err(e) = update_pages(&fetch::agent(), &store, &server) {
      log::info!("offline pages: {e}");
    }
  });
}

/// GET /api/offline/app; downloads the offline pages when the version changed.
pub fn update_offline_pages(agent: &ureq::Agent, store: &Store, server: &Server) -> Result<(), String> {
  let _running = UPDATING_PAGES.lock().unwrap_or_else(|e| e.into_inner());
  update_pages(agent, store, server)
}

fn update_pages(agent: &ureq::Agent, store: &Store, server: &Server) -> Result<(), String> {
  let (status, value) = fetch::get_json(agent, &format!("{}/api/offline/app", server.url))?;
  if status != 200 {
    return Err(format!("HTTP {status}"));
  }
  let manifest: AppManifest = serde_json::from_value(value).map_err(|e| e.to_string())?;
  let old = store.app_manifest();
  let complete = manifest.files.iter().all(|f| store.has_file(f));
  if old.as_ref().is_some_and(|o| o.version == manifest.version) && complete {
    // Same pages: keep the saved level in step with the server's anyway
    if old.is_some_and(|o| o.bridge != manifest.bridge) {
      store.write("app.json", &manifest)?;
    }
    return Ok(());
  }

  for path in &manifest.files {
    let dest = store.file_path(path).ok_or(format!("bad path {path}"))?;
    // Fonts and the favicon keep their path across versions: fetch them again too. The old file
    // stays until the new one is complete (download() renames it over), and app.json changes
    // only when all are, so a cut-off update leaves the old pages working.
    let _ = fs::remove_file(sidecar(&dest, "part"));
    fetch::download(agent, &format!("{}{}", server.url, path), &dest, &mut |_| Ok(()))
      .map_err(|e: FetchError| e.message())?;
  }
  store.write("app.json", &manifest)?;

  // Drop the previous version's pages
  if let Some(old) = old.filter(|o| o.version != manifest.version) {
    let new: HashSet<&String> = manifest.files.iter().collect();
    for path in old.files.iter().filter(|p| !new.contains(p)) {
      store.remove_file(path);
    }
  }
  Ok(())
}

#[cfg(test)]
mod tests {
  use super::*;

  fn row(item: &str, position: f64, at: u64) -> Value {
    json!({ "user_id": "u", "item_id": item, "position": position, "finished": false, "updated_at": at })
  }

  #[test]
  fn the_audio_players_rows_are_taken_over_and_merged() {
    let dir = std::env::temp_dir().join(format!("tms-sync-test-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    let store = Store::open(&dir, "s").unwrap();
    assert!(!progress_waiting(&store));
    fs::write(store.root.join(AUDIO_ROWS), json!([row("book", 5956.0, 20)]).to_string()).unwrap();
    store.write("progress.json", &json!([row("book", 60.0, 10), row("episode", 30.0, 5)])).unwrap();
    assert!(progress_waiting(&store));
    let taken = take_audio_rows(&store);
    assert_eq!(taken.len(), 1);
    assert!(!store.root.join(AUDIO_ROWS).is_file() && store.root.join(AUDIO_SENDING).is_file());
    let pages: Vec<Value> = store.read("progress.json").unwrap();
    let merged = newest_rows(pages.into_iter().chain(taken).collect());
    assert_eq!(merged.len(), 2);
    assert_eq!(merged.iter().find(|r| r["item_id"] == "book").unwrap()["position"], 5956.0);
    // A new file meanwhile is added to what's still being sent.
    fs::write(store.root.join(AUDIO_ROWS), json!([row("book", 6000.0, 30)]).to_string()).unwrap();
    assert_eq!(take_audio_rows(&store).len(), 2);
    let _ = fs::remove_dir_all(&dir);
  }
}
