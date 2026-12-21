-- The audio language each person prefers (app/ui/public/languages.ts): a code like "en". Null means
-- English. A video starts with a track in that language when it has one.
alter table user add column audio_language text;
