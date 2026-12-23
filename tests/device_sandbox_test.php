<?php
/**
 * The server's rules for device windows.
 *
 *  - every answer of the proxy is sandboxed (pages, files of any type,
 *    redirects, errors), without allow-same-origin;
 *  - only a device an administrator put into compatibility mode is not, and
 *    nothing a request carries can say so;
 *  - the mode belongs to the machine (address and MAC);
 *  - a device's page holds no ticket for another device, and one for the same
 *    device at another port only for as long as the window's own;
 *  - a ticket is good only while its account may open device pages;
 *  - no answer hands out a new Nextcloud session;
 *  - turning it on takes an administrator, the CSRF check and a confirmed
 *    password.
 *
 * The little of Nextcloud that is needed is stood in for here.
 *
 * Run: php tests/device_sandbox_test.php   (needs nothing but PHP)
 */

namespace OCP { interface IConfig {} interface IL10N {} interface IRequest {} interface IURLGenerator {} interface IUserSession {} interface IUserManager {} }
namespace OCP\Security { interface ICrypto {} }
namespace Psr\Log { interface LoggerInterface {} }
namespace OCP\AppFramework {
	class Http { const STATUS_NO_CONTENT = 204; const STATUS_OK = 200; const STATUS_BAD_REQUEST = 400; const STATUS_FORBIDDEN = 403; const STATUS_BAD_GATEWAY = 502; }
	class Controller { protected $request; public function __construct($app, $request) { $this->request = $request; } }
}
namespace OCP\AppFramework\Http\Attribute { class NoCSRFRequired {} class PublicPage {} }
namespace OCP\AppFramework\Http {
	interface IOutput {}
	interface ICallbackResponse { public function callback(IOutput $output); }
	class EmptyContentSecurityPolicy {
		public static $said = [];
		public function __call($name, $args) { foreach ($args as $a) { if (is_string($a)) { self::$said[] = $a; } } return $this; }
		public function buildPolicy() { return "default-src 'none';"; }
	}
	class Response {
		public array $headers = []; public $csp; public int $status = 200;
		public function __construct() {}
		public function addHeader($n, $v) { $this->headers[$n] = $v; return $this; }
		public function setStatus($s) { $this->status = $s; return $this; }
		public function setContentSecurityPolicy($p) { $this->csp = $p; return $this; }
		public function cacheFor($s) { return $this; }
	}
	class DataDisplayResponse extends Response { public function __construct(public string $data = '', int $status = 200, array $headers = []) { $this->status = $status; $this->headers = $headers; } }
	class RedirectResponse extends Response { public function __construct(public string $to = '') { $this->status = 303; } }
}
namespace OCA\NetBase\AppInfo { class Application { const APP_ID = 'netbase'; } }
namespace OCA\NetBase\Service {
	class PermissionService { public static array $may = ['admin']; public function canFor($uid, $tool) { return $tool === 'preview' && in_array($uid, self::$may, true); } }
	class L10nService { public function t($s, $a = []) { return $a ? vsprintf($s, $a) : $s; } public function said($e) { return $e->getMessage(); } }
	class ToolService { public static array $names = []; public function reach($h) {} public function addressesOf($h) { return self::$names[$h] ?? []; } }
	class DeviceDiagService {}
	class DiscoveryService {
		public array $table = []; public int $primed = 0;
		public function neighbours() { return $this->table; }
		public function primeNeighbours(array $ips) { $this->primed++; return 0; }
		public function interfaces() { return []; }
	}
}
namespace OCA\NetBase\Db {
	class Row { public function __construct(private string $mac, private int $seen) {} public function getMac() { return $this->mac; } public function getLastSeen() { return $this->seen; } }
	class DeviceMapper { public array $rows = []; public function findAllByIp($ip) { return $this->rows[$ip] ?? []; } public function findByIp($ip) { return null; } }
}

namespace {
	require __DIR__ . '/../lib/Http/ProxyResponse.php';
	require __DIR__ . '/../lib/Service/ProxyService.php';
	require __DIR__ . '/../lib/Service/DeviceCompatService.php';
	require __DIR__ . '/../lib/Controller/ProxyController.php';

	use OCA\NetBase\Service\DeviceCompatService;
	use OCA\NetBase\Service\ProxyService;

