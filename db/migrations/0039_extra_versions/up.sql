-- More copies of a prepared video than the 720p and SDR ones (small_version, sdr_version), each in its own folder.
-- 'kept' copies stay ('1080p' of a bigger video, '720p-sdr': 720p in normal colours). Those made for one export or
-- one download are deleted from the server once they've been copied.
create table extra_version (
  file_id text not null references media_file(id) on delete cascade,
  version text not null check (version in ('1080p', '720p', 'sdr', '720p-sdr')),
  purpose text not null check (purpose in ('kept', 'export', 'download')),
  status text not null check (status in ('queued', 'processing', 'done', 'failed')),
  queued_at integer,
  done_at integer,
  -- Bytes, once made.
  size integer,
  error text,
  primary key (file_id, version, purpose)
);
create index extra_version_queue on extra_version(status, queued_at);
