-- Browsing: items stay hidden from the browse pages until they've been reviewed in Manage > New.
alter table media_item add column reviewed integer not null default 0;
-- Shows: which section they're listed in (Shows or Anime), and a description.
alter table collection add column section text check (section in ('shows', 'anime'));
alter table collection add column description text;

-- Existing items count as reviewed when they were already edited: a changed title or description,
-- a year, or a place in a show.
update media_item set reviewed = 1
where updated_at > created_at
   or id in (select item_id from movie_info where year is not null)
   or id in (select iic.item_id from item_in_collection iic join collection c on c.id = iic.collection_id where c.type = 'season');

-- Existing shows go in Anime when their episodes come from an anime folder, otherwise Shows.
update collection set section = case when exists (
  select 1 from collection season
  join item_in_collection iic on iic.collection_id = season.id
  join media_file f on f.item_id = iic.item_id
  join library l on l.id = f.library_id
  where season.parent_id = collection.id and l.type = 'anime'
) then 'anime' else 'shows' end
where type = 'show';
