-- Notifications (the bell): things that happened in the background, shared by all users.
-- kind: new_episodes, ready, scan, failed, downloaded. Several of the same kind close together are
-- merged into one (count and item_ids grow).
create table notification (
  id text primary key not null,
  kind text not null check (kind in ('new_episodes', 'ready', 'scan', 'failed', 'downloaded')),
  created_at integer not null,
  -- What it's about, as it was called then (an item, a podcast or a library type).
  title text not null,
  count integer not null default 1,
  -- JSON array of media item ids.
  item_ids text not null default '[]',
  collection_id text,
  library_type text
);
create index notification_created on notification(created_at);

-- Per user: everything up to this time has been read ("Mark all as read").
create table notification_read (
  user_id text primary key not null references user(id) on delete cascade,
  read_at integer not null
);
