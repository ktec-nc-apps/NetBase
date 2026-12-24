<?php
/**
 * Regression test: what counts as an answer from a name server.
 *
 * A server that refuses (REFUSED), fails (SERVFAIL) or says nothing has not
 * answered the question. NetBase took the first two for the quickest resolver
 * there is, and took all three for a different answer. A transfer is a zone only
 * when it starts with the zone's SOA (RFC 5936 2.2).
 *
 * The servers are stand-ins (tests/dns/standin.py) on port 53 of the loopback, so
 * this has to run as root in a network namespace of its own:
 *
 *   unshare --net bash -c "ip link set lo up; php tests/dns_answers_test.php"
 */
namespace OCP {
	if (!interface_exists(IConfig::class)) { interface IConfig {} }
}

namespace {
	use OCA\NetBase\Service\BenchmarkService;
	use OCA\NetBase\Service\DnsService;
	use OCA\NetBase\Service\L10nService;
	use OCA\NetBase\Service\ToolService;

	foreach (['ToolService', 'L10nService', 'BenchmarkService', 'DnsService'] as $c) { require __DIR__ . "/../lib/Service/$c.php"; }

	class Words extends L10nService { public function __construct() {} public function t(string $s, array $p = []): string { return $p === [] ? $s : vsprintf($s, $p); } }
	class Settings implements \OCP\IConfig {
		public function getAppValue($a, $k, $d = '') { return $k === 'allow_self_targets' ? 'yes' : $d; }
	}

	$make = static function (string $class, array $with) {
		$o = (new ReflectionClass($class))->newInstanceWithoutConstructor();
		foreach ($with as $k => $v) { (new ReflectionProperty($class, $k))->setValue($o, $v); }
		return $o;
	};
	$fail = 0;
	$check = static function (string $name, bool $ok, $got = '') use (&$fail): void {
		echo ($ok ? 'PASS' : 'FAIL') . "  $name" . ($ok ? '' : '  (' . (is_string($got) ? $got : json_encode($got)) . ')') . "\n";
		if (!$ok) { $fail++; }
	};

	$server = proc_open(['python3', __DIR__ . '/dns/standin.py'], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
	register_shutdown_function(static function () use ($server): void { proc_terminate($server); });
	if (trim((string)fgets($pipes[1])) !== 'ready') {
		echo "FAIL  the stand-in name servers did not start: " . stream_get_contents($pipes[2]) . "\n";
		exit(1);
	}

	$words = new Words();
	$tools = $make(ToolService::class, ['config' => new Settings(), 'l' => $words]);

	// ------------------------------------------------- the quickest resolver
	$bench = $make(BenchmarkService::class, ['config' => new Settings(), 'tools' => $tools, 'l' => $words]);
	$r = $bench->dnsBenchmark(['127.0.0.2', '127.0.0.3', '127.0.0.6'], 1);
	$by = array_column($r['resolvers'], null, 'resolver');
	$check('the quickest resolver is one that answers', $r['fastest'] === '127.0.0.3', $r['fastest']);
	$check('a resolver that refuses has answered nothing', $by['127.0.0.2']['answered'] === 0 && $by['127.0.0.2']['failed'] === 5, $by['127.0.0.2']);
	$check('nor has one that fails', $by['127.0.0.6']['answered'] === 0, $by['127.0.0.6']);
	$check('one that answers has its time taken', $by['127.0.0.3']['answered'] === 5 && $by['127.0.0.3']['median'] >= 20.0, $by['127.0.0.3']);

	echo $fail === 0 ? "\nall good\n" : "\n$fail failed\n";
	exit($fail === 0 ? 0 : 1);
}
