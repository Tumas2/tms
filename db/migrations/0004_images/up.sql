-- Uploaded images (cover, banner, gallery) for a media item or a collection (e.g. a show).
-- Files live in <data>/images/<id>/{small,large}.webp.
create table image (
  id text primary key not null,
  item_id text references media_item(id) on delete cascade,
  collection_id text references collection(id) on delete cascade,
  kind text not null check (kind in ('cover', 'banner', 'gallery')),
  position integer not null default 0,
  width integer,
  height integer,
  created_at integer not null,
  check ((item_id is null) <> (collection_id is null))
);
create index image_item on image(item_id);
create index image_collection on image(collection_id);
