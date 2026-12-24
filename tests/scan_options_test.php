<?php
/**
 * Regression test: a scan started without saying which ports (occ netbase:scan) takes the
 * usual ones, and says so, without a warning in the log.
 *
 * Run: php tests/scan_options_test.php   (NC_ROOT=/var/www/nextcloud by default)
 */
$nc = getenv('NC_ROOT') ?: '/var/www/nextcloud';
require $nc . '/3rdparty/autoload.php';
require $nc . '/lib/composer/autoload.php';
foreach (['Db/ScanEntity', 'Db/DeviceEntity', 'Service/DiscoveryService', 'Service/ScanService'] as $f) { require_once __DIR__ . "/../lib/$f.php"; }

use OCA\NetBase\Service\DiscoveryService;
use OCA\NetBase\Service\ScanService;

$warnings = [];
set_error_handler(static function (int $no, string $text) use (&$warnings): bool { if (error_reporting() & $no) { $warnings[] = $text; } return true; });   // (not what "@" silences)
$scan = (new ReflectionClass(ScanService::class))->newInstanceWithoutConstructor();
(new ReflectionProperty(ScanService::class, 'discovery'))->setValue($scan, (new ReflectionClass(DiscoveryService::class))->newInstanceWithoutConstructor());
$options = static fn (array $in): array => (new ReflectionMethod(ScanService::class, 'normaliseOptions'))->invoke($scan, $in);

$fail = 0;
foreach ([
	'nothing said' => [['ports' => true, 'names' => true], 'common', DiscoveryService::FINGERPRINT_PORTS],
	'one that is not known' => [['portScan' => 'everything'], 'common', DiscoveryService::FINGERPRINT_PORTS],
	'the longer list' => [['portScan' => 'detailed'], 'detailed', DiscoveryService::DETAILED_PORTS],
	'the whole range' => [['portScan' => 'all'], 'all', []],
] as $name => [$in, $depth, $ports]) {
	$warnings = [];
	$got = $options($in);
	$ok = $got['portScan'] === $depth && ($got['portList'] ?? []) == $ports && $warnings === [];
	echo ($ok ? 'PASS' : 'FAIL') . "  $name" . ($ok ? '' : '  ' . json_encode([$got['portScan'], count($got['portList'] ?? []), $warnings])) . "\n";
	$fail += $ok ? 0 : 1;
}
echo $fail ? "$fail failed\n" : "ALL PASS\n";
exit($fail ? 1 : 0);
