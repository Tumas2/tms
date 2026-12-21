-- Devices can be computers too: the TMS desktop app on Windows, Linux and Mac.
-- SQLite can't change a check, so the table is made again with the same rows.
create table device_new (
  id text primary key not null,
  name text not null,
  kind text not null check (kind in ('phone', 'tablet', 'computer', 'box', 'browser')),
  created_at integer not null,
  last_seen integer not null
);
insert into device_new (id, name, kind, created_at, last_seen) select id, name, kind, created_at, last_seen from device;
drop table device;
alter table device_new rename to device;
