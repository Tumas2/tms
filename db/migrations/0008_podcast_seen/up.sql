-- When each user last opened each podcast's page, for the "N new" badges.
create table podcast_seen (
  user_id text not null references user(id) on delete cascade,
  collection_id text not null references collection(id) on delete cascade,
  seen_at integer not null,
  primary key (user_id, collection_id)
);
