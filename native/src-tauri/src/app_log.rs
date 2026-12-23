//! The app's own log, for a report about a problem ("Something's wrong?", app/ui/public/report.tsx): kept small in the
//! app's log folder, with what crashed it. tmsApp.log() gives its end, and that of the last videos played in mpv.

use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, State, Webview};

use crate::{require_trusted, AppState};

/// The page's side.
pub const SCRIPT: &str = " app.log = () => invoke('app_log');";

const MOST_BYTES: usize = 300_000;

pub fn start(app: &AppHandle) -> tauri::Result<()> {
  app.plugin(
    tauri_plugin_log::Builder::default()
      .level(log::LevelFilter::Info)
      .max_file_size(1_000_000)
      .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepOne)
      .build(),
  )?;
  let before = std::panic::take_hook();
  std::panic::set_hook(Box::new(move |info| {
    log::error!("crashed: {info}");
    log::logger().flush();
    before(info);
  }));
  log::info!("TMS app {} started", app.package_info().version);
  Ok(())
}

fn tail(file: &Path) -> String {
  let bytes = std::fs::read(file).unwrap_or_default();
  String::from_utf8_lossy(&bytes[bytes.len().saturating_sub(MOST_BYTES)..]).into_owned()
}

/// The newest files in a folder, oldest first.
fn newest(folder: &Path, count: usize) -> Vec<PathBuf> {
  let mut files: Vec<_> = std::fs::read_dir(folder)
    .into_iter()
    .flatten()
    .flatten()
    .filter_map(|e| e.metadata().ok().filter(|m| m.is_file()).and_then(|m| m.modified().ok()).map(|t| (t, e.path())))
    .collect();
  files.sort();
  files.split_off(files.len().saturating_sub(count)).into_iter().map(|(_, path)| path).collect()
}

fn collect(logs: Option<PathBuf>, data: Option<PathBuf>) -> String {
  let mut files = logs.map(|folder| newest(&folder, 2)).unwrap_or_default();
  if let Some(data) = data {
    files.extend(newest(&data.join("player/logs"), 2));
  }
  files.iter().map(|file| format!("===== {} =====\n{}\n", file.file_name().unwrap_or_default().to_string_lossy(), tail(file))).collect()
}

#[tauri::command]
pub async fn app_log(app: AppHandle, webview: Webview, state: State<'_, AppState>) -> Result<String, String> {
  require_trusted(&state, &webview)?;
  Ok(collect(app.path().app_log_dir().ok(), app.path().app_data_dir().ok()))
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn gives_the_end_of_the_newest_logs() {
    let dir = std::env::temp_dir().join(format!("tms-app-log-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("tms.log"), format!("start{}end", "x".repeat(MOST_BYTES))).unwrap();
    let text = collect(Some(dir.clone()), Some(dir.join("none")));
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(text.starts_with("===== tms.log =====") && text.contains("end") && !text.contains("start"));
  }
}
