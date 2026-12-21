-- App-wide settings chosen in Manage, as text. A missing key means the default.
-- scale_above_1080p: 'yes' to scale video above 1080p (such as 4K) down to 1080p when preparing.
create table setting (
  key text primary key not null,
  value text not null
);
