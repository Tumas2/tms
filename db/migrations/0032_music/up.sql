-- Music. Its own tables, like games (see 0021_games): the library and media_item tables
-- can't take a new type without being made again, and SQLite would then delete everything that points to them.

-- A folder with music. Shown with the other libraries in Manage. Files show up without a review step.
create table music_library (
  id text primary key not null,
  root_path text not null unique,
  created_at integer not null
);

-- One song: one audio file. Its info comes from the file's own tags (the files are the truth), with the
-- folders and file name as a fallback; this table is an index that a scan can always make again.
create table song (
  id text primary key not null,
  library_id text not null references music_library(id) on delete cascade,
  -- Inside the library's folder.
  relative_path text not null,
  title text not null check (length(trim(title)) > 0),
  artist text,
  album text,
  album_artist text,
  track integer,
  disc integer,
  year integer,
  -- Seconds.
  duration real,
  -- The audio codec ('mp3', 'flac', 'wmav2'…) and bit rate in bits per second.
  codec text,
  bitrate integer,
  size integer,
  -- When the file last changed, to read its tags again after an edit elsewhere.
  modified_at integer,
  -- A checksum of the audio data only (tags left out): the same song after a rename or a tag edit.
  audio_hash text,
  -- The cover's file name in <data>/music-covers (shared by an album's songs), or null.
  cover text,
  -- Files browsers can't play (e.g. WMA) get an AAC copy in <data>/music-converted/<id>.m4a.
  convert_status text not null default 'none' check (convert_status in ('none', 'queued', 'done', 'failed')),
  convert_error text,
  status text not null default 'ok' check (status in ('ok', 'missing')),
  created_at integer not null,
  updated_at integer not null,
  unique (library_id, relative_path)
);
create index song_hash on song(audio_hash);
create index song_artist on song(artist);
create index song_album on song(album_artist, album);

-- Each time a user played a song, for "recently played" and "most played".
create table song_play (
  id text primary key not null,
  user_id text not null references user(id) on delete cascade,
  song_id text not null references song(id) on delete cascade,
  played_at integer not null
);
create index song_play_user on song_play(user_id, played_at);
