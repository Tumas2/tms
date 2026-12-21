-- Other names a game is known by, from IGDB (regional and alternative titles, its main name when the
-- title is another one), one per line; null until asked (app/media/game-lookup.ts). Shown as "Also
-- known as" and searched.
alter table game add column other_names text;
