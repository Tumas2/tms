#[cfg(target_os = "android")]
mod android_update;
mod audio;
// Run by Android's SyncWorker; elsewhere only its tests
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
mod background;
#[cfg(desktop)]
mod desktop;
mod discovery;
mod downloads;
mod fetch;
mod games;
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
mod kept;
mod local_server;
mod store;
mod sync;

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use tauri::ipc::CapabilityBuilder;
use tauri::{AppHandle, Manager, State, Url, Webview};
use tauri_plugin_opener::OpenerExt;

use downloads::{Downloads, Status};
use local_server::{LocalServer, Site};
use store::{Server, Store};

// The app's own start page. Server pages link here (window.tmsApp.chooseServer)
// to switch server.
#[cfg(any(windows, target_os = "android"))]
const LOCAL_ORIGIN: &str = "http://tauri.localhost";
#[cfg(not(any(windows, target_os = "android")))]
const LOCAL_ORIGIN: &str = "tauri://localhost";

/// The bridge levels this app can talk (oldest, newest): the contract between the app and the
/// server's pages. On every page as window.tmsApp.bridge; a server or
/// offline pages without a level are level 1.
const BRIDGE: (u32, u32) = (1, 1);

/// What server pages and the offline pages may call (window.tmsApp.downloads and .games)
const REMOTE_PERMISSIONS: [&str; 26] = [
  "allow-audio",
  "allow-sync-now",
  "allow-app-settings",
  "allow-app-update",
  "allow-profile-info",
  "allow-box-call",
  "allow-downloads-list",
  "allow-downloads-start",
  "allow-downloads-stop",
  "allow-downloads-remove",
  "allow-downloads-storage",
  "allow-downloads-keep",
  "allow-downloads-unkeep",
  "allow-downloads-kept",
  "allow-games-can-play",
  "allow-games-play",
  "allow-games-stop",
  "allow-games-menu",
  "allow-games-command",
  "allow-games-offline",
  "allow-games-emulator-id",
  "allow-games-state-save",
  "allow-games-state-load",
  "allow-games-download",
  "allow-games-list",
  "allow-games-remove",
];

pub(crate) struct AppState {
  app_data: PathBuf,
  downloads: Arc<Downloads>,
  /// Origin of the connected server: its pages may use window.tmsApp.downloads
  server_origin: Mutex<Option<String>>,
  /// Serves the offline pages, started the first time they're needed
  local: Mutex<Option<LocalServer>>,
  /// Origins given the download permissions. Tauri can't take them back, so the commands
  /// also check who's calling.
  granted: Mutex<HashSet<String>>,
}

/// The cookie the offline server wants, when `url` is on it: the app's own players (mpv on the TV
/// box) read the downloads with it, as the webview does (local_server.rs).
#[cfg(all(desktop, target_os = "linux"))]
pub(crate) fn local_cookie(state: &AppState, url: &str) -> Option<String> {
  let local = state.local.lock().unwrap();
  let local = local.as_ref()?;
  url.starts_with(&format!("{}/", local.origin)).then(|| format!("{}={}", local_server::COOKIE, local.key))
}

// --- Who's calling ---

fn origin_of(url: &Url) -> String {
  url.origin().ascii_serialization()
}

