<?php
/**
 * A scan that does not get to the end leaves nothing offline that it had not
 * looked at: stopped by hand, ended by an error, or left behind when its page
 * was closed. The device list and the scans are kept in memory here.
 *
 * Run: php tests/scan_restore_test.php   (NC_ROOT=/var/www/nextcloud by default; only classes are read)
 */
$nc = getenv('NC_ROOT') ?: '/var/www/nextcloud';
$src = getenv('NBSRC') ?: dirname(__DIR__);
require $nc . '/lib/composer/autoload.php';
require $nc . '/3rdparty/autoload.php';
spl_autoload_register(function ($c) use ($src) {
	if (str_starts_with($c, 'OCA\\NetBase\\') && is_file($f = $src . '/lib/' . strtr(substr($c, 12), '\\', '/') . '.php')) { require $f; }
});

use OCA\NetBase\Db\DeviceEntity;
use OCA\NetBase\Db\ScanEntity;
use OCA\NetBase\Service\ScanService;

final class Devices extends OCA\NetBase\Db\DeviceMapper {
	public array $rows = [];
	public function __construct() {}
	public function add(int $id, string $ip, bool $online): void { $d = new DeviceEntity(); $d->setId($id); $d->setIp($ip); $d->setOnline($online); $d->setLastSeen(1000 + $id); $this->rows[$id] = $d; }
	public function findAll(int $limit = 5000): array { return array_values($this->rows); }
	public function markOffline(array $ids): void { foreach ($ids as $i) { $this->rows[$i]->setOnline(false); } }
	public function markOnlineAgain(array $ids): void { foreach ($ids as $i) { $this->rows[$i]->setOnline(true); } }
	public function keepRecentlyHeard(int $since): void {}
	public function duplicateIps(): array { return []; }
	public function findParked(): array { return []; }
	public function online(): string { return implode(',', array_keys(array_filter($this->rows, fn ($d) => $d->getOnline()))); }
}
final class Scans extends OCA\NetBase\Db\ScanMapper {
	public array $rows = [];
	public function __construct() {}
	public function insert(\OCP\AppFramework\Db\Entity $e): \OCP\AppFramework\Db\Entity { $e->setId(count($this->rows) + 1); return $this->rows[$e->getId()] = $e; }
	public function update(\OCP\AppFramework\Db\Entity $e): \OCP\AppFramework\Db\Entity { return $e; }
	public function find(int $id): ?ScanEntity { return $this->rows[$id] ?? null; }
	public function standing(int $since): array { return array_values(array_filter($this->rows, fn ($s) => $s->getState() === 'running' && $s->getUpdated() < $since)); }
}

$fail = 0;
$check = function (string $what, bool $ok, $got = null) use (&$fail): void {
	echo ($ok ? 'PASS  ' : 'FAIL  ') . $what . ($ok ? '' : '   got ' . json_encode($got)) . "\n";
	if (!$ok) { $fail++; }
};
/** A list with 1 and 2 online and 3 offline in the network scanned, and 4 online elsewhere. */
$make = function (): array {
	$devices = new Devices();
	$devices->add(1, '10.9.0.1', true); $devices->add(2, '10.9.0.2', true); $devices->add(3, '10.9.0.3', false); $devices->add(4, '10.8.0.1', true);
	$scans = new Scans();
	$service = (new ReflectionClass(ScanService::class))->newInstanceWithoutConstructor();
	$discovery = (new ReflectionClass(FakeDiscovery::class))->newInstanceWithoutConstructor();
	foreach (['devices' => $devices, 'scans' => $scans, 'discovery' => $discovery,
		'config' => (new StandIn(\OCP\IConfig::class))->make(['getAppValue' => fn ($a, $k, $d = '') => $d]),
		'logger' => new \Psr\Log\NullLogger()] as $name => $value) {
		(new ReflectionProperty(ScanService::class, $name))->setValue($service, $value);
	}
	return [$service, $devices, $scans];
};
class FakeDiscovery extends OCA\NetBase\Service\DiscoveryService {
	public function isLocalTarget(string $t): bool { return true; }
	public function interfaces(): array { throw new \RuntimeException('the network is not touched in this test'); }
	public function neighbours(?string $interface = null): array { throw new \RuntimeException('the network is not touched in this test'); }
}
/** An interface with the few methods a test needs; the others answer nothing. */
class StandIn {
	public function __construct(private string $iface) {}
	public function make(array $fn): object {
		$type = function (?ReflectionType $t): string { return $t === null ? '' : (string)$t; };
		$code = '';
		foreach ((new ReflectionClass($this->iface))->getMethods() as $m) {
			$ps = array_map(fn ($p) => $type($p->getType()) . ' ' . ($p->isPassedByReference() ? '&' : '') . ($p->isVariadic() ? '...' : '') . '$' . $p->getName() . ($p->isDefaultValueAvailable() ? '=' . var_export($p->getDefaultValue(), true) : ''), $m->getParameters());
			$r = $type($m->getReturnType());
			$code .= 'public function ' . $m->getName() . '(' . implode(',', $ps) . ')' . ($r !== '' ? ':' . $r : '') . '{' . ($r === 'void' ? '' : 'return ') . "(\$this->fn['" . $m->getName() . "'] ?? fn () => null)(...func_get_args());}";
		}
		return eval('return new class($fn) implements \\' . $this->iface . ' { public function __construct(public array $fn) {} ' . $code . ' };');
	}
}

[$s, $d, $all] = $make();
$scan = $s->start('admin', ['10.9.0.0/24'], ['portScan' => 'common']);
$check('a scan sets what it will look at offline first', $d->online() === '4', $d->online());
$s->cancel($scan->getId());
$check('stopped, it leaves online what was online', $d->online() === '1,2,4', $d->online());
$check('and does not say they were seen just now', $d->rows[1]->getLastSeen() === 1001, $d->rows[1]->getLastSeen());
$check('it is cancelled', $scan->getState() === 'cancelled', $scan->getState());

[$s, $d, $all] = $make();
$scan = $s->start('admin', ['10.9.0.0/24'], ['portScan' => 'common']);
$scan->setState('done');
$s->cancel($scan->getId());
$check('one that is through stays as it is', $d->online() === '4' && $scan->getState() === 'done', [$d->online(), $scan->getState()]);

[$s, $d, $all] = $make();
$scan = $s->start('admin', ['10.9.0.0/24'], ['portScan' => 'common']);
$scan->setPhase('arp');
$s->step($scan->getId());
$check('one that fails leaves online what was online', $scan->getState() === 'error' && $d->online() === '1,2,4', [$scan->getState(), $d->online()]);

[$s, $d, $all] = $make();
$left = $s->start('admin', ['10.9.0.0/24'], ['portScan' => 'common']);
$left->setUpdated(time() - 3600);
$next = $s->start('admin', ['10.8.0.0/24'], ['portScan' => 'common']);
$check('one left behind is ended by the next one', $left->getState() === 'cancelled' && $d->online() === '1,2', [$left->getState(), $d->online()]);
$check('which is not ended itself', $next->getState() === 'running');
$s->cancel($next->getId());
$check('and each puts back its own', $d->online() === '1,2,4', $d->online());

echo $fail ? "$fail FAILED\n" : "ALL PASS\n";
exit($fail ? 1 : 0);
