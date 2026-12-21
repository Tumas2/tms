-- Playlists. A playlist is someone's own ("just me": only they see it) or shared (everyone
-- on this TMS sees it and can add to it; there's no inviting, TMS is for one household).
create table playlist (
  id text primary key not null,
  name text not null check (length(trim(name)) > 0),
  owner_id text not null references user(id) on delete cascade,
  shared integer not null default 0,
  created_at integer not null,
  updated_at integer not null
);
create index playlist_owner on playlist(owner_id);

-- The songs of a playlist, in order. A song can be in a playlist more than once.
create table playlist_song (
  id text primary key not null,
  playlist_id text not null references playlist(id) on delete cascade,
  song_id text not null references song(id) on delete cascade,
  position integer not null,
  -- Who added it and when (shared playlists show it; "last used" comes from it).
  added_by text references user(id) on delete set null,
  added_at integer not null
);
create index playlist_song_playlist on playlist_song(playlist_id, position);
create index playlist_song_adder on playlist_song(added_by, added_at);
