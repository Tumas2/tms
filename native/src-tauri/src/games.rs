//! window.tmsApp.games (Android): the play page hands a game to the app's own emulators
//! (GameHost.kt), with the same calls and events as the TMS box's tmsApp.box.games.

use serde_json::{json, Value};
use tauri::{AppHandle, State, Webview};

use crate::{require_trusted, AppState};

#[cfg(target_os = "android")]
use tauri::Manager;

#[cfg(target_os = "android")]
struct Games(tauri::plugin::PluginHandle<tauri::Wry>);

/// The page's side, for every page (Android, and the desktop app: desktop/games.rs).
pub const SCRIPT: &str = r#"
  app.games = {
    canPlay: (core) => invoke('games_can_play', { core }),
    play: (options) => invoke('games_play', { options }),
    stop: () => invoke('games_stop'),
    offline: () => invoke('games_offline'),
    menu: (open) => invoke('games_menu', { open: !!open }),
    command: (name) => invoke('games_command', { name }),
    emulatorId: (core) => invoke('games_emulator_id', { core }),
    stateSave: (options) => invoke('games_state_save', { options: options ?? {} }),
    stateLoad: (options) => invoke('games_state_load', { options }),
    download: (options) => invoke('games_download', { options }),
    list: () => invoke('games_list'),
    remove: (fileId) => invoke('games_remove', { fileId }),
    onChange(callback) {
      const listener = () => callback();
      window.addEventListener('tms-games', listener);
      return () => window.removeEventListener('tms-games', listener);
    },
  };
"#;

pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
  tauri::plugin::Builder::<tauri::Wry>::new("tms-games")
    .setup(|app, api| {
      #[cfg(target_os = "android")]
      app.manage(Games(api.register_android_plugin("se.tums.tms", "GamesPlugin")?));
      let _ = (app, api);
      Ok(())
    })
    .build()
}

