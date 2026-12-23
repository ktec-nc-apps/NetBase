<?php
/**
 * What device windows keep on the server between requests: a page's own cookies
 * and storage, the device's cookies, and its password. A page's requests come
 * several at once, so every file is read while another request writes it.
 *
 *  - a reader gets all of the old or all of the new, never a part;
 *  - no change made at the same time as another is lost;
 *  - a file that cannot be written whole (a full disk) leaves the old one;
 *  - one that cannot be read any more is dropped instead of failing the page;
 *  - what nobody has used for long goes with the daily job.
 *
 * Run: php tests/device_state_test.php   (needs nothing but PHP; the full disk
 * is tried where a small file system may be mounted, as root)
 */

namespace OCP { interface IConfig {} interface IL10N {} }
namespace OCP\Security { interface ICrypto {} }
namespace Psr\Log { interface LoggerInterface {} }
namespace OCP\AppFramework\Http { interface IOutput {} }
namespace OCA\NetBase\Service { class DiscoveryService { public function interfaces() { return []; } } class ToolService { public function reach($h) {} } class DeviceDiagService {} }
namespace OCA\NetBase\Db { class DeviceMapper {} }

namespace {
	require __DIR__ . '/../lib/Service/DeviceCompatService.php';
	require __DIR__ . '/../lib/Service/ProxyService.php';

	class Config implements \OCP\IConfig { public function getSystemValueString($k, $d = '') { return 'secret'; } public function getAppValue($a, $k, $d = '') { return $d; } }
	class Crypto implements \OCP\Security\ICrypto {
		public function calculateHMAC($m, $k = '') { return hash_hmac('sha256', $m, $k, true); }
		public function encrypt($s) { return md5($s) . '|' . base64_encode($s); }
		public function decrypt($s) { [$h, $b] = explode('|', $s . '|'); $t = (string)base64_decode($b); if (md5($t) !== $h) { throw new \Exception('HMAC does not match.'); } return $t; }
	}
	class L implements \OCP\IL10N { public function t($s, $a = []) { return $s; } }
	class Log implements \Psr\Log\LoggerInterface {}
	$proxy = new \OCA\NetBase\Service\ProxyService(new \OCA\NetBase\Service\DiscoveryService(), new \OCA\NetBase\Db\DeviceMapper(), new \OCA\NetBase\Service\ToolService(), new Crypto(), new Config(), new L(), new Log());
	$call = fn (string $method, ...$a) => (new \ReflectionMethod($proxy, $method))->invoke($proxy, ...$a);
	$base = 'http://192.168.1.20';

	if (($argv[1] ?? '') === 'write') {
		// One of the writers: $argv[2] is its number.
		for ($i = 0; $i < 300; $i++) {
			$proxy->keepPageValue('u', $base, 'T', 'l', "w{$argv[2]}-" . $i % 20, str_repeat((string)$argv[2], 3000));
			$call('saveCookies', 'u', $base, ["192.168.1.20\tFALSE\t/\tFALSE\t0\tw{$argv[2]}-" . $i % 20 . "\t" . str_repeat('v', 2000)]);
			$proxy->rememberAuth($base, 'u', 'admin', str_repeat('p', 5000 + $i));
		}
		exit(0);
	}

	$fail = 0;
	$check = static function (string $name, bool $ok, $got = null) use (&$fail): void {
		echo ($ok ? 'PASS' : 'FAIL') . '  ' . $name . ($ok || $got === null ? '' : '   got ' . json_encode($got)) . "\n";
		if (!$ok) { $fail++; }
	};
	if (getenv('NB_STATE_DIR') === false) {
		// Again, with a temporary folder of its own for everything below.
		$dir = sys_get_temp_dir() . '/nbstate-' . getmypid();
		mkdir($dir);
		putenv("NB_STATE_DIR=$dir");
		passthru(escapeshellarg(PHP_BINARY) . ' -d sys_temp_dir=' . escapeshellarg($dir) . ' ' . escapeshellarg(__FILE__), $code);
		exec('rm -rf ' . escapeshellarg($dir));
		exit($code);
	}
	$dir = sys_get_temp_dir();

