-- Genres and studios, from TMDB and AniList, for movies (items) and shows (collections).
create table tag (
  id text primary key not null,
  kind text not null check (kind in ('genre', 'studio')),
  name text not null
);
create unique index tag_name on tag(kind, name);
create table media_tag (
  tag_id text not null references tag(id) on delete cascade,
  item_id text references media_item(id) on delete cascade,
  collection_id text references collection(id) on delete cascade,
  position integer not null default 0,
  check ((item_id is null) <> (collection_id is null))
);
create index media_tag_tag on media_tag(tag_id);
create index media_tag_item on media_tag(item_id);
create index media_tag_collection on media_tag(collection_id);

-- People and what they did: cast (with their character), director (movies), creator (shows).
create table person (
  id text primary key not null,
  name text not null,
  -- The person on TMDB (AniList's people have none).
  tmdb_id integer
);
create unique index person_tmdb on person(tmdb_id);
create index person_name on person(name);
create table credit (
  person_id text not null references person(id) on delete cascade,
  item_id text references media_item(id) on delete cascade,
  collection_id text references collection(id) on delete cascade,
  role text not null check (role in ('cast', 'director', 'creator')),
  character text,
  position integer not null default 0,
  check ((item_id is null) <> (collection_id is null))
);
create index credit_item on credit(item_id);
create index credit_collection on credit(collection_id);
create index credit_person on credit(person_id);

-- Film series (TMDB's collections, like James Bond): movies that belong together.
create table movie_series (
  id text primary key not null,
  tmdb_id integer not null,
  title text not null
);
create unique index movie_series_tmdb on movie_series(tmdb_id);
alter table movie_info add column series_id text references movie_series(id) on delete set null;

-- When genres, people, studio and series were last fetched for a match (null: still to do).
alter table online_match add column details_at integer;
