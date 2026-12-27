<?php

declare(strict_types=1);

namespace OCA\NetBase\Service;

use OCA\NetBase\Db\DeviceMapper;
use OCP\AppFramework\Http\IOutput;
use OCP\IConfig;
use OCP\IL10N;
use OCP\Security\ICrypto;
use Psr\Log\LoggerInterface;

/**
 * A device's own web interface, served through this server.
 *
 * A link to http://192.168.1.20 is only useful to someone sitting on that
 * network. This fetches the page from the server — which is on that network —
 * and hands it back on Nextcloud's own origin, so the device's interface can
 * be used from anywhere the Nextcloud is reachable, in a window inside the app.
 *
 * Because the fetch happens server-side, it is deliberately fenced in: only
 * addresses on this server's own networks, or hosts NetBase has actually seen
 * during a scan, can be reached. NetBase is a network tool, not an open proxy.
 */
class ProxyService {
	/** The name NetBase gives the window's own document, so a device page can aim at it. */
	public const WINDOW_NAME = '_netbase_window';

	private const MAX_BYTES = 16777216;
	private const TIMEOUT = 30;

	/** Seconds of a connection carrying nothing at all before it is treated as done. */
	private const STALLED = 10;
	/** Writing a firmware image takes as long as it takes. */
	private const UPLOAD_TIMEOUT = 600;

	/** Headers that belong to the hop, not to the content. */
	private const DROP_HEADERS = [
		'transfer-encoding', 'content-encoding', 'content-length', 'connection',
		'keep-alive', 'x-frame-options', 'content-security-policy',
		'content-security-policy-report-only', 'strict-transport-security',
		'public-key-pins', 'upgrade', 'alt-svc',
	];

	/**
	 * The only headers of a device's answer that reach the browser. Everything else is
	 * dropped: a header such as Service-Worker-Allowed, Clear-Site-Data or Link would act on
	 * Nextcloud's own site, not on the device (review X2). Location is rewritten on the way.
	 */
	private const PASS_HEADERS = [
		'content-type', 'content-disposition', 'content-language', 'content-range', 'accept-ranges',
		'cache-control', 'expires', 'pragma', 'etag', 'last-modified', 'date', 'vary', 'location',
	];

	private static function passes(string $name, int $status = 200): bool {
		// A device whose own sign-in page works out the digest answer itself (an
		// H.VIEW / Uniview recorder: its script reads the nonce from this header
		// of a 200 answer and signs every request with it) cannot sign in without
		// it. On a 401 NetBase asks for the password itself, so it stays out there.
		if ($name === 'www-authenticate') {
			return $status !== 401;
		}
		return in_array($name, self::PASS_HEADERS, true) && !in_array($name, self::DROP_HEADERS, true);
	}

	public function __construct(
		private DiscoveryService $discovery,
		private DeviceMapper $devices,
		private ToolService $tools,
		private ICrypto $crypto,
		private IConfig $config,
		private IL10N $l,
		private LoggerInterface $logger,
		private ?DeviceDiagService $diag = null,
	) {
	}

	public function available(): bool {
		return function_exists('curl_init');
	}

	/**
	 * A ticket for one device address, for one person, for a while.
	 *
	 * The window that shows a device page runs without access to Nextcloud —
	 * that is what stops a hostile device from acting as the signed-in user —
	 * which also means its requests cannot rely on the session. The address
	 * therefore travels signed, so the proxy can tell that NetBase itself
	 * issued it, to whom, and until when.
	 */
	public function issue(string $base, string $userId, int $seconds = 14400, bool $navigationOnly = false): string {
		$base = $this->validateBase($base);
		$claim = [
			'b' => $base,
			'u' => $userId,
			'e' => time() + max(1, $seconds),
		];
		if ($navigationOnly) {
			// Made for a link on a device's page to the same device at another
			// port or scheme: good only for following that link as a page, never
			// for a request a script makes (review 2026-10-04, medium 6). The
			// controller turns a navigation with it into an ordinary ticket.
			// There is no such ticket for another device: see rewriteUrl().
			$claim['n'] = 1;
		}
		$payload = self::pack((string)json_encode($claim, JSON_UNESCAPED_SLASHES));
		return $payload . '.' . self::pack($this->crypto->calculateHMAC($payload, $this->secret()));
	}

	/**
	 * @return array{base: string, userId: string, navigationOnly: bool, expires: int}
	 * @throws \RuntimeException when the ticket is not ours, or no longer valid
	 */
	public function redeem(string $token): array {
		$parts = explode('.', $token, 2);
		if (count($parts) !== 2) {
			throw new \RuntimeException('That window has no valid ticket. Open the device again from the device list.');
		}
		[$payload, $signature] = $parts;
		$expected = self::pack($this->crypto->calculateHMAC($payload, $this->secret()));
		if (!hash_equals($expected, $signature)) {
			throw new \RuntimeException('That window has no valid ticket. Open the device again from the device list.');
		}
		$claim = json_decode(self::unpack($payload), true);
		if (!is_array($claim) || !isset($claim['b'], $claim['u'], $claim['e'])) {
			throw new \RuntimeException('That window has no valid ticket. Open the device again from the device list.');
		}
		// "v" marked a kind of ticket that is not made any more.
		if (!empty($claim['v'])) {
			throw new \RuntimeException('That window has no valid ticket. Open the device again from the device list.');
		}
		if ((int)$claim['e'] < time()) {
			throw new \RuntimeException('This window has been open for a long time and its ticket has expired. Open the device again from the device list.');
		}
		return ['base' => (string)$claim['b'], 'userId' => (string)$claim['u'], 'navigationOnly' => !empty($claim['n']), 'expires' => (int)$claim['e']];
	}

	private function secret(): string {
		return $this->config->getSystemValueString('secret', '') . '|netbase-proxy';
	}

	private static function pack(string $value): string {
		return rtrim(strtr(base64_encode($value), '+/', '-_'), '=');
	}

	private static function unpack(string $value): string {
		$padded = str_pad(strtr($value, '-_', '+/'), (int)(ceil(strlen($value) / 4) * 4), '=');
		return (string)base64_decode($padded, true);
	}

	/** Requests from the browser that a device may need to see. */
	private const PASS_REQUEST_HEADERS = [
		'accept', 'accept-language', 'range', 'if-none-match', 'if-modified-since',
		'x-requested-with', 'content-type',
	];

	/**
	 * The referer is not passed through as it stands; it is rewritten first,
	 * and the cookies the browser sends are handed to the cookie engine rather
	 * than added as a header of their own.
	 */

	/**
	 * Fetch one resource and hand it back for rewriting.
	 *
	 * @param array<string, mixed> $request method, post, files, body and headers
	 * @return array{status: int, headers: array<string, string>, body: string, html: bool, needsPassword: bool, realm: string, streamed: bool}
	 */
	public function fetch(string $base, string $path, string $query, string $userId, string $prefix, array $request = []): array {
		return $this->deliver($base, $path, $query, $userId, $prefix, $request, null);
	}

