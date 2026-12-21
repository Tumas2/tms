//! window.tmsApp.audio (Android): audiobooks and podcasts played by the app itself (AudioService.kt,
//! Media3), so they go on with the screen off, from chapter file to chapter file, with the
//! notification, lock screen and Bluetooth buttons. The page drives it and hears back through
//! 'tms-audio' events; the app saves where it got to itself (the page may be frozen), into the
//! server's folder when TMS can't be reached (audio-progress.json, sent by sync.rs).

use serde_json::{json, Value};
use tauri::{AppHandle, State, Webview};

use crate::{require_trusted, AppState};

#[cfg(target_os = "android")]
use tauri::Manager;

#[cfg(target_os = "android")]
struct Audio(tauri::plugin::PluginHandle<tauri::Wry>);

/// The page's side (Android only: the page uses tmsApp.audio when it's there).
#[cfg(target_os = "android")]
pub const SCRIPT: &str = r#"
  {
    const audio = (method, args) => invoke('audio', { method, args: args ?? {} });
    app.audio = {
      play: ({ session, autoplay, speed }) => audio('play', { session, autoplay: autoplay !== false, speed: speed ?? 1 }),
      pause: () => audio('pause'),
      resume: () => audio('resume'),
      seek: (position, play) => audio('seek', { position, play: play ?? null }),
      skip: (seconds) => audio('skip', { seconds }),
      setSpeed: (rate) => audio('setSpeed', { rate }),
      stop: () => audio('stop'),
      sleep: (options) => audio('sleep', options ?? { kind: 'off' }),
      state: () => audio('state').then((answer) => answer.state ?? null),
      positions: () => audio('positions').then((answer) => answer.positions ?? []),
    };
  }
"#;

#[cfg(not(target_os = "android"))]
pub const SCRIPT: &str = "";

const METHODS: [&str; 10] = ["play", "pause", "resume", "seek", "skip", "setSpeed", "stop", "sleep", "state", "positions"];

pub fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
  tauri::plugin::Builder::<tauri::Wry>::new("tms-audio")
    .setup(|app, api| {
      #[cfg(target_os = "android")]
      app.manage(Audio(api.register_android_plugin("se.tums.tms", "AudioPlugin")?));
      let _ = (app, api);
      Ok(())
    })
    .build()
}

/// One of the page's calls. play gets the server's folder on the device (where progress waits
/// when TMS can't be reached) and the server's address filled in by the app, not the page.
#[tauri::command]
pub async fn audio(app: AppHandle, webview: Webview, state: State<'_, AppState>, method: String, mut args: Value) -> Result<Value, String> {
  require_trusted(&state, &webview)?;
  if !METHODS.contains(&method.as_str()) {
    return Err(format!("Unknown audio call {method}"));
  }
  if method == "play" || method == "positions" {
    let store = state.downloads.store();
    let server = state.downloads.server().or_else(|| store.as_ref().and_then(|s| s.server()));
    let where_ = json!({
      "dir": store.as_ref().map(|s| s.root.to_string_lossy().into_owned()),
      "serverId": server.as_ref().map(|s| s.id.clone()),
      "serverUrl": server.as_ref().map(|s| s.url.clone()),
    });
    if method == "play" {
      if !args["session"].is_object() {
        return Err("No session to play".into());
      }
      for key in ["dir", "serverId", "serverUrl"] {
        args["session"][key] = where_[key].clone();
      }
    } else {
      args["dir"] = where_["dir"].clone();
    }
  }
  call(app, method, args).await
}

#[cfg(target_os = "android")]
async fn call(app: AppHandle, method: String, args: Value) -> Result<Value, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let audio = app.try_state::<Audio>().ok_or("Audio isn't available")?;
    audio.0.run_mobile_plugin::<Value>(&method, args).map_err(|e| match e {
      tauri::plugin::mobile::PluginInvokeError::InvokeRejected(r) => r.message.unwrap_or_else(|| "Failed".into()),
      e => e.to_string(),
    })
  })
  .await
  .map_err(|e| e.to_string())?
}

#[cfg(not(target_os = "android"))]
async fn call(_app: AppHandle, _method: String, _args: Value) -> Result<Value, String> {
  Err("Audio plays in the browser on this device".into())
}