	// ---- read while written
	$proxy->keepPageValue('u', $base, 'T', 'c', 'session', 'KEPT');
	$call('saveCookies', 'u', $base, ["192.168.1.20\tFALSE\t/\tFALSE\t0\tSID\tKEPT"]);
	$proxy->rememberAuth($base, 'u', 'admin', 'pw');
	$writers = [];
	foreach ([1, 2] as $n) {
		$writers[] = proc_open([PHP_BINARY, '-d', "sys_temp_dir=$dir", __FILE__, 'write', (string)$n], [], $pipes);
	}
	$bad = ['page' => 0, 'cookies' => 0, 'password' => 0];
	$reads = 0;
	do {
		$reads++;
		try { if (($proxy->pageStore('u', $base, 'T')['c']['session'] ?? '') !== 'KEPT') { $bad['page']++; } } catch (\Throwable) { $bad['page']++; }
		if (!str_contains(implode("\n", $call('loadCookies', 'u', $base)), "SID\tKEPT")) { $bad['cookies']++; }
		if (($call('recallAuth', $base, 'u')['user'] ?? '') !== 'admin') { $bad['password']++; }
	} while (array_filter($writers, fn ($w) => proc_get_status($w)['running']));
	array_map('proc_close', $writers);
	$check("a page's storage is never read half-written ($reads reads)", $bad['page'] === 0, $bad['page']);
	$check("nor a device's cookies, which would sign it out", $bad['cookies'] === 0, $bad['cookies']);
	$check('nor its password, which would be asked for again', $bad['password'] === 0, $bad['password']);
	$kept = $proxy->pageStore('u', $base, 'T')['l'];
	$check('no change made at the same time is lost', count($kept) === 40, count($kept));
	$check('nor a cookie', count($call('loadCookies', 'u', $base)) === 41, count($call('loadCookies', 'u', $base)));

	// ---- a file that cannot be read any more
	$file = glob("$dir/netbase-proxy/*.page")[0];
	file_put_contents($file, 'nonsense');
	$answer = null;
	try { $answer = $proxy->pageStore('u', $base, 'T'); } catch (\Throwable $e) { $answer = $e->getMessage(); }
	$check('a damaged file costs the page its storage, not the page', is_array($answer) && $answer['c'] === [], $answer);
	try { file_put_contents($file, 'nonsense'); $proxy->keepPageValue('u', $base, 'T', 'c', 'a', '1'); } catch (\Throwable) {}
	$check('and is written anew', ($proxy->pageStore('u', $base, 'T')['c']['a'] ?? '') === '1');

	// ---- what nobody has used for long
	if (method_exists($proxy, 'tidy')) {
		$proxy->lastPage('T', 'x');
		$age = function (string $end, int $days) use ($dir): void { foreach (glob("$dir/netbase-proxy/*.$end") as $f) { touch($f, time() - $days * 86400); } };
		$has = fn (string $end): bool => (glob("$dir/netbase-proxy/*.$end") ?: []) !== [];
		$age('page-at', 2);
		foreach (['auth', 'cookies', 'page'] as $end) { $age($end, 60); }
		$proxy->tidy();
		$check('what belonged to a window goes the day after', !$has('page-at'));
		$check('a password, cookies and storage are kept for months', $has('auth') && $has('cookies') && $has('page'));
		$call('recallAuth', $base, 'u');
		foreach (['cookies', 'page'] as $end) { $age($end, 91); }
		$proxy->tidy();
		$check('and then go', !$has('cookies') && !$has('page'));
		$check('one still in use counts from its last use', $has('auth') && filemtime(glob("$dir/netbase-proxy/*.auth")[0]) > time() - 60);
	} else {
		$check('what nobody has used for long goes', false, 'nothing drops it');
	}

	// ---- a full disk
	$small = "$dir/netbase-proxy";
	exec('rm -rf ' . escapeshellarg($small));
	mkdir($small);
	exec('mount -t tmpfs -o size=64k none ' . escapeshellarg($small) . ' 2>/dev/null', $o, $code);
	if ($code !== 0) {
		echo "SKIP  a full disk (no file system may be mounted here)\n";
	} else {
		$proxy->rememberAuth($base, 'u', 'admin', 'pw');
		$proxy->keepPageValue('u', $base, 'T', 'c', 'session', 'KEPT');
		@file_put_contents("$small/filler", str_repeat('x', 65536));
		$proxy->keepPageValue('u', $base, 'T', 'l', 'big', str_repeat('y', 30000));
		$proxy->rememberAuth($base, 'u', 'admin', str_repeat('p', 20000));
		$after = null;
		try { $after = $proxy->pageStore('u', $base, 'T')['c']['session'] ?? null; } catch (\Throwable) {}
		$check('on a full disk what was kept stays', $after === 'KEPT' && ($call('recallAuth', $base, 'u')['password'] ?? '') === 'pw', $after);
		$check('and nothing half-written is left behind', glob("$small/new-*") === []);
		exec('umount ' . escapeshellarg($small));
	}
	echo $fail ? "$fail FAILED\n" : "all passed\n";
	exit($fail ? 1 : 0);
}
