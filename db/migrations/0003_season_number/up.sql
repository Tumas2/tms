-- Seasons are collections under a show; this stores the season's number.
alter table collection add column number integer;
create unique index collection_season_number on collection(parent_id, number) where type = 'season';
