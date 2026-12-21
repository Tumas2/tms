drop index media_file_queue;
alter table media_file drop column output_dir;
alter table media_file drop column process_error;
alter table media_file drop column processed_at;
alter table media_file drop column queued_at;
alter table media_file drop column process_priority;
alter table media_file drop column process_status;
