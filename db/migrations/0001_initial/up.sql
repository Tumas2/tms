-- Initial schema.

create table library (
  id text primary key not null,
  name text not null check (length(trim(name)) > 0),
  type text not null check (type in ('movies', 'shows', 'anime', 'podcasts', 'audiobooks', 'youtube')),
  root_path text not null unique,
  created_at integer not null
);

create table user (
  id text primary key not null,
  name text not null unique check (length(trim(name)) > 0),
  created_at integer not null
);

create table media_item (
  id text primary key not null,
  type text not null check (type in ('movie', 'episode', 'youtube', 'podcast', 'audiobook')),
  title text not null,
  description text,
  cover text,
  created_at integer not null,
  updated_at integer not null
);

create table collection (
  id text primary key not null,
  type text not null check (type in ('show', 'season', 'channel', 'playlist', 'podcast', 'watch_later')),
  parent_id text references collection(id) on delete cascade,
  owner_id text references user(id) on delete cascade,
  title text not null,
  year integer,
  created_at integer not null
);

create table item_in_collection (
  item_id text not null references media_item(id) on delete cascade,
  collection_id text not null references collection(id) on delete cascade,
  position integer,
  primary key (item_id, collection_id)
);

create table movie_info (
  item_id text primary key not null references media_item(id) on delete cascade,
  year integer
);

create table episode_info (
  item_id text primary key not null references media_item(id) on delete cascade,
  season integer,
  episode integer
);

create table audiobook_info (
  item_id text primary key not null references media_item(id) on delete cascade,
  author text,
  narrator text
);

create table podcast_info (
  item_id text primary key not null references media_item(id) on delete cascade,
  release_date text,
  feed_id text
);

create table youtube_info (
  item_id text primary key not null references media_item(id) on delete cascade,
  video_id text,
  upload_date text
);

create table media_file (
  id text primary key not null,
  item_id text not null references media_item(id) on delete cascade,
  library_id text not null references library(id) on delete cascade,
  relative_path text not null,
  format text,
  size integer,
  duration real,
  status text not null default 'ok' check (status in ('ok', 'missing')),
  created_at integer not null,
  unique (library_id, relative_path)
);

create table track (
  id text primary key not null,
  file_id text not null references media_file(id) on delete cascade,
  stream_index integer not null,
  kind text not null check (kind in ('video', 'audio', 'subtitle')),
  codec text,
  details text,
  raw_language text,
  raw_title text,
  language text,
  name text,
  selected integer not null default 1,
  output_path text,
  unique (file_id, stream_index)
);

create table progress (
  user_id text not null references user(id) on delete cascade,
  item_id text not null references media_item(id) on delete cascade,
  position real not null default 0,
  finished integer not null default 0,
  updated_at integer not null,
  primary key (user_id, item_id)
);

create index media_file_item on media_file(item_id);
create index track_file on track(file_id);
