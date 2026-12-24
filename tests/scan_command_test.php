<?php
/**
 * Regression test: what `occ netbase:scan` prints is what this sweep found.
 *
 * - Devices of a network that was not swept keep their "online" mark (a scan of
 *   one LAN no longer sets another LAN's devices offline), so the command has to
 *   leave them out itself, as the page does.
 * - A sweep that breaks off has put the marks back to what they were. Its list is
 *   the old one, and must not be passed off as a result.
 *
 * Run: php tests/scan_command_test.php   (NC_ROOT=/var/www/nextcloud by default)
 */
$nc = getenv('NC_ROOT') ?: '/var/www/nextcloud';
require $nc . '/3rdparty/autoload.php';
require $nc . '/lib/composer/autoload.php';
foreach (['Db/ScanEntity', 'Db/DeviceEntity', 'Service/ScanService', 'Command/Scan'] as $f) { require_once __DIR__ . "/../lib/$f.php"; }

use OCA\NetBase\Command\Scan;
use OCA\NetBase\Db\ScanEntity;
use OCA\NetBase\Service\ScanService;
use Symfony\Component\Console\Tester\CommandTester;

/** Two LANs on file, both online; the first is swept. */
class Sweep extends ScanService {
	public string $state = 'done';
	public function __construct() {}
	public function start(?string $userId, array $targets, array $options = []): ScanEntity {
		$scan = new ScanEntity();
		$scan->setId(1);
		$scan->setTargets(json_encode($targets));
		return $scan;
	}
	public function step(int $scanId, float $budget = 3.0): array {
		$scan = $this->start(null, ['192.168.20.0/24']);
		$scan->setState($this->state);
		$scan->setMessage($this->state === 'done' ? null : 'the socket went away');
		$device = static fn (string $ip): array => ['ip' => $ip, 'mac' => '', 'hostname' => "host-$ip", 'label' => null, 'type' => 'pc', 'vendor' => '', 'online' => true, 'ports' => [22]];
		return ['scan' => $scan->jsonSerialize(), 'devices' => [$device('192.168.20.5'), $device('192.168.40.7')]];
	}
}

$fail = 0;
$check = static function (string $name, bool $ok, $got = '') use (&$fail): void {
	echo ($ok ? 'PASS' : 'FAIL') . "  $name" . ($ok ? '' : '  (' . json_encode($got) . ')') . "\n";
	if (!$ok) { $fail++; }
};
$run = static function (string $state, array $options): array {
	$sweep = new Sweep();
	$sweep->state = $state;
	$t = new CommandTester(new Scan($sweep));
	$code = $t->execute(['--target' => ['192.168.20.0/24']] + $options, ['capture_stderr_separately' => true]);
	return [$code, $t->getDisplay(), $t->getErrorOutput()];
};

[$code, $out] = $run('done', ['--json' => true]);
$check('the list holds the devices of the range that was swept', $code === 0 && array_column(json_decode($out, true), 'ip') === ['192.168.20.5'], [$code, $out]);
[$code, $out] = $run('done', []);
$check('so does the table, and the number above it', str_contains($out, '1 devices') && str_contains($out, 'host-192.168.20.5') && !str_contains($out, '192.168.40.7'), $out);
[$code, $out, $err] = $run('error', ['--json' => true]);
$check('a sweep that broke off ends with an error, not with the old list', $code !== 0 && $out === '' && str_contains($err, 'the socket went away'), [$code, $out, $err]);

echo $fail === 0 ? "\nall good\n" : "\n$fail failed\n";
exit($fail === 0 ? 0 : 1);
