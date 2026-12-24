<?php
/**
 * Regression test: what a time server's reply says.
 *
 * The stand-in listens on port 123 of the loopback, so this has to run as root
 * in a network namespace of its own:
 *
 *   unshare --net bash -c "ip link set lo up; php tests/ntp_test.php"
 */
namespace OCP {
	if (!interface_exists(IConfig::class)) { interface IConfig {} }
}

namespace OCA\NetBase\Service {
	/** Notes where a connection goes: not every machine has IPv6 to try one on. */
	function stream_socket_client(string $address, &$errno = null, &$errstr = null, ?float $timeout = null) {
		$GLOBALS['went'] = $address;
		return @\stream_socket_client($address, $errno, $errstr, $timeout);
	}
}

namespace {
	use OCA\NetBase\Service\L10nService;
	use OCA\NetBase\Service\ProbeService;
	use OCA\NetBase\Service\ToolService;

	foreach (['ToolService', 'L10nService', 'ProbeService'] as $c) { require __DIR__ . "/../lib/Service/$c.php"; }
	class Words extends L10nService { public function __construct() {} public function t(string $s, array $p = []): string { return $p === [] ? $s : vsprintf($s, $p); } }
	class Settings implements \OCP\IConfig { public function getAppValue($a, $k, $d = '') { return $k === 'allow_self_targets' ? 'yes' : $d; } }
	$make = static function (string $class, array $with) {
		$o = (new ReflectionClass($class))->newInstanceWithoutConstructor();
		foreach ($with as $k => $v) { (new ReflectionProperty($class, $k))->setValue($o, $v); }
		return $o;
	};
	$words = new Words();
	$probe = $make(ProbeService::class, ['l' => $words, 'tools' => $make(ToolService::class, ['config' => new Settings(), 'l' => $words])]);

	$fail = 0;
	$check = static function (string $name, bool $ok, $got = '') use (&$fail): void {
		echo ($ok ? 'PASS' : 'FAIL') . "  $name" . ($ok ? '' : '  (' . (is_string($got) ? $got : json_encode($got)) . ')') . "\n";
		if (!$ok) { $fail++; }
	};

	// One reply to a query, laid out as RFC 5905 7.3 has it. 127.0.0.2 tells
	// the time, 127.0.0.3 is half a minute ahead, 127.0.0.4 sends a kiss-o'-death
	// (stratum 0, the code RATE, no time in it: 7.4), 127.0.0.5 has not set its
	// own clock yet (leap indicator 3, stratum 0).
	$file = tempnam(sys_get_temp_dir(), 'nbntp');
	file_put_contents($file, <<<'PY'
import select, socket, struct, time
socks = {}
for a in ("127.0.0.2", "127.0.0.3", "127.0.0.4", "127.0.0.5"):
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.bind((a, 123)); socks[s] = a
print("ready", flush=True)
while True:
    for s in select.select(list(socks), [], [])[0]:
        q, peer = s.recvfrom(100)
        a = socks[s]
        now = time.time() + 2208988800 + (30 if a == "127.0.0.3" else 0)
        stamp = struct.pack(">II", int(now), int(now % 1 * 2**32))
        if a == "127.0.0.4":
            r = struct.pack(">BBbb", 0xDC, 0, 6, -20) + b"\0" * 8 + b"RATE" + b"\0" * 32
        elif a == "127.0.0.5":
            r = struct.pack(">BBbb", 0xDC, 0, 6, -20) + b"\0" * 8 + b"INIT" + b"\0" * 8 + q[40:48] + stamp + stamp
        else:
            r = struct.pack(">BBbb", 0x1C, 2, 6, -20) + b"\0" * 8 + b"\x7f\0\0\1" + stamp + q[40:48] + stamp + stamp
        s.sendto(r, peer)
PY);
	$server = proc_open(['python3', $file], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes);
	register_shutdown_function(static function () use ($server, $file): void { proc_terminate($server); @unlink($file); });
	if (trim((string)fgets($pipes[1])) !== 'ready') {
		echo 'FAIL  the stand-in time server did not start: ' . stream_get_contents($pipes[2]) . "\n";
		exit(1);
	}

	$r = $probe->ntp('127.0.0.2');
	$check('a server that tells the time', $r['ok'] && abs($r['offsetSeconds']) < 0.1 && $r['stratum'] === 2, $r);
	$r = $probe->ntp('127.0.0.3');
	$check('one that is half a minute ahead', $r['ok'] && abs($r['offsetSeconds'] - 30) < 0.1 && $r['findings'][0]['level'] === 'bad', $r);
	$probe->ntp('2001:db8::123', 1.0);
	$check('one at an IPv6 address is asked at that address', $went === 'udp://[2001:db8::123]:123', $went);

	$r = $probe->ntp('127.0.0.4');
	$check('one that turns the question down has not told the time', !$r['ok'] && str_contains($r['error'], 'RATE'), $r);
	$r = $probe->ntp('127.0.0.5');
	$check('nor has one whose own clock is not set', !$r['ok'], $r);

	echo $fail === 0 ? "\nall good\n" : "\n$fail failed\n";
	exit($fail === 0 ? 0 : 1);
}
