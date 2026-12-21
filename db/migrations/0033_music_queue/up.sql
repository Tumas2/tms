-- Playing music: where each user is, kept on the server so another device continues it.

-- One row per user: the list music plays from, its order, and the song playing.
create table music_state (
  user_id text primary key not null references user(id) on delete cascade,
  -- What it plays from: 'all', 'album:<album artist>/<album>', 'artist:<name>', 'search:<words>', 'recent', 'song:<id>'.
  list text not null,
  -- How it's shown ("Likes", "Endless Summer") and where it is in TMS.
  label text not null,
  href text,
  -- The list's song ids in the order they play (shuffled or not), as JSON.
  song_ids text not null,
  -- Where in song_ids the list is (the song playing, or the one before the queue's songs began).
  at integer not null default 0,
  -- The song playing now: from the list, or from the queue. Null when it was deleted.
  song_id text references song(id) on delete set null,
  position real not null default 0,
  shuffle integer not null default 0,
  repeat text not null default 'off' check (repeat in ('off', 'all', 'one')),
  -- The song playing now has been counted as played (once per time it plays).
  counted integer not null default 0,
  updated_at integer not null
);

-- Songs queued to play next, before the rest of the list (Play next, Add to queue). Kept until played
-- or cleared.
create table music_queue (
  id text primary key not null,
  user_id text not null references user(id) on delete cascade,
  song_id text not null references song(id) on delete cascade,
  position integer not null,
  added_at integer not null
);
create index music_queue_user on music_queue(user_id, position);
