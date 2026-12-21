-- Anime shows are matched on AniList: online_match also takes 'anilist' (the table is made again,
-- since SQLite can't change a check).
create table online_match_new (
  id text primary key not null,
  item_id text references media_item(id) on delete cascade,
  collection_id text references collection(id) on delete cascade,
  source text not null check (source in ('tmdb', 'anilist')),
  external_id text not null,
  matched_at integer not null,
  check ((item_id is null) <> (collection_id is null))
);
insert into online_match_new select id, item_id, collection_id, source, external_id, matched_at from online_match;
drop table online_match;
alter table online_match_new rename to online_match;
create unique index online_match_item on online_match(item_id, source);
create unique index online_match_collection on online_match(collection_id, source);

-- Other names a show's files go by ("Mushoku Tensei" for "Mushoku Tensei: Jobless Reincarnation"),
-- learnt when files are put in it, so the next new files of that show are put in it by themselves.
-- Stored lower case, without punctuation (see showKey in app/media/guess.ts).
create table show_alias (
  collection_id text not null references collection(id) on delete cascade,
  name text not null,
  primary key (collection_id, name)
);
create index show_alias_name on show_alias(name);

-- New files are no longer matched with a show online one by one (only movies are): episodes go in
-- a show picked from the list, and get their online info from that show.
delete from online_suggestion where show_title is not null and fill is null;