	/**
	 * Fetch one resource, streaming it to the browser when it is not a page.
	 *
	 * A page has to be read whole before the browser sees it, because every
	 * address inside it is rewritten first. Everything else — a firmware image,
	 * a configuration backup, a camera's picture stream — is passed through as
	 * it arrives, so nothing is capped by what fits in memory and a stream that
	 * never ends keeps running.
	 *
	 * @param array<string, mixed> $request
	 * @return array{status: int, headers: array<string, string>, body: string, html: bool, needsPassword: bool, realm: string, streamed: bool}
	 */
	public function deliver(string $base, string $path, string $query, string $userId, string $prefix, array $request, ?IOutput $output): array {
		$base = $this->validateBase($base);
		if (!$this->available()) {
			throw new \RuntimeException('The PHP curl extension is not installed on this server');
		}

		$method = strtoupper((string)($request['method'] ?? 'GET'));
		$post = (array)($request['post'] ?? []);
		$files = (array)($request['files'] ?? []);
		$rawBody = (string)($request['body'] ?? '');
		$given = (array)($request['headers'] ?? []);
		$authorization = (string)($request['authorization'] ?? '');
		// Set for a sandboxed window: what its page keeps.
		$store = is_array($request['store'] ?? null) ? $request['store'] : null;
		$this->sandboxed = $store !== null;
		// What a link in the page may carry; see rewriteUrl().
		$this->expires = (int)($request['expires'] ?? 0);
		// Set when a sandboxed window is opening a page; see noteShown().
		$opening = !empty($request['opening']) && $userId !== '';
		// The page asked for this as a file to keep, not as a page to show.
		$this->saveAs = isset($request['saveAs']) ? (string)$request['saveAs'] : null;
		// A device that asked for a password earlier is answered without asking
		// the person again.
		$credentials = $this->recallAuth($base, $userId);
		// Someone finding out why this device's page misbehaves (the window's
		// Diagnose button): every request is then noted, without its contents.
		$diag = $userId !== '' && isset($this->diag) && $this->diag->active($userId, $base);
		$began = microtime(true);

		$url = $base . '/' . $this->safePath($path);
		if ($query !== '') {
			$url .= '?' . $query;
		}

		$headers = [];
		$status = 0;
		$streaming = false;
		$buffer = '';
		$sendHeaders = null;

		$curl = curl_init($url);
		curl_setopt_array($curl, [
			CURLOPT_RESOLVE => $this->pin($base),
			CURLOPT_TIMEOUT => $files !== [] ? self::UPLOAD_TIMEOUT : self::TIMEOUT,
			CURLOPT_CONNECTTIMEOUT => 8,
			// Device interfaces almost always have a self-signed certificate,
			// and the connection stays inside the local network.
			CURLOPT_SSL_VERIFYPEER => false,
			CURLOPT_SSL_VERIFYHOST => 0,
			// Redirects are rewritten and handed back to the browser instead,
			// so the window's address bar keeps up with where it is.
			CURLOPT_FOLLOWLOCATION => false,
			// A compressed body is unpacked here. The Content-Encoding header is
			// not passed on (DROP_HEADERS), so a body left packed reached the
			// browser as bytes it took for script: a Check Point appliance serves
			// its init.js.gz with "Content-Encoding: gzip" whatever it is asked,
			// and its login page was blank with "SyntaxError: Invalid or
			// unexpected token" (customer site, 2026-10-19).
			CURLOPT_ENCODING => '',
			// An empty file name starts the cookie engine without one: a device's
			// session cookie has no expiry, and those are never written to a
			// cookie file — the sign-in would be forgotten between one page and
			// the next. They are kept by hand instead.
			CURLOPT_COOKIEFILE => '',
			CURLOPT_USERAGENT => (string)($given['user-agent'] ?? 'Mozilla/5.0 (compatible; NetBase for Nextcloud)'),
			CURLOPT_HEADERFUNCTION => function ($handle, string $line) use (&$headers, &$status) {
				if (preg_match('#^HTTP/[\d.]+\s+(\d{3})#', $line, $m) === 1) {
					// A redirect chain or a 100-continue starts the headers over.
					$status = (int)$m[1];
					$headers = [];
					return strlen($line);
				}
				$parts = explode(':', $line, 2);
				if (count($parts) === 2) {
					$headers[strtolower(trim($parts[0]))] = trim($parts[1]);
				}
				return strlen($line);
			},
			CURLOPT_WRITEFUNCTION => function ($handle, string $chunk) use (&$streaming, &$buffer, &$sendHeaders, &$headers, &$status, $output, $opening, $userId, $base, $path) {
				if ($sendHeaders === null) {
					$headers['content-type'] = self::typeByName($path, $status, $headers['content-type'] ?? '');
					$streaming = $output !== null && $this->passesThrough($status, $headers);
					$sendHeaders = true;
					if ($streaming) {
						// A file to save leaves the page that asked for it in place.
						if ($opening && $this->saveAs === null && stripos($headers['content-disposition'] ?? '', 'attachment') !== 0) {
							$this->noteShown($userId, $base, true);
						}
						$this->sendHeaders($output, $status, $headers);
					}
				}
				if ($streaming) {
					echo $chunk;
					flush();
					return strlen($chunk);
				}
				$buffer .= $chunk;
				return strlen($buffer) > self::MAX_BYTES ? 0 : strlen($chunk);
			},
		]);

		$send = [];
		foreach (self::PASS_REQUEST_HEADERS as $name) {
			$value = (string)($given[$name] ?? '');
			if ($value !== '' && $files === [] && !($name === 'content-type' && $post !== [])) {
				$send[] = ucfirst($name) . ': ' . $value;
			}
		}
		// Said in the device's own terms. The browser's Referer names this
		// server and the ticket, which means nothing to the device and tells
		// it where the window lives; what it is owed is the page on itself
		// that the request came from. A camera at one site turns every page
		// after the sign-in away without it.
		$referer = (string)($given['referer'] ?? '');
		if ($referer !== '') {
			$mark = strpos($referer, $prefix);
			if ($mark !== false) {
				$send[] = 'Referer: ' . $base . substr($referer, $mark + strlen($prefix));
			}
		}
		if ($authorization !== '') {
			// A device that asks the browser directly is answered directly.
			$send[] = 'Authorization: ' . $authorization;
		} elseif ($credentials !== null) {
			curl_setopt($curl, CURLOPT_USERPWD, $credentials['user'] . ':' . $credentials['password']);
			curl_setopt($curl, CURLOPT_HTTPAUTH, CURLAUTH_ANY);
		}
		if ($send !== []) {
			curl_setopt($curl, CURLOPT_HTTPHEADER, $send);
		}
		// The device's own cookies, kept between requests because the browser
		// never sees them: they are stripped from the answer so they cannot be
		// set on Nextcloud's name.
		foreach ($this->loadCookies($userId, $base) as $cookie) {
			curl_setopt($curl, CURLOPT_COOKIELIST, $cookie);
		}
		// What the device's own page set in the browser goes through the cookie
		// engine as well, never as a header of its own. Sent as a header it
		// became a second Cookie: line beside the engine's, and a small device
		// web server reads only one of the two: a camera here took the line
		// without its session cookie, called the sign-in it had just granted
		// unknown, and sent every page after it back to the login screen.
		$sent = (string)($given['cookie'] ?? '');
		if ($sent !== '') {
			curl_setopt($curl, CURLOPT_COOKIE, $sent);
		}

		if ($files !== []) {
			// Sending a file to a device — new firmware, a saved configuration —
			// is one of the things people open its page for, so the upload is
			// carried through as it came, field names and file names intact.
			$fields = [];
			foreach ($post as $name => $value) {
				$fields[(string)$name] = is_array($value) ? (string)json_encode($value) : (string)$value;
			}
			foreach ($files as $name => $file) {
				if (!is_array($file) || !is_readable((string)($file['tmp_name'] ?? ''))) {
					continue;
				}
				$fields[(string)$name] = new \CURLFile(
					(string)$file['tmp_name'],
					(string)($file['type'] ?? 'application/octet-stream'),
					basename((string)($file['name'] ?? 'file')),
				);
			}
			curl_setopt($curl, CURLOPT_POST, true);
			curl_setopt($curl, CURLOPT_POSTFIELDS, $fields);
		} elseif ($rawBody !== '') {
			// A page that speaks to its device in JSON, or with anything else of
			// its own making, is carried word for word.
			curl_setopt($curl, CURLOPT_POSTFIELDS, $rawBody);
		} elseif ($post !== []) {
			curl_setopt($curl, CURLOPT_POSTFIELDS, http_build_query($post));
		} elseif ($method !== 'GET' && $method !== 'HEAD') {
			// A request with nothing to send still has a length, and it is zero.
			// Left unsaid, curl leaves out Content-Length altogether and a small
			// device web server waits for a body that is never coming: a camera
			// here asks itself for each page's settings with an empty POST and
			// the question in the address, and every one of those requests hung
			// until the camera gave up on it, so its pages came up with the
			// fields blank. A browser always says zero; so does this now.
			curl_setopt($curl, CURLOPT_POSTFIELDS, '');
		}
		if ($files === []) {
			// Some devices answer and then simply stop: an NTT phone system here
			// sends its 403 in under a second and holds the connection open
			// until the timeout, so the window sat empty for thirty seconds
			// waiting for a body that was never coming. A connection that has
			// carried nothing for ten seconds has finished, whatever it says.
			// A stream that is genuinely working — a camera, a download — is
			// carrying bytes and is never caught by this.
			curl_setopt($curl, CURLOPT_LOW_SPEED_LIMIT, 1);
			curl_setopt($curl, CURLOPT_LOW_SPEED_TIME, self::STALLED);
		}
		if ($method === 'HEAD') {
			curl_setopt($curl, CURLOPT_NOBODY, true);
		} elseif ($method !== 'GET') {
			curl_setopt($curl, CURLOPT_CUSTOMREQUEST, $method);
		}

		// A fragile embedded web server (some ASUS Command Center nodes) serves a few
		// files and then answers 500 to the rest of a page's resources, so the page
		// comes up blank. Two eased limits, both set in the admin settings: at most N
		// requests to one device at once, and a GET/HEAD that comes back 5xx is tried
		// again a few times with a short wait. A 5xx is always buffered (never streamed),
		// so nothing has reached the browser yet when it is retried.
		$idempotent = ($method === 'GET' || $method === 'HEAD');
		$retries = $idempotent ? $this->retryCount() : 0;
		$slot = $this->takeDeviceSlot($base);
		try {
			for ($try = 0; ; $try++) {
				$headers = [];
				$status = 0;
				$buffer = '';
				$sendHeaders = null;
				$streaming = false;
				$ok = curl_exec($curl);
				$status = $status ?: (int)curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
				$error = curl_error($curl);
				if ($streaming || $status < 500 || $try >= $retries) {
					break;
				}
				usleep($this->retryDelayMs() * 1000);
			}
		} finally {
			$this->releaseDeviceSlot($slot);
		}
		$this->saveCookies($userId, $base, (array)curl_getinfo($curl, CURLINFO_COOKIELIST));
		$received = (int)curl_getinfo($curl, CURLINFO_SIZE_DOWNLOAD_T);
		curl_close($curl);

		if ($streaming) {
			if ($diag) {
				$this->diagNote($userId, $base, $method, $path, $query, $status, $headers, $received, $began, 'streamed', $try, '');
			}
			return ['status' => $status, 'headers' => [], 'body' => '', 'html' => false, 'needsPassword' => false, 'realm' => '', 'streamed' => true];
		}
		if ($ok === false && $buffer === '') {
			// Say which of the two it was: nothing at all, or something that
			// started and then stopped. They are different faults.
			$why = $status > 0
				? $this->l->t('The device answered %d and then stopped sending, so there is no page to show.', [$status])
				: ($error !== '' ? $error : $this->l->t('The device did not answer'));
			if ($diag) {
				$this->diagNote($userId, $base, $method, $path, $query, $status, $headers, $received, $began, 'failed', $try, $why);
			}
			throw new \RuntimeException($why);
		}
		$body = $buffer;

		// A sandboxed window gets no sign-in box from the browser, so NetBase
		// has to ask on the device's behalf.
		$challenge = $headers['www-authenticate'] ?? '';
		$needsPassword = $status === 401 && $challenge !== '';
		if ($needsPassword && ($authorization !== '' || $credentials !== null)) {
			// What was remembered is no longer accepted; ask again.
			$this->forgetAuth($base, $userId);
		}

		$type = trim($headers['content-type'] ?? '');
		if ($type === '') {
			// Some device servers send no content type at all; a browser would
			// then be told to download the page instead of showing it.
			$start = ltrim(substr($body, 0, 256));
			$type = ($start !== '' && ($start[0] === '<' || stripos($start, '<!doctype') === 0))
				? 'text/html'
				: 'application/octet-stream';
		}
		$isHtml = str_contains(strtolower($type), 'html');
		$how = 'as is';
		if ($isHtml) {
			$how = 'rewritten';
			// Japanese device interfaces are often EUC-JP or Shift_JIS and say so
			// only in the markup. Anything inserted above that declaration can
			// push it out of the browser's reach, so it is promoted to the
			// header, where it is read first and cannot be pushed anywhere.
			if (!str_contains(strtolower($type), 'charset') && preg_match('#charset\s*=\s*["\']?([a-z0-9_-]+)#i', substr($body, 0, 4096), $m) === 1) {
				$type = 'text/html; charset=' . $m[1];
			}
			$body = $this->rewriteHtml($body, $base, $prefix, $path, $userId, $store);
		} elseif (str_contains(strtolower($type), 'css')) {
			$body = $this->rewriteCss($body, $prefix);
			$how = 'rewritten';
		} elseif (preg_match('#(java|ecma)script#i', $type) === 1) {
			$body = $this->rewriteJs($body);
			$how = 'rewritten';
		}
		if ($diag) {
			$this->diagNote($userId, $base, $method, $path, $query, $status, $headers + ['content-type' => $type], strlen($buffer), $began, $needsPassword ? 'asked for a password' : $how, $try, $error ?? '');
		}

		if ($opening) {
			// An error page shown as it is cannot answer either; a redirect is
			// followed by the page it leads to.
			$this->noteShown($userId, $base, ($status < 300 || $status >= 400) && !str_contains($body, self::REFERRER_META));
		}

		$out = [];
		foreach ($headers as $name => $value) {
			if (!self::passes($name, (int)$status)) {
				// set-cookie among them: the jar already holds the cookie; passing it on
				// would set one on Nextcloud's own domain.
				continue;
			}
			if ($name === 'location') {
				$value = $this->rewriteUrl($value, $base, $prefix, $path, $userId);
			}
			$out[$name] = $value;
		}
		$out['content-type'] = $type;

		return [
			'status' => $status,
			'headers' => $out,
			'body' => $body,
			'html' => $isHtml,
			'needsPassword' => $needsPassword,
			'realm' => $this->realm($challenge),
			'streamed' => false,
		];
	}

	/**
	 * One line of a device window's recording (see DeviceDiagService): what was
	 * asked, what came back and how, and the device's own headers that NetBase
	 * keeps from the browser — those are the usual suspects when a page that
	 * works on the device comes up blank or dead in the window.
	 *
	 * @param array<string, string> $headers the device's answer, before filtering
	 */
	private function diagNote(string $userId, string $base, string $method, string $path, string $query, int $status, array $headers, int $bytes, float $began, string $how, int $tries, string $error): void {
		$entry = [
			'm' => $method,
			'p' => DeviceDiagService::path($path, $query),
			's' => $status,
			'ms' => (int)round((microtime(true) - $began) * 1000),
			'b' => $bytes,
			'how' => $how,
		];
		$type = strtolower(trim(explode(';', (string)($headers['content-type'] ?? ''))[0]));
		if ($type !== '') {
			$entry['ct'] = $type;
		}
		if ($tries > 0) {
			$entry['retries'] = $tries;
		}
		if ($error !== '') {
			$entry['err'] = mb_substr($error, 0, 200);
		}
		if (isset($headers['location'])) {
			$entry['loc'] = DeviceDiagService::location((string)$headers['location'], $base);
		}
		if (isset($headers['www-authenticate'])) {
			$entry['auth'] = strtok((string)$headers['www-authenticate'], ' ') ?: '?';
		}
		if (isset($headers['set-cookie'])) {
			$entry['cookie'] = true;
		}
		$held = [];
		foreach (['x-frame-options', 'content-security-policy', 'strict-transport-security', 'link'] as $name) {
			if (isset($headers[$name])) {
				$held[] = $name;
			}
		}
		// Two whose value is itself the explanation of a blank page: a body the
		// browser is not told is compressed, and a forward it never hears of.
		if (isset($headers['content-encoding'])) {
			$held[] = 'content-encoding: ' . mb_substr((string)preg_replace('/[^a-z0-9, -]/i', '', (string)$headers['content-encoding']), 0, 30);
		}
		if (isset($headers['refresh'])) {
			$target = preg_match('/url\s*=\s*[\'"]?([^\'"]+)/i', (string)$headers['refresh'], $m) === 1 ? DeviceDiagService::location(trim($m[1]), $base) : '';
			$held[] = 'refresh' . ($target !== '' ? ' → ' . $target : '');
		}
		if ($held !== []) {
			$entry['held'] = $held;
		}
		$this->diag->record($userId, $base, $entry);
	}

	/** Enough of the status phrases for the ones a device actually sends. */
	public const REASONS = [
		200 => 'OK', 201 => 'Created', 202 => 'Accepted', 204 => 'No Content',
		206 => 'Partial Content', 301 => 'Moved Permanently', 302 => 'Found',
		303 => 'See Other', 304 => 'Not Modified', 307 => 'Temporary Redirect',
		308 => 'Permanent Redirect', 400 => 'Bad Request', 403 => 'Forbidden',
		404 => 'Not Found', 405 => 'Method Not Allowed', 416 => 'Range Not Satisfiable',
	];

	/** What a file is by its name, for the types a page cannot do without. */
	private const TYPES = [
		'js' => 'text/javascript', 'mjs' => 'text/javascript', 'css' => 'text/css',
		'gif' => 'image/gif', 'png' => 'image/png', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg',
		'svg' => 'image/svg+xml', 'ico' => 'image/x-icon',
	];

	/**
	 * The type of a file the device sends without one, or with one that says
	 * nothing. Nextcloud tells the browser not to guess (nosniff), and a script
	 * or a stylesheet with no type of its own is then refused, though the page
	 * works on the device itself: a Canon printer here sends all of its files so.
	 */
	private static function typeByName(string $path, int $status, string $type): string {
		$name = self::TYPES[strtolower(pathinfo($path, PATHINFO_EXTENSION))] ?? '';
		$bare = strtolower(trim(explode(';', $type)[0]));
		if ($name === '' || $status < 200 || $status >= 300) {
			return $type;
		}
		if ($bare === '') {
			return $name;
		}
		$vague = str_starts_with($name, 'text/') && in_array($bare, ['text/plain', 'application/octet-stream'], true);
		return $vague ? $name . substr($type, strlen(explode(';', $type)[0])) : $type;
	}

	/** Whether an answer goes straight through rather than being read whole. */
	private function passesThrough(int $status, array $headers): bool {
		if ($status === 401 || $status >= 500) {
			return false;
		}
		if ($this->saveAs !== null && $status >= 200 && $status < 300) {
			// A file to keep is kept as the device sent it, whatever its type.
			return true;
		}
		$type = strtolower((string)($headers['content-type'] ?? ''));
		if ($type === '') {
			return false;
		}
		// Scripts are held back with the markup and the stylesheets, because
		// they carry the same assumptions about where the page is running and
		// need the same correction. Everything else — images, downloads, the
		// firmware file itself — goes straight through untouched.
		return !str_contains($type, 'html')
			&& !str_contains($type, 'css')
			&& preg_match('#(java|ecma)script#', $type) !== 1;
	}

	/**
	 * The path as a web address may carry it.
	 *
	 * The router hands the path over already decoded, so a file whose name has
	 * a space in it arrives with a real space — and a real space cannot go into
	 * a request. A camera here keeps three of its menu icons under names like
	 * "Video Analytics.png", and every one of those came back as a broken
	 * picture. Only what a path may not hold is escaped; anything already fit
	 * to send, the percent sign included, is left exactly as it came so a path
	 * that was never decoded is not encoded twice.
	 */
	private function safePath(string $path): string {
		return (string)preg_replace_callback(
			'/[^A-Za-z0-9\-._~!$&\'()*+,;=:@\/%]/',
			static fn (array $m) => rawurlencode($m[0]),
			ltrim($path, '/'),
		);
	}

