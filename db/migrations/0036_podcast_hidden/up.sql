-- Hiding a podcast: when it was hidden, or null when shown. A hidden podcast stays
-- (episodes, progress, Up next, downloads) and is still checked for new episodes, but leaves Latest episodes and the
-- podcast list, and its new episodes aren't downloaded by themselves.
alter table podcast add column hidden_at integer;
