<?php
/**
 * Regression test: a saved connection that is edited stays whole.
 *
 * - Its type can be changed from one kind to another, and each kind may have a
 *   collection of its own with fields of its own names. The record stays where it
 *   is, so it has to be written in that collection's terms.
 * - Everything the form does not show is carried over from what is stored. If that
 *   cannot be read, nothing may be written: RegiBase replaces the whole record.
 *
 * Run: php tests/connection_save_test.php
 */
namespace OCP {
	if (!interface_exists(IConfig::class)) { interface IConfig {} }
	if (!interface_exists(ISession::class)) { interface ISession {} }
	class Server { public static $regibase; public static function get(string $c) { return self::$regibase; } }
}
namespace OCP\Files {
	interface IRootFolder {}
	interface File {}
	class NotFoundException extends \Exception {}
}
namespace OCP\Security { interface ICrypto {} }

namespace OCA\RegiBase\Service {
	class RegiBaseService {
		public array $collections = [];
		public array $rows = [];
		public bool $broken = false;
		public function isInstalled(): bool { return true; }
		public function listCollections(string $u): array { return array_values($this->collections); }
		public function getCollection(string $u, int $id): array { return $this->collections[$id]; }
		public function listRecords(string $u, int $id): array { return array_values(array_filter($this->rows, static fn (array $r): bool => $r['collection'] === $id)); }
		public function getRecord(string $u, int $id): array {
			if ($this->broken) { throw new \RuntimeException('database is locked'); }
			return $this->rows[$id];
		}
		public function updateRecord(string $u, int $id, array $data): array { $this->rows[$id]['data'] = $data; return $this->rows[$id]; }
	}
}

namespace {
	use OCA\NetBase\Service\EndpointService;
	use OCA\NetBase\Service\RegiBaseBridge;
	use OCA\NetBase\Service\ToolService;
	use OCA\RegiBase\Service\RegiBaseService;

	$lib = __DIR__ . '/../lib/Service';
	foreach (['ToolService', 'RegiBaseBridge', 'EndpointService'] as $c) { require "$lib/$c.php"; }

	class Settings implements \OCP\IConfig {
		public array $user = [];
		public function getAppValue($a, $k, $d = '') { return $d; }
		public function getUserValue($u, $a, $k, $d = '') { return $this->user[$k] ?? $d; }
		public function setUserValue($u, $a, $k, $v) { $this->user[$k] = $v; }
	}
	$make = static function (string $class, array $with) {
		$o = (new ReflectionClass($class))->newInstanceWithoutConstructor();
		foreach ($with as $k => $v) { (new ReflectionProperty($class, $k))->setValue($o, $v); }
		return $o;
	};
	$fail = 0;
	$check = static function (string $name, bool $ok, $got = '') use (&$fail): void {
		echo ($ok ? 'PASS' : 'FAIL') . "  $name" . ($ok ? '' : '  (' . json_encode($got, JSON_UNESCAPED_UNICODE) . ')') . "\n";
		if (!$ok) { $fail++; }
	};

	$regibase = \OCP\Server::$regibase = new RegiBaseService();
	$fields = static fn (array $keys): array => array_map(static fn (string $k): array => ['key' => ltrim($k, '*'), 'label' => $k, 'secret' => $k[0] === '*'], $keys);
	$regibase->collections = [
		1 => ['id' => 1, 'name' => 'Servers', 'fields' => $fields(['title', 'art', 'srv', 'user', '*pw', 'memo'])], // built by hand
		2 => ['id' => 2, 'name' => 'FTP', 'fields' => $fields(['name', 'kind', 'host', 'port', 'username', '*password'])],
	];
	$sealed = 'rbenc1:AAAA:BBBB';
	$start = $regibase->rows = [7 => ['id' => 7, 'collection' => 1, 'data' => ['title' => 'Office', 'art' => 'ssh', 'srv' => '192.0.2.1', 'user' => 'root', 'pw' => $sealed, 'memo' => 'in the cellar']]];

	$config = new Settings();
	$config->user = [
		'conn_collection_ssh' => '1', 'conn_map_ssh' => json_encode(['name' => 'title', 'kind' => 'art', 'host' => 'srv', 'username' => 'user', 'password' => 'pw']),
		'conn_collection_ftp' => '2', 'conn_map_ftp' => json_encode(['name' => 'name', 'kind' => 'kind', 'host' => 'host', 'port' => 'port', 'username' => 'username', 'password' => 'password']),
	];
	$tools = $make(ToolService::class, ['config' => $config]);
	$session = new class implements \OCP\ISession { public function get($k) { return null; } };
	$bridge = $make(RegiBaseBridge::class, ['config' => $config, 'session' => $session]);
	$service = $make(EndpointService::class, ['regibase' => $bridge, 'tools' => $tools, 'config' => $config]);

	// The form sends no "secret": the password is to be kept.
	$shown = $service->save('u', ['kind' => 'ftp', 'name' => 'Office files', 'host' => '192.0.2.9', 'port' => 21, 'username' => 'ftpuser'], 7);
	$check('the record is written under the names of its own collection', $regibase->rows[7]['data'] === ['title' => 'Office files', 'art' => 'ftp', 'srv' => '192.0.2.9', 'user' => 'ftpuser', 'pw' => $sealed, 'memo' => 'in the cellar'], $regibase->rows[7]['data']);
	$check('and is shown as it was saved', [$shown['kind'], $shown['host'], $shown['name'], $shown['hasSecret']] === ['ftp', '192.0.2.9', 'Office files', true], $shown);

	$regibase->rows = $start;
	$regibase->broken = true;
	$said = '';
	try {
		$service->save('u', ['kind' => 'ssh', 'name' => 'Office', 'host' => '192.0.2.1', 'username' => 'root'], 7);
	} catch (\Throwable $e) {
		$said = $e->getMessage();
	}
	$check('a record that cannot be read is not written over', $regibase->rows === $start && $said !== '', $regibase->rows[7]['data']);

	echo $fail === 0 ? "\nall good\n" : "\n$fail failed\n";
	exit($fail === 0 ? 0 : 1);
}
