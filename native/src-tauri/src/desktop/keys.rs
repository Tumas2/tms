//! Remote buttons on the TV box: the page's side of box/tms-keys.py, the
//! service that does the work. They share a folder, the app's data folder/keys: the app writes the settings
//! (mappings.json, from TMS) and, while the page asks for a button, `learn`; the service writes status.json
//! (the remotes plugged in, the last button pressed while learning).

use serde_json::{json, Value};

fn folder() -> Result<std::path::PathBuf, String> {
  let dir = super::data_dir().ok_or("No folder for the app's data")?.join("keys");
  std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
  Ok(dir)
}

/// { running, learning, devices: [{ kind, name }], last: { kind, name, button, at } | null, mappings }
pub fn state() -> Result<Value, String> {
  let dir = folder()?;
  let read = |name: &str| std::fs::read_to_string(dir.join(name)).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok());
  let status = read("status.json").unwrap_or(json!({}));
  // The service rewrites status.json when it starts and on every change; a missing service leaves none.
  let running = std::process::Command::new("systemctl")
    .args(["is-active", "--quiet", "tms-keys"])
    .status()
    .is_ok_and(|s| s.success());
  Ok(json!({
    "running": running,
    "learning": status.get("learning").cloned().unwrap_or(json!(false)),
    "devices": status.get("devices").cloned().unwrap_or(json!([])),
    "last": status.get("last").cloned().unwrap_or(Value::Null),
    "mappings": read("mappings.json").unwrap_or(json!({})),
  }))
}

/// While on (at most a minute), every button only reports itself.
pub fn learn(on: bool) -> Result<(), String> {
  let file = folder()?.join("learn");
  if on {
    let until = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(|e| e.to_string())?.as_secs() + 60;
    std::fs::write(file, until.to_string()).map_err(|e| e.to_string())
  } else {
    let _ = std::fs::remove_file(file);
    Ok(())
  }
}

/// The settings from TMS, for every kind of remote: { "usb:1915:1025": { "KEY_POWER": "tv-power" } }.
pub fn save(mappings: &Value) -> Result<(), String> {
  if !mappings.is_object() {
    return Err("Not a list of remotes".into());
  }
  let dir = folder()?;
  let text = serde_json::to_string_pretty(mappings).map_err(|e| e.to_string())?;
  if std::fs::read_to_string(dir.join("mappings.json")).ok().as_deref() == Some(text.as_str()) {
    return Ok(());
  }
  let tmp = dir.join(".mappings.json");
  std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
  std::fs::rename(tmp, dir.join("mappings.json")).map_err(|e| e.to_string())
}
