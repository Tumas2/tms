//! A channel for hidden tests on the box (only with TMS_TEST_DIR set; nothing otherwise): JavaScript
//! put in <dir>/cmd.js runs in the page, and its answer lands in <dir>/out.txt. Like the old box's
//! kiosk-test patch.

use std::time::Duration;

use tauri::{AppHandle, Manager};

const PORT: u16 = 47199;

pub fn start(app: &AppHandle) {
  let Some(dir) = std::env::var_os("TMS_TEST_DIR").map(std::path::PathBuf::from) else { return };
  let _ = std::fs::create_dir_all(&dir);
  let out = dir.join("out.txt");
  std::thread::spawn(move || {
    let Ok(server) = tiny_http::Server::http(("127.0.0.1", PORT)) else { return };
    for mut request in server.incoming_requests() {
      let mut body = String::new();
      let _ = request.as_reader().read_to_string(&mut body);
      let tmp = out.with_extension("tmp");
      let _ = std::fs::write(&tmp, body);
      let _ = std::fs::rename(&tmp, &out);
      let _ = request.respond(tiny_http::Response::empty(204).with_header(tiny_http::Header::from_bytes("Access-Control-Allow-Origin", "*").unwrap()));
    }
  });
  let app = app.clone();
  std::thread::spawn(move || loop {
    std::thread::sleep(Duration::from_millis(200));
    let cmd = dir.join("cmd.js");
    let Ok(code) = std::fs::read_to_string(&cmd) else { continue };
    let _ = std::fs::remove_file(&cmd);
    let script = format!(
      "(async () => {{ let r; try {{ r = await (async () => {{ return ({code}) }})() }} catch (e) {{ r = 'ERROR ' + e }} \
       fetch('http://127.0.0.1:{PORT}/out', {{ method: 'POST', mode: 'no-cors', body: String(r) }}) }})()"
    );
    for webview in app.webview_windows().values() {
      let _ = webview.eval(&script);
    }
  });
}
