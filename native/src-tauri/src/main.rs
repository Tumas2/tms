// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
  // Linux: WebKit's DMA-BUF renderer fails on some graphics stacks (the Steam Frame, SteamOS on ARM: "Error 71
  // (Protocol error) dispatching to Wayland display", a black window that closes). Off unless set otherwise.
  #[cfg(target_os = "linux")]
  if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
    // Safe here: nothing else runs yet.
    unsafe { std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1") };
  }
  tms_lib::run();
}
