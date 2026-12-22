//! The desktop app updating itself: it looks at the newest release on GitHub (latest.json, made and signed by
//! .github/workflows/release.yml; an update that isn't signed with TMS's key is refused). The pages offer it through
//! tmsApp.update (app/ui/public/app-update.tsx). Windows' installer and Linux' AppImage can replace themselves; the deb
//! and rpm packages are only told about a new version. Not the TV box, and not a debug build.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::{AppHandle, State, Webview};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::{require_trusted, AppState};

/// The page's side. check() → { version, notes, installs } or null; install(): the app closes and opens again, new.
pub const SCRIPT: &str = r#"
  app.update = {
    check: () => invoke('app_update', { install: false }),
    install: () => invoke('app_update', { install: true }),
  };
"#;

/// Every page asks; GitHub is asked this often at most.
const CHECK_EVERY: Duration = Duration::from_secs(6 * 3600);

static FOUND: Mutex<Option<(Instant, Option<Update>)>> = Mutex::new(None);

pub fn offered() -> bool {
  !cfg!(debug_assertions) && !super::tv_mode()
}

/// Whether this copy of the app can replace itself.
fn installs() -> bool {
  cfg!(windows) || std::env::var_os("APPIMAGE").is_some()
}

async fn newest(app: &AppHandle) -> Result<Option<Update>, String> {
  if let Some((at, found)) = FOUND.lock().unwrap().as_ref() {
    if at.elapsed() < CHECK_EVERY {
      return Ok(found.clone());
    }
  }
  let found = app.updater().map_err(|e| e.to_string())?.check().await;
  // No connection, or no release yet: nothing new, and asked again later.
  let found = found.unwrap_or_else(|e| {
    eprintln!("app update: {e}");
    None
  });
  *FOUND.lock().unwrap() = Some((Instant::now(), found.clone()));
  Ok(found)
}

#[tauri::command]
pub async fn app_update(app: AppHandle, webview: Webview, state: State<'_, AppState>, install: bool) -> Result<Value, String> {
  require_trusted(&state, &webview)?;
  if !offered() {
    return Ok(Value::Null);
  }
  let Some(update) = newest(&app).await? else { return Ok(Value::Null) };
  if install {
    if !installs() {
      return Err("This copy of the app can't update itself".into());
    }
    if super::games::playing(&app) {
      return Err("Quit the game first".into());
    }
    // On Windows the installer closes the app and opens the new one.
    update.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    app.restart();
  }
  Ok(json!({ "version": update.version, "notes": update.body, "installs": installs() }))
}
