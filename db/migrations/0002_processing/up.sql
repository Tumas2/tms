-- Processing state per original file. Files are only processed when the user asks.
alter table media_file add column process_status text not null default 'none'
  check (process_status in ('none', 'queued', 'processing', 'done', 'failed'));
alter table media_file add column process_priority integer not null default 0;
alter table media_file add column queued_at integer;
alter table media_file add column processed_at integer;
alter table media_file add column process_error text;
alter table media_file add column output_dir text;
create index media_file_queue on media_file(process_status, process_priority, queued_at);
