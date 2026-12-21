-- Libraries TMS may delete files in (to its trash). Off until turned on in Manage › Libraries.
alter table library add column deletable integer not null default 0;

-- Files deleted from a library's folder: moved to <library folder>/.tms-trash/<id>/, deleted for
-- good after 7 days (or with Empty trash). Undo moves them back.
create table trash (
  id text primary key not null,
  library_id text not null references library(id) on delete cascade,
  -- Where the file was, inside the library's folder.
  relative_path text not null,
  -- What it was called in TMS.
  title text,
  size integer,
  deleted_at integer not null
);
create index trash_deleted on trash(deleted_at);
