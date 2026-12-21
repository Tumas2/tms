-- A smaller 720p copy of a prepared video, made on request for downloading to the phone.
-- Its files are in the file's prepared folder, under 720p/.
create table small_version (
  file_id text primary key references media_file(id) on delete cascade,
  status text not null check (status in ('queued', 'processing', 'done', 'failed')),
  queued_at integer,
  done_at integer,
  -- Bytes, once made.
  size integer,
  error text
);
create index small_version_queue on small_version(status, queued_at);