	$fail = 0;
	$check = static function (string $name, bool $ok) use (&$fail): void {
		echo ($ok ? 'PASS' : 'FAIL') . '  ' . $name . "\n";
		if (!$ok) { $fail++; }
	};
	/** An object that answers an interface's calls from a list of closures. */
	function stub(string $interface, array $calls): object {
		static $n = 0;
		$name = 'Stub' . (++$n);
		$methods = '';
		foreach (array_keys($calls) as $method) {
			$methods .= "public function $method(...\$a) { return (\$this->calls['$method'])(...\$a); }";
		}
		eval("class $name implements \\$interface { public function __construct(public array \$calls) {} $methods }");
		return new $name($calls);
	}

	$stored = [];
	$config = stub(\OCP\IConfig::class, [
		'getAppValue' => function ($a, $k, $d = '') use (&$stored) { return $stored[$k] ?? $d; },
		'setAppValue' => function ($a, $k, $v) use (&$stored) { $stored[$k] = $v; },
		'getSystemValueString' => fn () => 'secret',
	]);
	$crypto = stub(\OCP\Security\ICrypto::class, [
		'calculateHMAC' => fn ($m, $k = '') => hash_hmac('sha256', $m, $k, true),
		'encrypt' => fn ($s) => base64_encode($s), 'decrypt' => fn ($s) => base64_decode($s),
	]);
	$devices = new \OCA\NetBase\Db\DeviceMapper();
	$discovery = new \OCA\NetBase\Service\DiscoveryService();
	$compat = new DeviceCompatService($config, $devices, $discovery);

	// ---- the mode belongs to one machine
	$ip = '192.168.1.20';
	$discovery->table = [$ip => ['mac' => 'aa:bb:cc:00:00:01']];
	$check('no device is in the mode to begin with', !$compat->allows("http://$ip"));
	$compat->enable("http://$ip", 'admin');
	$check('the device turned on is', $compat->allows("http://$ip"));
	$check('on another port or scheme too', $compat->allows("https://$ip:8443"));
	$check('another address is not', !$compat->allows('http://192.168.1.21'));
	$discovery->table = [$ip => ['mac' => 'aa:bb:cc:00:00:99']];
	$check('another machine at that address does not inherit it', !$compat->allows("http://$ip"));
	$discovery->table = [];
	$check('nor does an address whose machine cannot be told', !$compat->allows("http://$ip"));
	$check('it is asked for before the device list is believed', $discovery->primed > 0);
	$devices->rows[$ip] = [new \OCA\NetBase\Db\Row('aa:bb:cc:00:00:99', 100), new \OCA\NetBase\Db\Row('aa:bb:cc:00:00:01', 200)];
	$check('the device list, newest entry, stands in for a quiet device', $compat->allows("http://$ip"));
	$devices->rows[$ip] = [];
	$discovery->table = [$ip => ['mac' => 'aa:bb:cc:00:00:01']];
	$compat->disable("http://$ip");
	$check('turned off, it is sandboxed again', !$compat->allows("http://$ip"));
	$check('a host name cannot be put into the mode', !$compat->allows('http://printer.local'));
	$refused = false;
	try { $compat->enable('http://printer.local', 'admin'); } catch (\InvalidArgumentException $e) { $refused = true; }
	$check('and trying to is refused', $refused);

