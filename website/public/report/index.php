<?php
// The mailbox for reports about problems (app/media/reports.ts in TMS): takes a report only from a TMS whose report ID is
// on the list, and keeps it until the owner's own server collects it. The reports are locked; nothing here can open them.
//
// Its folder isn't on the web: httpd.private/tms-reports, with allowed.txt (one report ID per line, then a name) and
// inbox/. Without the list everything is refused.
declare(strict_types=1);

// The SHA-256 of the collector's key, which is long and random: the hash gives nothing away.
const COLLECTOR = 'a4bd95aedc7f9591b319de8fb274121562b81bf53b29cbcb19f52f1ace222345';
const MOST_BYTES = 4200000;
const MOST_PER_TMS = 20;
// Each TMS, collected ones too.
const MOST_PER_DAY = 10;
const MOST_REPORTS = 200;
const KEEP_DAYS = 30;

header('Content-Type: application/json');
header('Cache-Control: no-store, no-cache');
header('X-Robots-Tag: noindex');

function answer(int $status, array $body): never {
  http_response_code($status);
  echo json_encode($body);
  exit;
}

$folder = getenv('TMS_REPORTS_DIR') ?: dirname(__DIR__, 3) . '/httpd.private/tms-reports';
$inbox = "$folder/inbox";
if ($_SERVER['REQUEST_METHOD'] !== 'POST') answer(404, ['error' => 'Nothing here']);

$id = (string) ($_SERVER['HTTP_X_TMS_REPORT_ID'] ?? '');
$key = (string) ($_SERVER['HTTP_X_TMS_KEY'] ?? '');

function reports(string $inbox): array {
  return array_values(array_filter(@scandir($inbox) ?: [], fn($name) => preg_match('/^\d{10}-\d{4}-[0-9a-f]{12}\.tmsr$/', $name)));
}

// The owner's server: collecting (list, get, delete), and the list of who may send (allowed, allow).
if ($key !== '') {
  if (!hash_equals(getenv('TMS_REPORTS_COLLECTOR') ?: COLLECTOR, hash('sha256', $key))) answer(403, ['error' => 'No']);
  $do = $_GET['do'] ?? '';
  if ($do === 'list') answer(200, ['reports' => reports($inbox)]);
  if ($do === 'allowed') answer(200, ['allowed' => (string) @file_get_contents("$folder/allowed.txt")]);
  if ($do === 'allow') {
    if (!is_dir($folder) && !mkdir($folder, 0700, true)) answer(500, ['error' => 'No folder']);
    $list = (string) file_get_contents('php://input', false, null, 0, 100000);
    $saved = file_put_contents("$folder/allowed.part", $list) === strlen($list) && rename("$folder/allowed.part", "$folder/allowed.txt");
    answer($saved ? 200 : 500, ['ok' => $saved]);
  }
  $name = (string) ($_GET['name'] ?? '');
  if (!in_array($name, reports($inbox), true)) answer(404, ['error' => 'No such report']);
  if ($do === 'get') {
    header('Content-Type: application/octet-stream');
    header('Content-Length: ' . filesize("$inbox/$name"));
    readfile("$inbox/$name");
    exit;
  }
  if ($do === 'delete') answer(unlink("$inbox/$name") ? 200 : 500, []);
  answer(400, ['error' => 'What?']);
}

// A TMS sending one: only from the list.
$listed = false;
if (preg_match('/^tms-[0-9a-f]{40}$/', $id)) {
  foreach (@file("$folder/allowed.txt", FILE_IGNORE_NEW_LINES) ?: [] as $line) {
    if (hash_equals(strtok(trim($line), " \t") ?: '', $id)) $listed = true;
  }
}
if (!$listed) answer(403, ['error' => 'Not on the list']);

$code = (string) ($_SERVER['HTTP_X_TMS_REPORT_CODE'] ?? '');
if (!preg_match('/^\d{4}$/', $code)) answer(400, ['error' => 'No code']);
if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > MOST_BYTES) answer(413, ['error' => 'Too big']);
$body = file_get_contents('php://input', false, null, 0, MOST_BYTES + 1);
if ($body === false || strlen($body) > MOST_BYTES) answer(413, ['error' => 'Too big']);
if (!str_starts_with($body, "TMSR1\n")) answer(400, ['error' => 'Not a report']);

if (!is_dir($inbox) && !mkdir($inbox, 0700)) answer(500, ['error' => 'No room']);
foreach (reports($inbox) as $name) if ((int) $name < time() - KEEP_DAYS * 86400) @unlink("$inbox/$name");
$from = substr(hash('sha256', $id), 0, 12);
$kept = reports($inbox);
if (count($kept) >= MOST_REPORTS || count(array_filter($kept, fn($name) => str_ends_with($name, "-$from.tmsr"))) >= MOST_PER_TMS) {
  answer(429, ['error' => 'Too many waiting']);
}
// Counted per day, one at a time.
$count = fopen("$folder/today.json", 'c+');
if (!$count || !flock($count, LOCK_EX)) answer(500, ['error' => 'Not counted']);
$today = json_decode((string) stream_get_contents($count), true);
if (!is_array($today) || ($today['day'] ?? '') !== date('Y-m-d')) $today = ['day' => date('Y-m-d'), 'sent' => []];
if (($today['sent'][$from] ?? 0) >= MOST_PER_DAY) answer(429, ['error' => 'Enough for today']);
$today['sent'][$from] = ($today['sent'][$from] ?? 0) + 1;
ftruncate($count, 0);
rewind($count);
fwrite($count, json_encode($today));
fclose($count);
$name = time() . "-$code-$from.tmsr";
if (file_put_contents("$inbox/$name.part", $body) !== strlen($body) || !rename("$inbox/$name.part", "$inbox/$name")) {
  @unlink("$inbox/$name.part");
  answer(500, ['error' => 'Not saved']);
}
answer(200, ['ok' => true]);
