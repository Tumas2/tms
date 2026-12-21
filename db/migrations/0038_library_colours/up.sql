-- HDR films kept as HDR, SDR only, or both. Replaces the SDR copies switch from 0037: on was "both".
alter table library add column colours text not null default 'hdr' check (colours in ('hdr', 'sdr', 'both'));
update library set colours = 'both' where sdr_copies = 1;
alter table library drop column sdr_copies;
