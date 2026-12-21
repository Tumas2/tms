-- The tidied file name new files are matched on (lower case, letters and digits), so a new
-- region, hack or update joins its game even after the title came from IGDB (app/media/game-names.ts).
alter table game add column scan_key text not null default '';
create index game_scan_key on game(console, scan_key);
