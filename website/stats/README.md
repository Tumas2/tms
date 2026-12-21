# Counting page views

Each page tells `count.php` (in `public/`) that it was opened. It adds 1 to today's total for that page, and for the
website the visitor came from. Only totals are kept: no cookies, no internet addresses, nothing about a visitor.

## Setting it up

1. **Tables:** run `tables.sql` in the database.
2. **Config:** copy `tms-config-sample.php` to `tms-config.php` and fill in the database login.
3. **Upload** `tms-config.php` to one of these, outside the site's own folder (each deploy removes other files there):
   - `httpd.private/`, next to `httpd.www/`, if there is one (best: it can't be opened from the web);
   - `httpd.www/`, the folder the site's `tms` folder is in.

Without the config, nothing is counted and the site works as usual. Problems are written to PHP's error log.

## Looking at the numbers

```sql
-- Views per page, the last 30 days
SELECT page, SUM(views) AS views FROM tms_views
WHERE device <> 'bot' AND day > CURDATE() - INTERVAL 30 DAY
GROUP BY page ORDER BY views DESC;

-- Where people came from, the last 30 days
SELECT source, SUM(views) AS views FROM tms_sources
WHERE day > CURDATE() - INTERVAL 30 DAY
GROUP BY source ORDER BY views DESC;
```
