-- Games. They have their own tables: the library and media_item tables can't take
-- a new type without being made again, and SQLite would then delete everything that points to them.

-- A folder with games (ROMs, PC and Switch releases). Shown with the other libraries in Manage.
create table game_library (
  id text primary key not null,
  root_path text not null unique,
  created_at integer not null
);

-- One game, shown once in Games however many files it has (regions, hacks, updates).
create table game (
  id text primary key not null,
  title text not null check (length(trim(title)) > 0),
  -- Where it's from: 'gbc', 'nds', 'pc', 'switch'… (see app/data/consoles.ts).
  console text not null,
  year integer,
  description text,
  -- Genres, by name, separated by ", " (from IGDB).
  genres text,
  -- The game on IGDB, once looked up (online_checked_at set either way, so it isn't asked again).
  igdb_id integer,
  online_checked_at integer,
  created_at integer not null,
  updated_at integer not null
);
create index game_console on game(console);

-- A file or folder of a game: a ROM, a release folder (the game, or one of its updates), an installer or a disc image.
create table game_file (
  id text primary key not null,
  game_id text not null references game(id) on delete cascade,
  library_id text not null references game_library(id) on delete cascade,
  -- Inside the library's folder; a folder for releases.
  relative_path text not null,
  kind text not null check (kind in ('rom', 'release', 'update', 'installer', 'disc')),
  -- What sets it apart from the game's other files: "USA", "Hack", "Update 2.0"…
  label text,
  size integer,
  status text not null default 'ok' check (status in ('ok', 'missing')),
  created_at integer not null,
  unique (library_id, relative_path)
);
create index game_file_game on game_file(game_id);

-- Images can belong to a game too (made again, since SQLite can't change a check; nothing points to image).
create table image_new (
  id text primary key not null,
  item_id text references media_item(id) on delete cascade,
  collection_id text references collection(id) on delete cascade,
  game_id text references game(id) on delete cascade,
  kind text not null check (kind in ('cover', 'banner', 'gallery')),
  position integer not null default 0,
  width integer,
  height integer,
  created_at integer not null,
  check ((item_id is not null) + (collection_id is not null) + (game_id is not null) = 1)
);
insert into image_new (id, item_id, collection_id, kind, position, width, height, created_at)
  select id, item_id, collection_id, kind, position, width, height, created_at from image;
drop table image;
alter table image_new rename to image;
create index image_item on image(item_id);
create index image_collection on image(collection_id);
create index image_game on image(game_id);
