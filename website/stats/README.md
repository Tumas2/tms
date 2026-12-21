# Counting page views and visits

Each page tells `count.php` (in `public/`) that it was opened, and `count.php` adds 1 to today's totals. Only totals are
kept: no cookies, no internet addresses, no ID, nothing about a visitor.

- **Views** (`tms_views`): every time a page is opened. Reloading it or going back to it doesn't count.
- **Visits** (`tms_totals`): only when someone arrives from outside the site. Clicking around doesn't count again;
  leaving and coming back later does. The system, the language and the website they came from
  (`tms_sources`) are counted once per visit.
- **Clicks** (`tms_totals`): the Android app, GitHub, and the buttons to the install guide.

## Setting it up

1. **Tables:** run `tables.sql` in the database. It can be run again after an update: it only adds what's missing.
2. **Config:** copy `tms-config-sample.php` to `tms-config.php` and fill in the database login.
3. **Upload** `tms-config.php` to one of these, outside the site's own folder (each deploy removes other files there):
   - `httpd.private/`, next to `httpd.www/`, if there is one (best: it can't be opened from the web);
   - `httpd.www/`, the folder the site's `tms` folder is in.

Without the config, nothing is counted and the site works as usual. Problems are written to PHP's error log.

## Looking at the numbers

```sql
-- Visits per day
SELECT day, SUM(total) AS visits FROM tms_totals WHERE kind = 'visit' GROUP BY day ORDER BY day DESC;

-- First pages, systems, languages and clicks, the last 30 days
SELECT kind, name, SUM(total) AS total FROM tms_totals
WHERE day > CURDATE() - INTERVAL 30 DAY
GROUP BY kind, name ORDER BY kind, total DESC;

-- Views per page, the last 30 days
SELECT page, SUM(views) AS views FROM tms_views
WHERE device <> 'bot' AND day > CURDATE() - INTERVAL 30 DAY
GROUP BY page ORDER BY views DESC;

-- Where people came from, the last 30 days
SELECT source, SUM(views) AS views FROM tms_sources
WHERE day > CURDATE() - INTERVAL 30 DAY
GROUP BY source ORDER BY views DESC;
```
