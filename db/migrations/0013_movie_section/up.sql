-- Where a movie is listed: 'movies', or 'anime' (anime movies are listed in Anime only).
-- show_id: the show it belongs to, if any. It's shown on the show's page under Movies, not as an episode.
alter table movie_info add column section text not null default 'movies';
alter table movie_info add column show_id text references collection(id) on delete set null;
