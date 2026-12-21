//! tmsApp.box on the TV box (the Linux app in TV mode): Bluetooth, Wi-Fi, remote buttons and the picture size
//! for the "This box" page, through one command, `box_call`.

#[cfg(target_os = "linux")]
use serde_json::json;
use serde_json::Value;
use tauri::{AppHandle, State, Webview};

use crate::{require_trusted, AppState};

/// The page's side, in TV mode.
pub const SCRIPT: &str = r#"
  if (app.box) {
    const call = (op, ...args) => invoke('box_call', { op, args });
    app.box.bluetooth = {
      state: () => call('state'),
      power: (on) => call('power', !!on),
      scan: (on) => call('scan', !!on),
      pair: (address) => call('pair', address),
      connect: (address) => call('connect', address),
      disconnect: (address) => call('disconnect', address),
      forget: (address) => call('forget', address),
    };
    // The native video player (mpv): play() answers with a session number; what happens comes as
    // 'tms-box-player' events, {session, type, position, duration}.
    app.box.player = {
      play: (options) => call('play', options),
      stop: () => call('stop'),
    };
    app.box.wifi = {
      state: () => call('wifiState'),
      scan: () => call('wifiScan'),
      connect: (ssid, password) => call('wifiConnect', ssid, password ?? ''),
      disconnect: () => call('wifiDisconnect'),
      forget: (ssid) => call('wifiForget', ssid),
    };
    // Turning the box off or restarting it (a Pi has no power button; pulling the plug mid-write can harm the card).
    app.box.power = {
      off: () => call('powerOff'),
      restart: () => call('restart'),
    };
    // Remote buttons (keys.rs, box/tms-keys.py): what's plugged in, asking for a button, the settings from TMS.
    app.box.keys = {
      state: () => call('keysState'),
      learn: (on) => call('keysLearn', !!on),
      save: (mappings) => call('keysSave', mappings),
    };
    app.box.screen = {
      state: () => call('screenState'),
      choose: (size) => call('screenChoose', size),
    };
  }
"#;

#[cfg(target_os = "linux")]
fn bluetooth() -> Result<std::sync::Arc<super::bluetooth::Bluetooth>, String> {
  static BLUETOOTH: std::sync::OnceLock<std::sync::Arc<super::bluetooth::Bluetooth>> = std::sync::OnceLock::new();
  if let Some(b) = BLUETOOTH.get() {
    return Ok(b.clone());
  }
  let b = super::bluetooth::Bluetooth::new()?;
  Ok(BLUETOOTH.get_or_init(|| b).clone())
}

#[cfg(target_os = "linux")]
fn player(app: &AppHandle) -> Result<std::sync::Arc<super::player::Player>, String> {
  static PLAYER: std::sync::OnceLock<std::sync::Arc<super::player::Player>> = std::sync::OnceLock::new();
  if let Some(p) = PLAYER.get() {
    return Ok(p.clone());
  }
  let p = super::player::Player::new(app)?;
  Ok(PLAYER.get_or_init(|| p).clone())
}

#[tauri::command]
pub async fn box_call(app: AppHandle, webview: Webview, state: State<'_, AppState>, op: String, args: Vec<Value>) -> Result<Value, String> {
  require_trusted(&state, &webview)?;
  if !super::tv_mode() {
    return Err("Only on the TMS box".into());
  }
  tauri::async_runtime::spawn_blocking(move || run(&app, &op, &args)).await.map_err(|e| e.to_string())?
}

#[cfg(target_os = "linux")]
fn run(app: &AppHandle, op: &str, args: &[Value]) -> Result<Value, String> {
  let address = || args.first().and_then(Value::as_str).unwrap_or_default().to_string();
  let on = || args.first().and_then(Value::as_bool).unwrap_or(false);
  match op {
    "state" => bluetooth()?.state(),
    "power" => bluetooth()?.power(on()).map(|_| json!(null)),
    "scan" => bluetooth()?.scan(on()).map(|_| json!(null)),
    "pair" => bluetooth()?.pair(&address()).map(|_| json!(null)),
    "connect" => bluetooth()?.connect(&address()).map(|_| json!(null)),
    "disconnect" => bluetooth()?.disconnect(&address()).map(|_| json!(null)),
    "forget" => bluetooth()?.forget(&address()).map(|_| json!(null)),
    "play" => player(app)?.play(args.first().unwrap_or(&Value::Null)).map(|session| json!(session)),
    "stop" => {
      player(app)?.stop();
      Ok(json!(null))
    }
    "wifiState" => super::wifi::state(),
    "wifiScan" => super::wifi::scan().map(|_| json!(null)),
    "wifiConnect" => super::wifi::connect(&address(), args.get(1).and_then(Value::as_str)).map(|_| json!(null)),
    "wifiDisconnect" => super::wifi::disconnect().map(|_| json!(null)),
    "wifiForget" => super::wifi::forget(&address()).map(|_| json!(null)),
    // systemd via logind: the person at the screen may (an active local session). A moment's delay, so the page can
    // say what's happening first.
    "powerOff" | "restart" => {
      let what = if op == "powerOff" { "poweroff" } else { "reboot" };
      std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(1500));
        let _ = std::process::Command::new("systemctl").arg(what).status();
      });
      Ok(json!(null))
    }
    "keysState" => super::keys::state(),
    "keysLearn" => super::keys::learn(on()).map(|_| json!(null)),
    "keysSave" => super::keys::save(args.first().unwrap_or(&Value::Null)).map(|_| json!(null)),
    "screenState" => Ok(super::screen::state()),
    "screenChoose" => {
      super::screen::choose(&address())?;
      // The TV app starts again with the new size: the service starts it once it has ended, back
      // on this page.
      use tauri::Manager;
      if let Some(url) = app.webview_windows().values().next().and_then(|w| w.url().ok()) {
        let _ = std::fs::write(super::reopen_file(), url.as_str());
      }
      let app = app.clone();
      std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(300));
        app.exit(0);
      });
      Ok(json!(null))
    }
    _ => Err("Unknown".into()),
  }
}

#[cfg(not(target_os = "linux"))]
fn run(_app: &AppHandle, _op: &str, _args: &[Value]) -> Result<Value, String> {
  Err("Only on the TMS box".into())
}
