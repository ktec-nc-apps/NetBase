<?php
/**
 * Regression test: the web pages a device serves, and what is kept of its ports.
 *
 * The device is a stand-in on the loopback, one port to a behaviour.
 *
 * Run: php tests/device_probe_test.php
 */
namespace OCP { if (!interface_exists(IConfig::class)) { interface IConfig {} } }
namespace OCP\AppFramework\Db { class Entity {} }
namespace OCA\NetBase\Service {
	class DiscoveryService { public function isLocalTarget(string $ip): bool { return true; } }
}
namespace OCA\NetBase\Db {
	class DeviceMapper {
		public $row;
		public function findByIp(string $ip) { return $this->row; }
		public function update($row): void {}
	}
}

namespace {
	use OCA\NetBase\Db\DeviceMapper;
	use OCA\NetBase\Service\DeviceProbeService;
	use OCA\NetBase\Service\DiscoveryService;
	use OCA\NetBase\Service\ToolService;

	require __DIR__ . '/../lib/Db/DeviceEntity.php';
	foreach (['ToolService', 'MimeMessage', 'DeviceProbeService'] as $c) { require __DIR__ . "/../lib/Service/$c.php"; }
	class Settings implements \OCP\IConfig { public function getAppValue($a, $k, $d = '') { return $k === 'allow_self_targets' ? 'yes' : $d; } }
	$make = static function (string $class, array $with) {
		$o = (new ReflectionClass($class))->newInstanceWithoutConstructor();
		foreach ($with as $k => $v) { (new ReflectionProperty($class, $k))->setValue($o, $v); }
		return $o;
	};
	$devices = new DeviceMapper();
	$probe = $make(DeviceProbeService::class, ['discovery' => new DiscoveryService(), 'devices' => $devices, 'tools' => $make(ToolService::class, ['config' => new Settings()])]);

	$fail = 0;
	$check = static function (string $name, bool $ok, $got = '') use (&$fail): void {
		echo ($ok ? 'PASS' : 'FAIL') . "  $name" . ($ok ? '' : '  (' . json_encode($got, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) . ')') . "\n";
		if (!$ok) { $fail++; }
	};

	$dir = sys_get_temp_dir() . '/nbprobe-' . bin2hex(random_bytes(4));
	mkdir($dir);
	$key = openssl_pkey_new(['private_key_bits' => 2048]);
	$csr = openssl_csr_new(['commonName' => 'device'], $key);
	openssl_x509_export(openssl_csr_sign($csr, null, $key, 2), $cert);
	openssl_pkey_export($key, $pem);
	file_put_contents("$dir/pem", $cert . $pem);
	// "plain" speaks HTTP; "tls" speaks HTTPS and answers plain HTTP with 400, as nginx,
	// Apache and Go do; "bad" speaks HTTP and answers everything with 400.
	file_put_contents("$dir/device.py", <<<'PY'
import socket, ssl, sys, threading
ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
ctx.load_cert_chain(sys.argv[1])

def page(status, title, kind="text/html"):
    body = b"<html><head><title>" + title + b"</title></head></html>"
    return b"HTTP/1.1 " + status + b"\r\nContent-Type: " + kind.encode() + b"\r\nContent-Length: %d\r\nConnection: close\r\n\r\n" % len(body) + body

answers = {
    "plain": page(b"200 OK", "無線LAN設定".encode("cp932"), "text/html; charset=Shift_JIS"),
    "euc": page(b"200 OK", "無線LAN設定".encode("euc_jp")),
    "tls": page(b"200 OK", b"Console"),
    "bad": page(b"400 Bad Request", b"No"),
}

def serve(kind, s):
    try:
        if s.recv(1, socket.MSG_PEEK) == b"\x16":
            if kind != "tls":
                return
            s = ctx.wrap_socket(s, server_side=True)
            s.recv(4096)
            s.sendall(answers[kind])
        else:
            s.recv(4096)
            s.sendall(page(b"400 Bad Request", b"400 The plain HTTP request was sent to HTTPS port") if kind == "tls" else answers[kind])
    except OSError:
        pass
    finally:
        s.close()

def listen(kind, l):
    while True:
        threading.Thread(target=serve, args=(kind, l.accept()[0]), daemon=True).start()

ports = []
for kind in answers:
    l = socket.create_server(("127.0.0.1", 0))
    ports.append(l.getsockname()[1])
    threading.Thread(target=listen, args=(kind, l), daemon=True).start()
print(*ports, flush=True)
threading.Event().wait()
PY);
	$server = proc_open(['python3', "$dir/device.py", "$dir/pem"], [1 => ['pipe', 'w']], $pipes);
	register_shutdown_function(static function () use ($server, $dir): void { proc_terminate($server); array_map('unlink', glob("$dir/*") ?: []); rmdir($dir); });
	[$plain, $euc, $tls, $bad] = array_map('intval', explode(' ', trim((string)fgets($pipes[1]))));
	$got = array_column($probe->web('127.0.0.1', [$plain, $euc, $tls, $bad]), null, 'port');

	$check('a page over HTTP', ($got[$plain]['scheme'] ?? '') === 'http' && $got[$plain]['status'] === 200, $got);
	$check('a port that wants HTTPS is opened with HTTPS', ($got[$tls]['scheme'] ?? '') === 'https' && $got[$tls]['status'] === 200 && $got[$tls]['title'] === 'Console', $got[$tls] ?? null);
	$check('one that answers 400 over HTTP and has no HTTPS stays HTTP', ($got[$bad]['scheme'] ?? '') === 'http' && $got[$bad]['status'] === 400, $got[$bad] ?? null);

	$check('a title in Shift_JIS, and one in EUC-JP that does not say so', [$got[$plain]['title'], $got[$euc]['title']] === ['無線LAN設定', '無線LAN設定'], [$got[$plain]['title'], $got[$euc]['title']]);

	// ---- the column holds 512 characters: what does not fit is left out whole

	$devices->row = new class {
		public string $ports = '';
		public function setPorts(string $p): void { $this->ports = $p; }
	};
	$ports = range(49152, 49400);
	$probe->remember('127.0.0.1', $ports, null);
	$kept = array_map('intval', explode(',', $devices->row->ports));
	$check('a long list of ports is kept without a made-up number at its end', strlen($devices->row->ports) <= 512 && count($kept) === 85 && array_diff($kept, $ports) === [], $devices->row->ports);

	echo $fail === 0 ? "\nall good\n" : "\n$fail failed\n";
	exit($fail === 0 ? 0 : 1);
}
