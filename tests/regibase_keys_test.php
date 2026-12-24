<?php
/**
 * Regression test: a password saved from NetBase can be opened in RegiBase.
 *
 * - RegiBase gives a collection a key of its own the first time it is shared with
 *   its secrets. The owner's page opens it with the master key (key_wrap) and
 *   reads and writes the secrets with it, not with the master key.
 * - A master key can be changed while somebody is signed in. What was sealed with
 *   the old one after that opened nowhere again.
 *
 * RegiBase is played here: its service, and what its page does with a value.
 *
 * Run: php tests/regibase_keys_test.php
 */
namespace OCP {
	if (!interface_exists(IConfig::class)) { interface IConfig {} }
	if (!interface_exists(ISession::class)) { interface ISession {} }
	class Server {
		public static array $has = [];
		public static function get(string $c) { return self::$has[$c]; }
	}
}
namespace OCP\App { interface IAppManager {} }

namespace OCA\RegiBase\Service {
	/** One collection (1), its records, and what RegiBase's own service says of them. */
	class RegiBaseService {
		public array $collection = ['id' => 1, 'is_owner' => true, 'key_wrap' => null, 'fields' => [['key' => 'host', 'label' => 'Host'], ['key' => 'pw', 'label' => 'Password', 'secret' => true]]];
		public array $rows = [];
		public function getCollection(string $u, int $id): array { return $this->collection; }
		public function listRecords(string $u, int $id): array { return array_values($this->rows); }
		public function createRecord(string $u, int $c, array $data): array { $id = count($this->rows) + 1; return $this->rows[$id] = ['id' => $id, 'data' => $data]; }
		public function updateRecord(string $u, int $id, array $data): array { return $this->rows[$id] = ['id' => $id, 'data' => $data]; }
	}
}

namespace {
	use OCA\NetBase\Service\RegiBaseBridge;
	use OCA\RegiBase\Service\RegiBaseService;

	require __DIR__ . '/../lib/Service/RegiBaseBridge.php';

	class FakeConfig implements OCP\IConfig {
		public array $values = [];
		public function getUserValue($uid, $app, $key, $default = '') { return $uid === 'u' && $app === 'regibase' ? ($this->values[$key] ?? $default) : $default; }
	}
	class FakeSession implements OCP\ISession {
		public array $data = [];
		public function get($k) { return $this->data[$k] ?? null; }
		public function set($k, $v) { $this->data[$k] = $v; }
		public function remove($k) { unset($this->data[$k]); }
	}

	// What RegiBase's page does (js/regibase.js, rbcrypto): AES-256-GCM, "rbenc1:<iv>:<ciphertext and tag>".
	$encrypt = static function (string $key, string $plain): string {
		$iv = random_bytes(12);
		$ct = openssl_encrypt($plain, 'aes-256-gcm', $key, OPENSSL_RAW_DATA, $iv, $tag);
		return 'rbenc1:' . base64_encode($iv) . ':' . base64_encode($ct . $tag);
	};
	$decrypt = static function (string $key, string $value): ?string {
		[$prefix, $iv, $ct] = explode(':', $value) + ['', '', ''];
		$ct = base64_decode($ct);
		$plain = openssl_decrypt(substr($ct, 0, -16), 'aes-256-gcm', $key, OPENSSL_RAW_DATA, base64_decode($iv), substr($ct, -16));
		return $plain === false ? null : $plain;
	};
	$setKey = static function (FakeConfig $config, string $password) use ($encrypt): string {
		$salt = random_bytes(16);
		$key = hash_pbkdf2('sha256', $password, $salt, 100000, 32, true);
		$config->values = ['enc_enabled' => '1', 'enc_salt' => base64_encode($salt), 'enc_kdf_iter' => '100000', 'enc_verifier' => $encrypt($key, 'regibase-ok')];
		return $key;
	};

	$fail = 0;
	$check = static function (string $name, bool $ok, $got = '') use (&$fail): void {
		echo ($ok ? 'PASS' : 'FAIL') . "  $name" . ($ok ? '' : '  (' . json_encode($got) . ')') . "\n";
		if (!$ok) { $fail++; }
	};

	$config = new FakeConfig();
	$regibase = new RegiBaseService();
	\OCP\Server::$has = [
		RegiBaseService::class => $regibase,
		\OCP\App\IAppManager::class => new class implements \OCP\App\IAppManager { public function isInstalled(string $a): bool { return true; } },
	];
	$bridge = (new ReflectionClass(RegiBaseBridge::class))->newInstanceWithoutConstructor();
	foreach (['config' => $config, 'session' => new FakeSession()] as $k => $v) { (new ReflectionProperty(RegiBaseBridge::class, $k))->setValue($bridge, $v); }

	// ---- a collection under the master key
	$master = $setKey($config, 'first');
	$bridge->unlock('u', 'first');
	$bridge->saveRecord('u', 1, ['host' => 'a.example', 'pw' => 'one']);
	$check('a password saved here opens in RegiBase', $decrypt($master, $regibase->rows[1]['data']['pw']) === 'one');
	$check('and here', $bridge->records('u', 1)[0]['values']['pw'] === 'one');

	// ---- a collection with a key of its own
	$own = random_bytes(32);
	$regibase->collection['key_wrap'] = $encrypt($master, base64_encode($own));
	$regibase->rows = [1 => ['id' => 1, 'data' => ['host' => 'a.example', 'pw' => $encrypt($own, 'two')]]];
	$r = $bridge->records('u', 1)[0];
	$check('a password under the collection\'s own key is read', $r['values']['pw'] === 'two' && $r['locked'] === [], $r);
	$bridge->saveRecord('u', 1, ['host' => 'b.example', 'pw' => 'three']);
	$check('one saved here opens in RegiBase with that key', $decrypt($own, $regibase->rows[2]['data']['pw']) === 'three');
	// Until now such a password was put under the master key. NetBase could use it, and still has to.
	$regibase->rows = [1 => ['id' => 1, 'data' => ['host' => 'a.example', 'pw' => $encrypt($master, 'four')]]];
	$check('one saved by an earlier version can still be used', $bridge->records('u', 1)[0]['values']['pw'] === 'four');

	// ---- the master key is changed while the session goes on
	$regibase->collection['key_wrap'] = null;
	$check('the key is held', $bridge->unlocked());
	$new = $setKey($config, 'second');
	$regibase->rows = [1 => ['id' => 1, 'data' => ['host' => 'a.example', 'pw' => $encrypt($new, 'five')]]];
	$check('a key that has been changed since is no longer held', !$bridge->unlocked());
	try {
		$bridge->saveRecord('u', 1, ['host' => 'a.example', 'pw' => 'six'], 1);
	} catch (\RuntimeException $e) {
	}
	$check('nothing is sealed with it', $decrypt($new, $regibase->rows[1]['data']['pw']) === 'five');
	$bridge->unlock('u', 'second');
	$check('with the new one everything is there again', $bridge->records('u', 1)[0]['values']['pw'] === 'five');

	echo $fail === 0 ? "\nall good\n" : "\n$fail failed\n";
	exit($fail === 0 ? 0 : 1);
}
