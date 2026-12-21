//! Lists kept on the device: a playlist
//! downloaded to the phone stays in step with TMS, and so do the podcast episodes in Up next
//! ('upnext') and a podcast's new episodes ('podcast:<id>'). The page tells the app which lists to
//! keep (tmsApp.downloads.keep, unkeep and kept); the background sync (background.rs) asks TMS for
//! each list's items now, downloads those added and removes those taken out.
//!
//! Each download records the kept lists it's on the device for (Download.lists) and whether it was
//! downloaded on its own (Download.own). An item that drops off its last kept list (taken out, an
//! episode listened to, the list gone or no longer kept) stays a day (Download.dropped_at), then goes,
//! unless it came back into a list or was downloaded on its own.

use std::collections::HashSet;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::downloads::{now_ms, Download, Downloads, Status};
use crate::fetch;
use crate::store::{Server, Store};

const KEPT: &str = "kept-lists.json";

/// Below this, nothing new is downloaded for kept lists (about a thousand songs' worth left).
pub const LOW_SPACE: u64 = 1 << 30;

/// How long an item that dropped off its kept lists stays (a listened episode leaves the phone a day
/// after it's finished)
const GRACE_MS: u64 = 24 * 60 * 60 * 1000;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Kept {
  /// 'playlist:<id>', 'podcast:<id>' or 'upnext'
  pub list: String,
  pub user_id: Option<String>,
}

pub fn kept(store: &Store) -> Vec<Kept> {
  store.read(KEPT).unwrap_or_default()
}

fn valid(list: &str) -> bool {
  list == "upnext"
    || ["playlist:", "podcast:"]
      .iter()
      .any(|kind| list.strip_prefix(kind).is_some_and(crate::store::safe_segment))
}

/// Keeps a list (again: the page asks each time a playlist page opens). Its items already on the
/// device count as its from the next sync (sync_list).
pub fn keep(store: &Store, list: &str, user_id: Option<String>) -> Result<(), String> {
  if !valid(list) {
    return Err(format!("Can't keep {list}"));
  }
  let mut all = kept(store);
  match all.iter_mut().find(|k| k.list == list) {
    Some(k) if k.user_id == user_id => return Ok(()),
    Some(k) => k.user_id = user_id,
    None => all.push(Kept { list: list.to_string(), user_id }),
  }
  store.write(KEPT, &all)?;
  crate::sync::sync_log(store, &format!("keeping {list}"));
  Ok(())
}

/// Forgets a list (a playlist deleted from the phone, whose songs the page removes itself; a switch
/// turned off). Its items stay a day, like anything dropping off a list.
pub fn unkeep(downloads: &Downloads, store: &Store, list: &str) -> Result<(), String> {
  let mut all = kept(store);
  all.retain(|k| k.list != list);
  store.write(KEPT, &all)?;
  apply(downloads, plan(&downloads.items(), list, None, now_ms()));
  crate::sync::sync_log(store, &format!("no longer keeping {list}"));
  Ok(())
}

/// The kept lists' names (tmsApp.downloads.kept, for the page's switches)
pub fn names(store: &Store) -> Vec<String> {
  kept(store).into_iter().map(|k| k.list).collect()
}

/// What a run did, for the log
#[derive(Default)]
pub struct Changes {
  pub lists: usize,
  pub added: usize,
  /// Dropped off their last list (removed a day later)
  pub dropped: usize,
  pub removed: usize,
  pub forgotten: usize,
  pub failed: usize,
  /// Playlists downloaded before kept lists, kept from now on (adopt)
  pub adopted: usize,
}

static SYNCING: Mutex<()> = Mutex::new(());

/// Marks that the downloads from before kept lists were looked at (adopt)
const ADOPTED: &str = "kept-adopted.json";

