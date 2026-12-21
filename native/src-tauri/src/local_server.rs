//! Serves the offline pages and the downloaded files on 127.0.0.1, at the server's own paths,
//! with real Range support (the media elements send their own Range headers).
//!
//! Only the app's webview gets in: it opens /?key=<random per launch>, which sets an HttpOnly
//! cookie; requests without it are refused. Other apps on the phone can't read the downloads.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::sync::{Arc, Mutex};

use serde_json::Value;
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

use crate::downloads::{Downloads, Status};
use crate::store::Store;

/// Preferred port. Another one is used if it's taken.
const PORT: u16 = 47100;
pub(crate) const COOKIE: &str = "tms_key";

pub struct Site {
  pub store: Arc<Store>,
  pub server_name: String,
}

pub struct LocalServer {
  pub origin: String,
  pub key: String,
  pub site: Arc<Mutex<Option<Site>>>,
}

impl LocalServer {
  pub fn start(downloads: Arc<Downloads>, start_page: String) -> Result<LocalServer, String> {
    let server = Server::http(("127.0.0.1", PORT))
      .or_else(|_| Server::http(("127.0.0.1", 0)))
      .map_err(|e| e.to_string())?;
    let port = server.server_addr().to_ip().map(|a| a.port()).ok_or("no port")?;
    let key = random_key();
    let site: Arc<Mutex<Option<Site>>> = Arc::new(Mutex::new(None));

    let (thread_key, thread_site) = (key.clone(), site.clone());
    std::thread::spawn(move || {
      for request in server.incoming_requests() {
        let (key, site, downloads, start_page) =
          (thread_key.clone(), thread_site.clone(), downloads.clone(), start_page.clone());
        std::thread::spawn(move || handle(request, &key, &site, &downloads, &start_page));
      }
    });

    Ok(LocalServer { origin: format!("http://127.0.0.1:{port}"), key, site })
  }
}

fn handle(mut request: Request, key: &str, site: &Mutex<Option<Site>>, downloads: &Downloads, start_page: &str) {
  let url = request.url().to_string();
  let (path, query) = url.split_once('?').unwrap_or((&url, ""));

  // The webview's first visit: swap the key in the address for a cookie. Not a 302: the visit
  // comes from the start page (another site), and a SameSite=Strict cookie isn't sent on a
  // redirect that started there. A page here that moves on by itself counts as same-site.
  if query.split('&').any(|kv| kv == format!("key={key}")) {
    let cookie = format!("{COOKIE}={key}; HttpOnly; SameSite=Strict; Path=/");
    let target = serde_json::to_string(path).unwrap().replace("</", "<\\/");
    let _ = request.respond(
      Response::from_string(format!("<!doctype html><script>location.replace({target})</script>"))
        .with_header(header("Content-Type", "text/html; charset=utf-8"))
        .with_header(header("Set-Cookie", &cookie))
        .with_header(header("Cache-Control", "no-store")),
    );
    return;
  }
  let has_cookie = request
    .headers()
    .iter()
    .filter(|h| h.field.equiv("Cookie"))
    .flat_map(|h| h.value.as_str().split(';').map(str::trim).map(String::from).collect::<Vec<_>>())
    .any(|c| c == format!("{COOKIE}={key}"));
  if !has_cookie {
    let _ = request.respond(Response::from_string("Forbidden").with_status_code(403));
    return;
  }

  let Some((store, server_name)) = site.lock().unwrap().as_ref().map(|s| (s.store.clone(), s.server_name.clone()))
  else {
    let _ = request.respond(Response::from_string("Nothing to show").with_status_code(503));
    return;
  };

  match (request.method(), path) {
    (Method::Get, "/__app/packs") => {
      let packs: Vec<Value> = downloads
        .items()
        .iter()
        .filter(|i| i.status == Status::Done)
        .filter_map(|i| store.pack(&i.item_id))
        .collect();
      respond_json(request, &Value::Array(packs));
    }
    (Method::Get, "/__app/progress") => {
      let rows: Value = store.read("progress.json").unwrap_or(Value::Array(Vec::new()));
      respond_json(request, &rows);
    }
    (Method::Post, "/__app/progress") => {
      let mut body = String::new();
      let ok = request.as_reader().take(64 * 1024).read_to_string(&mut body).is_ok();
      match serde_json::from_str::<Value>(&body) {
        Ok(row) if ok && save_progress(&store, &row) => {
          let _ = request.respond(Response::empty(204));
        }
        _ => {
          let _ = request.respond(Response::from_string("Bad progress row").with_status_code(400));
        }
      }
    }
    (Method::Get | Method::Head, _) => {
      if let Some((file, kind)) = store.file(path) {
        serve_file(request, &file, &kind);
      } else {
        serve_index(request, &store, &server_name, start_page);
      }
    }
    _ => {
      let _ = request.respond(Response::empty(405));
    }
  }
}

