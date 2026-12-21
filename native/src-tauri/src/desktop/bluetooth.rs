//! Bluetooth for the TV box: finding, pairing, connecting and forgetting devices through BlueZ on the
//! system D-Bus. The "This box" page uses it through tmsApp.box.bluetooth. Pairing is
//! "just works" (no PIN): controllers, headphones and most remotes.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Value};
use zbus::blocking::Connection;
use zbus::zvariant::{OwnedObjectPath, OwnedValue, Value as ZValue};

const BLUEZ: &str = "org.bluez";
const ADAPTER: &str = "org.bluez.Adapter1";
const DEVICE: &str = "org.bluez.Device1";
const AGENT_PATH: &str = "/se/tms/agent";
// Searching stops by itself after this long.
const SCAN_SECONDS: u64 = 60;

type Objects = HashMap<OwnedObjectPath, HashMap<String, HashMap<String, OwnedValue>>>;

/// Pairing is only accepted while someone is adding a device on the page: while searching, or while
/// a pairing started there is under way.
#[derive(Default)]
struct Adding {
  scanning: AtomicBool,
  pairing: AtomicU32,
}

impl Adding {
  fn now(&self) -> bool {
    self.scanning.load(Ordering::SeqCst) || self.pairing.load(Ordering::SeqCst) > 0
  }
}

/// Answers BlueZ's questions while pairing.
struct Agent(Arc<Adding>);

#[zbus::interface(name = "org.bluez.Agent1")]
impl Agent {
  fn release(&self) {}
  fn cancel(&self) {}
  fn display_pin_code(&self, _device: OwnedObjectPath, _code: String) {}
  fn display_passkey(&self, _device: OwnedObjectPath, _passkey: u32, _entered: u16) {}
  fn request_pin_code(&self, _device: OwnedObjectPath) -> zbus::fdo::Result<String> {
    self.allowed().map(|_| "0000".into())
  }
  fn request_passkey(&self, _device: OwnedObjectPath) -> zbus::fdo::Result<u32> {
    self.allowed().map(|_| 0)
  }
  fn request_confirmation(&self, _device: OwnedObjectPath, _passkey: u32) -> zbus::fdo::Result<()> {
    self.allowed()
  }
  fn request_authorization(&self, _device: OwnedObjectPath) -> zbus::fdo::Result<()> {
    self.allowed()
  }
  fn authorize_service(&self, _device: OwnedObjectPath, _uuid: String) -> zbus::fdo::Result<()> {
    self.allowed()
  }
}

impl Agent {
  fn allowed(&self) -> zbus::fdo::Result<()> {
    if self.0.now() { Ok(()) } else { Err(zbus::fdo::Error::AccessDenied("Not adding a device".into())) }
  }
}

pub struct Bluetooth {
  bus: Connection,
  adding: Arc<Adding>,
  scan_generation: Mutex<u64>,
}

fn message(error: zbus::Error) -> String {
  // "org.bluez.Error.AuthenticationFailed: Authentication Failed" → the last part.
  let text = error.to_string();
  text.rsplit_once(": ").map(|(_, m)| m.to_string()).unwrap_or(text)
}

fn text(props: &HashMap<String, OwnedValue>, key: &str) -> Option<String> {
  props.get(key).and_then(|v| String::try_from(v.try_clone().ok()?).ok())
}

fn flag(props: &HashMap<String, OwnedValue>, key: &str) -> bool {
  props.get(key).and_then(|v| bool::try_from(v).ok()).unwrap_or(false)
}

impl Bluetooth {
  pub fn new() -> Result<Arc<Bluetooth>, String> {
    let bus = Connection::system().map_err(message)?;
    let adding = Arc::new(Adding::default());
    let me = Arc::new(Bluetooth { bus, adding: adding.clone(), scan_generation: Mutex::new(0) });
    let registered = me.bus.object_server().at(AGENT_PATH, Agent(adding)).map_err(message).and_then(|_| {
      let agent = OwnedObjectPath::try_from(AGENT_PATH).unwrap();
      me.call("/org/bluez", "org.bluez.AgentManager1", "RegisterAgent", &(agent.clone(), "NoInputNoOutput"))?;
      me.call("/org/bluez", "org.bluez.AgentManager1", "RequestDefaultAgent", &(agent,))?;
      Ok(())
    });
    if let Err(e) = registered {
      eprintln!("bluetooth: agent not registered: {e}");
    }
    Ok(me)
  }

  fn call<B: serde::Serialize + zbus::zvariant::DynamicType>(&self, path: &str, iface: &str, method: &str, body: &B) -> Result<zbus::Message, String> {
    self.bus.call_method(Some(BLUEZ), path, Some(iface), method, body).map_err(message)
  }

  fn set(&self, path: &str, iface: &str, name: &str, value: bool) -> Result<(), String> {
    self.call(path, "org.freedesktop.DBus.Properties", "Set", &(iface, name, ZValue::from(value))).map(|_| ())
  }

  fn objects(&self) -> Result<Objects, String> {
    let reply = self.call("/", "org.freedesktop.DBus.ObjectManager", "GetManagedObjects", &())?;
    reply.body().deserialize::<Objects>().map_err(|e| e.to_string())
  }

