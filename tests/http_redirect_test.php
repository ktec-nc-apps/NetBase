<?php
/**
 * Regression test: where a redirect leads.
 *
 * A Location may be a reference (RFC 9110 10.2.2), and is then read against the
 * address it came from. NetBase left the port out, so http://nas:5000/ answering
 * "/login" was followed to port 80. The table is that of RFC 3986 5.4; the rest
 * is asked of a small web server started on 127.0.0.1 for the length of the test.
 *
 * Run: php tests/http_redirect_test.php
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
		echo ($ok ? 'PASS' : 'FAIL') . "  $name" . ($ok ? '' : '  (' . (is_string($got) ? $got : json_encode($got, JSON_UNESCAPED_SLASHES)) . ')') . "\n";
		if (!$ok) { $fail++; }
	};

	$dir = sys_get_temp_dir() . '/nb-redirect-' . bin2hex(random_bytes(4));
	mkdir($dir, 0700);
	file_put_contents($dir . '/router.php', <<<'ROUTER'
<?php
$to = ['/' => '/login', '/deep/page' => 'next', '/deep/next' => '../login?from=deep', '/other' => '//' . $_SERVER['HTTP_HOST'] . '/login', '/app' => 'someapp://open/this'];
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if (isset($to[$path])) { http_response_code(302); header('Location: ' . $to[$path]); return true; }
http_response_code($path === '/login' ? 200 : 404);
echo 'here';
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

	foreach ([
		'/' => ['/login'],
		'/deep/page' => ['/deep/next', '/login?from=deep'],
		'/other' => ['/login'],
	] as $from => $then) {
		try {
			$got = array_column($tools->http($base . $from)['chain'], 'status', 'url');
		} catch (\Throwable $e) {
			$got = $e->getMessage();
		}
		$want = [$base . $from => 302];
		foreach ($then as $i => $path) { $want[$base . $path] = $i === count($then) - 1 ? 200 : 302; }
		$check("from $from to " . implode(' and ', $then), $got === $want, $got);
	}
	try {
		$got = array_column($tools->http("$base/app")['chain'], 'status', 'url');
	} catch (\Throwable $e) {
		$got = $e->getMessage();
	}
	$check('an address that is not a web page is not followed', $got === ["$base/app" => 302], $got);

	if (method_exists(ToolService::class, 'resolveUrl')) {
		$resolve = new ReflectionMethod(ToolService::class, 'resolveUrl');
		foreach ([
			'g:h' => 'g:h', 'g' => 'http://a/b/c/g', './g' => 'http://a/b/c/g', 'g/' => 'http://a/b/c/g/', '/g' => 'http://a/g', '//g' => 'http://g',
			'?y' => 'http://a/b/c/d;p?y', 'g?y' => 'http://a/b/c/g?y', ';x' => 'http://a/b/c/;x', 'g;x' => 'http://a/b/c/g;x', '' => 'http://a/b/c/d;p?q',
			'.' => 'http://a/b/c/', './' => 'http://a/b/c/', '..' => 'http://a/b/', '../' => 'http://a/b/', '../g' => 'http://a/b/g', '../..' => 'http://a/', '../../g' => 'http://a/g',
			'../../../g' => 'http://a/g', '/./g' => 'http://a/g', '/../g' => 'http://a/g', 'g.' => 'http://a/b/c/g.', '..g' => 'http://a/b/c/..g', './../g' => 'http://a/b/g',
			'./g/.' => 'http://a/b/c/g/', 'g/./h' => 'http://a/b/c/g/h', 'g/../h' => 'http://a/b/c/h', 'g;x=1/../y' => 'http://a/b/c/y', 'g?y/../x' => 'http://a/b/c/g?y/../x',
			'g?y#s' => 'http://a/b/c/g?y', 'g#s/../x' => 'http://a/b/c/g',
		] as $ref => $want) {
			$got = $resolve->invoke(null, 'http://a/b/c/d;p?q', (string)$ref);
			$check("RFC 3986 5.4: \"$ref\"", $got === $want, $got);
		}
		$check('the port stays', $resolve->invoke(null, 'https://[2001:db8::1]:5001/a', '/b') === 'https://[2001:db8::1]:5001/b');
	}

	echo $fail === 0 ? "\nall good\n" : "\n$fail failed\n";
	exit($fail === 0 ? 0 : 1);
}
