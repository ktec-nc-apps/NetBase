<?php
/**
 * Regression test: when "probably free" may be said of a name.
 *
 * It is said of a name whose registry could not be asked, because it has no name
 * servers. That takes a lookup that came back with none: `dig` may be missing,
 * and it may have run out of time, and then nothing is known of the name servers.
 *
 * Nothing leaves the machine: run it in a network namespace of its own.
 *
 *   unshare --net bash -c "ip link set lo up; php tests/whois_undecided_test.php"
 */
namespace Psr\Log { if (!interface_exists(LoggerInterface::class)) { interface LoggerInterface {} } }

namespace OCA\NetBase\Service {
	/** A machine without dig. */
	class ExecService {
		public function which(string $b): ?string { return null; }
		public function available(string $b): bool { return false; }
	}
	/** The DNS: taken.example has name servers, free.example has none, lost.example gets no answer. */
	function dns_get_record(string $name, int $type = DNS_ANY): array|false {
		return match (substr((string)strstr($name, '.'), 1)) {
			'taken.example' => [['type' => 'NS', 'target' => 'ns1.example.net']],
			'free.example' => [],
			default => false,
		};
	}
}

namespace {
	use OCA\NetBase\Service\ExecService;
	use OCA\NetBase\Service\WhoisAvailabilityService;

	require __DIR__ . '/../lib/Service/WhoisAvailabilityService.php';
	$svc = (new ReflectionClass(WhoisAvailabilityService::class))->newInstanceWithoutConstructor();
	$set = static function (string $k, $v) use ($svc): void { (new ReflectionProperty(WhoisAvailabilityService::class, $k))->setValue($svc, $v); };
	$dir = sys_get_temp_dir() . '/nbavail-' . bin2hex(random_bytes(4));
	$set('exec', new ExecService());
	$set('cacheDir', $dir);
	// The registries' whois server is not there to ask.
	$ends = ['taken.example', 'free.example', 'lost.example'];
	$set('defs', ['tiers' => ['core' => $ends], 'tld' => array_fill_keys($ends, ['m' => 'whois', 's' => '127.0.0.1', 'p' => 'No match'])]);

	$got = array_column($svc->check('netbase')['results'], 'mark', 'tld');
	$fail = 0;
	foreach (['taken.example' => '×', 'free.example' => '△', 'lost.example' => '?'] as $tld => $mark) {
		$ok = $got[$tld] === $mark;
		echo ($ok ? 'PASS' : 'FAIL') . "  $tld is $mark" . ($ok ? '' : "  ({$got[$tld]})") . "\n";
		$fail += $ok ? 0 : 1;
	}
	echo $fail === 0 ? "\nall good\n" : "\n$fail failed\n";
	exit($fail === 0 ? 0 : 1);
}
