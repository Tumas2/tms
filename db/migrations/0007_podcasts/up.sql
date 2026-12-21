-- Podcasts: a podcast is a collection (type 'podcast'); this holds its feed.
-- The feed URL can contain a private key (e.g. Patreon), so the app never shows it in full.
create table podcast (
  collection_id text primary key not null references collection(id) on delete cascade,
  feed_url text not null unique,
  image_url text,
  link text,
  author text,
  auto_download integer not null default 0,
  checked_at integer,
  check_error text
);

-- Episodes are media items (type 'podcast'). feed_id holds the episode's guid from the feed.
alter table podcast_info add column audio_url text;
alter table podcast_info add column duration real;
alter table podcast_info add column season integer;
alter table podcast_info add column episode integer;
-- Downloaded copies live in <data>/podcasts/<podcast id>/; they can always be downloaded again.
alter table podcast_info add column download_status text not null default 'none'
  check (download_status in ('none', 'queued', 'downloading', 'done', 'failed'));
alter table podcast_info add column download_path text;
alter table podcast_info add column download_error text;
create index podcast_info_feed_id on podcast_info(feed_id);

-- The queue ("Up next") is a playlist collection owned by the user; one per user.
create unique index collection_queue_owner on collection(owner_id) where type = 'playlist' and title = 'Up next';