	// ---- what a link in a device's page may carry
	$proxy = new ProxyService($discovery, $devices, new \OCA\NetBase\Service\ToolService(), $crypto, $config,
		stub(\OCP\IL10N::class, ['t' => fn ($s, $a = []) => $s]), stub(\Psr\Log\LoggerInterface::class, []));
	$rewrite = new \ReflectionMethod(ProxyService::class, 'rewriteUrl');
	$rewrite->setAccessible(true);
	$link = fn (string $url, string $base = 'http://192.168.1.20'): string => $rewrite->invoke($proxy, $url, $base, '/apps/netbase/proxy/T', '', 'admin');
	$asks = '/apps/netbase/proxy/T/__nb/elsewhere?to=';
	foreach (['http://192.168.1.21/', 'https://192.168.1.21/x?y=1', 'http://192.168.1.21?z', 'http://192.168.1.201/', 'http://192.168.1.21'] as $url) {
		$check("a link to another device holds no ticket, only the way to ask: $url", $link($url) === $asks . rawurlencode($url));
	}
	$check('the device\'s own address stays in the window', $link('http://192.168.1.20/a?b') === '/apps/netbase/proxy/T/a?b' && $link('http://192.168.1.20?b') === '/apps/netbase/proxy/T/?b' && $link('http://192.168.1.20') === '/apps/netbase/proxy/T/');
	$expires = new \ReflectionProperty(ProxyService::class, 'expires');
	$expires->setAccessible(true);
	$expires->setValue($proxy, time() + 100);
	foreach (['https://192.168.1.20/a', 'http://192.168.1.20:8080/a'] as $url) {
		$out = $link($url);
		$claim = $proxy->redeem(explode('/', $out)[4]);
		$check("the same device at another port gets one, to be followed only: $url", $claim['base'] . '/a' === $url && $claim['navigationOnly'] && str_ends_with($out, '/a'));
		$check('which lasts no longer than the window\'s own', $claim['expires'] <= time() + 100);
	}
	\OCA\NetBase\Service\ToolService::$names = ['router.lan' => ['192.168.1.20'], 'other.lan' => ['192.168.1.21']];
	$check('its own name counts as the device', !str_starts_with($link('http://router.lan/'), $asks));
	$check('another name does not', str_starts_with($link('http://other.lan/'), $asks));
	$check('and a name does not count for the address it leads to', str_starts_with($link('http://192.168.1.21/', 'http://other.lan'), $asks));
	$pack = fn (string $s): string => rtrim(strtr(base64_encode($s), '+/', '-_'), '=');
	$payload = $pack(json_encode(['b' => 'http://192.168.1.21', 'u' => 'admin', 'e' => time() + 600, 'n' => 1, 'v' => 1]));
	$refused = false;
	try { $proxy->redeem($payload . '.' . $pack(hash_hmac('sha256', $payload, 'secret|netbase-proxy', true))); } catch (\RuntimeException $e) { $refused = true; }
	$check('a ticket for another device made by an earlier version is not taken', $refused);

	// ---- every answer is sandboxed
	$ticket = fn (string $base) => $proxy->issue($base, 'admin', 600);
	$account = new class { public bool $on = true; public function isEnabled() { return $this->on; } public function getUID() { return 'admin'; } };
	$ask = function (string $token, array $headers = [], string $method = 'GET', string $path = '', string $front = '') use ($proxy, $compat, $account) {
		$request = stub(\OCP\IRequest::class, ['getMethod' => fn () => $method, 'getHeader' => fn ($n) => $headers[$n] ?? '']);
		$urls = stub(\OCP\IURLGenerator::class, [
			'linkToRoute' => fn ($r, $a = []) => rtrim($front . '/apps/netbase/proxy/' . $a['token'] . '/' . $a['path'], '/'),
			'getAbsoluteURL' => fn ($u) => 'https://cloud.example' . $u,
		]);
		$controller = new \OCA\NetBase\Controller\ProxyController($request, $proxy, new \OCA\NetBase\Service\L10nService(), $urls,
			stub(\OCP\IUserSession::class, ['getUser' => fn () => null]), stub(\Psr\Log\LoggerInterface::class, ['info' => fn () => null, 'warning' => fn () => null]), $compat,
			stub(\OCP\IUserManager::class, ['get' => fn ($uid) => $uid === 'admin' ? $account : null]), new \OCA\NetBase\Service\PermissionService());
		return $controller->open($token, $path);
	};
	$sandboxed = static function ($response): bool {
		$csp = $response->headers['Content-Security-Policy'] ?? '';
		return preg_match('/;sandbox [^;]*allow-scripts/', $csp) === 1 && !str_contains($csp, 'allow-same-origin');
	};
	$compat->enable("http://$ip", 'admin');
	$pass = $ask($ticket('http://192.168.1.21'));
	$check('a device page or file (any content type) is sandboxed', $pass instanceof \OCA\NetBase\Http\ProxyResponse && $sandboxed($pass));
	$check('the error page for a bad ticket is', $sandboxed($ask('nonsense')));
	$check('the password box redirect or preflight is', $sandboxed($ask($ticket('http://192.168.1.21'), ['Origin' => 'null', 'Access-Control-Request-Method' => 'POST'], 'OPTIONS')));
	$check('what a page keeps is answered sandboxed too', $sandboxed($ask($ticket('http://192.168.1.21'), [], 'GET', '__nb/store')));
	$check('a refused script request on a link ticket is', $sandboxed($ask($proxy->issue("http://$ip", 'admin', 600, true))));
	$check('the followed-link redirect is', $sandboxed($ask($proxy->issue('http://192.168.1.21', 'admin', 600, true), ['Sec-Fetch-Mode' => 'navigate'])));
	$_SERVER['QUERY_STRING'] = 'to=' . rawurlencode('http://192.168.1.99/<b>');
	$page = $ask($ticket('http://192.168.1.21'), [], 'GET', '__nb/elsewhere');
	$check('the page a link to another device leads to is, and shows the address as text', $sandboxed($page) && str_contains($page->data, 'http://192.168.1.99/&lt;b&gt;') && !str_contains($page->data, '99/<b>'));
	$_SERVER['QUERY_STRING'] = '';
	$check('the device in compatibility mode is not', !$sandboxed($ask($ticket("http://$ip"))));
	$check('nothing in a request lifts it', $sandboxed($ask($ticket('http://192.168.1.21'), ['X-NetBase-Compat' => '1'], 'GET', '?compat=1')));
	$open = $ask($ticket('http://192.168.1.21'), ['Origin' => 'null']);
	$check('a sandboxed page is let read its own answers', ($open->headers['Access-Control-Allow-Origin'] ?? '') === 'null');
	$other = $ask($ticket('http://192.168.1.21'), ['Origin' => 'https://elsewhere.example']);
	$check('another site is not', !isset($other->headers['Access-Control-Allow-Origin']));
	$compat->disable("http://$ip");
	$check('turned off, the very same ticket is sandboxed again', $sandboxed($ask($ticket("http://$ip"))));