/// Calls GamesPlugin.kt and waits for its answer (off the async threads).
async fn call(app: AppHandle, method: &'static str, args: Value) -> Result<Value, String> {
  tauri::async_runtime::spawn_blocking(move || -> Result<Value, String> {
    #[cfg(target_os = "android")]
    {
      let games = app.try_state::<Games>().ok_or("Games aren't available")?;
      games.0.run_mobile_plugin::<Value>(method, args).map_err(|e| match e {
        tauri::plugin::mobile::PluginInvokeError::InvokeRejected(r) => r.message.unwrap_or_else(|| "Failed".into()),
        e => e.to_string(),
      })
    }
    #[cfg(desktop)]
    {
      crate::desktop::games::call(&app, method, args)
    }
  })
  .await
  .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn games_can_play(app: AppHandle, webview: Webview, state: State<'_, AppState>, core: String) -> Result<bool, String> {
  require_trusted(&state, &webview)?;
  Ok(call(app, "canPlay", json!({ "core": core })).await?["value"].as_bool().unwrap_or(false))
}

/// { romUrl, fileId, core, title, save (base64 or null) } → the session number, at once; the game
/// comes on top when it's downloaded and started ('progress' events until then).
#[tauri::command]
pub async fn games_play(app: AppHandle, webview: Webview, state: State<'_, AppState>, options: Value) -> Result<u64, String> {
  require_trusted(&state, &webview)?;
  check_rom_url(&options)?;
  call(app, "play", json!({ "options": options })).await?["session"].as_u64().ok_or_else(|| "No game started".into())
}

fn check_rom_url(options: &Value) -> Result<(), String> {
  let rom_url = options["romUrl"].as_str().unwrap_or_default();
  if !(rom_url.starts_with("http://") || rom_url.starts_with("https://")) {
    return Err("The game's address isn't a web address".into());
  }
  check_urls(options, &["resumeUrl"])
}

/// Addresses the app fetches or sends to: web addresses only (or none)
fn check_urls(options: &Value, keys: &[&str]) -> Result<(), String> {
  for key in keys {
    match &options[key] {
      Value::Null => {}
      Value::String(url) if url.starts_with("http://") || url.starts_with("https://") => {}
      _ => return Err(format!("{key} isn't a web address")),
    }
  }
  Ok(())
}

// --- Save states: slots on TMS; the app sends and fetches them itself ---

/// What this phone's save states are tagged with, e.g. "phone:pcsx_rearmed"
#[tauri::command]
pub async fn games_emulator_id(app: AppHandle, webview: Webview, state: State<'_, AppState>, core: String) -> Result<String, String> {
  require_trusted(&state, &webview)?;
  Ok(call(app, "emulatorId", json!({ "core": core })).await?["value"].as_str().unwrap_or_default().to_string())
}

/// { url, pictureUrl }: a state of the running game to one of this device's slots on TMS
/// → { emulator, picture, pictureSent }
#[tauri::command]
pub async fn games_state_save(app: AppHandle, webview: Webview, state: State<'_, AppState>, options: Value) -> Result<Value, String> {
  require_trusted(&state, &webview)?;
  check_urls(&options, &["url", "pictureUrl"])?;
  call(app, "stateSave", json!({ "options": options })).await
}

/// { url }: a state from TMS into the running game
#[tauri::command]
pub async fn games_state_load(app: AppHandle, webview: Webview, state: State<'_, AppState>, options: Value) -> Result<(), String> {
  require_trusted(&state, &webview)?;
  if options["url"].is_null() {
    return Err("No save state given".into());
  }
  check_urls(&options, &["url"])?;
  call(app, "stateLoad", json!({ "options": options })).await.map(|_| ())
}

// --- Games kept on the phone ---

/// The same options as play: gets the game and its emulator onto the phone (where it stays until
/// removed, as after playing it), without starting it. Answers once it's queued; list() and
/// onChange() follow it.
#[tauri::command]
pub async fn games_download(app: AppHandle, webview: Webview, state: State<'_, AppState>, options: Value) -> Result<(), String> {
  require_trusted(&state, &webview)?;
  check_rom_url(&options)?;
  call(app, "download", json!({ "options": options })).await.map(|_| ())
}

/// Every game on the phone, being downloaded, or whose download failed:
/// [{ fileId, saveId, gameId, title, console, core, romUrl, cover, playedAt, kind ('downloaded'),
///    status, percent, error, size, hasQuickSave, pendingSave }]
#[tauri::command]
pub async fn games_list(app: AppHandle, webview: Webview, state: State<'_, AppState>) -> Result<Value, String> {
  require_trusted(&state, &webview)?;
  Ok(call(app, "list", json!({})).await?["games"].take())
}

/// Deletes the game from the phone (a download in progress stops), with its quick save.
#[tauri::command]
pub async fn games_remove(app: AppHandle, webview: Webview, state: State<'_, AppState>, file_id: String) -> Result<(), String> {
  require_trusted(&state, &webview)?;
  call(app, "remove", json!({ "fileId": file_id })).await.map(|_| ())
}

/// Connected to the server at `origin`: unfinished downloads carry on, leftovers are tidied, and
/// the emulators follow the server's list (GET /api/emulators).
pub fn at_home(app: &AppHandle, origin: &str) {
  let (app, origin) = (app.clone(), origin.to_string());
  tauri::async_runtime::spawn(async move {
    if let Err(e) = call(app, "atHome", json!({ "server": origin })).await {
      log::warn!("games at home: {e}");
    }
  });
}

/// The games that play without the network (their file and emulator are on the phone), newest
/// played first: [{ fileId, gameId, title, console, core, romUrl, romName, cover, playedAt }]
#[tauri::command]
pub async fn games_offline(app: AppHandle, webview: Webview, state: State<'_, AppState>) -> Result<Value, String> {
  require_trusted(&state, &webview)?;
  Ok(call(app, "offline", json!({})).await?["games"].take())
}

#[tauri::command]
pub async fn games_stop(app: AppHandle, webview: Webview, state: State<'_, AppState>) -> Result<(), String> {
  require_trusted(&state, &webview)?;
  call(app, "stop", json!({})).await.map(|_| ())
}

/// open: pause the game and show the page's menu; false: the game back on top, playing.
#[tauri::command]
pub async fn games_menu(app: AppHandle, webview: Webview, state: State<'_, AppState>, open: bool) -> Result<(), String> {
  require_trusted(&state, &webview)?;
  call(app, "menu", json!({ "open": open })).await.map(|_| ())
}

/// "save" / "load" (the quick save, kept on the phone) or "quit".
#[tauri::command]
pub async fn games_command(app: AppHandle, webview: Webview, state: State<'_, AppState>, name: String) -> Result<(), String> {
  require_trusted(&state, &webview)?;
  call(app, "command", json!({ "name": name })).await.map(|_| ())
}
