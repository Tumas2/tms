<?php
// Counts page views, visits and a few clicks for tms.tums.se: totals per day only. No cookies, and nothing about a visitor is kept (no
// internet address, no full user agent). The pages call this through src/count.mjs. It always answers with nothing,
// so it can't be used to read anything, and a problem here never shows to a visitor (see PHP's error log).
// Setting it up: stats/README.md.

const SITE = 'tms.tums.se';
const MAX_VIEWS = 100000; // the most one row counts to in a day
const MAX_SOURCES = 200; // the most different websites kept in a day
const CLICKS = ['android', 'github', 'install']; // the links src/count.mjs reports

http_response_code(204);
header('Cache-Control: no-store');

// Only the site's own pages may count. Can be faked, but it stops other sites and simple attempts.
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' || ($_SERVER['HTTP_ORIGIN'] ?? '') !== 'https://' . SITE) {
    exit;
}

// Only pages that exist. The pattern has no dots, so it can't point outside this folder.
$page = $_POST['page'] ?? '';
if (!is_string($page) || strlen($page) > 150 || !preg_match('~\A/(?:[a-z0-9-]+/)*\z~', $page) || !is_file(__DIR__ . $page . 'index.html')) {
    exit;
}

$agent = $_SERVER['HTTP_USER_AGENT'] ?? '';
if ($agent === '' || preg_match('~bot|crawl|spider|slurp|preview|headless|curl|wget|python~i', $agent)) {
    $device = 'bot';
} elseif (preg_match('~mobile|android|iphone|ipad~i', $agent)) {
    $device = 'phone';
} else {
    $device = 'computer';
}

// What they use, from the browser's own description. (iPads mostly call themselves a Mac.)
function system_name(string $agent): string
{
    foreach (['Android' => 'android', 'iPhone' => 'iphone|ipad', 'Windows' => 'windows', 'Mac' => 'macintosh', 'Linux' => 'linux|x11'] as $name => $pattern) {
        if (preg_match("~$pattern~i", $agent)) {
            return $name;
        }
    }
    return 'other';
}

// The browser's first language, without the country: "sv-SE,sv;q=0.9" is "sv".
function language(string $accepted): string
{
    return preg_match('~\A([a-z]{2})(?![a-z])~i', $accepted, $found) ? strtolower($found[1]) : 'other';
}

// The website they came from: its name only, never the full address. Null when there's none, or it's this site.
function source_site($from): ?string
{
    if (!is_string($from) || strlen($from) > 2000) {
        return null;
    }
    $host = parse_url($from, PHP_URL_HOST);
    if (!is_string($host)) {
        return null;
    }
    $host = preg_replace('~\Awww\.~', '', strtolower($host));
    if ($host === SITE || strlen($host) > 100 || !preg_match('~\A(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+\z~', $host)) {
        return null;
    }
    return $host;
}

// The config holds the database password, so it's kept outside this folder (which each deploy cleans).
function config(): ?array
{
    foreach ([dirname(__DIR__, 2) . '/httpd.private/tms-config.php', dirname(__DIR__) . '/tms-config.php'] as $file) {
        if (@is_file($file)) {
            $config = require $file;
            return is_array($config) ? $config : null;
        }
    }
    return null;
}

try {
    $config = config();
    if ($config === null) {
        exit; // not set up: nothing is counted
    }
    $db = new PDO(
        "mysql:host={$config['host']};dbname={$config['database']};charset=utf8mb4",
        $config['user'],
        $config['password'],
        [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES => false, PDO::ATTR_TIMEOUT => 3]
    );
    $day = (new DateTime('now', new DateTimeZone('Europe/Stockholm')))->format('Y-m-d');

    // Values are only ever sent apart from the SQL (prepared statements).
    $add = function (string $kind, string $name) use ($db, $day) {
        $db->prepare(
            'INSERT INTO tms_totals (day, kind, name, total) VALUES (?, ?, ?, 1)
             ON DUPLICATE KEY UPDATE total = LEAST(total + 1, ' . MAX_VIEWS . ')'
        )->execute([$day, $kind, $name]);
    };

    // A click, not a page that opened.
    if (isset($_POST['click'])) {
        if ($device !== 'bot' && in_array($_POST['click'], CLICKS, true)) {
            $add('click', $_POST['click']);
        }
        exit;
    }

    $db->prepare(
        'INSERT INTO tms_views (day, page, device, views) VALUES (?, ?, ?, 1)
         ON DUPLICATE KEY UPDATE views = LEAST(views + 1, ' . MAX_VIEWS . ')'
    )->execute([$day, $page, $device]);

    // The rest is counted once per visit, when it starts.
    if ($device === 'bot' || ($_POST['visit'] ?? '') !== '1') {
        exit;
    }
    $source = source_site($_POST['from'] ?? '');
    if ($source !== null) {
        $known = $db->prepare('SELECT COUNT(*), COALESCE(SUM(source = ?), 0) FROM tms_sources WHERE day = ?');
        $known->execute([$source, $day]);
        [$total, $exists] = $known->fetch(PDO::FETCH_NUM);
        if ($exists > 0 || $total < MAX_SOURCES) {
            $db->prepare(
                'INSERT INTO tms_sources (day, source, views) VALUES (?, ?, 1)
                 ON DUPLICATE KEY UPDATE views = LEAST(views + 1, ' . MAX_VIEWS . ')'
            )->execute([$day, $source]);
        }
    }
    $add('visit', $page);
    $add('system', system_name($agent));
    $add('language', language($_SERVER['HTTP_ACCEPT_LANGUAGE'] ?? ''));
} catch (Throwable $error) {
    error_log('TMS count: ' . $error->getMessage());
}
