//! HTTP downloads that survive a dropped connection: files are fetched in ranges into
//! <file>.part, so a retry carries on where it stopped.

use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::path::Path;
use std::time::Duration;

use serde_json::Value;

use crate::store::sidecar;

/// Bytes per ranged request. Each request has its own time limit, so a connection that goes
/// quiet (Wi-Fi lost) fails within a few minutes instead of hanging.
const CHUNK: u64 = 8 * 1024 * 1024;
const CHUNK_TIME_LIMIT: Duration = Duration::from_secs(180);

pub struct Cancelled;

pub enum FetchError {
  Cancelled,
  /// Worth trying again (network, server busy)
  Retry(String),
  /// Won't get better by retrying (404 etc.)
  Fatal(String),
}

impl From<Cancelled> for FetchError {
  fn from(_: Cancelled) -> Self {
    FetchError::Cancelled
  }
}

impl FetchError {
  pub fn message(&self) -> String {
    match self {
      FetchError::Cancelled => "Cancelled".into(),
      FetchError::Retry(m) | FetchError::Fatal(m) => m.clone(),
    }
  }
}

pub fn agent() -> ureq::Agent {
  ureq::Agent::config_builder()
    .http_status_as_error(false)
    .timeout_connect(Some(Duration::from_secs(10)))
    .timeout_recv_response(Some(Duration::from_secs(30)))
    .build()
    .into()
}

/// GET → (status, JSON body)
pub fn get_json(agent: &ureq::Agent, url: &str) -> Result<(u16, Value), String> {
  let mut res = agent
    .get(url)
    .config()
    .timeout_global(Some(Duration::from_secs(30)))
    .build()
    .call()
    .map_err(|e| e.to_string())?;
  let status = res.status().as_u16();
  let body = res.body_mut().read_to_string().map_err(|e| e.to_string())?;
  Ok((status, serde_json::from_str(&body).unwrap_or(Value::Null)))
}

/// POST JSON as text/plain (the server's endpoints read it that way) → JSON answer
pub fn post_json(agent: &ureq::Agent, url: &str, body: &Value) -> Result<Value, String> {
  let mut res = agent
    .post(url)
    .config()
    .timeout_global(Some(Duration::from_secs(30)))
    .build()
    .header("Content-Type", "text/plain;charset=UTF-8")
    .send(body.to_string())
    .map_err(|e| e.to_string())?;
  if !res.status().is_success() {
    return Err(format!("HTTP {}", res.status()));
  }
  let text = res.body_mut().read_to_string().map_err(|e| e.to_string())?;
  serde_json::from_str(&text).map_err(|e| e.to_string())
}

/// POST with no body → (status, JSON body)
pub fn post_empty(agent: &ureq::Agent, url: &str) -> Result<(u16, Value), String> {
  let mut res = agent
    .post(url)
    .config()
    .timeout_global(Some(Duration::from_secs(30)))
    .build()
    .header("Content-Type", "text/plain;charset=UTF-8")
    .send("")
    .map_err(|e| e.to_string())?;
  let status = res.status().as_u16();
  let body = res.body_mut().read_to_string().map_err(|e| e.to_string())?;
  Ok((status, serde_json::from_str(&body).unwrap_or(Value::Null)))
}

/// Downloads `url` to `dest`, resuming from `dest.part`. `progress` gets the bytes saved so far
/// and is asked whether to stop.
pub fn download(
  agent: &ureq::Agent,
  url: &str,
  dest: &Path,
  progress: &mut dyn FnMut(u64) -> Result<(), Cancelled>,
) -> Result<(), FetchError> {
  if let Some(dir) = dest.parent() {
    fs::create_dir_all(dir).map_err(|e| FetchError::Fatal(e.to_string()))?;
  }
  let part = sidecar(dest, "part");
  let mut have = fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
  let mut content_type: Option<String> = None;

  loop {
    progress(have)?;
    let mut res = agent
      .get(url)
      .header("Range", format!("bytes={have}-{}", have + CHUNK - 1))
      .config()
      .timeout_global(Some(CHUNK_TIME_LIMIT))
      .build()
      .call()
      .map_err(|e| FetchError::Retry(e.to_string()))?;
    if content_type.is_none() {
      content_type = header(&res, "content-type");
    }

    match res.status().as_u16() {
      206 => {
        let total = header(&res, "content-range")
          .and_then(|r| r.rsplit('/').next().and_then(|t| t.parse::<u64>().ok()));
        let mut file = OpenOptions::new()
          .create(true)
          .append(true)
          .open(&part)
          .map_err(|e| FetchError::Fatal(e.to_string()))?;
        let got = copy(&mut res.body_mut().as_reader(), &mut file, have, progress)?;
        have += got;
        match total {
          Some(total) if have < total => continue,
          _ if got >= CHUNK => continue,
          _ => break,
        }
      }
      // The host ignores ranges: fetch it whole, without the per-chunk time limit
      200 => {
        drop(res);
        let mut res = agent.get(url).call().map_err(|e| FetchError::Retry(e.to_string()))?;
        if res.status().as_u16() != 200 {
          return Err(status_error(res.status().as_u16()));
        }
        let mut file = File::create(&part).map_err(|e| FetchError::Fatal(e.to_string()))?;
        copy(&mut res.body_mut().as_reader(), &mut file, 0, progress)?;
        break;
      }
      // Asked past the end: the part file is already complete
      416 if have > 0 => break,
      status => return Err(status_error(status)),
    }
  }

  fs::rename(&part, dest).map_err(|e| FetchError::Fatal(e.to_string()))?;
  let _ = fs::write(
    sidecar(dest, "type"),
    content_type.unwrap_or_else(|| "application/octet-stream".into()),
  );
  Ok(())
}

fn copy(
  from: &mut dyn Read,
  to: &mut File,
  start: u64,
  progress: &mut dyn FnMut(u64) -> Result<(), Cancelled>,
) -> Result<u64, FetchError> {
  let mut buf = vec![0u8; 256 * 1024];
  let mut total = 0u64;
  loop {
    let n = match from.read(&mut buf) {
      Ok(0) => break,
      Ok(n) => n,
      Err(e) => {
        let _ = to.flush();
        return Err(FetchError::Retry(e.to_string()));
      }
    };
    to.write_all(&buf[..n]).map_err(|e| FetchError::Fatal(e.to_string()))?;
    total += n as u64;
    progress(start + total)?;
  }
  to.flush().map_err(|e| FetchError::Fatal(e.to_string()))?;
  Ok(total)
}

fn header(res: &ureq::http::Response<ureq::Body>, name: &str) -> Option<String> {
  res.headers().get(name).and_then(|v| v.to_str().ok()).map(String::from)
}

fn status_error(status: u16) -> FetchError {
  if status >= 500 || status == 429 || status == 408 {
    FetchError::Retry(format!("HTTP {status}"))
  } else {
    FetchError::Fatal(format!("HTTP {status}"))
  }
}
