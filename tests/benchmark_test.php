<?php
/**
 * Regression test: BenchmarkService against stand-ins on this machine.
 *
 * A small web server is started on 127.0.0.1 for the length of the test, and
 * nothing outside is contacted. No Nextcloud is needed. The speed test must be
 * run on PHP 8.1 as well, the oldest version Nextcloud 30 to 32 take:
 *
 *   podman run --rm --network none -v "$PWD":/app:ro php:8.1-cli-alpine php /app/tests/benchmark_test.php
 *
 * Run: php tests/benchmark_test.php
 */
namespace OCP {
	if (!interface_exists(IConfig::class)) { interface IConfig {} }
}

namespace OCA\NetBase\Service {
	/** Nothing but this machine is asked for anything. */
	function curl_init(string $url) {
		return \curl_init(parse_url($url, PHP_URL_HOST) === '127.0.0.1' ? $url : 'http://127.0.0.1:1/');
	}

	/** A slow name server, on request: it delays the lookup and everything counted from the start after it (CURLINFO_CONNECT_TIME(3)). */
	function curl_getinfo($curl, ?int $option = null) {
		$value = $option === null ? \curl_getinfo($curl) : \curl_getinfo($curl, $option);
		return in_array($option, [CURLINFO_CONNECT_TIME, CURLINFO_NAMELOOKUP_TIME], true) ? $value + ($GLOBALS['slowLookup'] ?? 0.0) : $value;
	}
}

namespace {
	use OCA\NetBase\Service\BenchmarkService;
	use OCA\NetBase\Service\MlabService;
	use OCA\NetBase\Service\ToolService;

	foreach (['ToolService', 'MlabService', 'L10nService', 'BenchmarkService'] as $c) { require __DIR__ . "/../lib/Service/$c.php"; }

	class Settings implements \OCP\IConfig {
		public array $app = [];
		public function getAppValue($a, $k, $d = '') { return $this->app[$k] ?? $d; }
	}

	/** M-Lab behind a firewall: the list of servers comes, the measurement itself does not get through. */
	class Blocked extends MlabService {
		public function __construct() {}
		public function available(): bool { return true; }
		public function servers(): array { return [['machine' => 'mlab.example', 'city' => 'Tokyo', 'country' => 'JP', 'download' => 'wss://127.0.0.1:1/down', 'upload' => 'wss://127.0.0.1:1/up']]; }
		public function measure(string $direction, array $server, float $seconds, int $maxBytes, callable $emit): array {
			return ['bytes' => 0, 'seconds' => 0.0, 'mbps' => 0.0, 'server' => $server, 'remote' => null, 'error' => 'Could not reach the measurement server: no answer'];
		}
	}

	$fail = 0;
	$check = static function (string $name, bool $ok, string $got = '') use (&$fail): void {
		echo ($ok ? 'PASS' : 'FAIL') . "  $name" . ($ok ? '' : "  ($got)") . "\n";
		if (!$ok) { $fail++; }
	};
	echo 'PHP ' . PHP_VERSION . "\n";

