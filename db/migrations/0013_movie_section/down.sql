create table movie_info_old (
  item_id text primary key not null references media_item(id) on delete cascade,
  year integer
);
insert into movie_info_old (item_id, year) select item_id, year from movie_info;
drop table movie_info;
alter table movie_info_old rename to movie_info;
