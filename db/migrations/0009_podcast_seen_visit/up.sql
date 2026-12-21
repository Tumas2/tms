-- The visit before the latest one: a podcast page keeps marking episodes New while it's open
-- (it refreshes itself), instead of losing the marks on the first refresh.
alter table podcast_seen add column previous_seen_at integer;
