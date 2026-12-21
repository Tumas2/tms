-- The console of each folder inside a games folder: /games/ps1 → 'ps1'. Only
-- folders with a console are scanned, and everything in one is a game for that console.
create table game_folder (
  id text primary key not null,
  library_id text not null references game_library(id) on delete cascade,
  -- Inside the games folder, one level down: "ps1".
  relative_path text not null,
  -- See app/data/consoles.ts.
  console text not null,
  created_at integer not null,
  unique (library_id, relative_path)
);