/// Keeps a progress row saved away from home (newest per user and item wins), and puts it into
/// the item's pack so the offline pages see it after a restart.
fn save_progress(store: &Store, row: &Value) -> bool {
  let (Some(user), Some(item)) = (row["user_id"].as_str(), row["item_id"].as_str()) else { return false };
  let mut rows: Vec<Value> = store.read("progress.json").unwrap_or_default();
  let newer = |a: &Value, b: &Value| a["updated_at"].as_f64() >= b["updated_at"].as_f64();
  if let Some(old) = rows.iter_mut().find(|r| r["user_id"].as_str() == Some(user) && r["item_id"].as_str() == Some(item)) {
    if newer(row, old) {
      *old = row.clone();
    }
  } else {
    rows.push(row.clone());
  }
  crate::sync::apply_progress(store, row);
  store.write("progress.json", &rows).is_ok()
}

fn serve_index(request: Request, store: &Store, server_name: &str, start_page: &str) {
  let index = store.app_manifest().and_then(|m| store.file(&m.index));
  let Some(Ok(html)) = index.map(|(file, _)| std::fs::read_to_string(file)) else {
    let _ = request.respond(Response::from_string("The offline pages aren't downloaded").with_status_code(503));
    return;
  };
  // window.tmsApp.offline for the offline pages (see app/offline/host.ts)
  let json = |s: &str| serde_json::to_string(s).unwrap().replace("</", "<\\/");
  let script = format!(
    "<script>(() => {{\
      const app = window.tmsApp = window.tmsApp || {{}};\
      /* The offline pages answer same-origin fetches themselves; keep the real fetch */\
      const get = window.fetch.bind(window);\
      app.offline = {{\
        serverName: {name},\
        startPage: {start},\
        packs: () => get('/__app/packs').then((r) => r.json()),\
        progress: () => get('/__app/progress').then((r) => r.json()),\
        saveProgress: (row) => get('/__app/progress', {{ method: 'POST', body: JSON.stringify(row) }}).then(() => {{}}),\
      }};\
    }})();</script>",
    name = json(server_name),
    start = json(start_page),
  );
  let html = match html.find("<head>") {
    Some(at) => format!("{}{}{}", &html[..at + 6], script, &html[at + 6..]),
    None => format!("{script}{html}"),
  };
  let _ = request.respond(
    Response::from_string(html)
      .with_header(header("Content-Type", "text/html; charset=utf-8"))
      .with_header(header("Cache-Control", "no-store")),
  );
}

fn serve_file(request: Request, path: &std::path::Path, kind: &str) {
  let Ok(mut file) = File::open(path) else {
    let _ = request.respond(Response::empty(404));
    return;
  };
  let len = file.metadata().map(|m| m.len()).unwrap_or(0);
  let range = request
    .headers()
    .iter()
    .find(|h| h.field.equiv("Range"))
    .and_then(|h| parse_range(h.value.as_str(), len));
  let mut headers = vec![header("Content-Type", kind), header("Accept-Ranges", "bytes")];

  let (status, start, count) = match range {
    Some(Ok((start, end))) => {
      headers.push(header("Content-Range", &format!("bytes {start}-{end}/{len}")));
      (206, start, end - start + 1)
    }
    Some(Err(())) => {
      let _ = request.respond(Response::empty(416).with_header(header("Content-Range", &format!("bytes */{len}"))));
      return;
    }
    None => (200, 0, len),
  };
  if file.seek(SeekFrom::Start(start)).is_err() {
    let _ = request.respond(Response::empty(500));
    return;
  }
  let _ = request.respond(Response::new(StatusCode(status), headers, file.take(count), Some(count as usize), None));
}

/// "bytes=a-b", "bytes=a-" or "bytes=-n" → Ok((start, end)), Err if outside the file
fn parse_range(value: &str, len: u64) -> Option<Result<(u64, u64), ()>> {
  let spec = value.strip_prefix("bytes=")?.split(',').next()?.trim();
  let (a, b) = spec.split_once('-')?;
  let (start, end) = if a.is_empty() {
    let n: u64 = b.parse().ok()?;
    (len.saturating_sub(n), len.saturating_sub(1))
  } else {
    let start: u64 = a.parse().ok()?;
    let end = if b.is_empty() { len.saturating_sub(1) } else { b.parse::<u64>().ok()?.min(len.saturating_sub(1)) };
    (start, end)
  };
  Some(if len == 0 || start > end || start >= len { Err(()) } else { Ok((start, end)) })
}

fn respond_json(request: Request, value: &Value) {
  let _ = request.respond(
    Response::from_string(value.to_string())
      .with_header(header("Content-Type", "application/json"))
      .with_header(header("Cache-Control", "no-store")),
  );
}

fn header(name: &str, value: &str) -> Header {
  Header::from_bytes(name.as_bytes(), value.as_bytes()).unwrap()
}

fn random_key() -> String {
  let mut bytes = [0u8; 24];
  getrandom::fill(&mut bytes).expect("random key");
  bytes.iter().map(|b| format!("{b:02x}")).collect()
}
