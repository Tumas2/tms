//! The desktop app's own settings, kept on this computer (not on TMS): settings.json in the app's
//! data folder. The pages list and change them through tmsApp.settings (one command,
//! `app_settings`), and show whatever list() gives, so a new setting needs no page change. Windows
//! has one of its own: where games show (embed_windows.rs). Every computer and TV box: where each
//! kind of download is kept (storage.rs).

use std::sync::Mutex;

use serde_json::{json, Map, Value};
use tauri::{AppHandle, State, Webview};

use crate::{require_trusted, AppState};

/// The page's side: list() → [{ key, label, description, value, options: [{ value, label }] }];
/// set(key, value) → the list again.
pub const SCRIPT: &str = r#"
  app.settings = {
    list: () => invoke('app_settings', { key: null, value: null }),
    set: (key, value) => invoke('app_settings', { key, value: String(value) }),
  };
"#;

// The settings as last read or written
static SETTINGS: Mutex<Option<Map<String, Value>>> = Mutex::new(None);

fn file() -> Option<std::path::PathBuf> {
  Some(super::data_dir()?.join("settings.json"))
}

fn with_settings<T>(f: impl FnOnce(&mut Map<String, Value>) -> T) -> T {
  let mut settings = SETTINGS.lock().unwrap();
  let map = settings.get_or_insert_with(|| {
    file()
      .and_then(|f| std::fs::read_to_string(f).ok())
      .and_then(|text| serde_json::from_str::<Map<String, Value>>(&text).ok())
      .unwrap_or_default()
  });
  f(map)
}

pub fn get(key: &str) -> Option<String> {
  with_settings(|map| map.get(key).and_then(|v| v.as_str()).map(str::to_string))
}

fn set(key: &str, value: &str) -> Result<(), String> {
  let text = with_settings(|map| {
    map.insert(key.to_string(), json!(value));
    serde_json::to_string_pretty(map).unwrap_or_default()
  });
  let file = file().ok_or("No folder for the app's settings")?;
  if let Some(dir) = file.parent() {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
  }
  std::fs::write(file, text).map_err(|e| e.to_string())
}

/// The settings this computer has, as the page shows them
fn list() -> Vec<Value> {
  let mut items = Vec::new();
  #[cfg(windows)]
  items.push(json!({
    "key": "gameWindow",
    "label": "Games",
    "description": "Where a game shows on this computer. From the next game.",
    "value": get("gameWindow").unwrap_or_else(|| "inside".into()),
    "options": [
      { "value": "inside", "label": "Inside the TMS window" },
      { "value": "separate", "label": "In a window of their own" },
    ],
  }));
  // A TV box: where its sound plays (sound.rs).
  #[cfg(target_os = "linux")]
  if super::tv_mode() {
    items.push(super::sound::setting());
  }
  let own_free = super::data_dir().and_then(|d| fs4::available_space(d).ok()).unwrap_or(0);
  items.extend(super::storage::settings(own_free));
  items
}

/// A kind's own place: the app's folder (media) or its games folder (games, emulators).
fn own_base(kind: &str) -> Option<std::path::PathBuf> {
  let data = super::data_dir()?;
  Some(if kind == "games" || kind == "emulators" { data.join("games") } else { data })
}

/// A new place for a kind: what's there moves first (in the background); the setting changes once
/// it has. Not while a game plays (its files would move under it).
fn change_location(app: &AppHandle, kind: &str, value: &str) -> Result<(), String> {
  let own = own_base(kind).ok_or("No folder for the app's files")?;
  if (kind == "games" || kind == "emulators") && super::games::playing(app) {
    return Err("Quit the game first".into());
  }
  let from = super::storage::dir(kind, &own);
  let to = if value == super::storage::OWN { own.clone() } else { std::path::PathBuf::from(value).join("TMS").join(kind) };
  let (key, value) = (format!("location.{kind}"), value.to_string());
  super::storage::move_kind(kind, from, to, move |result| match result {
    Ok(()) => {
      let _ = set(&key, &value);
    }
    Err(e) => eprintln!("storage: {key} stays: {e}"),
  })
}

/// key and value: change that setting (one of its options); then, or without them, the list.
/// Off the main thread: counting drives can wait seconds for a sleeping USB disk to wake (seen on
/// Windows), which would freeze the window.
#[tauri::command]
pub async fn app_settings(app: AppHandle, webview: Webview, state: State<'_, AppState>, key: Option<String>, value: Option<String>) -> Result<Value, String> {
  require_trusted(&state, &webview)?;
  if let (Some(key), Some(value)) = (key, value) {
    let allowed = list().iter().any(|item| {
      item["key"] == key.as_str() && item["options"].as_array().is_some_and(|o| o.iter().any(|o| o["value"] == value.as_str()))
    });
    if !allowed {
      return Err("That isn't a setting of this app".into());
    }
    match key.strip_prefix("location.") {
      Some(kind) => change_location(&app, kind, &value)?,
      None => set(&key, &value)?,
    }
  }
  Ok(Value::Array(list()))
}
