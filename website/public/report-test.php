<?php
// A short test of what the site can do, for the report mailbox. Removed right after.
header('Content-Type: application/json');
header('Cache-Control: no-store, no-cache');
$private = dirname(__DIR__, 2) . '/httpd.private';
$file = "$private/tms-test-" . bin2hex(random_bytes(6));
$wrote = @file_put_contents($file, 'x') === 1;
$read = $wrote && @file_get_contents($file) === 'x';
echo json_encode([
  'php' => PHP_VERSION,
  'open_basedir' => ini_get('open_basedir') !== '',
  'post_max_size' => ini_get('post_max_size'),
  'memory_limit' => ini_get('memory_limit'),
  'max_execution_time' => ini_get('max_execution_time'),
  'private' => ['exists' => is_dir($private), 'write' => $wrote, 'read' => $read, 'delete' => $wrote && @unlink($file), 'mkdir' => @mkdir("$file-d") && @rmdir("$file-d")],
  'custom_header' => isset($_SERVER['HTTP_X_TMS_KEY']),
  'length_header' => isset($_SERVER['CONTENT_LENGTH']),
  'bytes' => strlen((string) file_get_contents('php://input')),
  'time' => microtime(true),
]);
