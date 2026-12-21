-- Devices (for save states per device): every phone, tablet, TV box and browser that
-- uses TMS, under a hidden id it makes itself (kept on the device) and a name the user gives it.
-- Save states are kept per device. Shared by all users.
create table device (
  id text primary key not null,
  name text not null,
  kind text not null check (kind in ('phone', 'tablet', 'box', 'browser')),
  created_at integer not null,
  last_seen integer not null
);