	/** @param array<string, string> $headers */
	private function sendHeaders(IOutput $output, int $status, array $headers): void {
		$status = $status ?: 200;
		// The status is set with the status line itself: by the time a device's
		// answer starts arriving, Nextcloud has already decided this response is
		// a 200, and a partial answer has to say so or a resumed download and a
		// seek in a video both break.
		foreach ($headers as $name => $value) {
			if (!self::passes($name, (int)$status)) {
				continue;
			}
			$output->setHeader($name . ': ' . $value);
		}
		// The browser's PDF viewer does not run in a sandbox: the file is saved
		// instead of showing a blocked page.
		if ($this->saveAs !== null && stripos((string)($headers['content-disposition'] ?? ''), 'attachment') !== 0) {
			// Without a name of the page's own, the browser takes the address's.
			$output->setHeader('Content-Disposition: attachment' . ($this->saveAs === '' ? '' : "; filename*=UTF-8''" . rawurlencode($this->saveAs)));
		} elseif ($this->sandboxed && !isset($headers['content-disposition'])
			&& str_contains(strtolower((string)($headers['content-type'] ?? '')), 'application/pdf')) {
			$output->setHeader('Content-Disposition: attachment');
		}
		// After the headers: PHP makes a 401 of any response the moment a
		// WWW-Authenticate header is set on it (see writeBuffered).
		$output->setHeader('HTTP/1.1 ' . $status . ' ' . (self::REASONS[$status] ?? 'Status'));
		$output->setHttpResponseCode($status);
	}

	// ------------------------------------------------------------------ safety

	/** Only this server's own networks, or a device a scan has actually seen. */
	/** Admin setting: how many requests to one device may be in flight at once (0 = no limit). */
	private function maxDeviceConnections(): int {
		return max(0, min(64, (int)$this->config->getAppValue('netbase', 'proxy_max_conn', '4')));
	}

	/** Admin setting: how many times a GET/HEAD that returns 5xx is retried (0 = never). */
	private function retryCount(): int {
		return max(0, min(10, (int)$this->config->getAppValue('netbase', 'proxy_retries', '2')));
	}

	/** Admin setting: the wait between those retries, in milliseconds. */
	private function retryDelayMs(): int {
		return max(0, min(5000, (int)$this->config->getAppValue('netbase', 'proxy_retry_ms', '400')));
	}

	/**
	 * Hold one of a device's limited connection slots before fetching, so a burst of a
	 * page's resources does not all hit a small device server at once. Needs a shared
	 * cache that counts; without one, nothing is limited. Returns the key to release, or
	 * null when there is nothing to release.
	 */
	private function takeDeviceSlot(string $base): ?string {
		$max = $this->maxDeviceConnections();
		if ($max === 0) {
			return null;
		}
		$cache = \OCP\Server::get(\OCP\ICacheFactory::class)->createDistributed('netbase-proxy');
		if (!$cache instanceof \OCP\IMemcache) {
			return null;
		}
		$key = 'conn_' . md5($base);
		$until = microtime(true) + 8.0;
		while (true) {
			$n = $cache->inc($key);
			if ($n === 1) {
				$cache->set($key, 1, 60);
			}
			if ($n !== false && $n <= $max) {
				return $key;
			}
			// over the limit: give the slot back and wait for one to free up
			if ($n !== false) {
				$cache->dec($key);
			}
			if (microtime(true) > $until) {
				// waited long enough; take a slot and proceed rather than fail the page
				$cache->inc($key);
				return $key;
			}
			usleep(60000);
		}
	}

	private function releaseDeviceSlot(?string $key): void {
		if ($key === null) {
			return;
		}
		$cache = \OCP\Server::get(\OCP\ICacheFactory::class)->createDistributed('netbase-proxy');
		if ($cache instanceof \OCP\IMemcache && $cache->dec($key) === false) {
			$cache->remove($key);
		}
	}

	/** Whether the window being served is sandboxed. */
	private bool $sandboxed = false;

	/** When the ticket of the window being served runs out; 0 when not said. */
	private int $expires = 0;

	/** Set when the page asked for a file to keep: the name it gave, or "". */
	private ?string $saveAs = null;

	/**
	 * The address each checked base resolved to, for the length of this
	 * request. pin() connects to this and to nothing else, so a name that
	 * answers differently a moment later cannot send the connection somewhere
	 * the check refused (review 2026-10-04, medium 5).
	 *
	 * @var array<string, string>
	 */
	private array $checked = [];

