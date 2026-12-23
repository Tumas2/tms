fn main() {
  // App commands get permissions (allow-<command>), so a runtime capability can let the
  // connected server's pages call only the download commands.
  tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
    "discover",
    "server_connected",
    "offline_open",
    "sync_now",
    "downloads_list",
    "downloads_start",
    "downloads_stop",
    "downloads_remove",
    "downloads_storage",
    "downloads_keep",
    "downloads_unkeep",
    "downloads_kept",
    "games_can_play",
    "games_play",
    "games_stop",
    "games_menu",
    "games_command",
    "games_offline",
    "games_emulator_id",
    "games_state_save",
    "games_state_load",
    "games_download",
    "games_list",
    "games_remove",
    "audio",
    "box_call",
    "app_settings",
    "app_update",
    "profile_info",
    "app_log",
  ])))
  .expect("failed to run tauri-build");
}
