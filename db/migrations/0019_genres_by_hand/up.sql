-- Movies and shows whose genres were changed by hand: fetching from TMDB or AniList leaves them alone.
create table genre_by_hand (
  item_id text unique references media_item(id) on delete cascade,
  collection_id text unique references collection(id) on delete cascade,
  check ((item_id is null) <> (collection_id is null))
);
