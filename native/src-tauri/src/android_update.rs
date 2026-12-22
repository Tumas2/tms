//! The Android app updating itself: like the desktop app (desktop/app_update.rs), from the newest release's latest.json.
//! The APK is downloaded to the app's cache and handed to Android (AppUpdate.kt), which only takes one signed
//! with the same key, and asks before installing it when it wants to (always before Android 12). Not a debug build, unless it was built with TMS_UPDATE_URL (to try updating).

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State, Webview};

use crate::{fetch, require_trusted, AppState, KeepAlive};

/// The page's side, as in the desktop app. install() comes back once Android has asked; without a
/// question the app just closes for the update.
pub const SCRIPT: &str = r#"
  app.update = {
    check: () => invoke('app_update', { install: false }),
    install: () => invoke('app_update', { install: true }),
  };
"#;

const URL: &str = match option_env!("TMS_UPDATE_URL") {
  Some(url) => url,
  None => "https://github.com/Tumas2/tms/releases/latest/download/latest.json",
};

/// Every page asks; GitHub is asked this often at most.
const CHECK_EVERY: Duration = Duration::from_secs(6 * 3600);

#[derive(Clone)]
struct Found {
  version: String,
  notes: String,
  apk: String,
}

static FOUND: Mutex<Option<(Instant, Option<Found>)>> = Mutex::new(None);

pub fn offered() -> bool {
  !cfg!(debug_assertions) || option_env!("TMS_UPDATE_URL").is_some()
}

/// "0.2.10" → [0, 2, 10]
fn parts(version: &str) -> Vec<u64> {
  version.split('.').map(|p| p.parse().unwrap_or(0)).collect()
}

fn newer(version: &str, than: &str) -> bool {
  parts(version) > parts(than)
}

fn newest(current: &str) -> Option<Found> {
  if let Some((at, found)) = FOUND.lock().unwrap().as_ref() {
    if at.elapsed() < CHECK_EVERY {
      return found.clone();
    }
  }
  // No connection, or no release yet: nothing new, and asked again at the next page.
  let (200, latest) = fetch::get_json(&fetch::agent(), URL).ok()? else { return None };
  let found = (|| {
    let version = latest["version"].as_str().filter(|v| newer(v, current))?.to_string();
    let apk = latest["platforms"]["android"]["url"].as_str()?.to_string();
    Some(Found { version, notes: latest["notes"].as_str().unwrap_or_default().to_string(), apk })
  })();
  *FOUND.lock().unwrap() = Some((Instant::now(), found.clone()));
  found
}

fn install(app: &AppHandle, found: &Found) -> Result<(), String> {
  let dir = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("update");
  // One that was left from an earlier version, or half of one.
  let _ = std::fs::remove_dir_all(&dir);
  std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
  let apk = dir.join("tms.apk");
  fetch::download(&fetch::agent(), &found.apk, &apk, &mut |_| Ok(())).map_err(|e| e.message())?;
  let handle = app.try_state::<KeepAlive>().ok_or("The app isn't ready")?;
  handle.0.run_mobile_plugin::<Value>("installUpdate", json!({ "path": apk })).map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn app_update(app: AppHandle, webview: Webview, state: State<'_, AppState>, install: bool) -> Result<Value, String> {
  require_trusted(&state, &webview)?;
  if !offered() {
    return Ok(Value::Null);
  }
  tauri::async_runtime::spawn_blocking(move || {
    let Some(found) = newest(&app.package_info().version.to_string()) else { return Ok(Value::Null) };
    if install {
      self::install(&app, &found)?;
    }
    Ok(json!({ "version": found.version, "notes": found.notes, "installs": true }))
  })
  .await
  .map_err(|e| e.to_string())?
}
