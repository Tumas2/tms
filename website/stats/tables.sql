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

-- Which websites visitors came from, per day (only the site's name, like github.com).
CREATE TABLE IF NOT EXISTS tms_sources (
  day DATE NOT NULL,
  source VARCHAR(100) NOT NULL,
  views INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (day, source)
) DEFAULT CHARSET = utf8mb4;
