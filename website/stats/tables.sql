-- The tables for the website's page counter (count.php). Run once in the database, for example in phpMyAdmin:
-- pick the database, open the SQL tab, paste this and press Go. Running it again changes nothing.

-- How often each page was opened, per day and kind of device.
CREATE TABLE IF NOT EXISTS tms_views (
  day DATE NOT NULL,
  page VARCHAR(150) NOT NULL,
  device ENUM('phone', 'computer', 'bot') NOT NULL,
  views INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (day, page, device)
) DEFAULT CHARSET = utf8mb4;

-- Which websites visits came from, per day (only the site's name, like github.com).
CREATE TABLE IF NOT EXISTS tms_sources (
  day DATE NOT NULL,
  source VARCHAR(100) NOT NULL,
  views INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (day, source)
) DEFAULT CHARSET = utf8mb4;

-- Totals per day, of four kinds:
--   visit: a visit started; name is the first page (all visits together: add these up)
--   system: what the visitor uses, once per visit (Windows, Android...)
--   language: the browser's language, once per visit (sv, en...)
--   click: a click on an important link (android, github, install)
CREATE TABLE IF NOT EXISTS tms_totals (
  day DATE NOT NULL,
  kind ENUM('visit', 'system', 'language', 'click') NOT NULL,
  name VARCHAR(150) NOT NULL,
  total INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind, name)
) DEFAULT CHARSET = utf8mb4;
