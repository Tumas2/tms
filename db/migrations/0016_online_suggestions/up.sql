-- What TMS found online for a new file (Manage › New files), looked up by itself after a scan.
-- Movies: the movie on TMDB. Episodes: the show on TMDB and, when it has it, the episode.
create table online_suggestion (
  item_id text primary key references media_item(id) on delete cascade,
  -- found: matched on TMDB; none: nothing found; skip: not to be used (said so in New files, or the row was changed by hand).
  status text not null check (status in ('found', 'none', 'skip')),
  -- The movie's or the show's id on TMDB.
  tmdb_id integer,
  -- Movies: title and year. Episodes: the episode's name (year is the show's).
  title text,
  year integer,
  -- Episodes: the show (TMDB's name, or the guess from the file name), season and number.
  show_title text,
  season integer,
  episode integer,
  overview text,
  -- TMDB picture paths: the movie's poster and backdrop, or the episode's still (in poster).
  poster text,
  backdrop text,
  looked_up_at integer not null,
  -- Set when the file is imported with this suggestion: what to fill in ('all', or 'show' for the
  -- show only). The worker fills it in and sets filled_at.
  fill text check (fill in ('all', 'show')),
  filled_at integer
);
create index online_suggestion_fill on online_suggestion(fill, filled_at);
