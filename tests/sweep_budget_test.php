<?php
/**
 * Regression test: a sweep must keep within the kernel's neighbour table.
 *
 * With the usual gc_thresh3 of 1024 a /16 sweep sent ~1500 addresses a second; the entries of
 * addresses that do not answer stay for ~3.4 s, so ~5000 were wanted at once, the kernel found the
 * table full (tens of thousands of times) and a device that answers ARP but is never talked to — a
 * second NVR500 here — was never listed. DiscoveryService::sweepBudget() gives the slice size and
 * the rate; ScanService::stepSweep() has to use both.
 *
 * Run: php tests/sweep_budget_test.php
 */
require_once __DIR__ . '/../lib/Service/DiscoveryService.php';
$fail = 0;
$ok = static function (bool $c, string $m) use (&$fail): void { echo ($c ? 'ok   ' : 'FAIL ') . $m . "\n"; if (!$c) { $fail++; } };

$b = \OCA\NetBase\Service\DiscoveryService::sweepBudget(1024);
$ok($b['chunk'] === 409, 'a table of 1024: a slice of 409 addresses (40 %), got ' . $b['chunk']);
$ok($b['rate'] > 200 && $b['rate'] < 250, 'a table of 1024: about 226 addresses a second, got ' . round($b['rate']));
// what is in the table at once at that pace: the rate times the 3.4 s an unanswered entry stays
$ok($b['rate'] * 3.4 <= 1024 * 0.76, 'what the sweep leaves in the table at once stays within 76 % of it');
$ok($b['chunk'] <= 1024 * 0.4 + 1, 'a slice fits the table with room to spare');

$big = \OCA\NetBase\Service\DiscoveryService::sweepBudget(16384);
$ok($big['chunk'] === 6553 && $big['rate'] > 3600, 'a table of 16384: bigger slices and a faster pace (' . $big['chunk'] . ', ' . round($big['rate']) . ')');
$ok($big['rate'] > 1500, 'with a big table the default pace of 1500 a second is not held back');

$tiny = \OCA\NetBase\Service\DiscoveryService::sweepBudget(1);
$ok($tiny['chunk'] >= 64 && $tiny['rate'] >= 60, 'a nonsense limit still gives a slice and a pace (' . $tiny['chunk'] . ', ' . round($tiny['rate']) . ')');

// the sweep uses it
$src = file_get_contents(__DIR__ . '/../lib/Service/ScanService.php');
$pos = strpos($src, 'function stepSweep('); $brace = strpos($src, '{', $pos); $depth = 0; $end = $brace;
for ($i = $brace, $n = strlen($src); $i < $n; $i++) { if ($src[$i] === '{') { $depth++; } elseif ($src[$i] === '}') { $depth--; if ($depth === 0) { $end = $i; break; } } }
$body = substr($src, $brace, $end - $brace + 1);
$ok(str_contains($body, 'DiscoveryService::sweepBudget(') && preg_match('/\$chunk\s*=\s*min\([^;]*\$budget\[.chunk.\]/', $body) === 1, 'stepSweep caps the slice by the budget');
$ok(str_contains($body, "\$budget['rate']"), 'stepSweep waits for the table to drain at the budget rate');
$ok(str_contains($body, 'neighbourFulls()') && str_contains($body, "\$queue['shrink']"), 'stepSweep notices a full table and does the slice again, smaller');

$ok(\OCA\NetBase\Service\DiscoveryService::PRIME_BATCH <= 16, 'ARP requests go out a few at a time, not in bursts a printer drops (' . \OCA\NetBase\Service\DiscoveryService::PRIME_BATCH . ')');
$disc = file_get_contents(__DIR__ . '/../lib/Service/DiscoveryService.php');
$ok(str_contains($disc, '$batchSize = self::PRIME_BATCH;'), 'primeNeighbours uses that batch size');

exit($fail ? 1 : 0);