  fn adapter(&self, objects: &Objects) -> Result<(String, HashMap<String, OwnedValue>), String> {
    let mut adapters: Vec<_> = objects.iter().filter_map(|(path, ifaces)| ifaces.get(ADAPTER).map(|a| (path.to_string(), a))).collect();
    adapters.sort_by(|a, b| a.0.cmp(&b.0));
    adapters
      .into_iter()
      .next()
      .map(|(path, props)| (path, props.iter().filter_map(|(k, v)| Some((k.clone(), v.try_clone().ok()?))).collect()))
      .ok_or_else(|| "No Bluetooth on this box".into())
  }

  fn device_path(&self, address: &str) -> Result<String, String> {
    let objects = self.objects()?;
    objects
      .iter()
      .find(|(_, ifaces)| ifaces.get(DEVICE).is_some_and(|d| text(d, "Address").as_deref() == Some(address)))
      .map(|(path, _)| path.to_string())
      .ok_or_else(|| "Device not found".into())
  }

  // --- What the page can do ---

  pub fn state(&self) -> Result<Value, String> {
    let objects = self.objects()?;
    let (adapter_path, adapter) = self.adapter(&objects)?;
    let devices: Vec<Value> = objects
      .values()
      .filter_map(|ifaces| ifaces.get(DEVICE))
      .filter(|d| d.get("Adapter").and_then(|v| OwnedObjectPath::try_from(v.try_clone().ok()?).ok()).is_some_and(|p| p.as_str() == adapter_path))
      .map(|d| {
        json!({
          "address": text(d, "Address"),
          // Devices that don't send a name are shown only once paired.
          "name": text(d, "Name"),
          "alias": text(d, "Alias"),
          "icon": text(d, "Icon"),
          "paired": flag(d, "Paired"),
          "connected": flag(d, "Connected"),
          "rssi": d.get("RSSI").and_then(|v| i16::try_from(v).ok()),
        })
      })
      .collect();
    Ok(json!({ "powered": flag(&adapter, "Powered"), "discovering": flag(&adapter, "Discovering"), "devices": devices }))
  }

  pub fn power(&self, on: bool) -> Result<(), String> {
    let (path, _) = self.adapter(&self.objects()?)?;
    self.set(&path, ADAPTER, "Powered", on)
  }

  pub fn scan(self: &Arc<Self>, on: bool) -> Result<(), String> {
    let (path, adapter) = self.adapter(&self.objects()?)?;
    let generation = {
      let mut g = self.scan_generation.lock().unwrap();
      *g += 1;
      *g
    };
    if !on {
      self.stop_scan();
      return Ok(());
    }
    self.adding.scanning.store(true, Ordering::SeqCst);
    self.set(&path, ADAPTER, "Pairable", true)?;
    if !flag(&adapter, "Discovering") {
      self.call(&path, ADAPTER, "StartDiscovery", &())?;
    }
    let me = self.clone();
    std::thread::spawn(move || {
      std::thread::sleep(Duration::from_secs(SCAN_SECONDS));
      if *me.scan_generation.lock().unwrap() == generation {
        me.stop_scan();
      }
    });
    Ok(())
  }

  fn stop_scan(&self) {
    self.adding.scanning.store(false, Ordering::SeqCst);
    if let Ok(objects) = self.objects() {
      if let Ok((path, adapter)) = self.adapter(&objects) {
        if flag(&adapter, "Discovering") {
          let _ = self.call(&path, ADAPTER, "StopDiscovery", &());
        }
      }
    }
    self.pairable_off();
  }

  fn pairable_off(&self) {
    if self.adding.now() {
      return;
    }
    if let Ok(objects) = self.objects() {
      if let Ok((path, _)) = self.adapter(&objects) {
        let _ = self.set(&path, ADAPTER, "Pairable", false);
      }
    }
  }

  /// Pairs, trusts (so it reconnects by itself) and connects.
  pub fn pair(&self, address: &str) -> Result<(), String> {
    let path = self.device_path(address)?;
    self.adding.pairing.fetch_add(1, Ordering::SeqCst);
    let paired = self.call(&path, DEVICE, "Pair", &());
    self.adding.pairing.fetch_sub(1, Ordering::SeqCst);
    self.pairable_off();
    if let Err(e) = paired {
      if !e.contains("Already Exists") {
        return Err(e);
      }
    }
    self.set(&path, DEVICE, "Trusted", true)?;
    self.call(&path, DEVICE, "Connect", &()).map(|_| ())
  }

  pub fn connect(&self, address: &str) -> Result<(), String> {
    self.call(&self.device_path(address)?, DEVICE, "Connect", &()).map(|_| ())
  }

  pub fn disconnect(&self, address: &str) -> Result<(), String> {
    self.call(&self.device_path(address)?, DEVICE, "Disconnect", &()).map(|_| ())
  }

  pub fn forget(&self, address: &str) -> Result<(), String> {
    let device = OwnedObjectPath::try_from(self.device_path(address)?).map_err(|e| e.to_string())?;
    let (path, _) = self.adapter(&self.objects()?)?;
    self.call(&path, ADAPTER, "RemoveDevice", &(device,)).map(|_| ())
  }
}