	// ---- following a link to another port
	$go = fn (array $headers, string $method = 'GET') => $ask($proxy->issue('http://192.168.1.21:8080', 'admin', 100, true), $headers, $method, 'x');
	$html = 'text/html,application/xhtml+xml';
	$followed = $go(['Sec-Fetch-Mode' => 'navigate']);
	$check('a link followed as a page leads on', $followed->status === 303);
	$check('and its ticket is not renewed', $proxy->redeem(explode('/', $followed->to ?? '////')[4])['expires'] <= time() + 100);
	$check('over plain http, where browsers do not say it is a page, too', $go(['Accept' => $html])->status === 303);
	$check('a script\'s request does not', $go(['Sec-Fetch-Mode' => 'cors', 'Accept' => $html])->status === 403);
	$check('nor over plain http', $go(['Accept' => '*/*'])->status === 403 && $go(['Accept' => $html, 'Origin' => 'null'])->status === 403);

	// ---- whose window it is
	$gone = fn (): bool => $ask($ticket('http://192.168.1.21'))->status === 403;
	$check('an account that may open device pages gets them', !$gone());
	$account->on = false;
	$check('a disabled one does not', $gone());
	$account->on = true;
	\OCA\NetBase\Service\PermissionService::$may = [];
	$check('nor one that may no longer', $gone());
	\OCA\NetBase\Service\PermissionService::$may = ['admin', 'left'];
	$check('nor one that no longer exists', $ask($proxy->issue('http://192.168.1.21', 'left', 600))->status === 403);

	// ---- where the page may reach
	$source = function (string $front) use ($ask, $ticket): string {
		$said = [];
		\OCP\AppFramework\Http\EmptyContentSecurityPolicy::$said = &$said;
		$ask($ticket('http://192.168.1.21'), [], 'GET', '', $front);
		return implode(' ', $said);
	};
	$check('the policy names the proxy', str_contains($source(''), 'https://cloud.example/apps/netbase/proxy/'));
	$check('with /index.php where the server\'s addresses have it', str_contains($source('/index.php'), 'https://cloud.example/index.php/apps/netbase/proxy/'));
	$check('and never the whole server', !preg_match('#https://cloud\.example/?( |$)#', $source('')));

	// ---- who may turn it on
	$api = file_get_contents(__DIR__ . '/../lib/Controller/ApiController.php');
	preg_match('#((?:\s*\#\[[^\n]*\]\n|\s*/\*\*.*?\*/\n)*)\s*public function proxyCompatOn\(#s', $api, $m);
	$head = substr($api, max(0, strpos($api, 'function proxyCompatOn(') - 500), 500);
	$head = substr($head, (int)strrpos($head, "\n\t}\n"));
	$check('turning it on takes a confirmed password', str_contains($head, '#[PasswordConfirmationRequired]'));
	$check('it is not opened to non-administrators', !str_contains($head, '#[NoAdminRequired]') && !str_contains($head, '@NoAdminRequired'));
	$check('the CSRF check is not waived', !str_contains($head, 'NoCSRFRequired'));
	$check('the settings saved by any user cannot set it', !str_contains($api, "'proxy_compat'"));

	echo $fail ? "$fail FAILED\n" : "all passed\n";
	exit($fail ? 1 : 0);
}