	// The stand-in: /down?bytes=N gives N bytes, /up takes what it is sent.
	$dir = sys_get_temp_dir() . '/nb-bench-' . bin2hex(random_bytes(4));
	mkdir($dir, 0700);
	file_put_contents($dir . '/router.php', <<<'ROUTER'
<?php
switch (parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH)) {
	case '/down': for ($left = (int)$_GET['bytes']; $left > 0; $left -= 65536) { echo str_repeat('0', min($left, 65536)); } break;
	case '/moved': http_response_code(302); header('Location: /elsewhere?a=1'); echo 'moved'; break;
	case '/words': echo "One line\nLocation: nowhere\n"; break;
	case '/up': file_get_contents('php://input'); echo 'ok'; break;
	default: http_response_code(404); echo 'nothing here';
}
ROUTER);
	$probe = stream_socket_server('tcp://127.0.0.1:0');
	$port = (int)substr(strrchr(stream_socket_get_name($probe, false), ':'), 1);
	fclose($probe);
	$server = proc_open([PHP_BINARY, '-S', "127.0.0.1:$port", $dir . '/router.php'], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
	register_shutdown_function(static function () use ($server, $dir): void {
		proc_terminate($server);
		@unlink($dir . '/router.php');
		@rmdir($dir);
	});
	for ($i = 0; $i < 50 && ($c = @fsockopen('127.0.0.1', $port)) === false; $i++) { usleep(100000); }
	if ($c) { fclose($c); }
	$base = "http://127.0.0.1:$port";

	$config = new Settings();
	$config->app = ['speedtest_down' => "$base/down?bytes=", 'speedtest_up' => "$base/up", 'allow_self_targets' => 'yes'];
	$bench = (new ReflectionClass(BenchmarkService::class))->newInstanceWithoutConstructor();
	(new ReflectionProperty(BenchmarkService::class, 'config'))->setValue($bench, $config);
	$tools = (new ReflectionClass(ToolService::class))->newInstanceWithoutConstructor();
	(new ReflectionProperty(ToolService::class, 'config'))->setValue($tools, $config);
	(new ReflectionProperty(BenchmarkService::class, 'tools'))->setValue($bench, $tools);

	// ------------------------------------------------------------- speed test

	$seen = [];
	$error = '';
	try {
		$bench->speedTestStream(2, true, static function (array $s) use (&$seen): bool { $seen[] = $s; return true; }, 'cloudflare');
	} catch (\Throwable $e) {
		$error = get_class($e) . ': ' . $e->getMessage();
	}
	$last = $seen === [] ? [] : end($seen);
	$check('the live speed test comes to its end', ($last['phase'] ?? '') === 'done', $error . json_encode($last));
	$check('it has fetched what it was asked to', ($last['download']['bytes'] ?? 0) === 2000000, json_encode($last));
	$check('it has sent as much', ($last['upload']['bytes'] ?? 0) === 2000000, json_encode($last));

	(new ReflectionProperty(BenchmarkService::class, 'mlab'))->setValue($bench, new Blocked());
	$run = static function (string $via) use ($bench): array {
		$out = [];
		$bench->speedTestStream(2, true, static function (array $s) use (&$out): bool { $out[] = $s; return true; }, $via);
		return $out;
	};
	$r = $run('auto');
	$check('a blocked M-Lab leaves the other one to measure', end($r)['phase'] === 'done' && (end($r)['download']['bytes'] ?? 0) === 2000000 && end($r)['downloadError'] === null, json_encode(end($r)));
	$r = $run('mlab');
	$check('unless M-Lab was asked for by name', end($r)['phase'] === 'done' && end($r)['download'] === null && str_contains((string)end($r)['downloadError'], 'Could not reach'), json_encode(end($r)));
	$r = $bench->speedTest(2, true, 'auto');
	$check('the same when the result is asked for in one', ($r['download']['bytes'] ?? 0) === 2000000, json_encode($r));

	$latency = new ReflectionMethod(BenchmarkService::class, 'httpLatency');
	$slowLookup = 0.2;
	$r = $latency->invoke($bench, "$base/up");
	$check('the latency is the line, not the name server', $r !== null && $r['max'] < 100, json_encode($r));
	$slowLookup = 0.0;

	// ------------------------------------------------- where the time goes

	$r = $bench->httpTiming("$base/moved");
	$check('a redirect tells where to', $r['status'] === 302 && $r['location'] === "$base/elsewhere?a=1", json_encode($r));
	$r = $bench->httpTiming("$base/words");
	$check('a page that has the word in it is no redirect', $r['status'] === 200 && $r['location'] === null, json_encode($r));
	$before = memory_get_peak_usage();
	$r = $bench->httpTiming("$base/down?bytes=60000000");
	$check('a large file is timed without being kept', $r['bytes'] === 60000000 && memory_get_peak_usage() - $before < 20000000, (string)memory_get_peak_usage());

	echo $fail === 0 ? "\nall good\n" : "\n$fail failed\n";
	exit($fail === 0 ? 0 : 1);
}
