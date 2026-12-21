delete from image where game_id is not null;
create table image_old (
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
insert into image_old select id, item_id, collection_id, kind, position, width, height, created_at from image;
drop table image;
alter table image_old rename to image;
create index image_item on image(item_id);
create index image_collection on image(collection_id);
drop table game_file;
drop table game;
drop table game_library;
