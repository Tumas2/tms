//! Finding TMS servers on the network (mDNS, `_tms._tcp`).

use std::collections::HashMap;
use std::net::IpAddr;
use std::time::{Duration, Instant};

use mdns_sd::{ServiceDaemon, ServiceEvent};
use serde::Serialize;

const SERVICE_TYPE: &str = "_tms._tcp.local.";

/// A TMS server announced over mDNS. The start page checks each url with
/// /api/server before using it.
#[derive(Serialize)]
pub struct Found {
  id: Option<String>,
  name: String,
  urls: Vec<String>,
}

#[tauri::command]
pub async fn discover(seconds: Option<u64>) -> Result<Vec<Found>, String> {
  let wait = Duration::from_secs(seconds.unwrap_or(3).clamp(1, 10));
  tauri::async_runtime::spawn_blocking(move || browse(wait))
    .await
    .map_err(|e| e.to_string())?
}

fn browse(wait: Duration) -> Result<Vec<Found>, String> {
  let mdns = ServiceDaemon::new().map_err(|e| e.to_string())?;
  let events = mdns.browse(SERVICE_TYPE).map_err(|e| e.to_string())?;
  let deadline = Instant::now() + wait;
  let mut found: HashMap<String, Found> = HashMap::new();

  while let Ok(event) = events.recv_deadline(deadline) {
    let ServiceEvent::ServiceResolved(service) = event else { continue };
    // IPv4 only for now: link-local IPv6 needs a scope id, which URLs can't carry
    let urls = service.addresses.iter().filter_map(|ip| match ip.to_ip_addr() {
      IpAddr::V4(v4) => Some(format!("http://{}:{}", v4, service.port)),
      IpAddr::V6(_) => None,
    });
    let entry = found.entry(service.fullname.clone()).or_insert_with(|| Found {
      id: service.get_property_val_str("id").map(String::from),
      name: service
        .fullname
        .strip_suffix(&format!(".{}", service.ty_domain))
        .unwrap_or(&service.fullname)
        .to_string(),
      urls: Vec::new(),
    });
    for url in urls {
      if !entry.urls.contains(&url) {
        entry.urls.push(url);
      }
    }
  }

  let _ = mdns.shutdown();
  Ok(found.into_values().filter(|f| !f.urls.is_empty()).collect())
}

#[cfg(test)]
mod tests {
  // Needs a TMS server on the network: cargo test -- --ignored --nocapture
  #[test]
  #[ignore]
  fn finds_a_server_on_the_network() {
    let found = super::browse(std::time::Duration::from_secs(3)).unwrap();
    for f in &found {
      println!("{:?} {} {:?}", f.id, f.name, f.urls);
    }
    assert!(!found.is_empty());
  }
}