/// The app's own start page
fn is_app_page(url: &Url) -> bool {
  url.host_str() == Some("tauri.localhost") || (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
}

fn require_app_page(webview: &Webview) -> Result<(), String> {
  match webview.url() {
    Ok(url) if is_app_page(&url) => Ok(()),
    _ => Err("Only the app's start page may do this".into()),
  }
}

/// The app's pages, the connected server's pages or the offline pages
fn is_trusted(state: &AppState, url: &Url) -> bool {
  let origin = origin_of(url);
  is_app_page(url)
    || state.server_origin.lock().unwrap().as_deref() == Some(origin.as_str())
    || state.local.lock().unwrap().as_ref().is_some_and(|l| l.origin == origin)
}

pub(crate) fn require_trusted(state: &AppState, webview: &Webview) -> Result<(), String> {
  match webview.url() {
    Ok(url) if is_trusted(state, &url) => Ok(()),
    _ => Err("Not allowed from this page".into()),
  }
}

/// Lets pages from `origin` call the download commands
fn grant(app: &AppHandle, state: &AppState, origin: &str) -> Result<(), String> {
  if !state.granted.lock().unwrap().insert(origin.to_string()) {
    return Ok(());
  }
  let id: String = origin.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
  let mut capability = CapabilityBuilder::new(format!("remote-{id}")).remote(format!("{origin}/*")).window("main");
  for permission in REMOTE_PERMISSIONS {
    capability = capability.permission(permission);
  }
  app.add_capability(capability).map_err(|e| e.to_string())
}

// --- Commands for the start page ---

/// The start page is about to open this server's pages.
/// `app_too_old`: the server needs a newer bridge level. Only its pages open (they say to update
/// the app); nothing syncs or downloads.
#[tauri::command]
async fn server_connected(
  app: AppHandle,
  webview: Webview,
  state: State<'_, AppState>,
  server: Server,
  app_too_old: Option<bool>,
) -> Result<(), String> {
  require_app_page(&webview)?;
  let origin = origin_of(&Url::parse(&server.url).map_err(|e| e.to_string())?);
  let server = Server { url: origin.clone(), ..server };
  let store = Arc::new(Store::open(&state.app_data, &server.id)?);

  *state.server_origin.lock().unwrap() = Some(origin.clone());
  // Newer device rules from this server, in the background.
  #[cfg(desktop)]
  {
    let origin = origin.clone();
    std::thread::spawn(move || desktop::profile::refresh(&origin));
  }
  if app_too_old == Some(true) {
    state.downloads.activate(store, None);
    return Ok(());
  }
  store.write("server.json", &server)?;
  grant(&app, &state, &origin)?;
  state.downloads.activate(store.clone(), Some(server.clone()));
  // Progress saved away from home first, so TMS's pages show the latest progress (a quick try;
  // retried in the background if it doesn't go).
  {
    let (downloads, store, server) = (state.downloads.clone(), store.clone(), server.clone());
    let _ = tauri::async_runtime::spawn_blocking(move || sync::send_progress_on_connect(downloads, store, server)).await;
  }
  sync::after_connect(state.downloads.clone(), store, server);
  games::at_home(&app, &origin);
  Ok(())
}

/// Offline pages built for an older level than this app talks can't be used. Newer ones can:
/// they check window.tmsApp themselves, like the server's pages.
fn supports_offline_pages(level: u32) -> bool {
  level >= BRIDGE.0
}

/// The saved server can't be reached: `{ url }` of the offline pages, if anything from that
/// server is on the device; `{ oldPages: true }` if the pages there are too old for this app;
/// null if there's nothing.
#[tauri::command]
async fn offline_open(app: AppHandle, webview: Webview, state: State<'_, AppState>, server_id: String) -> Result<Value, String> {
  require_app_page(&webview)?;
  let store = Arc::new(Store::open(&state.app_data, &server_id)?);
  let manifest = store.app_manifest().filter(|m| store.has_file(&m.index));
  let items: Vec<downloads::Download> = store.read("downloads.json").unwrap_or_default();
  // Games played on the phone also play away from home (GameHost.kt keeps their list here)
  let games = state.app_data.join("files/games/index.json").is_file() || state.app_data.join("games/index.json").is_file();
  let Some(manifest) = manifest.filter(|_| games || items.iter().any(|i| i.status == Status::Done)) else {
    return Ok(Value::Null);
  };
  if !supports_offline_pages(manifest.bridge) {
    return Ok(json!({ "oldPages": true }));
  }

  *state.server_origin.lock().unwrap() = None;
  state.downloads.activate(store.clone(), None);
  let server_name = store.server().map(|s| s.name).unwrap_or_else(|| "TMS".into());

  let mut local = state.local.lock().unwrap();
  if local.is_none() {
    *local = Some(LocalServer::start(state.downloads.clone(), format!("{LOCAL_ORIGIN}/"))?);
  }
  let local = local.as_ref().unwrap();
  *local.site.lock().unwrap() = Some(Site { store, server_name });
  grant(&app, &state, &local.origin)?;
  Ok(json!({ "url": format!("{}/?key={}", local.origin, local.key) }))
}

/// The app came back to the front, or the phone back online (the bridge script asks): progress
/// saved away from home goes to the server if it can be reached now, and newer offline pages are
/// fetched. Quiet; nothing to answer.
#[tauri::command]
async fn sync_now(webview: Webview, state: State<'_, AppState>) -> Result<(), String> {
  require_trusted(&state, &webview)?;
  let downloads = state.downloads.clone();
  let Some(store) = downloads.store() else { return Ok(()) };
  let Some(server) = downloads.server().or_else(|| store.read::<Server>("server.json")) else { return Ok(()) };
  sync::send_progress_now(downloads, store.clone(), server.clone());
  sync::update_offline_pages_now(store, server);
  Ok(())
}

// --- window.tmsApp.downloads ---

#[tauri::command]
async fn downloads_list(webview: Webview, state: State<'_, AppState>) -> Result<Vec<Value>, String> {
  require_trusted(&state, &webview)?;
  Ok(state.downloads.list())
}

/// `list`: pressed on a kept list's page (kept.rs): the item is on the device for that list.
#[tauri::command]
async fn downloads_start(
  app: AppHandle,
  webview: Webview,
  state: State<'_, AppState>,
  item_id: String,
  user_id: Option<String>,
  quality: Option<String>,
  list: Option<String>,
) -> Result<(), String> {
  require_trusted(&state, &webview)?;
  let downloads = state.downloads.clone();
  tauri::async_runtime::spawn_blocking(move || {
    downloads.start(&item_id, user_id, quality.as_deref().unwrap_or("full"), list.as_deref(), false)?;
    ask_notifications(&app);
    // The offline pages come with the first download
    if let (Some(store), Some(server)) = (downloads.store(), downloads.server()) {
      std::thread::spawn(move || {
        if let Err(e) = sync::update_offline_pages(&fetch::agent(), &store, &server) {
          log::warn!("offline pages: {e}");
        }
      });
    }
    Ok(())
  })
  .await
  .map_err(|e| e.to_string())?
}

/// Stops a download and deletes what was downloaded. A version being made
/// for it on the server is let go there too.
#[tauri::command]
async fn downloads_stop(webview: Webview, state: State<'_, AppState>, item_id: String) -> Result<(), String> {
  require_trusted(&state, &webview)?;
  state.downloads.remove(&item_id, false);
  Ok(())
}

/// `delete_from_server`: also delete the server's 720p version (the page's tick box)
#[tauri::command]
async fn downloads_remove(
  webview: Webview,
  state: State<'_, AppState>,
  item_id: String,
  delete_from_server: Option<bool>,
) -> Result<(), String> {
  require_trusted(&state, &webview)?;
  state.downloads.remove_by_hand(&item_id, delete_from_server.unwrap_or(false));
  Ok(())
}

/// A playlist downloaded to the device, Up next's podcast episodes or a podcast's new ones stay in
/// step with TMS (kept.rs, the background sync).
#[tauri::command]
async fn downloads_keep(app: AppHandle, webview: Webview, state: State<'_, AppState>, list: String, user_id: Option<String>) -> Result<(), String> {
  require_trusted(&state, &webview)?;
  let store = state.downloads.store().ok_or("No server")?;
  kept::keep(&store, &list, user_id)?;
  ask_power_saving(&app);
  Ok(())
}

#[tauri::command]
async fn downloads_unkeep(webview: Webview, state: State<'_, AppState>, list: String) -> Result<(), String> {
  require_trusted(&state, &webview)?;
  let store = state.downloads.store().ok_or("No server")?;
  kept::unkeep(&state.downloads, &store, &list)
}

/// The kept lists' names (the page's "Keep … on this phone" switches)
#[tauri::command]
async fn downloads_kept(webview: Webview, state: State<'_, AppState>) -> Result<Vec<String>, String> {
  require_trusted(&state, &webview)?;
  Ok(state.downloads.store().map(|store| kept::names(&store)).unwrap_or_default())
}

#[tauri::command]
async fn downloads_storage(app: AppHandle, webview: Webview, state: State<'_, AppState>) -> Result<Value, String> {
  require_trusted(&state, &webview)?;
  let used = state.downloads.store().map(|s| s.used_bytes()).unwrap_or(0);
  Ok(json!({ "used": used, "free": downloads::free_bytes(&app) }))
}

// --- Keeping the app alive while downloading (Android) ---

#[cfg(target_os = "android")]
struct KeepAlive(tauri::plugin::PluginHandle<tauri::Wry>);

/// Android: a foreground service with a notification keeps downloads going with the screen off.
/// `notice` is the notification's text (None turns the service off). Only changes are sent.
pub fn keep_alive(app: &AppHandle, notice: Option<String>) {
  static LAST: Mutex<Option<Option<String>>> = Mutex::new(None);
  {
    let mut last = LAST.lock().unwrap();
    if last.as_ref() == Some(&notice) {
      return;
    }
    *last = Some(notice.clone());
  }
  #[cfg(target_os = "android")]
  if let Some(handle) = app.try_state::<KeepAlive>() {
    let args = json!({ "on": notice.is_some(), "text": notice });
    if let Err(e) = handle.0.run_mobile_plugin::<Value>("setDownloading", args) {
      log::warn!("keep alive: {e}");
    }
  }
  let _ = (app, notice);
}

/// Android 13+: asks once, on the first download, to show the download notification.
fn ask_notifications(app: &AppHandle) {
  #[cfg(target_os = "android")]
  if let Some(handle) = app.try_state::<KeepAlive>() {
    if let Err(e) = handle.0.run_mobile_plugin::<Value>("askNotifications", json!({})) {
      log::warn!("ask notifications: {e}");
    }
  }
  let _ = app;
}

/// Android: asks once, when a list is first kept, to keep syncing in power saving mode
/// (BackgroundSync.kt, askPowerSaving)
fn ask_power_saving(app: &AppHandle) {
  #[cfg(target_os = "android")]
  if let Some(handle) = app.try_state::<KeepAlive>() {
    if let Err(e) = handle.0.run_mobile_plugin::<Value>("askPowerSaving", json!({})) {
      log::warn!("ask power saving: {e}");
    }
  }
  let _ = app;
}

// --- App ---

/// The desktop app's device (desktop/mod.rs): like Android's above; in TV mode as the box's.
#[cfg(desktop)]
fn desktop_device_script() -> String {
  let device = desktop::device();
  let info = json!({ "id": device.id, "name": device.name });
  let mut start = desktop::start_server().map(|s| format!("app.startServer = {};", json!(s))).unwrap_or_default();
  if let Some(s) = desktop::default_server() {
    start.push_str(&format!(" app.defaultServer = {};", json!(s)));
  }
  if device.kind == "box" {
    format!("{start} app.box = Object.assign(app.box || {{}}, {{ device: {info} }});")
  } else {
    format!("{start} app.device = {info}; app.deviceName = {name}; app.deviceKind = 'computer';", name = json!(device.name))
  }
}

#[cfg(not(desktop))]
fn desktop_device_script() -> String {
  String::new()
}

/// The desktop app's extras: its own settings and profile. In TV mode the box's games are the same
/// (tmsApp.box.games), and the box gets Bluetooth and the picture size (desktop/box_api.rs).
#[cfg(desktop)]
fn desktop_games_script() -> String {
  // Games are kept here for away from home too, like on the phone (desktop/games.rs).
  let mut script = String::new();
  script.push_str(desktop::app_settings::SCRIPT);
  script.push_str(desktop::profile::SCRIPT);
  if desktop::app_update::offered() {
    script.push_str(desktop::app_update::SCRIPT);
  }
  if desktop::tv_mode() {
    script.push_str(" app.box = Object.assign(app.box || {}, { games: app.games });");
    script.push_str(desktop::box_api::SCRIPT);
  }
  script
}

#[cfg(not(desktop))]
fn desktop_games_script() -> String {
  // The phone's extra: updating itself.
  #[cfg(target_os = "android")]
  if android_update::offered() {
    return android_update::SCRIPT.to_string();
  }
  String::new()
}

/// window.tmsApp on every page, the start page and the server's included
fn app_script(version: &str) -> String {
  format!(
    r#"(() => {{
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const app = (window.tmsApp = window.tmsApp || {{}});
  app.bridge = {bridge};
  app.version = {version};
  // This device for save states (Android: MainActivity's TmsAndroid): an ID that outlasts the
  // WebView's storage, and its name and kind for naming it
  try {{
    const device = window.TmsAndroid?.device && JSON.parse(window.TmsAndroid.device());
    if (device) {{
      app.device = {{ id: device.id, name: device.name }};
      app.deviceName = device.name;
      app.deviceKind = device.kind;
    }}
  }} catch {{}}
  // The play page's video, for picture-in-picture on the phone (VideoPip.kt): playing or not, and its
  // size. The app answers with 'tms-pip' events ({{ active }}) when the small window opens or closes.
  if (window.TmsAndroid?.videoState) {{
    app.video = {{
      state: (s) => window.TmsAndroid.videoState(!!s?.playing, Math.round(s?.width || 0), Math.round(s?.height || 0)),
    }};
  }}
  {desktop_device}
  app.chooseServer = {choose};
  // Progress saved away from home goes to TMS when the app comes back to the front or the phone back
  // online (sync.rs), at most every 20 s; and a word when the app gave up sending it for now.
  let lastSync = 0;
  const syncNow = () => {{
    if (Date.now() - lastSync < 20000) return;
    lastSync = Date.now();
    invoke('sync_now').catch(() => {{}});
  }};
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && syncNow());
  window.addEventListener('online', syncNow);
  window.addEventListener('tms-sync', (event) => {{
    if (event.detail?.type !== 'progress-unsent') return;
    const note = document.createElement('div');
    note.setAttribute('role', 'status');
    note.textContent = "Where you got to while away from home couldn't be sent to TMS yet. It's kept on this device and is sent next time.";
    note.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:9999;max-width:min(90vw,520px);padding:12px 16px;border-radius:12px;background:rgba(22,23,26,.94);color:#fff;font:15px/1.4 system-ui,sans-serif;box-shadow:0 4px 20px rgba(0,0,0,.3)';
    document.body.appendChild(note);
    setTimeout(() => note.remove(), 10000);
  }});
  app.downloads = {{
    qualities: ['full', '720p', 'sdr', '720p-sdr'],
    list: () => invoke('downloads_list'),
    start: ({{ itemId, userId, quality, list }}) =>
      invoke('downloads_start', {{ itemId, userId: userId ?? null, quality: quality ?? 'full', list: list ?? null }}),
    keep: ({{ list, userId }}) => invoke('downloads_keep', {{ list, userId: userId ?? null }}),
    unkeep: (list) => invoke('downloads_unkeep', {{ list }}),
    kept: () => invoke('downloads_kept'),
    stop: (itemId) => invoke('downloads_stop', {{ itemId }}),
    remove: (itemId, options) =>
      invoke('downloads_remove', {{ itemId, deleteFromServer: !!options?.deleteFromServer }}),
    storage: () => invoke('downloads_storage'),
    onChange(callback) {{
      const listener = () => callback();
      window.addEventListener('tms-downloads', listener);
      return () => window.removeEventListener('tms-downloads', listener);
    }},
  }};
  {games}
  {audio}
  {desktop_games}
}})();"#,
    bridge = json!({ "oldest": BRIDGE.0, "newest": BRIDGE.1 }),
    version = serde_json::to_string(version).unwrap(),
    choose = serde_json::to_string(&format!("{LOCAL_ORIGIN}/#choose")).unwrap(),
    games = games::SCRIPT,
    audio = audio::SCRIPT,
    desktop_device = desktop_device_script(),
    desktop_games = desktop_games_script(),
  )
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  // The TV box: gamescope around the app, at the TV's picture size (desktop/screen.rs).
  #[cfg(target_os = "linux")]
  if std::env::args().any(|a| a == "--tv-launch") {
    desktop::screen::launch();
  }
  // Switch games: the controller's bindings, read by SDL in a process of its own (desktop/switch.rs).
  #[cfg(target_os = "linux")]
  if std::env::args().any(|a| a == "--switch-mapping") {
    println!("{}", serde_json::Value::Object(desktop::switch::controller_mapping()));
    return;
  }
  let context = tauri::generate_context!();
  let app_script = app_script(&context.package_info().version.to_string());

  tauri::Builder::default()
    .plugin(tauri_plugin_opener::init())
    .plugin(
      tauri::plugin::Builder::<tauri::Wry>::new("tms-app")
        .js_init_script(app_script)
        // Other sites open in the system browser
        .on_navigation(|webview, url| {
          if matches!(url.scheme(), "about" | "data" | "blob") || is_trusted(&webview.state::<AppState>(), url) {
            return true;
          }
          if matches!(url.scheme(), "http" | "https" | "mailto" | "tel") {
            // Not on this thread: on Android this runs on the UI thread, which opening the
            // browser waits for
            let (app, url) = (webview.app_handle().clone(), url.to_string());
            std::thread::spawn(move || {
              let _ = app.opener().open_url(url, None::<&str>);
            });
          }
          false
        })
        .build(),
    )
    .plugin(
      tauri::plugin::Builder::<tauri::Wry>::new("keep-alive")
        .setup(|app, api| {
          #[cfg(target_os = "android")]
          app.manage(KeepAlive(api.register_android_plugin("se.tums.tms", "KeepAlivePlugin")?));
          let _ = (app, api);
          Ok(())
        })
        .build(),
    )
    .plugin(games::plugin())
    .plugin(audio::plugin())
    .invoke_handler(tauri::generate_handler![
      discovery::discover,
      server_connected,
      offline_open,
      sync_now,
      downloads_list,
      downloads_start,
      downloads_stop,
      downloads_remove,
      downloads_storage,
      downloads_keep,
      downloads_unkeep,
      downloads_kept,
      games::games_can_play,
      games::games_play,
      games::games_stop,
      games::games_menu,
      games::games_command,
      games::games_offline,
      games::games_emulator_id,
      games::games_state_save,
      games::games_state_load,
      games::games_download,
      games::games_list,
      games::games_remove,
      audio::audio,
      #[cfg(desktop)]
      desktop::box_api::box_call,
      #[cfg(desktop)]
      desktop::app_settings::app_settings,
      #[cfg(desktop)]
      desktop::app_update::app_update,
      #[cfg(target_os = "android")]
      android_update::app_update,
      #[cfg(desktop)]
      desktop::profile::profile_info
    ])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      let app_data = app.path().app_data_dir()?;
      std::fs::create_dir_all(&app_data)?;
      #[cfg(desktop)]
      {
        app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
        desktop::games::setup(app.handle())?;
        desktop::test_channel::start(app.handle());
        desktop::setup_tv(app.handle());
      }
      app.manage(AppState {
        app_data,
        downloads: {
          let downloads = Downloads::shared();
          downloads.attach(app.handle().clone());
          downloads
        },
        server_origin: Mutex::new(None),
        local: Mutex::new(None),
        granted: Mutex::new(HashSet::new()),
      });
      Ok(())
    })
    .run(context)
    .expect("error while building tauri application");
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn pages_get_the_bridge_and_version() {
    let script = app_script("1.2.3");
    let bridge = format!(r#"app.bridge = {{"newest":{},"oldest":{}}};"#, BRIDGE.1, BRIDGE.0);
    assert!(script.contains(&bridge), "{script}");
    assert!(script.contains(r#"app.version = "1.2.3";"#));
  }

  #[test]
  fn offline_pages_without_a_level_are_level_1() {
    let manifest: store::AppManifest = serde_json::from_value(json!({ "version": "a", "index": "/i", "files": [] })).unwrap();
    assert_eq!(manifest.bridge, 1);
  }

  #[test]
  fn older_offline_pages_are_refused() {
    assert!(supports_offline_pages(BRIDGE.0));
    assert!(supports_offline_pages(BRIDGE.1 + 1));
    assert!(!supports_offline_pages(BRIDGE.0 - 1));
  }
}
