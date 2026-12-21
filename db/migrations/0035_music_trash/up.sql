-- Deleting songs and Same song?

-- Songs deleted in Manage › Music, waiting in the music folder's trash (<folder>/.tms-trash/<id>/<name>) for 7 days.
-- The song's row stays meanwhile (marked missing), so Put back brings back its playlists and plays too. After the
-- 7 days the file and the song are gone for good, and this row stays (gone_at): the music folder's deleted-songs
-- list (.tms-deleted-songs.json) is made from these rows, for a sync next to TMS to delete them elsewhere too.
create table song_trash (
  id text primary key not null,
  song_id text references song(id) on delete set null,
  library_id text not null references music_library(id) on delete cascade,
  -- Where the file was, inside the music folder.
  relative_path text not null,
  title text,
  artist text,
  size integer,
  deleted_by text references user(id) on delete set null,
  deleted_at integer not null,
  -- When it was deleted for good (null while it can be put back).
  gone_at integer
);
create index song_trash_song on song_trash(song_id);

-- Each song's listening fingerprint (Chromaprint, the first 120 seconds), to find the same song in another file
-- (a re-encoded or better copy). Made in the background.
create table song_fingerprint (
  song_id text primary key not null references song(id) on delete cascade,
  -- Base64 of the raw fingerprint (32-bit numbers); null when it couldn't be made (error says why).
  fingerprint text,
  error text,
  made_at integer not null
);

-- Two songs that sound the same.
-- 'ask': both files are there; Manage › Music › Same song? asks (decision: 'same' or 'different').
-- 'linked': the older song's file was gone and a new file sounding the same, as long, took its place by itself
--   (song_a kept its id, playlists and plays; old_path is where its file was, new_path the file that took over);
--   listed to check, and undone with decision 'different'.
create table song_pair (
  id text primary key not null,
  song_a text not null references song(id) on delete cascade,
  song_b text references song(id) on delete cascade,
  kind text not null check (kind in ('ask', 'linked')),
  -- The share of the fingerprints' bits that are the same (0.68 or more: maybe; 0.75 or more: the same song).
  score real not null,
  old_path text,
  new_path text,
  decision text check (decision in ('same', 'different')),
  decided_at integer,
  created_at integer not null
);
create index song_pair_a on song_pair(song_a);
create index song_pair_b on song_pair(song_b);