/// Playlists downloaded before the app kept lists (older app versions) were kept only once their page
/// was opened at home, so songs added to them never came. Once per server: each playlist the old downloads' packs name is kept when
/// most of its songs (MOSTLY_HERE) are on the device now. Not when TMS can't be asked: next time.
fn adopt(agent: &ureq::Agent, downloads: &Downloads, store: &Store, server: &Server) -> usize {
  if store.read::<Value>(ADOPTED).is_some() {
    return 0;
  }
  let items = downloads.items();
  let on_device: HashSet<&str> = items.iter().filter(|i| i.status != Status::Failed).map(|i| i.item_id.as_str()).collect();
  let already: HashSet<String> = names(store).into_iter().collect();
  let mut candidates: Vec<(String, Option<String>)> = Vec::new();
  for item in items.iter().filter(|i| i.own.is_none() && i.lists.is_empty()) {
    let Some(pack) = store.pack(&item.item_id) else { continue };
    for id in playlists_in(&pack) {
      let list = format!("playlist:{id}");
      if !already.contains(&list) && !candidates.iter().any(|(l, _)| *l == list) {
        candidates.push((list, item.user_id.clone()));
      }
    }
  }
  let mut adopted = 0;
  for (list, user_id) in candidates {
    let mut url = format!("{}/api/offline/list?list={}", server.url, encode(&list));
    if let Some(user) = &user_id {
      url += &format!("&user={}", encode(user));
    }
    match fetch::get_json(agent, &url) {
      Ok((200, answer)) => {
        let ids = if answer["itemIds"].is_array() { &answer["itemIds"] } else { &answer["songIds"] };
        let ids: Vec<&str> = ids.as_array().map(|ids| ids.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
        if mostly_here(&ids, &on_device) && keep(store, &list, user_id).is_ok() {
          adopted += 1;
        }
      }
      Ok((404, _)) => {}
      _ => return adopted,
    }
  }
  let _ = store.write(ADOPTED, &serde_json::json!({ "at": now_ms() }));
  adopted
}

/// The playlists a song's pack names (rows.playlist: the ones it's in that the account can see)
fn playlists_in(pack: &Value) -> Vec<String> {
  pack["rows"]["playlist"]
    .as_array()
    .map(|rows| rows.iter().filter_map(|row| row["id"].as_str()).map(String::from).collect())
    .unwrap_or_default()
}

/// A playlist counts as downloaded when this share of its songs is on the device (songs added since
/// and the odd failed one make up the rest)
const MOSTLY_HERE: f64 = 0.8;

fn mostly_here(ids: &[&str], on_device: &HashSet<&str>) -> bool {
  let here = ids.iter().filter(|id| on_device.contains(*id)).count();
  here > 0 && here as f64 >= ids.len() as f64 * MOSTLY_HERE
}

/// Every kept list in step with TMS, then what dropped off a day ago removed. `free`: free space now
/// (nothing new below LOW_SPACE). Called by the background sync and when the app connects at home
/// (Android holds the background job back in power saving mode); one at a time.
pub fn sync_lists(agent: &ureq::Agent, downloads: &Downloads, store: &Store, server: &Server, free: &dyn Fn() -> u64) -> Changes {
  let mut changes = Changes::default();
  let Ok(_one) = SYNCING.try_lock() else { return changes };
  changes.adopted = adopt(agent, downloads, store, server);
  for kept in kept(store) {
    changes.lists += 1;
    let mut url = format!("{}/api/offline/list?list={}", server.url, encode(&kept.list));
    if let Some(user) = &kept.user_id {
      url += &format!("&user={}", encode(user));
    }
    match fetch::get_json(agent, &url) {
      Ok((200, answer)) => {
        // itemIds; songIds from the first TMS that had kept lists (playlists only)
        let ids = if answer["itemIds"].is_array() { &answer["itemIds"] } else { &answer["songIds"] };
        let ids: Vec<String> = ids.as_array().map(|ids| ids.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default();
        sync_list(downloads, store, &kept, &ids, free, &mut changes);
      }
      // Gone, or no longer the account's to see
      Ok((404, _)) => {
        sync_log_list(store, &kept.list, "is gone from TMS: forgotten");
        let mut all = self::kept(store);
        all.retain(|k| k.list != kept.list);
        let _ = store.write(KEPT, &all);
        changes.forgotten += 1;
        changes.dropped += apply(downloads, plan(&downloads.items(), &kept.list, None, now_ms()));
      }
      Ok((status, _)) => {
        changes.failed += 1;
        sync_log_list(store, &kept.list, &format!("TMS answered {status}"));
      }
      Err(e) => {
        changes.failed += 1;
        sync_log_list(store, &kept.list, &e);
      }
    }
  }
  for id in expired(&downloads.items(), now_ms()) {
    downloads.remove(&id, false);
    changes.removed += 1;
  }
  changes
}

fn sync_log_list(store: &Store, list: &str, what: &str) {
  crate::sync::sync_log(store, &format!("kept list {list}: {what}"));
}

fn sync_list(downloads: &Downloads, store: &Store, kept: &Kept, ids: &[String], free: &dyn Fn() -> u64, changes: &mut Changes) {
  let list = kept.list.as_str();
  let wanted: HashSet<&str> = ids.iter().map(String::as_str).collect();
  let items = downloads.items();

  // Added
  // Not what failed recently (left for a while: Download::recently_failed)
  let now = now_ms();
  let on_device: HashSet<&str> = items.iter().filter(|i| i.status != Status::Failed || i.recently_failed(now)).map(|i| i.item_id.as_str()).collect();
  // Nor what was deleted by hand on this device (downloads.rs, unwanted)
  let unwanted = crate::downloads::unwanted(store);
  let mut low = false;
  for id in ids.iter().filter(|id| !on_device.contains(id.as_str()) && !unwanted.contains(id.as_str())) {
    if free() < LOW_SPACE {
      low = true;
      break;
    }
    match downloads.start(id, kept.user_id.clone(), "full", Some(list), true) {
      Ok(()) => changes.added += 1,
      Err(e) => sync_log_list(store, list, &format!("couldn't download {id}: {e}")),
    }
  }
  if low {
    sync_log_list(store, list, "low on space: nothing new");
  }

  // Those on the device counted as the list's, and those taken out
  changes.dropped += apply(downloads, plan(&items, list, Some(&wanted), now_ms()));
}

#[derive(Debug, PartialEq)]
struct Step {
  item_id: String,
  lists: Vec<String>,
  own: Option<bool>,
  dropped_at: Option<u64>,
}

/// What `list` having `ids` now (None: it's gone or no longer kept) changes for what's on the device,
/// at `now`. Its items on the device count as its; the rest stop counting as its, and those left in
/// no kept list and not downloaded on their own are marked to go a day later.
// Downloads from before kept lists (own unknown) count as a playlist's: playlists downloaded then
// were kept in step by their page. For a podcast or Up next they count as downloaded on their own.
fn plan(items: &[Download], list: &str, ids: Option<&HashSet<&str>>, now: u64) -> Vec<Step> {
  let mut steps = Vec::new();
  for item in items {
    let has = item.lists.iter().any(|l| l == list);
    let wanted = ids.is_some_and(|s| s.contains(item.item_id.as_str()));
    if wanted && !has {
      let mut lists = item.lists.clone();
      lists.push(list.to_string());
      let own = item.own.or(Some(!list.starts_with("playlist:")));
      steps.push(Step { item_id: item.item_id.clone(), lists, own, dropped_at: None });
    } else if !wanted && has {
      let lists: Vec<String> = item.lists.iter().filter(|l| *l != list).cloned().collect();
      let goes = lists.is_empty() && item.own != Some(true);
      let dropped_at = goes.then(|| item.dropped_at.unwrap_or(now));
      steps.push(Step { item_id: item.item_id.clone(), lists, own: item.own, dropped_at });
    }
  }
  steps
}

/// → how many dropped off their last list
fn apply(downloads: &Downloads, steps: Vec<Step>) -> usize {
  let mut dropped = 0;
  for step in steps {
    if step.dropped_at.is_some() {
      dropped += 1;
    }
    downloads.set_lists(&step.item_id, step.lists, step.own, step.dropped_at);
  }
  dropped
}

/// Items that dropped off their lists a day or more before `now`, and are still in none
fn expired(items: &[Download], now: u64) -> Vec<String> {
  items
    .iter()
    .filter(|i| i.lists.is_empty() && i.own != Some(true))
    .filter(|i| i.dropped_at.is_some_and(|at| now.saturating_sub(at) >= GRACE_MS))
    .map(|i| i.item_id.clone())
    .collect()
}

/// For a query value: letters, digits and -_.~: as they are, the rest %-encoded.
fn encode(value: &str) -> String {
  value
    .bytes()
    .map(|b| match b {
      b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b':' => (b as char).to_string(),
      _ => format!("%{b:02X}"),
    })
    .collect()
}

#[cfg(test)]
mod tests {
  use super::*;
  use serde_json::json;

  fn item(id: &str, lists: Value, own: Value) -> Download {
    serde_json::from_value(json!({ "itemId": id, "userId": "u", "status": "done", "addedAt": 1, "lists": lists, "own": own })).unwrap()
  }

  fn step(id: &str, lists: &[&str], own: Option<bool>, dropped_at: Option<u64>) -> Step {
    Step { item_id: id.into(), lists: lists.iter().map(|s| s.to_string()).collect(), own, dropped_at }
  }

  #[test]
  fn lists_are_encoded_for_the_query() {
    assert_eq!(encode("playlist:01ABC"), "playlist:01ABC");
    assert_eq!(encode("a b&c"), "a%20b%26c");
  }

  #[test]
  fn taken_out_is_marked_to_go_unless_kept_otherwise() {
    let items = [
      item("old", json!([]), Value::Null),
      item("only-here", json!(["playlist:L"]), json!(false)),
      item("also-m", json!(["playlist:L", "playlist:M"]), json!(false)),
      item("own", json!(["playlist:L"]), json!(true)),
      item("other", json!(["playlist:M"]), json!(false)),
      item("in-both", json!(["playlist:M"]), json!(false)),
    ];
    let ids: HashSet<&str> = ["old", "in-both", "new"].into();
    assert_eq!(
      plan(&items, "playlist:L", Some(&ids), 100),
      [
        step("old", &["playlist:L"], Some(false), None),
        step("only-here", &[], Some(false), Some(100)),
        step("also-m", &["playlist:M"], Some(false), None),
        step("own", &[], Some(true), None),
        step("in-both", &["playlist:M", "playlist:L"], Some(false), None),
      ]
    );
    // Gone from TMS, or no longer kept: none of its items are wanted
    assert_eq!(
      plan(&items, "playlist:M", None, 100),
      [
        step("also-m", &["playlist:L"], Some(false), None),
        step("other", &[], Some(false), Some(100)),
        step("in-both", &[], Some(false), Some(100)),
      ]
    );
    // Hand-started downloads from before kept lists: their origin isn't known
    let fresh: Download = serde_json::from_value(json!({ "itemId": "x", "status": "done", "addedAt": 1 })).unwrap();
    assert!(fresh.lists.is_empty() && fresh.own.is_none() && fresh.dropped_at.is_none());
  }

  #[test]
  fn episodes_from_before_count_as_own() {
    let items = [item("old", json!([]), Value::Null)];
    let ids: HashSet<&str> = ["old"].into();
    assert_eq!(plan(&items, "podcast:P", Some(&ids), 1), [step("old", &["podcast:P"], Some(true), None)]);
    assert_eq!(plan(&items, "upnext", Some(&ids), 1), [step("old", &["upnext"], Some(true), None)]);
  }

  #[test]
  fn what_dropped_off_goes_a_day_later_unless_it_came_back() {
    let mut listened = item("listened", json!([]), json!(false));
    listened.dropped_at = Some(1_000);
    // Marked once: a later run keeps the first time
    let mut still = item("listened", json!(["podcast:P"]), json!(false));
    still.dropped_at = None;
    assert_eq!(plan(&[still], "podcast:P", Some(&HashSet::new()), 5_000)[0].dropped_at, Some(5_000));
    let mut marked = item("listened", json!(["podcast:P", "upnext"]), json!(false));
    marked.dropped_at = None;
    let after_upnext: HashSet<&str> = HashSet::new();
    assert_eq!(plan(&[marked], "podcast:P", Some(&after_upnext), 5_000)[0].dropped_at, None);

    assert!(expired(std::slice::from_ref(&listened), 1_000 + GRACE_MS - 1).is_empty());
    assert_eq!(expired(std::slice::from_ref(&listened), 1_000 + GRACE_MS), ["listened"]);
    // Back in a list: no longer marked
    let back: HashSet<&str> = ["listened"].into();
    assert_eq!(plan(std::slice::from_ref(&listened), "upnext", Some(&back), 2_000), [step("listened", &["upnext"], Some(false), None)]);
    // Downloaded on its own meanwhile, or never marked: stays
    let mut own = listened.clone();
    own.own = Some(true);
    assert!(expired(&[own, item("kept", json!([]), json!(false))], u64::MAX).is_empty());
  }

  #[test]
  fn kept_lists_are_playlists_podcasts_and_up_next() {
    assert!(valid("playlist:01M857ZQP6XB5NRYWD2BMJKQS9"));
    assert!(valid("podcast:01M4P6VZVXKGWKGJ8ZX8404N7K"));
    assert!(valid("upnext"));
    assert!(!valid("album:x/y"));
    assert!(!valid("playlist:"));
    assert!(!valid("podcast:../x"));
  }

  #[test]
  fn deleted_by_hand_stays_deleted_unless_its_list_was_let_go() {
    // An episode in a kept podcast, a song downloaded on its own, one from before kept lists
    assert!(item("e", json!(["podcast:p"]), json!(false)).unwanted_when_removed());
    assert!(item("s", json!([]), json!(true)).unwanted_when_removed());
    assert!(item("old", json!([]), Value::Null).unwanted_when_removed());
    // A playlist deleted from the phone: unkeep first (its songs marked to go), then each song removed
    let items = vec![item("a", json!(["playlist:p"]), json!(false))];
    let after_unkeep = plan(&items, "playlist:p", None, 5);
    let mut song = items[0].clone();
    song.lists = after_unkeep[0].lists.clone();
    song.dropped_at = after_unkeep[0].dropped_at;
    assert!(!song.unwanted_when_removed());
  }

  #[test]
  fn playlists_downloaded_before_kept_lists_are_found_in_packs() {
    let pack = json!({ "itemId": "s1", "rows": { "song": [{ "id": "s1" }], "playlist": [{ "id": "p1", "name": "Likes" }, { "id": "p2" }] } });
    assert_eq!(playlists_in(&pack), vec!["p1", "p2"]);
    assert!(playlists_in(&json!({ "rows": { "song": [] } })).is_empty());

    // A playlist mostly on the device (a new song and a few failed ones not)
    let on_device: HashSet<&str> = ["a", "b", "c", "d"].into_iter().collect();
    assert!(mostly_here(&["a", "b", "c", "d", "new"], &on_device));
    assert!(!mostly_here(&["a", "x", "y"], &on_device), "one shared song isn't a downloaded playlist");
    assert!(!mostly_here(&[], &on_device));
  }
}
