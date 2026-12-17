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

// the estimate told before a scan starts
$D = \OCA\NetBase\Service\DiscoveryService::class;
$ok(abs($D::sweepSeconds(65534, 1024, 1500) - 337) <= 20, 'a /16 on a table of 1024: about 337 s as measured on this server (' . $D::sweepSeconds(65534, 1024, 1500) . ')');
$ok($D::sweepSeconds(254, 1024, 1500) <= 2, 'a /24 takes a moment (' . $D::sweepSeconds(254, 1024, 1500) . ' s)');
$ok($D::sweepSeconds(65534, 16384, 1500) < 90, 'a /16 on a table of 16384 is as quick as the pace chosen (' . $D::sweepSeconds(65534, 16384, 1500) . ' s)');
$ok($D::sweepSeconds(65534, 16384, 200) > 350, 'a slow pace chosen by the person holds the sweep back (' . $D::sweepSeconds(65534, 16384, 200) . ' s)');
$scan = file_get_contents(__DIR__ . '/../lib/Service/ScanService.php');
$ok(str_contains($scan, "'seconds' => \$seconds") && str_contains($scan, "'slow' => \$seconds > 60"), 'the advice carries the estimate and whether it is worth telling');
$ok(str_contains($scan, "\$queue['missed'] = (int)(\$queue['missed'] ?? 0) + count(\$near);") && str_contains($scan, "\$out['scan']['missed']"), 'a slice that stayed unasked is counted and told when the scan ends');
$api = file_get_contents(__DIR__ . '/../lib/Controller/ApiController.php');
$ok(str_contains($api, 'public function scanAdvice(array $targets = [], string $pace = \'\')'), 'the advice is asked for with the pace');
$js = file_get_contents(__DIR__ . '/../js/netbase.js');
$ok(str_contains($js, 'advice && advice.slow && scanWhat') && !str_contains($js, 'but the kernel will log overflow warnings'), 'the page shows the estimate, and the old warning is gone');
$ok(str_contains($js, 'this.scan.missed > 0'), 'the page tells the addresses that may not have been asked for');

exit($fail ? 1 : 0);
