-- Warnings in the bell (app/media/health.ts): a new kind, 'warning', and a link to where it's fixed.
-- SQLite can't change a check, so the table is made again with the same rows.
create table notification_new (
  id text primary key not null,
  kind text not null check (kind in ('new_episodes', 'ready', 'scan', 'failed', 'downloaded', 'warning')),
  created_at integer not null,
  -- What it's about, as it was called then (an item, a podcast or a library type); a warning's text.
  title text not null,
  count integer not null default 1,
  -- JSON array of media item ids.
  item_ids text not null default '[]',
  collection_id text,
  library_type text,
  -- Warnings: the page where it's fixed (e.g. /manage/backups).
  link text
);
insert into notification_new (id, kind, created_at, title, count, item_ids, collection_id, library_type)
  select id, kind, created_at, title, count, item_ids, collection_id, library_type from notification;
drop table notification;
alter table notification_new rename to notification;
create index notification_created on notification(created_at);
