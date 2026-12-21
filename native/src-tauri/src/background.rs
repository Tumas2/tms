//! The background sync: the phone is always ready to leave home,
//! without opening the app first. Android's SyncWorker runs this about every 15 minutes on Wi-Fi,
//! also with the app closed (no WebView, no activity): for each server known on the device that
//! answers, what coming back to the app does (progress up and down, newer offline pages), then the
//! kept lists (kept.rs). Downloads it starts run in the shared list (Downloads::shared), the same as
//! ones started by hand, without a notification; the run waits for them.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::downloads::{self, has_server_deletes, send_server_deletes, Downloads};
use crate::fetch;
use crate::kept;
use crate::store::{Server, Store};
use crate::sync::{self, sync_log};

/// Set when Android stops the worker: the run ends soon (downloads carry on next time).
static STOP: AtomicBool = AtomicBool::new(false);
static RUNNING: Mutex<()> = Mutex::new(());

/// Android gives a worker 10 minutes; what isn't downloaded by then is next time.
const WAIT_FOR_DOWNLOADS: Duration = Duration::from_secs(8 * 60);

pub fn stop() {
  STOP.store(true, Ordering::SeqCst);
}

/// One run, for every server on the device. → a line for the app's log.
pub fn run(app_data: &Path) -> String {
  // One at a time. A run still going waits for the first: that one may have been started by
  // WorkManager in the app's own process and frozen by Android when the app was closed (seen in the
  // emulator); a run of the scheduled job keeps the process awake, so the downloads finish.
  STOP.store(false, Ordering::SeqCst);
  let _one = RUNNING.lock().unwrap_or_else(|e| e.into_inner());
  if STOP.load(Ordering::SeqCst) {
    return "stopped by Android while another run went on".into();
  }
  let downloads = Downloads::shared();
  let mut done = Vec::new();
  for server in servers(app_data) {
    let line = match run_server(app_data, &downloads, &server) {
      Ok(line) => line,
      Err(e) => e,
    };
    done.push(format!("{}: {line}", server.name));
  }
  if done.is_empty() { "no servers".into() } else { done.join("; ") }
}

/// Servers this device has connected to (servers/<id>/server.json)
fn servers(app_data: &Path) -> Vec<Server> {
  let Ok(entries) = std::fs::read_dir(app_data.join("servers")) else { return Vec::new() };
  entries
    .flatten()
    .filter_map(|e| std::fs::read_to_string(e.path().join("server.json")).ok())
    .filter_map(|text| serde_json::from_str::<Server>(&text).ok())
    .collect()
}

fn run_server(app_data: &Path, downloads: &Arc<Downloads>, server: &Server) -> Result<String, String> {
  let store = Arc::new(Store::open(app_data, &server.id)?);
  // The app connected to another server just now: leave it be
  if downloads.server().is_some_and(|s| s.id != server.id) {
    return Err("the app is on another server".into());
  }
  // Only at home: a quick question first
  let quick: ureq::Agent = ureq::Agent::config_builder()
    .http_status_as_error(false)
    .timeout_global(Some(Duration::from_secs(5)))
    .build()
    .into();
  match fetch::get_json(&quick, &format!("{}/api/offline/app", server.url)) {
    Ok((200, _)) => {}
    Ok((status, _)) => return Err(format!("TMS answered {status}")),
    Err(_) => return Err("not reachable".into()),
  }

  let started = Instant::now();
  if downloads.server().is_none() {
    downloads.activate_background(store.clone(), server.clone());
  }
  let agent = fetch::agent();
  let mut line = Vec::new();

  if has_server_deletes(&store) {
    send_server_deletes(&agent, &store, server);
  }
  match sync::send_progress_background(&agent, downloads, &store, server) {
    Ok(n) => line.push(format!("progress {n} up")),
    Err(e) => line.push(format!("progress: {e}")),
  }
  downloads.check_preparing();
  if let Err(e) = sync::update_offline_pages(&agent, &store, server) {
    line.push(format!("pages: {e}"));
  }

  let free = || downloads::free_bytes_at(app_data);
  let changes = kept::sync_lists(&agent, downloads, &store, server, &free);
  if changes.adopted > 0 {
    line.push(format!("{} playlist(s) from before kept from now on", changes.adopted));
  }
  if changes.lists > 0 {
    line.push(format!(
      "{} kept list(s): {} added, {} dropped off (go a day later), {} removed{}{}",
      changes.lists,
      changes.added,
      changes.dropped,
      changes.removed,
      if changes.forgotten > 0 { format!(", {} gone", changes.forgotten) } else { String::new() },
      if changes.failed > 0 { format!(", {} failed", changes.failed) } else { String::new() },
    ));
  }
  downloads.requeue_unfinished(true);

  // Downloads finish while the worker keeps the app awake
  let waited = Instant::now();
  while downloads.busy() && waited.elapsed() < WAIT_FOR_DOWNLOADS && !STOP.load(Ordering::SeqCst) {
    std::thread::sleep(Duration::from_secs(2));
  }
  if downloads.busy() {
    line.push("downloads go on next time".into());
  } else {
    // As it was (the app, if open, shows the offline pages), unless the app connected meanwhile
    downloads.release_background(&server.id);
  }
  line.push(format!("{} s", started.elapsed().as_secs()));
  let line = line.join(", ");
  sync_log(&store, &format!("background: {line}"));
  Ok(line)
}

// --- Android: called by SyncWorker (BackgroundSync.kt) ---

#[cfg(target_os = "android")]
mod jni_calls {
  use jni::objects::{JClass, JString};
  use jni::sys::jstring;
  use jni::JNIEnv;

  #[unsafe(no_mangle)]
  pub extern "system" fn Java_se_tums_tms_BackgroundSync_run<'l>(mut env: JNIEnv<'l>, _class: JClass<'l>, data_dir: JString<'l>) -> jstring {
    let dir: String = env.get_string(&data_dir).map(Into::into).unwrap_or_default();
    let line = std::panic::catch_unwind(|| super::run(std::path::Path::new(&dir))).unwrap_or_else(|_| "failed (panic)".into());
    env.new_string(line).map(|s| s.into_raw()).unwrap_or(std::ptr::null_mut())
  }

  #[unsafe(no_mangle)]
  pub extern "system" fn Java_se_tums_tms_BackgroundSync_stop<'l>(_env: JNIEnv<'l>, _class: JClass<'l>) {
    super::stop();
  }
}
