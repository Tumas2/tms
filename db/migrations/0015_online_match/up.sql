-- What a show or a movie was matched with online (Find online), so finding it again is one click.
-- A show is a TV series on TMDB, a movie a movie.
create table online_match (
  id text primary key not null,
  item_id text references media_item(id) on delete cascade,
  collection_id text references collection(id) on delete cascade,
  source text not null check (source in ('tmdb')),
  external_id text not null,
  matched_at integer not null,
  check ((item_id is null) <> (collection_id is null))
);
create unique index online_match_item on online_match(item_id, source);
create unique index online_match_collection on online_match(collection_id, source);
