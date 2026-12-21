//! Wi-Fi on the TV box (a box usually has no network cable, so it needs a place to connect to Wi-Fi; later part
//! of a setup mode): the "This box" page lists networks, connects with a password,
//! disconnects and forgets, through NetworkManager's nmcli. The person at the screen may (polkit: local, active
//! session, in the netdev group); over ssh nmcli says "not authorized". Raspberry Pi OS keeps Wi-Fi off until a
//! Wi-Fi country is set (box/pi-netboot/pi-setup.sh sets one).

use std::process::Command;

use serde_json::{json, Value};

fn nmcli(args: &[&str]) -> Result<String, String> {
  let out = Command::new("nmcli").args(args).output().map_err(|e| format!("nmcli: {e}"))?;
  if out.status.success() {
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
  } else {
    let text = String::from_utf8_lossy(&out.stderr).trim().trim_start_matches("Error: ").to_string();
    Err(if text.contains("Secrets were required") || text.contains("802-1X supplicant") || text.contains("property is invalid") {
      "Wrong password, or the network refused it.".into()
    } else if text.is_empty() {
      "Wi-Fi didn't answer.".into()
    } else {
      text
    })
  }
}

/// One line of `nmcli -t` split at its unescaped colons (an SSID can hold "\:"), into at most `n` fields.
fn fields(line: &str, n: usize) -> Vec<String> {
  let mut out = vec![String::new()];
  let mut chars = line.chars();
  while let Some(c) = chars.next() {
    if c == '\\' {
      if let Some(next) = chars.next() {
        out.last_mut().unwrap().push(next);
      }
    } else if c == ':' && out.len() < n {
      out.push(String::new());
    } else {
      out.last_mut().unwrap().push(c);
    }
  }
  out
}

/// { enabled, connected: SSID or null, address, cable, networks: [{ ssid, signal, secure, saved, active }] }
pub fn state() -> Result<Value, String> {
  let enabled = nmcli(&["-t", "radio", "wifi"]).map(|s| s.trim() == "enabled").unwrap_or(false);
  let saved: Vec<String> = nmcli(&["-t", "-f", "NAME,TYPE", "connection", "show"])?
    .lines()
    .map(|l| fields(l, 2))
    .filter(|f| f.get(1).is_some_and(|t| t == "802-11-wireless"))
    .map(|f| f[0].clone())
    .collect();
  let mut networks: Vec<Value> = Vec::new();
  let mut connected = None;
  for line in nmcli(&["-t", "-f", "IN-USE,SIGNAL,SECURITY,SSID", "dev", "wifi", "list", "--rescan", "no"]).unwrap_or_default().lines() {
    let f = fields(line, 4);
    if f.len() < 4 || f[3].is_empty() {
      continue;
    }
    let (active, signal, secure, ssid) = (f[0] == "*", f[1].parse::<u64>().unwrap_or(0), !f[2].is_empty() && f[2] != "--", f[3].clone());
    if active {
      connected = Some(ssid.clone());
    }
    // The same name from several access points: the strongest one.
    if let Some(known) = networks.iter_mut().find(|n| n["ssid"] == ssid.as_str()) {
      if signal > known["signal"].as_u64().unwrap_or(0) {
        known["signal"] = json!(signal);
      }
      if active {
        known["active"] = json!(true);
      }
      continue;
    }
    networks.push(json!({ "ssid": ssid, "signal": signal, "secure": secure, "saved": saved.contains(&ssid), "active": active }));
  }
  networks.sort_by(|a, b| b["active"].as_bool().cmp(&a["active"].as_bool()).then(b["signal"].as_u64().cmp(&a["signal"].as_u64())));
  let address = nmcli(&["-g", "IP4.ADDRESS", "dev", "show", "wlan0"]).ok().and_then(|s| s.lines().next().map(|a| a.split('/').next().unwrap_or("").to_string())).filter(|a| !a.is_empty());
  let cable = nmcli(&["-t", "-f", "TYPE,STATE", "dev"]).unwrap_or_default().lines().any(|l| l.starts_with("ethernet:connected"));
  Ok(json!({ "enabled": enabled, "connected": connected, "address": address, "cable": cable, "networks": networks }))
}

/// Looks for networks again (the list comes with the next state()).
pub fn scan() -> Result<(), String> {
  let _ = nmcli(&["radio", "wifi", "on"]);
  nmcli(&["dev", "wifi", "rescan"]).map(|_| ())
}

/// A saved network without a password; otherwise with it (or none, for an open network).
pub fn connect(ssid: &str, password: Option<&str>) -> Result<(), String> {
  if ssid.is_empty() {
    return Err("Pick a network first.".into());
  }
  let saved = nmcli(&["-t", "-f", "NAME", "connection", "show"]).unwrap_or_default().lines().any(|l| fields(l, 1)[0] == ssid);
  match password.filter(|p| !p.is_empty()) {
    None if saved => nmcli(&["--wait", "30", "connection", "up", "id", ssid]).map(|_| ()),
    None => nmcli(&["--wait", "30", "dev", "wifi", "connect", ssid]).map(|_| ()),
    Some(password) => {
      // A new password for a saved network: the old one goes first.
      if saved {
        let _ = nmcli(&["connection", "delete", "id", ssid]);
      }
      let result = nmcli(&["--wait", "30", "dev", "wifi", "connect", ssid, "password", password]).map(|_| ());
      // A failed try leaves a half-made connection behind: not kept.
      if result.is_err() {
        let _ = nmcli(&["connection", "delete", "id", ssid]);
      }
      result
    }
  }
}

pub fn disconnect() -> Result<(), String> {
  nmcli(&["dev", "disconnect", "wlan0"]).map(|_| ())
}

pub fn forget(ssid: &str) -> Result<(), String> {
  nmcli(&["connection", "delete", "id", ssid]).map(|_| ())
}

#[cfg(test)]
mod tests {
  use super::fields;

  #[test]
  fn splits_terse_lines_with_escaped_colons() {
    assert_eq!(fields("*:75:WPA2:Home\\:Net", 4), vec!["*", "75", "WPA2", "Home:Net"]);
    assert_eq!(fields(" :40::Open", 4), vec![" ", "40", "", "Open"]);
  }
}
