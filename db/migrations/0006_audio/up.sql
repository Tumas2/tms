-- Audiobooks: chapters and tags read from each file (JSON). Chapters come from a .cue file next to it,
-- or from the file itself. Times are in seconds, relative to the file.
alter table media_file add column chapters text;
alter table media_file add column tags text;
