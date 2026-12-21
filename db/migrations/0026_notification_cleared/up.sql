-- Per user: notifications up to this time are hidden from their bell ("Clear"). 0 = nothing cleared.
alter table notification_read add column cleared_at integer not null default 0;
