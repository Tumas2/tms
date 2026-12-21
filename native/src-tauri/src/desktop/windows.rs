//! Which window is in front on the TV box: gamescope shows the
//! window mapped last, so mapping a window again (unmap, map) puts it on top. Puts RetroArch's window
//! back on top after TMS's game menu. Talks to the X server (gamescope's Xwayland, or a desktop's).

use x11rb::connection::Connection;
use x11rb::protocol::xproto::{AtomEnum, ConnectionExt, MapState};

/// Maps the biggest viewable window of process `pid` again, so it's on top. True when found.
pub fn bring_to_front(pid: u32) -> bool {
  let Ok((conn, screen)) = x11rb::connect(None) else { return false };
  let root = conn.setup().roots[screen].root;
  let Ok(Ok(pid_atom)) = conn.intern_atom(true, b"_NET_WM_PID").map(|c| c.reply()) else { return false };
  let Ok(Ok(tree)) = conn.query_tree(root).map(|c| c.reply()) else { return false };
  let mut best = None;
  let mut best_area = 0u32;
  for window in tree.children {
    let Ok(Ok(attrs)) = conn.get_window_attributes(window).map(|c| c.reply()) else { continue };
    if attrs.map_state != MapState::VIEWABLE {
      continue;
    }
    let owner = conn
      .get_property(false, window, pid_atom.atom, AtomEnum::CARDINAL, 0, 1)
      .ok()
      .and_then(|c| c.reply().ok())
      .and_then(|p| p.value32().and_then(|mut v| v.next()));
    if owner != Some(pid) {
      continue;
    }
    let Ok(Ok(geometry)) = conn.get_geometry(window).map(|c| c.reply()) else { continue };
    let area = geometry.width as u32 * geometry.height as u32;
    if area > best_area {
      best = Some(window);
      best_area = area;
    }
  }
  let Some(window) = best else { return false };
  let _ = conn.unmap_window(window);
  let _ = conn.flush();
  std::thread::sleep(std::time::Duration::from_millis(50));
  // Waits until it's shown (the map was lost when the connection closed straight after a flush),
  // mapping it again if gamescope hasn't yet.
  for _ in 0..10 {
    let _ = conn.map_window(window);
    let _ = conn.flush();
    std::thread::sleep(std::time::Duration::from_millis(50));
    if matches!(conn.get_window_attributes(window).map(|c| c.reply()), Ok(Ok(a)) if a.map_state == MapState::VIEWABLE) {
      return true;
    }
  }
  false
}
