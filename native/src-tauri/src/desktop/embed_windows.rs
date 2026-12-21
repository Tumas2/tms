//! Windows: RetroArch's window inside TMS's. Once
//! RetroArch has its window, it becomes a child of TMS's, without its frame, covering TMS's page;
//! it's hidden while TMS's menu shows (like Android hides the game's view) and shown and focused
//! again on Resume. `TMS_GAME_WINDOW=separate` keeps RetroArch in a window of its own.

use std::ffi::c_void;
use std::sync::{Mutex, Once};

use tauri::AppHandle;
use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::SetFocus;
use windows_sys::Win32::UI::WindowsAndMessaging::{
  EnumWindows, GetClientRect, GetWindowLongPtrW, GetWindowRect, GetWindowThreadProcessId, IsWindowVisible,
  SetParent, SetWindowLongPtrW, SetWindowPos, ShowWindow, GWL_EXSTYLE, GWL_STYLE, SWP_FRAMECHANGED, SWP_NOACTIVATE,
  SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_HIDE, SW_SHOW, WS_CAPTION, WS_CHILD, WS_EX_APPWINDOW, WS_MAXIMIZEBOX, WS_MINIMIZEBOX, WS_POPUP,
  WS_SYSMENU, WS_THICKFRAME,
};

// The game inside TMS's window now (RetroArch's, TMS's), for resizing with the window
static CURRENT: Mutex<Option<(isize, isize)>> = Mutex::new(None);
static FOLLOW_RESIZE: Once = Once::new();

/// Games inside TMS's window, unless the app's setting (Games: in a window of their own) or
/// TMS_GAME_WINDOW=separate says otherwise
pub fn enabled() -> bool {
  match std::env::var("TMS_GAME_WINDOW") {
    Ok(v) => v != "separate",
    Err(_) => super::app_settings::get("gameWindow").as_deref() != Some("separate"),
  }
}

fn hwnd(raw: isize) -> HWND {
  raw as *mut c_void
}

/// TMS's own window
pub fn tms_window(app: &AppHandle) -> Option<isize> {
  use tauri::Manager;
  let window = app.webview_windows().into_values().next()?;
  Some(window.hwnd().ok()?.0 as isize)
}

/// RetroArch's window, once it has a visible one
pub fn find(pid: u32) -> Option<isize> {
  struct Found {
    pid: u32,
    window: HWND,
  }

  unsafe extern "system" fn each(window: HWND, data: LPARAM) -> BOOL {
    unsafe {
      let found = &mut *(data as *mut Found);
      let mut owner = 0u32;
      GetWindowThreadProcessId(window, &mut owner);
      if owner == found.pid && IsWindowVisible(window) != 0 {
        found.window = window;
        return 0;
      }
      1
    }
  }

  let mut found = Found { pid, window: std::ptr::null_mut() };
  unsafe { EnumWindows(Some(each), &mut found as *mut Found as LPARAM) };
  (!found.window.is_null()).then_some(found.window as isize)
}

/// RetroArch's window into TMS's: a child without its frame, over the page, resized with it
pub fn adopt(app: &AppHandle, child: isize, parent: isize) {
  *CURRENT.lock().unwrap() = Some((child, parent));
  // As TMS's window changes size, not only at the next check (dragging it lagged behind)
  FOLLOW_RESIZE.call_once(|| {
    use tauri::Manager;
    for window in app.webview_windows().values() {
      window.on_window_event(|event| {
        if let tauri::WindowEvent::Resized(_) = event {
          if let Some((child, parent)) = *CURRENT.lock().unwrap() {
            fit(child, parent, false);
          }
        }
      });
    }
  });
  unsafe {
    let style = GetWindowLongPtrW(hwnd(child), GWL_STYLE) as u32;
    let style = (style & !(WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX)) | WS_CHILD;
    SetWindowLongPtrW(hwnd(child), GWL_STYLE, style as isize);
    let ex = GetWindowLongPtrW(hwnd(child), GWL_EXSTYLE) as u32;
    SetWindowLongPtrW(hwnd(child), GWL_EXSTYLE, (ex & !WS_EX_APPWINDOW) as isize);
    SetParent(hwnd(child), hwnd(parent));
  }
  fit(child, parent, true);
}

/// The game ended: its window went with RetroArch
pub fn forget() {
  *CURRENT.lock().unwrap() = None;
}

/// Keeps RetroArch covering TMS's window (when TMS's window changes size, every 250 ms, and when
/// shown)
pub fn fit(child: isize, parent: isize, always: bool) {
  unsafe {
    let mut area: RECT = std::mem::zeroed();
    GetClientRect(hwnd(parent), &mut area);
    let mut now: RECT = std::mem::zeroed();
    GetWindowRect(hwnd(child), &mut now);
    let (w, h) = (area.right - area.left, area.bottom - area.top);
    if !always && now.right - now.left == w && now.bottom - now.top == h {
      return;
    }
    // On top of the page (HWND_TOP), filling the window
    SetWindowPos(hwnd(child), std::ptr::null_mut(), 0, 0, w, h, SWP_FRAMECHANGED | SWP_NOACTIVATE);
  }
}

/// The game shown and given the keyboard (Resume), or hidden behind TMS's menu
pub fn show(app: &AppHandle, child: isize, parent: isize, visible: bool) {
  unsafe {
    ShowWindow(hwnd(child), if visible { SW_SHOW } else { SW_HIDE });
  }
  if !visible {
    // The keyboard (and with it the controller, for the page) to the page. TMS's window is already
    // the one in front, so focusing the window does nothing; the hidden game kept the keyboard
    // (seen in a focus log).
    use tauri::Manager;
    for window in app.webview_windows().values() {
      let webview: &tauri::Webview = window.as_ref();
      let _ = webview.set_focus();
    }
  }
  if visible {
    fit(child, parent, true);
    unsafe {
      SetWindowPos(hwnd(child), std::ptr::null_mut(), 0, 0, 0, 0, SWP_SHOWWINDOW | SWP_NOSIZE | SWP_NOMOVE);
    }
    // The keyboard goes to the window's thread: TMS's main thread, which RetroArch's now shares
    let _ = app.run_on_main_thread(move || unsafe {
      SetFocus(hwnd(child));
    });
  }
}
