<?php
/**
 * Regression test: which TLS versions a server accepts.
 *
 * A host that cannot be reached was called one that accepts no current TLS. The
 * servers are openssl s_server on 127.0.0.1, for the length of the test.
 *
 * Run: php tests/tls_versions_test.php
 */
namespace OCP {
	if (!interface_exists(IConfig::class)) { interface IConfig {} }
}

namespace {
	use OCA\NetBase\Service\L10nService;
	use OCA\NetBase\Service\ToolService;

	foreach (['ToolService', 'L10nService'] as $c) { require __DIR__ . "/../lib/Service/$c.php"; }
	class Words extends L10nService { public function __construct() {} public function t(string $s, array $p = []): string { return $p === [] ? $s : vsprintf($s, $p); } }
	class Settings implements \OCP\IConfig { public function getAppValue($a, $k, $d = '') { return $k === 'allow_self_targets' ? 'yes' : $d; } }
	$tools = (new ReflectionClass(ToolService::class))->newInstanceWithoutConstructor();
	(new ReflectionProperty(ToolService::class, 'config'))->setValue($tools, new Settings());
	(new ReflectionProperty(ToolService::class, 'l'))->setValue($tools, new Words());

	$fail = 0;
	$check = static function (string $name, bool $ok, $got = '') use (&$fail): void {
		echo ($ok ? 'PASS' : 'FAIL') . "  $name" . ($ok ? '' : '  (' . (is_string($got) ? $got : json_encode($got)) . ')') . "\n";
		if (!$ok) { $fail++; }
	};
	$free = static function (): int {
		$s = stream_socket_server('tcp://127.0.0.1:0');
		$port = (int)substr(strrchr(stream_socket_get_name($s, false), ':'), 1);
		fclose($s);
		return $port;
	};
	$ask = static function (int $port) use ($tools) {
		try { return $tools->tlsVersions('127.0.0.1', $port, 3.0); } catch (\Throwable $e) { return $e->getMessage(); }
	};

	$got = $ask($free());
	$check('a host that cannot be reached is said to be that', is_string($got) && str_starts_with($got, 'Could not connect to 127.0.0.1'), $got);

	$dir = sys_get_temp_dir() . '/nb-tls-' . bin2hex(random_bytes(4));
	mkdir($dir, 0700);
	exec('openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=127.0.0.1 -keyout ' . escapeshellarg("$dir/key") . ' -out ' . escapeshellarg("$dir/cert") . ' 2>/dev/null');
	$port = $free();
	$server = proc_open(['openssl', 's_server', '-quiet', '-accept', "127.0.0.1:$port", '-key', "$dir/key", '-cert', "$dir/cert", '-tls1_2'], [0 => ['pipe', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
	register_shutdown_function(static function () use ($server, $dir): void {
		proc_terminate($server);
		foreach (['key', 'cert'] as $f) { @unlink("$dir/$f"); }
		@rmdir($dir);
	});
	for ($i = 0; $i < 50 && ($c = @fsockopen('127.0.0.1', $port)) === false; $i++) { usleep(100000); }
	if ($c) { fclose($c); }
	$got = $ask($port);
	$check('a server that speaks only TLS 1.2', is_array($got) && array_map(static fn ($v) => $v['supported'], $got['versions']) === ['TLSv1.0' => false, 'TLSv1.1' => false, 'TLSv1.2' => true, 'TLSv1.3' => false], $got);
	$check('is found right', is_array($got) && array_column($got['findings'], 'level') === ['ok'], $got);

	echo $fail === 0 ? "\nall good\n" : "\n$fail failed\n";
	exit($fail === 0 ? 0 : 1);
}