	public function validateBase(string $base): string {
		if (!preg_match('#^(https?)://([^/:]+|\[[0-9a-fA-F:]+\])(?::(\d+))?$#', rtrim($base, '/'), $m)) {
			throw new \InvalidArgumentException('Not a valid address');
		}
		[$all, $scheme, $host, $port] = array_pad($m, 4, '');
		$host = trim($host, '[]');
		// the server itself and link-local addresses (cloud metadata) only when an administrator allowed them (review X3)
		$this->tools->reach($host);
		if ($port !== '' && ((int)$port < 1 || (int)$port > 65535)) {
			throw new \InvalidArgumentException('Not a valid port');
		}

		$address = filter_var($host, FILTER_VALIDATE_IP) !== false ? $host : (string)($this->tools->addressesOf($host)[0] ?? '');
		if ($address === '' || filter_var($address, FILTER_VALIDATE_IP) === false) {
			throw new \InvalidArgumentException('That name does not resolve');
		}
		if (!$this->isLocal($address) && $this->devices->findByIp($address) === null) {
			throw new \RuntimeException('NetBase only opens devices on this server\'s own networks. That address is neither local nor in the device list.');
		}
		// An IPv6 literal keeps its brackets, or the address and the port run together (review X9).
		$shown = filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) !== false ? '[' . $host . ']' : $host;
		$normal = $scheme . '://' . $shown . ($port !== '' ? ':' . $port : '');
		$this->checked[$normal] = $address;
		return $normal;
	}

	/**
	 * curl is held to the address that was checked, so a name that answers differently a
	 * moment later cannot lead the connection somewhere the check refused (review X4).
	 * The address is the one validateBase() looked at in this same request, not a second
	 * lookup of the name: two lookups could be answered differently on purpose (medium 5).
	 * @return list<string> CURLOPT_RESOLVE entries (none for an IP literal)
	 */
	private function pin(string $base): array {
		if (!preg_match('#^https?://([^/:\[\]]+)(?::(\d+))?$#', $base, $m)) {
			return [];
		}
		$host = $m[1];
		if (filter_var($host, FILTER_VALIDATE_IP) !== false) {
			return [];
		}
		$port = ($m[2] ?? '') !== '' ? $m[2] : (str_starts_with($base, 'https') ? '443' : '80');
		$ip = $this->checked[$base] ?? '';
		if ($ip === '') {
			// Not checked in this request (which deliver() always does first):
			// then it is checked now, the same way, before anything connects.
			$this->validateBase($base);
			$ip = $this->checked[$base] ?? '';
		}
		return $ip === '' ? [] : [$host . ':' . $port . ':' . (str_contains($ip, ':') ? '[' . $ip . ']' : $ip)];
	}

	private function isLocal(string $address): bool {
		if (filter_var($address, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
			// Private, loopback and link-local addresses fail that filter, which
			// is exactly the set we want to allow.
			return true;
		}
		// A public address still counts as local when it is one of this
		// server's own, or sits inside a network it is attached to.
		foreach ($this->discovery->interfaces() as $interface) {
			foreach ($interface['addresses'] ?? [] as $own) {
				if (($own['ip'] ?? '') === $address) {
					return true;
				}
			}
		}
		return false;
	}

	// ------------------------------------------------------------------ passwords

	/** Keep what the device asked for, for as long as the window may live. */
	public function rememberAuth(string $base, string $userId, string $user, string $password): void {
		// The pair is kept, not a ready-made header: a device may ask in the
		// plain way or the digest way, and only curl knows which until it has
		// been asked.
		$secret = (string)json_encode(['u' => $user, 'p' => $password]);
		self::putState($this->authFile($userId, $base), $this->crypto->encrypt($secret));
	}

	public function forgetAuth(string $base, string $userId): void {
		@unlink($this->authFile($userId, $base));
	}

	/** @return array{user: string, password: string}|null */
	private function recallAuth(string $base, string $userId): ?array {
		$file = $this->authFile($userId, $base);
		if (!is_readable($file)) {
			return null;
		}
		self::touchState($file);
		try {
			$stored = (string)$this->crypto->decrypt((string)file_get_contents($file));
		} catch (\Throwable $e) {
			@unlink($file);
			return null;
		}
		$pair = json_decode($stored, true);
		if (!is_array($pair) || !isset($pair['u'])) {
			@unlink($file);
			return null;
		}
		return ['user' => (string)$pair['u'], 'password' => (string)($pair['p'] ?? '')];
	}

	private function authFile(string $userId, string $base): string {
		return $this->stateDir() . '/' . sha1($userId . '|' . $base) . '.auth';
	}

	/** What the device calls the thing it is guarding. */
	private function realm(string $challenge): string {
		if (preg_match('#realm\s*=\s*"([^"]*)"#i', $challenge, $m) === 1) {
			return mb_substr($m[1], 0, 120);
		}
		return '';
	}

	// ------------------------------------------------------------------ cookies

	/**
	 * The device's own session, kept for one person and one device.
	 *
	 * A page's frames are fetched all at once, so several requests write here
	 * within the same instant; each keeps what it learnt and leaves the rest
	 * alone, rather than replacing the lot with its own view.
	 *
	 * @return list<string> cookies in the tab-separated form curl speaks
	 */
	private function loadCookies(string $userId, string $base): array {
		$file = $this->cookieFile($userId, $base);
		if (!is_readable($file)) {
			return [];
		}
		self::touchState($file);
		$lines = preg_split('/\r\n|\r|\n/', (string)file_get_contents($file)) ?: [];
		return array_values(array_filter($lines, static fn (string $line) => trim($line) !== ''));
	}

	/** @param array<int, string> $cookies */
	private function saveCookies(string $userId, string $base, array $cookies): void {
		if ($cookies === []) {
			return;
		}
		$file = $this->cookieFile($userId, $base);
		self::changeState($file, static function (string $kept) use ($cookies): string {
			$known = [];
			foreach (preg_split('/\r\n|\r|\n/', $kept) ?: [] as $line) {
				$key = self::cookieKey($line);
				if ($key !== '') {
					$known[$key] = $line;
				}
			}
			foreach ($cookies as $line) {
				$key = self::cookieKey((string)$line);
				if ($key !== '') {
					$known[$key] = (string)$line;
				}
			}
			return implode("\n", array_slice($known, -100)) . "\n";
		});
	}

	/** Domain, path and name together identify one cookie. */
	private static function cookieKey(string $line): string {
		$line = trim($line);
		if ($line === '' || (str_starts_with($line, '#') && !str_starts_with($line, '#HttpOnly_'))) {
			return '';
		}
		$parts = explode("\t", $line);
		if (count($parts) < 6) {
			return '';
		}
		return $parts[0] . '|' . $parts[2] . '|' . $parts[5];
	}

	private function cookieFile(string $userId, string $base): string {
		return $this->stateDir() . '/' . sha1($userId . '|' . $base) . '.cookies';
	}

	private function stateDir(): string {
		$dir = sys_get_temp_dir() . '/netbase-proxy';
		if (!is_dir($dir)) {
			@mkdir($dir, 0700, true);
		}
		return $dir;
	}

	/**
	 * Put a file here in one step: whoever reads it meanwhile gets all of the
	 * old one or all of the new one, never a part. A page's requests come
	 * several at once, and a file read half-written cost a window its page or
	 * a device its sign-in. When it cannot be written whole (a full disk), the
	 * old one stays.
	 */
	private static function putState(string $file, string $content): bool {
		$new = @tempnam(dirname($file), 'new-');
		if ($new === false) {
			return false;
		}
		@chmod($new, 0600);
		if (@file_put_contents($new, $content) !== strlen($content) || !@rename($new, $file)) {
			@unlink($new);
			return false;
		}
		return true;
	}

	/**
	 * Change what a file here holds, one request at a time. The lock is a file
	 * of its own, because the file itself is replaced.
	 *
	 * @param callable(string): ?string $change null leaves the file as it is
	 */
	private static function changeState(string $file, callable $change): void {
		$lock = @fopen($file . '.lock', 'c');
		if ($lock === false) {
			return;
		}
		try {
			if (!flock($lock, LOCK_EX)) {
				return;
			}
			self::touchState($file . '.lock');
			$content = $change(is_file($file) ? (string)@file_get_contents($file) : '');
			if ($content !== null) {
				self::putState($file, $content);
			}
		} finally {
			flock($lock, LOCK_UN);
			fclose($lock);
		}
	}

	/** How long what belongs to a window, and what belongs to a device, is kept unused. */
	private const WINDOW_STATE_DAYS = 1;
	private const DEVICE_STATE_DAYS = 90;

	/**
	 * Drop what nobody has used for a long time (the daily TidyJob): what
	 * belonged to windows whose tickets have run out, and the passwords,
	 * cookies and page storage of devices not opened for three months.
	 *
	 * @return int how many files went
	 */
	public function tidy(): int {
		$gone = 0;
		foreach (glob($this->stateDir() . '/*') ?: [] as $file) {
			$end = pathinfo($file, PATHINFO_EXTENSION);
			$name = basename($file);
			$days = match (true) {
				in_array($end, ['auth', 'cookies', 'page'], true) => self::DEVICE_STATE_DAYS,
				in_array($end, ['win', 'page-at', 'seen', 'lock'], true), str_starts_with($name, 'new-'), str_starts_with($name, 'diag-') => self::WINDOW_STATE_DAYS,
				default => 0,
			};
			if ($days > 0 && is_file($file) && (int)@filemtime($file) < time() - $days * 86400 && @unlink($file)) {
				$gone++;
			}
		}
		return $gone;
	}

	/** Still in use: counted from today again. Once a day is enough. */
	private static function touchState(string $file): void {
		$at = @filemtime($file);
		if ($at !== false && $at < time() - 86400) {
			@touch($file);
		}
	}

	/**
	 * What the proxy last sent for a page being opened in this person's window
	 * of a device: a page, which answers NetBase when spoken to, or a file
	 * shown as it is (a text, a picture), which cannot. NetBase cannot look
	 * into a sandboxed window; when nothing in it answers, this tells such a
	 * file from a page that has left the window.
	 */
	private function noteShown(string $userId, string $base, bool $file): void {
		self::putState($this->seenFile($userId, $base), $file ? 'file' : 'page');
	}

	public function showsFile(string $userId, string $base): bool {
		return @file_get_contents($this->seenFile($userId, $base)) === 'file';
	}

	/** By host: a device that moves its page to https is still the same window. */
	private function seenFile(string $userId, string $base): string {
		return $this->stateDir() . '/' . sha1($userId . '|' . strtolower((string)parse_url($base, PHP_URL_HOST))) . '.seen';
	}

	/** The page a sandboxed window last showed; set it by giving one. */
	public function lastPage(string $token, ?string $path = null): ?string {
		$file = $this->stateDir() . '/' . sha1($token) . '.page-at';
		if ($path !== null) {
			self::putState($file, $path);
			return $path;
		}
		return is_readable($file) ? (string)file_get_contents($file) : null;
	}

	// ------------------------------------------- what a sandboxed page keeps

	/** Proof a sandboxed page gives NetBase before it is handed the clipboard. */
	public function bridgeKey(string $userId): string {
		return self::pack($this->crypto->calculateHMAC('bridge|' . $userId, $this->secret()));
	}

	/** @return array{c: array<string, string>, l: array<string, string>, s: array<string, string>} */
	public function pageStore(string $userId, string $base, string $token): array {
		$read = function (string $file): array {
			if (!is_file($file)) {
				return [];
			}
			self::touchState($file);
			$raw = (string)@file_get_contents($file);
			$kept = $this->unpackState($raw);
			if ($kept === null) {
				// Not ours to read any more (the server's secret changed, a
				// damaged file): the page starts afresh rather than not at all.
				@unlink($file);
			}
			return $kept ?? [];
		};
		$kept = $read($this->stateDir() . '/' . sha1($userId . '|' . $base) . '.page');
		$window = $read($this->stateDir() . '/' . sha1($token) . '.win');
		return ['c' => (array)($kept['c'] ?? []), 'l' => (array)($kept['l'] ?? []), 's' => (array)($window['s'] ?? [])];
	}

	/** What a page's storage file holds; null when it cannot be read. */
	private function unpackState(string $raw): ?array {
		if ($raw === '') {
			return [];
		}
		try {
			$kept = json_decode((string)$this->crypto->decrypt($raw), true);
		} catch (\Throwable) {
			return null;
		}
		return is_array($kept) ? $kept : null;
	}

	/** One change: kind c (cookie), l (localStorage) or s (sessionStorage); null value removes, null key clears. */
	public function keepPageValue(string $userId, string $base, string $token, string $kind, ?string $key, ?string $value): void {
		if (!in_array($kind, ['c', 'l', 's'], true) || strlen((string)$key) + strlen((string)$value) > 65536) {
			return;
		}
		$file = $this->stateDir() . '/' . ($kind === 's' ? sha1($token) . '.win' : sha1($userId . '|' . $base) . '.page');
		self::changeState($file, function (string $raw) use ($kind, $key, $value): ?string {
			$all = $this->unpackState($raw) ?? [];
			if ($key === null) {
				unset($all[$kind]);
			} elseif ($value === null) {
				unset($all[$kind][$key]);
			} else {
				$all[$kind][$key] = $value;
			}
			$packed = $this->crypto->encrypt((string)json_encode($all));
			return strlen($packed) < 1048576 ? $packed : null;
		});
	}

	// ------------------------------------------------------------------ rewriting

	/** Put into every page, just before NetBase's own script. */
	private const REFERRER_META = '<meta name="referrer" content="same-origin">';

	/** Everything the page points at has to come back through this server. */
	private function rewriteHtml(string $body, string $base, string $prefix, string $path, string $userId = '', ?array $store = null): string {
		// <base href> says where the page's relative addresses start, and it has
		// to stay: a Fortinet's sign-in page at / keeps its files under /login/
		// and says so there; without it every one of them was asked for in the
		// wrong place and the page stayed blank (2026-12-23). An address on this
		// device becomes a path, which gets its prefix below like any other. One
		// that leads elsewhere would send the page's own links out of the
		// window, so that goes. <base target="content"> is the only thing
		// telling a frameset's menu which frame to fill, and always stays. What
		// a script writes is the script's: the shim corrects it on the way in.
		$body = preg_replace_callback(
			'#(<script\b[^>]*>.*?</script\s*>|<!--.*?-->)|<base\b([^>]*)>#is',
			function (array $m) use ($base, &$path): string {
				if ($m[1] !== '') {
					return $m[0];
				}
				$out = '';
				if (preg_match('#\bhref\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s"\'>]+))#i', $m[2], $h, PREG_UNMATCHED_AS_NULL) === 1) {
					$start = $this->baseOf(html_entity_decode(trim($h[1] ?? $h[2] ?? $h[3] ?? ''), ENT_QUOTES | ENT_HTML5), $base, $path);
					if ($start !== null) {
						$path = $start;
						$out .= ' href="' . htmlspecialchars($start, ENT_QUOTES) . '"';
					}
				}
				if (preg_match('#\btarget\s*=\s*(["\']?)([^"\'\s>]+)\1#i', $m[2], $t) === 1) {
					$out .= ' target="' . htmlspecialchars($t[2], ENT_QUOTES) . '"';
				}
				return $out === '' ? '' : '<base' . $out . '>';
			},
			$body,
		) ?? $body;

		// Absolute paths would otherwise hit Nextcloud itself.
		$body = preg_replace_callback(
			'#\b(href|src|action|background|data-src|poster)\s*=\s*(["\'])(/[^"\']*)\2#i',
			static fn (array $m) => $m[1] . '=' . $m[2] . $prefix . $m[3] . $m[2],
			$body,
		) ?? $body;

		// A relative address that climbs out of the window. On the device the
		// climb stops at the root; here it eats the ticket and the request
		// arrives as somebody else's. A camera at one site asks for
		// ../script/inputrestriction.js from /login.html, and the page then
		// runs without the file it needed. Resolved here and clamped where the
		// device would clamp it — before the browser ever sees it, because
		// correcting the DOM afterwards is too late to stop the request.
		$body = preg_replace_callback(
			'#\b(href|src|action|background|data-src|poster)\s*=\s*(["\'])(\.\.[^"\']*)\2#i',
			function (array $m) use ($prefix, $path): string {
				$climbed = $this->resolveAgainst($path, $m[3]);
				return $m[1] . '=' . $m[2] . ($climbed === null ? $m[3] : $prefix . $climbed) . $m[2];
			},
			$body,
		) ?? $body;

		// Absolute addresses: the ones on this device, and the ones on another
		// device this server can also reach — a controller linking to what it
		// manages. Anything further afield is left exactly as it is.
		$body = preg_replace_callback(
			'#(["\'(])(https?://[^"\'()\s]+)#i',
			function (array $m) use ($base, $prefix, $path, $userId): string {
				return $m[1] . $this->rewriteUrl($m[2], $base, $prefix, $path, $userId);
			},
			$body,
		) ?? $body;

		// A device page often aims its links at the whole browser window — the
		// frameset habit of _top and _parent, which on the device means "replace
		// everything". Inside NetBase that would mean walking out of the app, and
		// _self would trap the page in whichever small frame the link sat in. Both
		// are wrong: what the device means by "everything" is this window, which
		// carries that name.
		$body = self::rewriteTargets($body);

		// A page that forwards itself with a meta refresh is common on routers
		// and printers, and the address inside it needs the same treatment.
		$body = preg_replace_callback(
			'#(<meta[^>]*http-equiv\s*=\s*["\']?refresh["\']?[^>]*content\s*=\s*["\'])([^"\']*)#i',
			function (array $m) use ($base, $prefix, $path, $userId) {
				return $m[1] . preg_replace_callback(
					'#(url\s*=\s*)(\S+)#i',
					fn (array $u) => $u[1] . $this->rewriteUrl(trim($u[2], '\'"'), $base, $prefix, $path, $userId),
					$m[2],
				);
			},
			$body,
		) ?? $body;

		$body = $this->rewriteCss($body, $prefix);

		// So do the scripts written straight into a button or a link: onclick="…" and
		// href="javascript:…" (the RICOH header's menu is made of these).
		$body = preg_replace_callback(
			'#(\son[a-z]+\s*=\s*)(["\'])(.*?)\2#is',
			fn (array $m) => $m[1] . $m[2] . $this->rewriteJs($m[3]) . $m[2],
			$body,
		) ?? $body;
		$body = preg_replace_callback(
			'#(\bhref\s*=\s*)(["\'])(javascript:)(.*?)\2#is',
			fn (array $m) => $m[1] . $m[2] . $m[3] . $this->rewriteJs($m[4]) . $m[2],
			$body,
		) ?? $body;
		// Inline scripts hold the same assumptions as the files beside them.
		$body = preg_replace_callback(
			'#(<script\b(?![^>]*\bsrc\s*=)[^>]*>)(.*?)(</script\s*>)#is',
			fn (array $m) => $m[1] . $this->rewriteJs($m[2]) . $m[3],
			$body,
		) ?? $body;

		// Rewriting the markup cannot catch an address a script builds while the
		// page runs, so the page is given a small shim that redirects those the
		// same way. Without it, a device interface that fetches its own data
		// would reach for Nextcloud's root instead.
		// Only a page gets the shim. A device also answers with things that are
		// not pages and are read by script rather than shown: a camera here
		// signs in and gets back an empty body with a 200, and putting our
		// script into that made the answer something the page did not
		// recognise, so it stayed on the login screen having just been let in.
		if (preg_match('#<(?:!doctype\s+html|html|head|body|frameset)\b#i', $body) !== 1) {
			return $body;
		}

		// Said in the page itself as well as in the header, because the header
		// on the response that created the document does not always win: a
		// camera here needs the request to say which of its own pages it came
		// from, and Nextcloud's no-referrer left the device turning every page
		// after the sign-in away. Same-origin keeps it inside this server.
		$shim = self::REFERRER_META . $this->shim($prefix, $userId, $store);
		// While someone is diagnosing this device, the page also reports what
		// it does — after the shim, so what it sees is what the page asked for.
		if ($userId !== '' && isset($this->diag) && $this->diag->active($userId, $base)) {
			$shim .= $this->recorder($prefix);
			if ($store !== null) {
				$body = self::openScripts($body);
			}
		}
		$at = self::shimPlace($body);
		return substr($body, 0, $at) . $shim . substr($body, $at);
	}

	/**
	 * Where in a page NetBase's own script goes: after the character set
	 * declaration, so that stays where the browser looks for it, and before
	 * anything the page runs itself.
	 *
	 * Only what the browser reads as markup counts. A Kyocera printer keeps its
	 * old declarations in a comment; the script went in after them, was part of
	 * the comment, and the page ran without it and stopped (2026-12-23).
	 */
	private static function shimPlace(string $body): int {
		$blank = static fn (array $m): string => str_repeat(' ', strlen($m[0]));
		// Comments go, and what is inside a script; the tags of the script stay.
		$seen = preg_replace_callback('#(?<=>)(?<!-->)[^<]*+(?=</script)|<!--(?:-?>|.*?(?:-->|--!>))#is', $blank, $body) ?? $body;
		$seen = preg_replace_callback('#(<script\b[^>]*>)(.*?)(?=</script\s*>)#is', static fn (array $m): string => $m[1] . str_repeat(' ', strlen($m[2])), $seen) ?? $seen;
		$first = preg_match('#<script\b#i', $seen, $m, PREG_OFFSET_CAPTURE) === 1 ? $m[0][1] : PHP_INT_MAX;
		foreach (['#<meta\b[^>]*charset[^>]*>#i', '#<head\b[^>]*>#i'] as $tag) {
			if (preg_match($tag, $seen, $m, PREG_OFFSET_CAPTURE) === 1) {
				return min($first, $m[0][1] + strlen($m[0][0]));
			}
		}
		return 0;
	}

	/** The path a page's <base href> stands for on the device, or null when it leads away from it. */
	private function baseOf(string $href, string $base, string $path): ?string {
		if (strncasecmp($href, $base, strlen($base)) === 0 && in_array($href[strlen($base)] ?? '', ['', '/', '?', '#'], true)) {
			$href = substr($href, strlen($base)) ?: '/';
		}
		$href = (string)preg_replace('/[?#].*$/s', '', $href);
		if ($href === '' || str_starts_with($href, '//') || preg_match('#^[a-z][a-z0-9+.-]*:#i', $href) === 1) {
			return null;
		}
		$parts = $href[0] === '/' ? [] : array_slice(explode('/', trim($path, '/')), 0, str_ends_with($path, '/') ? null : -1);
		$steps = explode('/', ltrim($href, '/'));
		$name = array_pop($steps);
		foreach ($steps as $step) {
			if ($step === '..') {
				array_pop($parts);
			} elseif ($step !== '.' && $step !== '') {
				$parts[] = $step;
			}
		}
		if ($name === '..') {
			array_pop($parts);
		}
		$parts = array_filter($parts, static fn (string $p): bool => $p !== '');
		return '/' . ($parts === [] ? '' : implode('/', $parts) . '/') . (in_array($name, ['.', '..'], true) ? '' : $name);
	}

	/**
	 * Have the page's script files tell their errors while it is diagnosed. A
	 * sandboxed page is a stranger to its own files, and of a stranger's
	 * script a browser says only "Script error.", unless it was asked for as
	 * one that may be read. "_nb" keeps a copy the browser already holds,
	 * fetched the other way, from being used; the proxy takes it off again.
	 *
	 * Written without quotes: the tag may stand inside a script's own string.
	 */
	private static function openScripts(string $body): string {
		return preg_replace_callback(
			'~<script\b(?![^>]*\bcrossorigin\b)(?=[^>]*\ssrc\s*=)[^>]*>~i',
			static function (array $m): string {
				$tag = preg_replace_callback(
					'~(\ssrc\s*=\s*["\']?)([\w./:%\~@,;+-]+(?:\?[\w./:%\~@,;+=&-]*)?)(?=["\'\s>])~i',
					static fn (array $s): string => $s[1] . $s[2] . (str_contains($s[2], '?') ? '&' : '?') . '_nb=' . time(),
					$m[0],
					1,
				) ?? $m[0];
				return '<script crossorigin=anonymous' . substr($tag, 7);
			},
			$body,
		) ?? $body;
	}

	/**
	 * Point a device's frame-busting targets at this window — but only where it
	 * is a real HTML attribute.
	 *
	 * `target="_top"`, `_parent` and `_blank` mean "replace everything", which on
	 * the device is the whole page and inside NetBase would walk out of the app;
	 * they are aimed instead at this window, which carries that name.
	 *
	 * The rewrite must never reach inside a <script>. A device page (an ASUS
	 * router's WAN page is one) builds HTML in a JavaScript string, and that
	 * string can hold `target='_top'` in single quotes inside a double-quoted JS
	 * string; swapping it for a double-quoted attribute there closes the JS
	 * string early, the script stops on a syntax error, and everything it was
	 * going to write — the page's labels — never appears. So a script block is
	 * matched first and returned untouched; only what is left is an attribute.
	 *
	 * The same router sends a script of its own as a page (help_content.js), with
	 * no <script> around it to tell. So the quotes stay the ones that were there,
	 * and where there were none, none are added: the string around them holds.
	 */
	private static function rewriteTargets(string $body): string {
		return preg_replace_callback(
			'#(<script\b[^>]*>.*?</script\s*>)'
			. '|\btarget\s*=\s*(["\'])\s*_(?:top|parent|blank)\s*\2'
			. '|\btarget\s*=\s*_(?:top|parent|blank)(?=[\s>])#is',
			static fn (array $m): string => ($m[1] ?? '') !== ''
				? $m[1]
				: 'target=' . ($m[2] ?? '') . self::WINDOW_NAME . ($m[2] ?? ''),
			$body,
		) ?? $body;
	}

	/**
	 * Corrects a script's idea of where it is running.
	 *
	 * Device firmware is written to be the whole page. `window.top` is taken to
	 * be itself — the LinkStation calls `window.top.setLang(...)`, which through
	 * the proxy reaches NetBase's own page and is not there — and the path is
	 * taken to be its own, which is how the same firmware talks itself into an
	 * endless redirect. Both are answered with what the shim provides.
	 *
	 * Only reads are rewritten: `x = location.pathname` becomes a call, while
	 * `location.pathname = x`, which is a navigation, is left exactly as it was.
	 */
	private function rewriteJs(string $body): string {
		$body = $this->ownNames($body, $kept);
		// window.top / window.parent, and the bare forms, which in a device's
		// firmware are the window unless it declared them (ownNames()).
		$body = preg_replace('#(?<![\w$])(?:window\s*\.\s*)?top\s*\.\s*location\b#', 'window.__nbTop.location', $body) ?? $body;
		$body = preg_replace('#(?<![\w$.])(?:window\s*\.\s*)?parent\s*\.\s*location\b#', 'window.__nbParent.location', $body) ?? $body;
		// Assignments to top.location get a proxy of their own, so a frame-buster
		// that asks for the address it already shows (beParent) can be dropped
		// without touching reads of top.location or the page's own location.
		$body = preg_replace(
			'#\b__nbTop\s*\.\s*location\s*\.\s*(href\s*=(?!=)|assign\s*\(|replace\s*\()#',
			'__nbTop.__nbTopLoc.$1',
			$body,
		) ?? $body;
		$body = preg_replace('#\bwindow\s*\.\s*top\b(?!\s*=[^=])#', 'window.__nbTop', $body) ?? $body;
		$body = preg_replace('#\bwindow\s*\.\s*parent\b(?!\s*=[^=])#', 'window.__nbParent', $body) ?? $body;
		// document.location is the same object as window.location; saying so
		// here means only one of them has to be dealt with below.
		$body = preg_replace('#\bdocument\s*\.\s*location\b(?!\s*=[^=])#', 'window.location', $body) ?? $body;

		// Reading the path: the page's own, and that of something else — another
		// frame, or an object that keeps window.location as a property of its
		// own ("this.location.pathname", as Backbone does).
		$body = preg_replace(
			'#(?<![\w$.])(?:window\s*\.\s*)?location\s*\.\s*pathname\b(?!\s*=[^=])#',
			'window.__nbPath()',
			$body,
		) ?? $body;
		$body = preg_replace('#\.\s*location\s*\.\s*pathname\b(?!\s*=[^=])#', '.__nbPlace.pathname', $body) ?? $body;
		// Angular keeps it as "_location", and there the answer depends on the
		// page: see __nbRoute() in the shim.
		$body = preg_replace('#\bthis\s*\.\s*_location\s*\.\s*pathname\b(?!\s*=[^=])#', 'window.__nbRoute(this._location)', $body) ?? $body;

		// Going somewhere. An assignment to location.href cannot be intercepted
		// at run time — the property is unforgeable — so the object being
		// assigned to is swapped for one that can put the address right first.
		// An ASUS router's front page is a single line of exactly this:
		// window.top.location.href = '/Main_Login.asp', which without the swap
		// leaves the window and lands on Nextcloud's own root.
		$body = preg_replace(
			'#(?<![\w$.])location\s*\.\s*(href\s*=(?!=)|assign\s*\(|replace\s*\()#',
			'__nbLoc.$1',
			$body,
		) ?? $body;
		$body = preg_replace('#\.\s*location\s*\.\s*(href\s*=(?!=)|assign\s*\(|replace\s*\()#', '.__nbPlace.$1', $body) ?? $body;

		// The same without ".href": parent.work.location = '/web/...' is how a RICOH MFP's
		// header moves the pane beside it, and top.location = '...' how it signs in. Left
		// alone the address kept its leading slash, the pane was sent to Nextcloud's own
		// root and the browser refused it (seen on a customer site, 2026-09-27). Whose
		// location it is — a window's, or a property some object calls that — shows
		// only when the script runs, so ".__nbLocation" and ".__nbPlace" are asked
		// there, and every object answers. The bare "__nbLoc" is the window's alone:
		// in onclick="…" a name is looked for in the button first.
		$body = preg_replace('#\b__nbTop\s*\.\s*location\s*=(?![=>])#', '__nbTop.__nbTopLoc.href =', $body) ?? $body;
		$body = preg_replace('#(?<![\w$.])(?:window|document)\s*\.\s*location\s*=(?![=>])#', '__nbLoc.href =', $body) ?? $body;
		$body = preg_replace('#\b(?:window|document)\s*\.\s*location\s*=(?![=>])#', '__nbLocation =', $body) ?? $body;
		$body = preg_replace('#(?<![\w$.])location\s*=(?![=>])#', '__nbLoc.href =', $body) ?? $body;
		$body = preg_replace('#\.\s*location\s*=(?![=>])#', '.__nbLocation =', $body) ?? $body;
		return $kept ? str_replace(["\x01ocation", "\x01op", "\x01arent"], ['location', 'top', 'parent'], $body) : $body;
	}

	/**
	 * Sets apart what a script calls location, top or parent itself, so that
	 * the rewriting passes it by ($kept: it is then to be put back), and points
	 * a bare "top" that is the browser's at this window's own document: a
	 * Buffalo router keeps its settings in top.G_option, which reached for
	 * NetBase's page around the window and was refused (WSR-2533DHPL,
	 * 2026-12-23). A bare "parent" is answered by the shim.
	 */
	private function ownNames(string $body, ?bool &$kept): string {
		$kept = false;
		if (str_contains($body, "\x01")
			|| preg_match('#(?<![\w$.])(?:location\b|(?:top|parent)\s*(?:\.|\[|[=!]=)|self\s*\.\s*top\b)|[=!(]\s*top\b#', $body) !== 1) {
			return $body;
		}
		$uses = ScriptNames::find($body, ['location', 'top', 'parent', 'self']);
		if ($uses === null) {
			// Not understood. At the least, no declaration is broken.
			$body = preg_replace('#\b(var|let|const)(\s+)location\b#', "$1$2\x01ocation", $body, -1, $n) ?? $body;
			$kept = $n > 0;
			return $body;
		}
		$out = '';
		$from = 0;
		foreach ($uses as [$at, $name, $whose]) {
			if ($at < $from) {
				continue;
			}
			$put = null;
			$end = $at + strlen($name);
			if ($name === 'self') {
				if ($whose === ScriptNames::BROWSER && preg_match('#\Gself\s*\.\s*top\b(?!\s*=[^=])#', $body, $m, 0, $at) === 1) {
					$put = 'window.__nbTop';
					$end = $at + strlen($m[0]);
				}
			} elseif ($whose === ScriptNames::GLOBAL_VAR) {
				// Outside a function "var location = x" goes to x all the same.
				if ($name === 'location' && preg_match('#\Glocation\s*=(?![=>])#', $body, $m, 0, $at) === 1) {
					$put = '__nbGone = __nbLoc.href =';
					$end = $at + strlen($m[0]);
				} elseif ($name !== 'top') {
					$put = "\x01" . substr($name, 1);
				}
			} elseif ($whose !== ScriptNames::BROWSER) {
				$put = "\x01" . substr($name, 1);
			} elseif ($name === 'top'
				&& (preg_match('#\Gtop\s*(?:\.(?!\.)|\[|[=!]==?|\)|&&|\|\||;)#', $body, $m, 0, $at) === 1
					|| preg_match('#[=!]=\s*$#', substr($body, max(0, $at - 8), min(8, $at))) === 1)) {
				$put = 'window.__nbTop';
			}
			if ($put !== null) {
				$kept = $kept || $put[0] === "\x01";
				$out .= substr($body, $from, $at - $from) . $put;
				$from = $end;
			}
		}
		return $out . substr($body, $from);
	}

	/**
	 * The page's half of a diagnosis: what happened in the window, told to
	 * NetBase around it (DeviceDiagService keeps the server's half).
	 *
	 * It reports errors, files that failed to load, what was clicked and what
	 * a form or a script sent where — and never the page's text, a field's
	 * value or a password. Addresses lose their ticket, and the values after
	 * their "?". Only ever in a page being diagnosed.
	 */
	private function recorder(string $prefix): string {
		$script = <<<'JS'
(function () {
	if (window.__nbDiag) { return; }
	window.__nbDiag = true;
	var P = __PREFIX__;
	var ROOT = P.slice(0, P.indexOf('/proxy/') + 7);
	function opaque(s) {
		return s.length >= 16 && /^[A-Za-z0-9_\-+.%~]+$/.test(s) && /\d/.test(s) && /[A-Za-z]/.test(s)
			&& !/\.(s?html?|js|css|cgi|asp|aspx|php|jsp|json|xml|png|gif|jpe?g|svg|ico|woff2?|ttf|txt)$/i.test(s);
	}
	function mask(path, search) {
		path = path.replace(/[^\/;=,&]+/g, function (part) { return opaque(part) ? '…' : part; });
		var q = '';
		if (search && search.length > 1) {
			q = '?' + search.slice(1).split('&').filter(function (kv) { return kv && kv.indexOf('_nb=') !== 0; }).map(function (kv) {
				var k = kv.split('=')[0];
				k = opaque(k) ? '…' : k;
				return kv.indexOf('=') >= 0 ? k + '=*' : k;
			}).join('&');
			if (q === '?') { q = ''; }
		}
		return path + q;
	}
	// The device's own path for an address, as the page means it; a ticket never leaves.
	function where(u) {
		try {
			var a = new URL(String(u), location.href);
			if (a.protocol === 'javascript:') { return 'javascript:…'; }
			if (a.origin === location.origin) {
				if (a.pathname.indexOf(ROOT) === 0) {
					var rest = a.pathname.slice(ROOT.length), i = rest.indexOf('/');
					return mask(i < 0 ? '/' : rest.slice(i), a.search);
				}
				return mask(a.pathname, a.search);
			}
			return a.protocol + '//' + a.host + mask(a.pathname, a.search);
		} catch (e) { return '?'; }
	}
	var top = window.top;
	function send(kind, data) {
		data = data || {};
		data.k = kind;
		data.t = Date.now();
		data.at = where(location.href);
		if (window !== window.__nbTop) { data.frame = true; }
		try { top.postMessage({ netbase: 'diag', ev: data }, location.origin); } catch (e) { /* nothing to tell */ }
	}
	function short(x) { return String(x && x.message ? x.message : x).slice(0, 300); }
	window.addEventListener('error', function (e) {
		var t = e.target;
		if (t && t !== window && t.tagName) {
			send('load-failed', { tag: t.tagName.toLowerCase(), url: where(t.currentSrc || t.src || t.href || '') });
			return;
		}
		send('error', { msg: short(e.message || ''), src: e.filename ? where(e.filename) : '', line: e.lineno || 0, col: e.colno || 0 });
	}, true);
	window.addEventListener('unhandledrejection', function (e) { send('rejection', { msg: short(e.reason) }); });
	document.addEventListener('securitypolicyviolation', function (e) { send('blocked', { url: where(e.blockedURI || ''), rule: e.violatedDirective || '' }); });
	// A file added by a script, asked for so that its errors can be read (openScripts() does it for the markup).
	var src = self.origin === 'null' && Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'src');
	if (src && src.set) {
		Object.defineProperty(HTMLScriptElement.prototype, 'src', {
			configurable: true, enumerable: src.enumerable, get: src.get,
			set: function (u) {
				u = String(u);
				if (!/^(data|blob):/i.test(u)) {
					if (this.crossOrigin === null) { this.crossOrigin = 'anonymous'; }
					u += (u.indexOf('?') < 0 ? '?' : '&') + '_nb=' + Date.now();
				}
				src.set.call(this, u);
			}
		});
		['write', 'writeln'].forEach(function (name) {
			var was = document[name];
			document[name] = function () {
				return was.apply(document, Array.prototype.map.call(arguments, function (html) {
					return String(html).replace(/<script\b(?![^>]*\bcrossorigin\b)(?=[^>]*\ssrc\s*=)[^>]*>/gi, function (tag) {
						return '<script crossorigin=anonymous' + tag.slice(7).replace(/(\ssrc\s*=\s*["']?)([\w.\/:%~@,;+-]+)(\?[\w.\/:%~@,;+=&-]*)?(?=["'\s>])/i, function (all, head, path, q) {
							return head + path + (q ? q + '&' : '?') + '_nb=' + Date.now();
						});
					});
				}));
			};
		});
	}
	var cerr = console.error;
	console.error = function () {
		try { send('console', { msg: Array.prototype.map.call(arguments, short).join(' ').slice(0, 300) }); } catch (x) { /* never in the way */ }
		return cerr.apply(console, arguments);
	};
	// What was clicked: the element, never its text.
	document.addEventListener('click', function (e) {
		var el = e.target;
		if (el && el.closest) { el = el.closest('a,button,input,select,label,area,[onclick]') || el; }
		if (!el || !el.tagName) { return; }
		var d = { tag: el.tagName.toLowerCase() };
		if (el.id) { d.id = String(el.id).slice(0, 40); }
		if (el.getAttribute('name')) { d.name = String(el.getAttribute('name')).slice(0, 40); }
		if (el.getAttribute('type')) { d.type = String(el.getAttribute('type')).slice(0, 20); }
		var href = el.getAttribute('href');
		if (href) { d.href = /^\s*javascript:/i.test(href) ? 'javascript:…' : where(href); }
		if (el.getAttribute('onclick')) { d.onclick = true; }
		if (el.getAttribute('target')) { d.target = String(el.getAttribute('target')).slice(0, 30); }
		if (el.disabled) { d.disabled = true; }
		setTimeout(function () { d.prevented = e.defaultPrevented; send('click', d); }, 0);
	}, true);
	function form(f, by) {
		send('submit', { method: String(f.getAttribute('method') || 'get').toUpperCase(), url: where(f.getAttribute('action') ? f.action : location.href),
			fields: f.elements ? f.elements.length : 0, target: String(f.getAttribute('target') || '').slice(0, 30), by: by });
	}
	document.addEventListener('submit', function (e) { if (e.target && e.target.tagName) { form(e.target, 'button'); } }, true);
	var submit = HTMLFormElement.prototype.submit;
	HTMLFormElement.prototype.submit = function () { try { form(this, 'script'); } catch (x) { /* never in the way */ } return submit.apply(this, arguments); };
	if (window.fetch) {
		var fetchWas = window.fetch;
		window.fetch = function (input, init) {
			var m = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
			var u = where(typeof input === 'string' ? input : (input && input.url) || '');
			var t0 = Date.now();
			return fetchWas.apply(this, arguments).then(function (r) {
				send('fetch', { method: m, url: u, status: r.status, ms: Date.now() - t0 });
				return r;
			}, function (err) {
				send('fetch', { method: m, url: u, status: 0, err: short(err).slice(0, 200), ms: Date.now() - t0 });
				throw err;
			});
		};
	}
	var open = XMLHttpRequest.prototype.open, xsend = XMLHttpRequest.prototype.send;
	XMLHttpRequest.prototype.open = function (m, u) {
		this.__nbDiag = { method: String(m).toUpperCase(), url: where(u) };
		return open.apply(this, arguments);
	};
	XMLHttpRequest.prototype.send = function () {
		var x = this, d = x.__nbDiag, t0 = Date.now();
		if (d) { x.addEventListener('loadend', function () { d.status = x.status; d.ms = Date.now() - t0; send('xhr', d); }); }
		return xsend.apply(this, arguments);
	};
	// How the page came out: its size and shape, not its words.
	function summary(when) {
		var b = document.body;
		var d = { when: when, state: document.readyState, title: String(document.title || '').slice(0, 80),
			elements: document.getElementsByTagName('*').length, frames: document.querySelectorAll('frame,iframe').length,
			scripts: document.scripts.length, text: b ? String(b.innerText || '').length : 0,
			height: b ? b.scrollHeight : 0, shown: b ? !!(b.offsetWidth || b.offsetHeight) : false };
		var off = [], nodes = document.querySelectorAll('[src],[href],form[action]');
		for (var i = 0; i < nodes.length && off.length < 8; i++) {
			var n = nodes[i], read = Element.prototype.getAttribute;
			var v = read.call(n, 'src') || read.call(n, 'href') || read.call(n, 'action') || '';
			if (/^\s*(https?:)?\/\//i.test(v)) {
				var a;
				try { a = new URL(v, location.href); } catch (e) { continue; }
				if (a.origin !== location.origin) { off.push(n.tagName.toLowerCase() + ' ' + where(v)); }
			} else if (v.charAt(0) === '/' && v.indexOf(ROOT) !== 0) {
				off.push(n.tagName.toLowerCase() + ' ' + where(v) + ' (not through the window)');
			}
		}
		if (off.length) { d.outside = off; }
		send('page', d);
	}
	document.addEventListener('DOMContentLoaded', function () { summary('ready'); });
	window.addEventListener('load', function () { setTimeout(function () { summary('loaded'); }, 400); });
	window.addEventListener('pagehide', function () { send('leave', {}); });
	send('open', {});
})();
JS;
		return '<script>' . str_replace('__PREFIX__', json_encode($prefix, JSON_UNESCAPED_SLASHES), $script) . '</script>';
	}

	/** Sends script-made requests back through the proxy instead of to Nextcloud. */
	private function shim(string $prefix, string $userId = '', ?array $store = null): string {
		$script = <<<'JS'
(function () {
	var P = __PREFIX__;
	// The proxy path without the token — /apps/netbase/proxy/ — so an address
	// already under ANY ticket is recognised as already-proxied. After an
	// http→https redirect the device is served under a second token; a re-navigation
	// to that path must not have this window's token prepended again (that made
	// /apps/netbase/proxy/<t1>/apps/netbase/proxy/<t2>/… and a 404 on a RICOH MFP).
	var PROXY_ROOT = (function () { var i = P.indexOf('/proxy/'); return i >= 0 ? P.slice(0, i + 7) : P; })();

	// A device interface is written on the assumption that it is the whole
	// page: that window.top is itself, and that the address bar shows its own
	// path. Through the proxy neither is true, and pages act on the difference
	// — the Buffalo LinkStation login checks its own path and, finding the
	// proxy prefix in front of it, redirects to where it already is. Once a
	// second, for ever.
	//
	// So the page is told what it expects to hear: the topmost document that
	// is still ours, and the path with the prefix taken off.
	function root() {
		var w = window;
		try {
			while (w.parent && w.parent !== w && w.parent.location.pathname.lastIndexOf(P, 0) === 0) { w = w.parent; }
		} catch (e) { /* a document we may not read is not one of ours */ }
		return w;
	}
	window.__nbTop = root();
	var outside = window.parent;
	window.__nbParent = (window.parent && window.parent !== window && window !== window.__nbTop) ? window.parent : window.__nbTop;
	// On the device this page has nothing around it, and "parent" is itself.
	// Here it was NetBase's own page: a VIVOTEK camera's parent.setCookie was
	// looked for there. ("top" cannot be given another answer; ownNames() does it.)
	if (window === window.__nbTop && outside !== window) {
		try {
			Object.defineProperty(window, 'parent', {
				configurable: true, enumerable: true,
				get: function () { return window; },
				set: function (v) { Object.defineProperty(window, 'parent', { configurable: true, enumerable: true, writable: true, value: v }); }
			});
		} catch (e) { /* as it was, then */ }
	}
	window.__nbPath = function () {
		var path = location.pathname;
		return path.lastIndexOf(P, 0) === 0 ? (path.slice(P.length) || '/') : path;
	};
	// Angular finds its place by the address less what <base> says, and both hold
	// the prefix here, so an app that has asked <base> gets the address as it is.
	// One that is told its start by its own script never asks: a FortiGate's
	// sign-in page is told "/", took the prefix for part of its route and showed
	// "page not found" (2026-12-25). That one gets the device's own path.
	var baseAsked = false;
	if (window.HTMLBaseElement) {
		HTMLBaseElement.prototype.getAttribute = function (name) {
			if (String(name).toLowerCase() === 'href') { baseAsked = true; }
			return Element.prototype.getAttribute.call(this, name);
		};
	}
	window.__nbRoute = function (kept) {
		return kept === location && !baseAsked ? window.__nbPath() : kept.pathname;
	};
	// <a href="javascript:…">, location = "javascript:…": in a frame with a
	// sandbox browsers pass over such an address without a word, and a device
	// whose menu is made of them looked right and did nothing. There it is done
	// here: the script is the page's own and runs as the page. (A window in
	// compatibility mode, or a tab of its own, needs no help with them.)
	var SCRIPT = /^\s*javascript:/i;
	var alone = self.origin === 'null' && outside !== window;
	function scripted(u) {
		if (!alone || !SCRIPT.test(u)) { return false; }
		runLater(u);
		return true;
	}
	function runLater(u) {
		var code = String(u).replace(SCRIPT, '').replace(/(?:%[0-9a-f]{2})+/gi, function (part) {
			try { return decodeURIComponent(part); } catch (e) { return part; }
		});
		setTimeout(function () { (0, eval)(code); }, 0);
	}
	// Does in a page's stead what a click or a form would have led to — once the
	// page has had its say, and only if it has not said no. "Restart?" answered
	// with Cancel is onclick="return confirm(…)", and it used to be carried out
	// all the same when the link had a target. The window is the last to hear of
	// an event. "act" says whether it took it on; "missed" is for an event that
	// somebody stopped on its way, which does not stop the link.
	function afterwards(kind, act, missed) {
		var seen = null;
		function take(e) {
			if (seen === e) { return; }
			seen = e;
			if (!e.defaultPrevented && act(e)) { e.preventDefault(); }
		}
		window.addEventListener(kind, function (e) {
			// A handler of the page's own may stop the event where it stands, and
			// the window never hears of it: the menu of a Buffalo switch does
			// (BSL-WS-G2116M). The link then goes ahead by itself, and a frame that
			// may not fill the frame beside it opens a new window instead. So each
			// step of the way is listened to as well, behind the page's handlers.
			var path = e.composedPath ? e.composedPath() : [];
			var heard = [];
			function stopped(ev) { if (ev === e && e.cancelBubble) { take(e); } }
			for (var i = 0; i < path.length; i++) {
				if (path[i] !== window && path[i].addEventListener) { path[i].addEventListener(kind, stopped); heard.push(path[i]); }
			}
			setTimeout(function () {
				for (var i = 0; i < heard.length; i++) { heard[i].removeEventListener(kind, stopped); }
				if (seen !== e && !e.defaultPrevented) { missed(e); }
			}, 0);
		}, true);
		window.addEventListener(kind, take);
	}
	// What a script assigns to when it means to go somewhere. The real
	// What a script assigns to when it means to go somewhere. The real
	// location cannot be replaced, so the rewriting points at this instead and
	// the address is put right on the way through.
	window.__nbLoc = {
		get href() { return location.href; },
		get pathname() { return window.__nbPath(); },
		set href(u) { var t = fix(u); if (!scripted(t) && !looping(t)) { location.href = t; } },
		assign: function (u) { var t = fix(u); if (!scripted(t) && !looping(t)) { location.assign(t); } },
		replace: function (u) { var t = fix(u); if (!scripted(t) && !looping(t)) { location.replace(t); } },
		reload: function () { location.reload(); },
	};
	// A frame that starts out empty holds no page of ours, so no __nbLoc for a
	// script beside it to assign to: a Buffalo switch (BSL-WS-G2116M) fills its
	// port panel with panel_front.location = "panel_16.asp", which stopped there
	// and left the panel blank. The page around the frame lends it one; the page
	// that is loaded into it brings its own.
	function lend() {
		['frame', 'iframe'].forEach(function (tag) {
			var all = document.getElementsByTagName(tag);
			for (var i = 0; i < all.length; i++) {
				try {
					var win = all[i].contentWindow;
					if (win && !win.__nbLoc && win.location.href === 'about:blank') { win.__nbLoc = locationOf(win); wherever(win); }
				} catch (e) { /* not ours to touch */ }
			}
		});
	}
	function locationOf(win) {
		return {
			get href() { return win.location.href; },
			get pathname() { var p = win.location.pathname; return p.lastIndexOf(P, 0) === 0 ? (p.slice(P.length) || '/') : p; },
			set href(u) { win.location.href = fix(u); },
			assign: function (u) { win.location.assign(fix(u)); },
			replace: function (u) { win.location.replace(fix(u)); },
			reload: function () { win.location.reload(); },
		};
	}
	// "x.location = …" and "x.location.href = …", where only x can tell whether
	// a page is being moved or an object given a property. Every object answers:
	// a window and a document move their page, anything else is left as the
	// device wrote it — a printer's "location" is as often the room it stands in.
	function wherever(win) {
		var ask = win.Object.prototype;
		var tag = win.Object.prototype.toString;
		function pageOf(o) {
			if (o.window === o && o.location) { return o; }
			return tag.call(o) === '[object HTMLDocument]' ? o.defaultView : null;
		}
		win.Object.defineProperty(ask, '__nbLocation', {
			configurable: true,
			get: function () { return this.location; },
			set: function (v) {
				var page = pageOf(this);
				if (page) { (page.__nbLoc || locationOf(page)).href = v; } else { this.location = v; }
			}
		});
		win.Object.defineProperty(ask, '__nbPlace', {
			configurable: true,
			get: function () {
				var page = pageOf(this);
				if (page) { return page.__nbLoc || locationOf(page); }
				var kept = this.location;
				return kept === location ? window.__nbLoc : kept;
			}
		});
	}
	wherever(window);
	new MutationObserver(lend).observe(document, { childList: true, subtree: true });
	document.addEventListener('DOMContentLoaded', lend);
	// Some browsers give an empty frame a new window once it has "loaded".
	document.addEventListener('load', lend, true);

	// Writing top.location goes here, and only here. A framed page climbing out
	// to become the whole window — the Buffalo login page's beParent() does
	// top.location.href = self.location.href — asks for the address it is
	// already showing (through the proxy, top is this window). That is a no-op,
	// so it is dropped: left to navigate it reloaded until looping() cut it off,
	// which is the "three reloads". A genuine move to a DIFFERENT address still
	// goes through. Reading top.location is untouched — it uses the real object
	// — and a page's own refresh (location.reload / location.href) is not
	// affected, so logging in and back out behaves as it did before.
	// True when the address is already on screen — top itself, or any frame in
	// its frameset. beParent from a child frame assigns that frame's own
	// address to top; through the proxy that would replace the whole frameset
	// with the one frame (the login/logout cycle that left only the content
	// pane). A move to an address not already shown still goes through.
	function __nbShownAlready(t) {
		var top = window.__nbTop, target;
		try { target = new URL(t, top.location.href).href.split('#')[0]; } catch (e) { return false; }
		var seen = [];
		(function walk(win, depth) {
			try { seen.push(new URL(win.location.href).href.split('#')[0]); } catch (e) { return; }
			if (depth <= 0) { return; }
			try { for (var i = 0; i < win.frames.length; i++) { walk(win.frames[i], depth - 1); } } catch (e) { /* not ours to read */ }
		})(top, 3);
		return seen.indexOf(target) >= 0;
	}
	function __nbNavTop(u, replace) {
		var t = fix(u);
		if (__nbShownAlready(t)) { return; }
		if (looping(t)) { return; }
		var top = window.__nbTop;
		if (replace) { top.location.replace(t); } else { top.location.href = t; }
	}
	window.__nbTopLoc = {
		set href(u) { __nbNavTop(u, false); },
		assign: function (u) { __nbNavTop(u, false); },
		replace: function (u) { __nbNavTop(u, true); },
	};

	// The last resort, when a page still insists on going where it already is.
	// A device that refreshes itself on a timer is doing something reasonable
	// and is left alone; one that arrives at the same address three times
	// inside ten seconds is in a loop, and nothing further will come of it.
	var LOOP_KEY = 'netbase.nav.' + P;
	function looping(href) {
		var url;
		try { url = new URL(href, location.href).href; } catch (e) { return false; }
		if (url.split('#')[0] !== location.href.split('#')[0]) { return false; }
		// A place on the page being shown: nothing is loaded for it, so it is no
		// lap of a loop. An OKI printer's menu is made of them, and after its own
		// start-up had used up the three, not one of them was gone to.
		if (url.indexOf('#') >= 0) { return false; }
		var now = Date.now(), seen = [];
		try { seen = JSON.parse(sessionStorage.getItem(LOOP_KEY) || '[]'); } catch (e) { seen = []; }
		seen = seen.filter(function (t) { return now - t < 10000; });
		seen.push(now);
		try { sessionStorage.setItem(LOOP_KEY, JSON.stringify(seen)); } catch (e) { /* private window */ }
		return seen.length >= 3;
	}

	function fix(u) {
		if (typeof u !== 'string' || !u) { return u; }
		if (u.lastIndexOf(P, 0) === 0) { return u; }
		// Already under the proxy path (this ticket or another) — never prepend again.
		if (u.lastIndexOf(PROXY_ROOT, 0) === 0) { return u; }
		if (u.charAt(0) === '/' && u.charAt(1) !== '/') { return P + u; }
		// A climb with ".." stops at the device's root on the device itself.
		// Here the root is several segments deeper, so left alone the climb
		// eats the ticket. Resolved against the page and clamped, as a browser
		// would clamp it against the root.
		if (u.indexOf('..') >= 0 && u.charAt(0) !== '/' && !/^[a-z][a-z0-9+.-]*:/i.test(u)) {
			var tail = '';
			var mark = u.search(/[?#]/);
			var rel = u;
			if (mark >= 0) { tail = u.slice(mark); rel = u.slice(0, mark); }
			var here = window.__nbPath(), start = document.baseURI || '';
			if (start.lastIndexOf(location.origin + P + '/', 0) === 0) { here = start.slice((location.origin + P).length).split(/[?#]/)[0]; }
			here = here.replace(/^\/+/, '').split('/');
			here.pop();
			here = here.filter(function (s) { return s !== ''; });
			rel.split('/').forEach(function (step) {
				if (step === '' || step === '.') { return; }
				if (step === '..') { here.pop(); return; }
				here.push(step);
			});
			return P + '/' + here.join('/') + tail;
		}
		// A page that builds its own addresses out of where it thinks it is —
		// location.origin, location.host — now says this server, and would walk
		// straight out of the window without this.
		var here = location.origin + '/';
		if (u.lastIndexOf(here, 0) === 0) {
			var rest = u.slice(location.origin.length);
			return (rest.lastIndexOf(P, 0) === 0 || rest.lastIndexOf(PROXY_ROOT, 0) === 0) ? u : location.origin + P + rest;
		}
		var loose = '//' + location.host + '/';
		if (u.lastIndexOf(loose, 0) === 0) {
			var tail = u.slice(loose.length - 1);
			return (tail.lastIndexOf(P, 0) === 0 || tail.lastIndexOf(PROXY_ROOT, 0) === 0) ? u : loose.slice(0, -1) + P + tail;
		}
		return u;
	}
	var escapes = { _top: 1, _parent: 1, _blank: 1 };
	var W = __WINDOW__;
	// url(/…) inside a style: the ASUS on/off switch paints its knob with
	// style="background-image:url(/switcherplugin/iphone_switch.png)", written by
	// script after the page has loaded. Left alone it was fetched from Nextcloud and the
	// switch showed as an empty frame (reported on an RT-AC67U, 2026-09-27).
	function fixCss(text) {
		return String(text).replace(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi, function (all, q, u) {
			var fixed = fix(u);
			return fixed === u ? all : 'url(' + q + fixed + q + ')';
		});
	}
	function fixMarkup(html) {
		return String(html)
			.replace(/(\bstyle\s*=\s*)(["'])([^"']*)\2/gi, function (all, head, q, css) {
				return head + q + fixCss(css) + q;
			})
			// Through fix(), which leaves an address that is already under the
			// proxy alone: this server rewrites the strings of an inline script on
			// the way out ("src='../index.js'" became "/apps/netbase/proxy/…/index.js"),
			// and adding the prefix again here made a LinkStation NAS ask for
			// /apps/netbase/proxy/…/apps/netbase/proxy/…/index.js (404).
			.replace(/(\b(?:src|href|action|data|poster|background)\s*=\s*["'])(\/(?!\/)[^"'>]*)/gi, function (all, head, u) {
				return head + fix(u);
			})
			// A camera's login page writes its own <script src="../script/…">
			// with document.write, and that climb eats the ticket exactly as it
			// would in the markup. Same treatment, same clamp.
			.replace(/(\b(?:src|href|action|data|poster|background)\s*=\s*["'])(\.\.[^"'>]*)/gi, function (all, head, u) {
				return head + fix(u);
			});
	}
	// A sign-in the page sends the device itself is sent under another name and
	// put back by the proxy: under its own, Nextcloud in between takes it for a
	// sign-in to Nextcloud, refuses it and counts it as a break-in attempt.
	var AUTH = 'X-NetBase-Authorization';
	function forDevice(headers) {
		if (headers.has('authorization')) {
			headers.set(AUTH, headers.get('authorization'));
			headers.delete('authorization');
		}
		return headers;
	}
	var of = window.fetch;
	if (of) {
		window.fetch = function (i, o) {
			if (typeof i === 'string') { i = fix(i); }
			else if (i && i.url) { i = new Request(fix(i.url), i); forDevice(i.headers); }
			if (o && o.headers) { o = Object.assign({}, o, { headers: forDevice(new Headers(o.headers)) }); }
			return of.call(this, i, o);
		};
	}
	// A page that tidies its own address bar. The path handed to these is the
	// device's own — that is what __nbPath() is for — but these two do not
	// navigate, they rewrite the address in place, so without the prefix put
	// back the frame silently stops being inside the proxy. An ASUS router
	// does exactly this on its login page: history.pushState("", title,
	// window.location.pathname).
	['pushState', 'replaceState'].forEach(function (name) {
		var original = history[name];
		if (typeof original !== 'function') { return; }
		history[name] = function (state, title, url) {
			if (arguments.length < 3 || url === null || url === undefined) {
				return original.call(history, state, title);
			}
			return original.call(history, state, title, fix(String(url)));
		};
	});

	var oo = XMLHttpRequest.prototype.open;
	XMLHttpRequest.prototype.open = function () {
		var a = [].slice.call(arguments);
		a[1] = fix(a[1]);
		var user = a[3], password = a[4];
		var named = user !== undefined && user !== null && user !== '';
		if (named) { a.length = 3; }
		oo.apply(this, a);
		if (named) {
			var pair = unescape(encodeURIComponent(user + ':' + (password === undefined || password === null ? '' : password)));
			this.setRequestHeader('Authorization', 'Basic ' + btoa(pair));
		}
	};
	var oh = XMLHttpRequest.prototype.setRequestHeader;
	XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
		return oh.call(this, String(name).toLowerCase() === 'authorization' ? AUTH : name, value);
	};
	// <a download>: a sandboxed page is a stranger to its own address, and
	// browsers then show the file instead of saving it. The proxy is asked to
	// say "save this" with the answer. The link is as it was right after.
	function toSave(link) {
		if (self.origin !== 'null' || !link || !link.hasAttribute || !link.hasAttribute('download')) { return; }
		var was = link.getAttribute('href'), url = link.href;
		if (!was || url.lastIndexOf(location.origin + PROXY_ROOT, 0) !== 0 || /[?&]_nbdl=/.test(url)) { return; }
		var parts = url.split('#')[0];
		link.setAttribute('href', parts + (parts.indexOf('?') < 0 ? '?' : '&') + '_nbdl=' + encodeURIComponent(link.getAttribute('download')));
		setTimeout(function () { link.setAttribute('href', was); }, 0);
		// No new page comes of it, so nothing else would end the "Loading…".
		setTimeout(function () { busy('loaded'); }, 1500);
	}
	document.addEventListener('click', function (event) {
		toSave(event.target && event.target.closest ? event.target.closest('a[download]') : null);
	}, true);
	var ac = HTMLAnchorElement.prototype.click;
	HTMLAnchorElement.prototype.click = function () { toSave(this); return ac.call(this); };
	var ow = window.open;
	window.open = function () {
		var a = [].slice.call(arguments);
		a[0] = fix(a[0]);
		if (a[1] && escapes[String(a[1]).toLowerCase()]) { a[1] = W; }
		// This is how a device page redirects itself, and how the loop arrives.
		if (a[0] && looping(a[0])) { return null; }
		return ow.apply(this, a);
	};
	// Old device interfaces build themselves with document.write, and the
	// scripts they pull in that way start loading before anything can watch
	// the DOM — so the markup is corrected on the way in.
	['write', 'writeln'].forEach(function (name) {
		var original = document[name];
		document[name] = function () {
			return original.apply(document, [].map.call(arguments, fixMarkup));
		};
	});
	// An address assigned to an element in script never passes through the
	// markup at all, so the properties themselves are corrected.
	[[HTMLScriptElement, 'src'], [HTMLImageElement, 'src'], [HTMLIFrameElement, 'src'],
		[HTMLLinkElement, 'href'], [HTMLAnchorElement, 'href'], [HTMLFormElement, 'action'],
		[HTMLSourceElement, 'src'], [HTMLMediaElement, 'src']].forEach(function (pair) {
		var type = pair[0];
		if (!type) { return; }
		var name = pair[1];
		var descriptor = Object.getOwnPropertyDescriptor(type.prototype, name);
		if (!descriptor || !descriptor.set) { return; }
		Object.defineProperty(type.prototype, name, {
			configurable: true,
			enumerable: descriptor.enumerable,
			get: descriptor.get,
			set: function (value) { descriptor.set.call(this, fix(value)); }
		});
	});
	var attributes = ['src', 'href', 'action', 'data', 'poster', 'background', 'target', 'style'];
	function scrub(node) {
		if (!node || node.nodeType !== 1 || !node.getAttribute) { return; }
		if (node.tagName === 'STYLE' && node.textContent && /url\(/i.test(node.textContent)) {
			var sheet = fixCss(node.textContent);
			if (sheet !== node.textContent) { node.textContent = sheet; }
		}
		for (var i = 0; i < attributes.length; i++) {
			var name = attributes[i];
			var value = Element.prototype.getAttribute.call(node, name); // ours, not the page's: see baseAsked
			if (!value) { continue; }
			if (name === 'target') {
				// Anything aimed outside the window is aimed at the window.
				if (escapes[value.toLowerCase()]) { node.setAttribute(name, W); }
				continue;
			}
			if (name === 'style') {
				if (/url\(/i.test(value)) {
					var css = fixCss(value);
					if (css !== value) { node.setAttribute('style', css); }
				}
				continue;
			}
			if (value !== fix(value)) { node.setAttribute(name, fix(value)); }
		}
	}
	function sweep(root) {
		scrub(root);
		if (root.querySelectorAll) {
			var found = root.querySelectorAll('[src],[href],[action],[data],[poster],[target],[style],style');
			for (var i = 0; i < found.length; i++) { scrub(found[i]); }
		}
	}
	if (window.MutationObserver) {
		new MutationObserver(function (records) {
			for (var i = 0; i < records.length; i++) {
				var record = records[i];
				if (record.type === 'attributes') { scrub(record.target); continue; }
				// a <style> whose text was replaced by script
				if (record.target && record.target.tagName === 'STYLE') { scrub(record.target); }
				for (var j = 0; j < record.addedNodes.length; j++) { sweep(record.addedNodes[j]); }
			}
		}).observe(document.documentElement, {
			childList: true, subtree: true, attributes: true, attributeFilter: attributes
		});
	}
	document.addEventListener('submit', function (event) { scrub(event.target); }, true);

	// "Replace everything" means this window, not the browser.
	//
	// A device page built out of frames aims its menu at _top. The window is
	// sandboxed so that a page cannot navigate the browser, and that same fence
	// stops a frame inside it from navigating the window's own document — the
	// browser would open a new tab instead. So the document navigates itself,
	// on behalf of whichever of its frames asked: the call runs here, in the
	// window's own document, which is allowed to go where it likes.
	window.__netbaseGo = function (href) { if (!looping(href)) { location.href = href; } };
	// A frameset's menu fills a named frame beside it. A sandboxed page may
	// navigate itself and what is inside it, never a neighbour — so the window's
	// own document, which contains them all, does it on the menu's behalf.
	window.__netbaseTarget = function (name, href) {
		var target = frames[name];
		if (!target) {
			var element = document.getElementsByName(name)[0];
			target = element && element.contentWindow ? element.contentWindow : null;
		}
		if (target && target !== window) { target.location.href = href; return true; }
		if (!looping(href)) { location.href = href; }
		return true;
	};
	window.__netbaseSubmit = function (action, method, fields, name) {
		var form = document.createElement('form');
		form.action = action;
		form.method = method || 'get';
		if (name) { form.target = name; }
		for (var i = 0; i < fields.length; i++) {
			var input = document.createElement('input');
			input.type = 'hidden';
			input.name = fields[i][0];
			input.value = fields[i][1];
			form.appendChild(input);
		}
		(document.body || document.documentElement).appendChild(form);
		form.submit();
	};
	function windowRoot() {
		var w = window;
		try {
			while (w.parent && w.parent !== w && w.parent.location.pathname.lastIndexOf(P, 0) === 0) { w = w.parent; }
		} catch (e) { /* a document we may not read is not one of ours */ }
		return w;
	}
	// Where a link means to open: its own target, or the one the document set
	// for everything in it with <base target>.
	function aimOf(node) {
		var aim = node.getAttribute('target');
		if (!aim) {
			var base = document.querySelector('base[target]');
			aim = base ? base.getAttribute('target') : '';
		}
		return (aim || '').trim();
	}
	function linkOf(event) {
		return event.target && event.target.closest ? event.target.closest('a[href], area[href]') : null;
	}
	function runsScript(event) {
		var link = linkOf(event);
		if (!alone || !link || !SCRIPT.test(link.href) || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey) { return false; }
		return scripted(link.href);
	}
	afterwards('click', function (event) {
		var link = linkOf(event);
		if (!link || !link.href) { return false; }
		if (alone && SCRIPT.test(link.href)) { return runsScript(event); }
		if (link.tagName !== 'A') { return false; }
		var aim = aimOf(link);
		if (!aim || aim === '_self') { return false; }
		var root = windowRoot();
		if (root === window && aim !== W) { return false; }
		if (aim === W) {
			if (root === window || typeof root.__netbaseGo !== 'function') { location.href = link.href; return true; }
			root.__netbaseGo(link.href);
			return true;
		}
		if (typeof root.__netbaseTarget === 'function') { root.__netbaseTarget(aim, link.href); return true; }
		location.href = link.href;
		return true;
	}, runsScript);
	var press = HTMLAnchorElement.prototype.click;
	HTMLAnchorElement.prototype.click = function () {
		// One that is not in the page: no event of it reaches the window.
		return !this.isConnected && scripted(this.href) ? undefined : press.call(this);
	};
	// A form's script is refused in every window, by the policy that says where forms may go.
	function runsAction(form) {
		var action = form && form.getAttribute ? form.getAttribute('action') || '' : '';
		if (!SCRIPT.test(action)) { return false; }
		runLater(action);
		return true;
	}
	var send = HTMLFormElement.prototype.submit;
	HTMLFormElement.prototype.submit = function () {
		if (runsAction(this)) { return undefined; }
		noteSent(this); // sent by a script, which no event tells of
		return send.apply(this, arguments);
	};
	afterwards('submit', function (event) {
		var form = event.target;
		if (!form) { return false; }
		if (runsAction(form)) { return true; }
		var aim = aimOf(form);
		if (!aim || aim === '_self') { return false; }
		var root = windowRoot();
		if (root === window && aim === W) { form.setAttribute('target', '_self'); return false; }
		if (root === window || typeof root.__netbaseSubmit !== 'function') { return false; }
		var fields = [];
		for (var i = 0; i < form.elements.length; i++) {
			var el = form.elements[i];
			if (!el.name || el.disabled) { continue; }
			if ((el.type === 'checkbox' || el.type === 'radio') && !el.checked) { continue; }
			fields.push([el.name, el.value]);
		}
		root.__netbaseSubmit(form.action, form.method, fields, aim === W ? '' : aim);
		return true;
	}, function (event) { runsAction(event.target); });
	// A page built out of frames cannot load them while the window has no
	// origin of its own — the browser refuses, and there is no policy that
	// permits it. NetBase is told, so it can offer the way round.
	function tell() {
		// Where the window is now, so NetBase can show it and come back to it.
		try {
			outside.postMessage({
				netbase: document.querySelector('frameset, frame') ? 'frames' : 'here',
				href: location.pathname + location.search,
				title: document.title || ''
			}, '*');
		} catch (e) {}
	}
	if (document.readyState === 'loading') {
		document.addEventListener('DOMContentLoaded', tell);
	} else {
		tell();
	}
	setTimeout(tell, 1500);
	// A slow device can take seconds to answer a click (a printer here takes
	// seven), and until it does the old page stays exactly as it was, so the
	// click looked as if it had done nothing (forum, NetBase thread #58). NetBase
	// is told that the next page is on its way, and again when a page is here,
	// from a frame of a frameset as well as from the window's own page.
	// Only a page left because of something the person did is waited for on screen.
	// One that reloads itself keeps nobody waiting: a Buffalo switch
	// (BSL-WS-G2116M) reads its port lamps through a frame of no height every ten
	// seconds, and the whole window was covered with "Loading…" each time. NetBase
	// still hears of it (quiet), to drop what it had said about the page.
	// What they did is kept on the window's root: a click in a menu's frame
	// leaves the page in the frame beside it.
	function acted() {
		try { windowRoot().__netbaseActed = Date.now(); } catch (e) {}
	}
	function justActed() {
		return Date.now() - (windowRoot().__netbaseActed || 0) < 3000;
	}
	// A frame nobody sees is waited for only when their form was sent into it.
	function noteSent(form) {
		try {
			var aim = aimOf(form);
			if (justActed()) { windowRoot().__netbaseSentTo = aim && aim !== '_self' ? aim : window.name; }
		} catch (e) {}
	}
	['mousedown', 'click', 'change', 'keydown'].forEach(function (kind) {
		window.addEventListener(kind, function (event) {
			if (event.isTrusted && (kind !== 'keydown' || event.key === 'Enter')) { acted(); }
		}, true);
	});
	window.addEventListener('submit', function (event) { noteSent(event.target); }, true);
	// The answer to a question can come long after the click that asked it.
	['alert', 'confirm', 'prompt'].forEach(function (name) {
		var ask = window[name];
		window[name] = function () {
			var answer = ask.apply(window, arguments);
			acted();
			return answer;
		};
	});
	function awaited() {
		return justActed() && ((window.innerWidth > 0 && window.innerHeight > 0) || windowRoot().__netbaseSentTo === window.name);
	}
	function busy(state) {
		try {
			if (window.top !== window) { window.top.postMessage({ netbase: 'busy', state: state, quiet: state === 'loading' && !awaited() }, location.origin); }
		} catch (e) {}
	}
	window.addEventListener('beforeunload', function () { busy('loading'); });
	if (document.readyState === 'complete') {
		busy('loaded');
	} else {
		window.addEventListener('load', function () { busy('loaded'); });
	}
})();
JS;
		$script = str_replace('__PREFIX__', json_encode($prefix, JSON_UNESCAPED_SLASHES), $script);
		$script = str_replace('__WINDOW__', json_encode(self::WINDOW_NAME), $script);
		if ($store !== null) {
			$script = str_replace(
				['__PREFIX__', '__STORE__', '__KEY__'],
				[json_encode($prefix, JSON_UNESCAPED_SLASHES), json_encode(array_map(static fn (array $a) => (object)$a, $store), JSON_HEX_TAG | JSON_HEX_AMP), json_encode($this->bridgeKey($userId))],
				(string)file_get_contents(__DIR__ . '/sandbox-shim.js'),
			) . "\n" . $script;
		}
		return '<script>' . $script . '</script>';
	}

	private function rewriteCss(string $body, string $prefix): string {
		return preg_replace('#url\(\s*(["\']?)/(?!/)#i', 'url($1' . $prefix . '/', $body) ?? $body;
	}

	/**
	 * A relative address, worked out against the page it appears on, with any
	 * climb above the device's root cut off exactly where a browser cuts it.
	 *
	 * Returns the device-absolute path, or null when there was nothing to do.
	 */
	private function resolveAgainst(string $path, string $url): ?string {
		[$rel, $tail] = array_pad(preg_split('/(?=[?#])/', $url, 2) ?: [$url], 2, '');
		if ($rel === '' || str_contains($rel, '..') === false) {
			return null;
		}
		// The directory the page sits in: what is left when the last segment, the
		// page's own name, is taken off. A page at "/a/b/" is the directory b
		// itself (its name is empty); trimming the slash first took b off too, so
		// "../x" from "/a/b/" went to "/x" instead of "/a/x".
		$here = explode('/', ltrim($path, '/'));
		array_pop($here);
		$here = array_values(array_filter($here, static fn (string $s): bool => $s !== ''));
		foreach (explode('/', $rel) as $step) {
			if ($step === '' || $step === '.') {
				continue;
			}
			if ($step === '..') {
				array_pop($here);        // at the root this does nothing, which is the point
				continue;
			}
			$here[] = $step;
		}
		return '/' . implode('/', $here) . $tail;
	}

	private function rewriteUrl(string $url, string $base, string $prefix, string $path, string $userId = ''): string {
		// The address has to end where the device's does: 192.168.1.1 is also the
		// beginning of 192.168.1.10 and of 192.168.1.1:8080.
		if (strncasecmp($url, $base, strlen($base)) === 0 && in_array($url[strlen($base)] ?? '', ['', '/', '?', '#'], true)) {
			$rest = substr($url, strlen($base));
			return $prefix . ($rest === '' || $rest[0] !== '/' ? '/' : '') . $rest;
		}
		if (str_starts_with($url, '/')) {
			return $prefix . $url;
		}
		// A relative address that climbs with "..". On the device it stops at
		// the root — a browser will not go above it — but under the proxy the
		// root is several segments deeper, so the climb eats the ticket
		// instead. A camera here asks for ../script/inputrestriction.js from
		// /login.html and the request arrives with the ticket gone. So a climb
		// is resolved here, against where the page is, and clamped where the
		// device would clamp it.
		if (str_contains($url, '..')) {
			$climbed = $this->resolveAgainst($path, $url);
			if ($climbed !== null) {
				return $prefix . $climbed;
			}
		}
		// A device that sends you to another one — a controller to the access
		// point it manages, a page to the device's own name rather than its
		// address — should not send you out of the window.
		//
		// The same device on another port or scheme (http sent on to https) is
		// still the window that was opened: it gets a ticket of its own, good
		// only for following the link as a page, and only for as long as the
		// window's own. Another device gets none: which device is opened is the
		// person's choice, so the link leads to a page that asks NetBase, and
		// NetBase asks the person (ProxyController::elsewhere()).
		if ($userId !== '' && preg_match('~^(https?://[^/?#]+)([/?#].*)?$~is', $url, $m) === 1) {
			try {
				$target = $this->validateBase($m[1]);
			} catch (\Throwable $e) {
				return $url;
			}
			if (!$this->sameDevice($target, $base)) {
				return $prefix . '/' . self::ELSEWHERE . '?to=' . rawurlencode($url);
			}
			$left = $this->expires > 0 ? $this->expires - time() : 14400;
			$root = substr($prefix, 0, (int)strrpos($prefix, '/') + 1);
			$rest = $m[2] ?? '';
			return $root . $this->issue($target, $userId, $left, true) . ($rest === '' || $rest[0] !== '/' ? '/' : '') . $rest;
		}
		return $url;
	}

	/** Where, under a window's own address, a link to another device leads. */
	public const ELSEWHERE = '__nb/elsewhere';

	/**
	 * Whether an address, checked by validateBase() just now, is the device a
	 * window shows. A name counts when it leads to the address the window was
	 * opened by (a router that sends you to its own name). It does not count
	 * the other way round: where a name leads is for whoever answers for the
	 * name to say, and it can change.
	 */
	private function sameDevice(string $target, string $base): bool {
		if (strtolower((string)parse_url($target, PHP_URL_HOST)) === strtolower((string)parse_url($base, PHP_URL_HOST))) {
			return true;
		}
		$own = DeviceCompatService::addressOf($base);
		return $own !== null && (DeviceCompatService::addressOf('http://' . (str_contains($this->checked[$target], ':') ? '[' . $this->checked[$target] . ']' : $this->checked[$target]))) === $own;
	}
}
