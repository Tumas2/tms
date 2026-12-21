-- SDR copies: HDR and 10-bit videos also prepared as 1080p, 8-bit, normal colours,
-- for devices that can't play them smoothly (the Raspberry Pi 4 stutters on them). Per library, like the 720p copies.
alter table library add column sdr_copies integer not null default 0;
create table sdr_version (
  file_id text primary key references media_file(id) on delete cascade,
  status text not null check (status in ('queued', 'processing', 'done', 'failed')),
  queued_at integer,
  done_at integer,
  -- Bytes, once made.
  size integer,
  error text
);
create index sdr_version_queue on sdr_version(status, queued_at);
