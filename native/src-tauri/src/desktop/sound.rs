//! Where the TV box's sound plays: HDMI by default; Bluetooth headphones take over by
//! themselves while they're connected; the headphone jack only when chosen ("Sound" on the This box page), since a
//! Raspberry Pi can't tell whether something is plugged into it. PipeWire's default output is set with wpctl, looked
//! at every few seconds (Bluetooth comes and goes); streams that follow the default move with it.

use std::process::Command;
use std::time::Duration;

use serde_json::{json, Value};

pub const KEY: &str = "soundOutput";

/// The setting as the This box page shows it.
pub fn setting() -> Value {
  json!({
    "key": KEY,
    "label": "Sound",
    "description": "Where sound plays. Bluetooth headphones take over by themselves while they're connected.",
    "value": super::app_settings::get(KEY).unwrap_or_else(|| "hdmi".into()),
    "options": [
      { "value": "hdmi", "label": "HDMI (the TV)" },
      { "value": "headphones", "label": "Headphone jack" },
    ],
  })
}

struct Sink {
  id: u64,
  name: String,
}

fn sinks() -> Vec<Sink> {
  let Ok(out) = Command::new("pw-dump").output() else { return Vec::new() };
  let Ok(Value::Array(objects)) = serde_json::from_slice::<Value>(&out.stdout) else { return Vec::new() };
  objects
    .iter()
    .filter_map(|o| {
      let props = &o["info"]["props"];
      if props["media.class"] != "Audio/Sink" {
        return None;
      }
      Some(Sink { id: o["id"].as_u64()?, name: props["node.name"].as_str()?.to_string() })
    })
    .collect()
}

fn default_sink() -> Option<u64> {
  let out = Command::new("wpctl").args(["inspect", "@DEFAULT_AUDIO_SINK@"]).output().ok()?;
  let text = String::from_utf8_lossy(&out.stdout);
  text.lines().next()?.trim().strip_prefix("id ")?.split(',').next()?.trim().parse().ok()
}

/// The output to use now: connected Bluetooth, else the chosen one (HDMI or the headphone jack).
fn wanted(sinks: &[Sink]) -> Option<&Sink> {
  if let Some(bt) = sinks.iter().find(|s| s.name.starts_with("bluez_output.")) {
    return Some(bt);
  }
  let headphones = super::app_settings::get(KEY).as_deref() == Some("headphones");
  let hdmi = |s: &&Sink| s.name.contains("hdmi");
  if headphones {
    sinks.iter().find(|s| s.name.starts_with("alsa_output.") && !s.name.contains("hdmi"))
  } else {
    sinks.iter().find(hdmi)
  }
}

/// In TV mode: keeps the default output as wanted, every 3 seconds.
pub fn start() {
  std::thread::spawn(|| {
    let mut last: Option<u64> = None;
    loop {
      let list = sinks();
      if let Some(sink) = wanted(&list) {
        if default_sink() != Some(sink.id) {
          let ok = Command::new("wpctl").args(["set-default", &sink.id.to_string()]).output().is_ok_and(|o| o.status.success());
          if ok && last != Some(sink.id) {
            eprintln!("sound: playing on {}", sink.name);
          }
        }
        last = Some(sink.id);
      }
      std::thread::sleep(Duration::from_secs(3));
    }
  });
}
