-- What a TMS app reports about the device it runs on: JSON
-- { facts: { os, arch, kind, display, gpu, gpu_driver, game_window }, profile: { version, applied }, at }.
alter table device add column facts text;
