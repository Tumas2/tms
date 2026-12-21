-- Which versions a library's videos are prepared in: the full version (as before),
-- 720p only, or both (a 720p copy made after the full one, to pick when playing).
alter table library add column versions text not null default 'full' check (versions in ('full', '720p', 'both'));
-- The prepared video's height (after any scaling), for labels like "1080p".
alter table media_file add column output_height integer;
-- Why a 720p copy exists: asked for by a download, or because its library keeps both versions.
alter table small_version add column source text not null default 'download' check (source in ('download', 'library'));
