-- Links on a collection, e.g. a YouTube channel's page, Patreon or website. In the order shown.
create table collection_link (
  id text primary key not null,
  collection_id text not null references collection(id) on delete cascade,
  position integer not null,
  label text,
  url text not null,
  created_at integer not null
);
create index collection_link_collection on collection_link(collection_id, position);
