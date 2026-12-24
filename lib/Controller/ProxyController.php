<?php

declare(strict_types=1);

namespace OCA\NetBase\Controller;

use OCA\NetBase\AppInfo\Application;
use OCA\NetBase\Http\ProxyResponse;
use OCA\NetBase\Service\DeviceCompatService;
use OCA\NetBase\Service\L10nService;
use OCA\NetBase\Service\PermissionService;
use OCA\NetBase\Service\ProxyService;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\EmptyContentSecurityPolicy;
use OCP\AppFramework\Http\DataDisplayResponse;
use OCP\AppFramework\Http\IOutput;
use OCP\AppFramework\Http\RedirectResponse;
use OCP\IRequest;
use OCP\IURLGenerator;
use OCP\IUserManager;
use OCP\IUserSession;
use Psr\Log\LoggerInterface;

/**
 * Serves a device's own web interface on Nextcloud's origin.
 *
 * The path mirrors the device's, so relative links, stylesheets and scripts
 * inside the page keep working, which is what makes it displayable in a window
 * inside NetBase instead of a link that only works on the local network. The
 * page is sandboxed (no origin of its own) unless an administrator has put the
 * device into compatibility mode.
 */
class ProxyController extends Controller {
	public function __construct(
		IRequest $request,
		private ProxyService $proxy,
		private L10nService $l,
		private IURLGenerator $urls,
		private IUserSession $userSession,
		private LoggerInterface $logger,
		private DeviceCompatService $compat,
		private IUserManager $users,
		private PermissionService $permissions,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	/**
	 * The page runs in a sandboxed window with no access to Nextcloud, so it
	 * has no session to be recognised by; the signed ticket in the address is
	 * what authorises the request, and says whose it is.
	 */
	#[PublicPage]
	#[NoCSRFRequired]
	public function open(string $token, string $path = '') {
		$compat = false;
		$response = $this->seal($this->answer($token, $path, $compat), $compat);
		$this->dropNewSession();
		return $response;
	}

	/**
	 * A sandboxed page's requests come without the person's cookies, so
	 * Nextcloud begins a session for each and hands the browser its cookie. In
	 * place of the person's own, that cookie signs them out of Nextcloud. The
	 * ticket is all these requests need: none is handed out. A request that did
	 * bring a session, or a remembered sign-in, is left alone, because
	 * Nextcloud may be renewing it.
	 */
	private function dropNewSession(): void {
		if (!isset($_COOKIE[(string)session_name()]) && !isset($_COOKIE['nc_token']) && !headers_sent()) {
			header_remove('Set-Cookie');
		}
	}

	/** $compat is set when this answer may be given without the sandbox. */
	private function answer(string $token, string $path, bool &$compat): \OCP\AppFramework\Http\Response {
		try {
			$ticket = $this->proxy->redeem($token);
			// The ticket is a bearer — nothing but the address carries it — so it
			// is also held to the account it was issued to whenever the browser
			// says who that is: the window is on this origin and sends the
			// session along with every request (review 2026-10-04, low 9).
			$signedIn = $this->userSession->getUser();
			if ($signedIn !== null && $signedIn->getUID() !== $ticket['userId']) {
				throw new \RuntimeException($this->l->t('This window belongs to another account.'));
			}
			// And it is good only while that account may open device pages at
			// all: disabled, deleted or no longer allowed, its windows end.
			if (!($this->users->get($ticket['userId'])?->isEnabled() ?? false) || !$this->permissions->canFor($ticket['userId'], 'preview')) {
				throw new \RuntimeException('This tool is not available to your account on this instance');
			}
			// Asked afresh for every request, from what the server holds: nothing
			// the page or the address says can lift the sandbox.
			$compat = $this->compat->allows($ticket['base']);
			$sandboxed = !$compat;
			if ($sandboxed && $this->request->getMethod() === 'OPTIONS' && $this->request->getHeader('Origin') === 'null'
				&& $this->request->getHeader('Access-Control-Request-Method') !== '') {
				return new DataDisplayResponse('', Http::STATUS_NO_CONTENT);
			}
			if ($sandboxed && $path === '__nb/store') {
				if ($this->request->getMethod() === 'POST') {
					$in = (array)json_decode((string)file_get_contents('php://input'), true);
					$this->proxy->keepPageValue($ticket['userId'], $ticket['base'], $token, (string)($in['kind'] ?? ''),
						isset($in['key']) ? (string)$in['key'] : null, isset($in['value']) ? (string)$in['value'] : null);
				}
				return new DataDisplayResponse('', Http::STATUS_NO_CONTENT);
			}
			if (!empty($ticket['navigationOnly'])) {
				// A redirect or a refusal, nothing of the device's: sandboxed in any case.
				$compat = false;
				return $this->followLink($ticket, $path);
			}
			if ($path === ProxyService::ELSEWHERE) {
				return $this->elsewhere();
			}
			$prefix = rtrim($this->urls->linkToRoute('netbase.proxy.open', ['token' => $token, 'path' => '']), '/');
			$saveAs = $this->saveAs();

			$query = $this->query();
			$method = strtoupper($this->request->getMethod());
			$type = strtolower((string)$this->request->getHeader('Content-Type'));
			$form = $type === '' || str_contains($type, 'form-urlencoded') || str_contains($type, 'multipart/');
			// Only what the request actually carried. Taken from the merged
			// parameters, the address's own query string came back as a body:
			// a camera's page asks it things with an empty POST and the
			// question in the address, and handed a body it had not been
			// promised the device answered 400 and its sign-in screen never
			// showed the dialog it owes the person.
			$post = $method !== 'GET' && $form ? (array)($_POST ?? []) : [];
			unset($post['token'], $post['path'], $post['_route']);
			// A page that talks to its device in JSON, or in anything else of its
			// own devising, is carried through untouched rather than rebuilt.
			$body = $method !== 'GET' && !$form ? (string)file_get_contents('php://input') : '';
			// An XHR that sets no content type at all is common in device
			// firmware — a camera here signs in with one — and PHP will not
			// parse a body it has not been told the shape of. Taking it as a
			// form then threw the sign-in away and the device saw an empty
			// request. If nothing was parsed and something was sent, what was
			// sent is what goes on.
			if ($method !== 'GET' && $form && $post === []) {
				$raw = (string)file_get_contents('php://input');
				if ($raw !== '') {
					$body = $raw;
					$form = false;
				}
			}

			if (isset($post['__netbase_user'])) {
				// The person answered the device's request for a password. It is
				// kept for them alone, and the page is asked for again.
				$this->proxy->rememberAuth($ticket['base'], $ticket['userId'], (string)$post['__netbase_user'], (string)($post['__netbase_pass'] ?? ''));
				return new RedirectResponse(
					rtrim($this->urls->linkToRoute('netbase.proxy.open', ['token' => $token, 'path' => $path]), '/') . ($path === '' ? '/' : ''),
				);
			}

			$store = $sandboxed ? $this->proxy->pageStore($ticket['userId'], $ticket['base'], $token) : null;

			$forward = [
				'method' => $method,
				'post' => $post,
				'body' => $body,
				// Every file the form carried; the request object exposes them one
				// name at a time, and a device form may use any name it likes.
				'files' => $method !== 'GET' ? (array)($_FILES ?? []) : [],
				'headers' => $this->browserHeaders($store === null ? null : $store['c']),
				'store' => $store,
				'expires' => $ticket['expires'],
				'opening' => $sandboxed && $this->isNavigation(),
				// Under a name of its own: see the shim in ProxyService.
				'authorization' => (string)$this->request->getHeader('X-NetBase-Authorization') ?: (string)$this->request->getHeader('Authorization'),
			];
			if ($sandboxed && $saveAs !== null) {
				$forward['saveAs'] = $saveAs !== '' ? $saveAs : basename($path);
			}

			if ($sandboxed && !isset($forward['headers']['referer'])) {
				$last = $this->proxy->lastPage($token);
				if ($last !== null) {
					$forward['headers']['referer'] = $prefix . '/' . $last;
				}
			}

			// Anything that is not a page — a firmware image, a backup, a camera
			// stream — goes straight through to the browser as it arrives.
			$response = new ProxyResponse(function (IOutput $output) use ($ticket, $token, $path, $query, $prefix, $forward, $sandboxed): void {
				$this->dropNewSession();
				try {
					$result = $this->proxy->deliver($ticket['base'], $path, $query, $ticket['userId'], $prefix, $forward, $output);
				} catch (\Throwable $e) {
					// A probed device timing out, refusing the connection or failing
					// TLS is an ordinary outcome for a network tool, not a fault in
					// NetBase — the browser is still shown a problem page. Logged at
					// info so a customer's admin log is not flooded with warnings
					// every time a device is slow or asleep.
					$this->logger->info('NetBase proxy: ' . $e->getMessage(), ['exception' => $e, 'app' => 'netbase']);
					$output->setHttpResponseCode(Http::STATUS_BAD_GATEWAY);
					$output->setHeader('Content-Type: text/html; charset=utf-8');
					$output->setOutput($this->problemPage($this->shown($e)));
					return;
				}
				if (!empty($result['streamed'])) {
					return;
				}
				if ($sandboxed && !empty($result['html']) && (int)$result['status'] === 200
					&& stripos((string)$result['body'], '<meta name="referrer"') !== false) {
					$this->proxy->lastPage($token, $path);
				}
				$this->writeBuffered($output, $result, $token, $path, $sandboxed);
			});
			$result = null;
		} catch (\InvalidArgumentException $e) {
			return $this->problem($this->l->said($e), Http::STATUS_BAD_REQUEST);
		} catch (\RuntimeException $e) {
			return $this->problem($this->l->said($e), Http::STATUS_FORBIDDEN);
		} catch (\Throwable $e) {
			$this->logger->warning('NetBase proxy: ' . $e->getMessage(), ['exception' => $e, 'app' => 'netbase']);
			return $this->problem($this->shown($e), Http::STATUS_BAD_GATEWAY);
		}

		return $response;
	}

	/** What a sandboxed device page may do. Never allow-same-origin. */
	private const SANDBOX = 'sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads';

	/**
	 * The policy of every answer the proxy gives: pages, files of any type,
	 * redirects and error pages alike, however they are opened.
	 *
	 * The sandbox is written into the header itself. A policy object of any
	 * class but EmptyContentSecurityPolicy is merged by Nextcloud into its
	 * default one, which drops directives it does not know.
	 */
	private function seal(\OCP\AppFramework\Http\Response $response, bool $compat): \OCP\AppFramework\Http\Response {
		$policy = $this->policy();
		$response->setContentSecurityPolicy($policy);
		$response->cacheFor(0);
		// Nextcloud's policy allows no <base> at all, and has no setting for it. A
		// device's page that has one means it (ProxyService::rewriteHtml()), and
		// may use it as far as the windows' own addresses go.
		$said = str_replace("base-uri 'none'", 'base-uri ' . $this->here(), rtrim($policy->buildPolicy(), ';'));
		if ($compat) {
			$response->addHeader('Content-Security-Policy', $said);
			return $response;
		}
		$response->addHeader('Content-Security-Policy', $said . ';' . self::SANDBOX);
		return $this->cors($response);
	}

	/**
	 * A sandboxed page is a stranger to its own address, so its requests are
	 * cross-origin and have to be allowed. No cookie comes with them; the
	 * ticket in the address is what authorises, as before.
	 */
	private function cors(\OCP\AppFramework\Http\Response $response): \OCP\AppFramework\Http\Response {
		if ($this->request->getHeader('Origin') === 'null') {
			$response->addHeader('Access-Control-Allow-Origin', 'null');
			$response->addHeader('Access-Control-Allow-Credentials', 'true');
			$response->addHeader('Access-Control-Expose-Headers', 'WWW-Authenticate, Location, Content-Disposition, Content-Range, Accept-Ranges, Content-Language, ETag, Last-Modified, Date');
			if ($this->request->getMethod() === 'OPTIONS') {
				$response->addHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS');
				$response->addHeader('Access-Control-Allow-Headers', (string)preg_replace('/[^A-Za-z0-9_, -]/', '', (string)$this->request->getHeader('Access-Control-Request-Headers')));
			}
		}
		return $response;
	}

	/**
	 * The query string as the device should see it. The window adds a
	 * cache-buster of its own, and the page a mark for a file to be saved; a
	 * device that does not expect them can answer with something else
	 * entirely, so they are taken off again before the request leaves this
	 * server.
	 */
	private function query(): string {
		return implode('&', array_filter(
			explode('&', (string)($_SERVER['QUERY_STRING'] ?? '')),
			static fn (string $pair) => $pair !== '' && !str_starts_with($pair, '_nb=') && !str_starts_with($pair, '_nbdl='),
		));
	}

	/** The name a page's <a download> gives the file ("" for none), or null when it asks for a page. */
	private function saveAs(): ?string {
		if (preg_match('/(?:^|&)_nbdl=([^&]*)/', (string)($_SERVER['QUERY_STRING'] ?? ''), $m) !== 1) {
			return null;
		}
		$name = (string)preg_replace('#[\x00-\x1f\x7f/\\\\]+#', '_', rawurldecode($m[1]));
		return mb_check_encoding($name, 'UTF-8') ? mb_substr($name, 0, 200) : '';
	}

	/**
	 * Whether the browser is asking for a page to show rather than a script for
	 * data. Browsers say so, except to a server reached over plain http; there
	 * the request itself tells: only a page being opened asks for HTML by name,
	 * and only a script's request for data says "Origin: null" with a GET.
	 */
	private function isNavigation(): bool {
		$mode = strtolower((string)$this->request->getHeader('Sec-Fetch-Mode'));
		if ($mode !== '') {
			return $mode === 'navigate';
		}
		return str_contains(strtolower((string)$this->request->getHeader('Accept')), 'text/html')
			&& ($this->request->getMethod() !== 'GET' || (string)$this->request->getHeader('Origin') === '');
	}

	/**
	 * A ticket made for a link on a device's page to the same device at another
	 * port or scheme.
	 *
	 * It is good only for being followed — a page shown in the window — and not
	 * for a request a script makes (review 2026-10-04, medium 6). A navigation
	 * is sent on to a ticket of the ordinary kind, which lasts no longer than
	 * the window's own.
	 *
	 * @param array{base: string, userId: string, expires: int} $ticket
	 */
	private function followLink(array $ticket, string $path) {
		if (!$this->isNavigation()) {
			return $this->problem($this->l->t('A link to another device can only be followed as a page.'), Http::STATUS_FORBIDDEN);
		}
		$fresh = $this->proxy->issue($ticket['base'], $ticket['userId'], $ticket['expires'] - time());
		$query = $this->query();
		return new RedirectResponse(
			rtrim($this->urls->linkToRoute('netbase.proxy.open', ['token' => $fresh, 'path' => $path]), '/')
			. ($path === '' ? '/' : '') . ($query !== '' ? '?' . $query : ''),
		);
	}

	/**
	 * Where a link on a device's page to another device leads: nothing of the
	 * other device, only a page of NetBase's that says where the link goes. In
	 * a window it also tells NetBase around it, which asks the person and, on
	 * a yes, gets a ticket the way any window does — signed in, and with the
	 * request token no device page has.
	 */
	private function elsewhere(): DataDisplayResponse {
		$to = preg_match('/(?:^|&)to=([^&]*)/', (string)($_SERVER['QUERY_STRING'] ?? ''), $m) === 1 ? rawurldecode($m[1]) : '';
		if (preg_match('#^https?://[^/?\#\s]+#i', $to) !== 1 || !mb_check_encoding($to, 'UTF-8')) {
			return $this->problem($this->l->t('Not a valid address'), Http::STATUS_BAD_REQUEST);
		}
		$html = $this->problemPage($this->l->t('This link leads to another device: %s', [$to]))
			. '<script>if(parent!==self){parent.postMessage({netbase:"elsewhere",to:' . json_encode($to, JSON_HEX_TAG | JSON_HEX_AMP) . '},"*")}</script>';
		return new DataDisplayResponse($html, Http::STATUS_OK, ['Content-Type' => 'text/html; charset=utf-8']);
	}

	/**
	 * The words shown for a failure: the exception's own only when they were
	 * written for the reader (a refused address, a device that did not answer);
	 * a fault of any other kind is in the log and reported in one fixed
	 * sentence (review 2026-10-04, low 13).
	 */
	private function shown(\Throwable $e): string {
		return ($e instanceof \RuntimeException || $e instanceof \InvalidArgumentException)
			? $this->l->said($e)
			: $this->l->t('Something went wrong on the server. The details are in the Nextcloud log.');
	}

	/**
	 * A page, once it has been read whole and its addresses put right.
	 *
	 * @param array<string, mixed> $result
	 */
	private function writeBuffered(IOutput $output, array $result, string $token, string $path, bool $sandboxed = false): void {
		if (!empty($result['needsPassword'])) {
			$page = $this->passwordPage($token, $path, (string)($result['realm'] ?? ''));
			$output->setHttpResponseCode(Http::STATUS_OK);
			$output->setHeader('Content-Type: text/html; charset=utf-8');
			$output->setOutput($page);
			return;
		}
		// The status line as well as the code. The framework has already sent
		// "HTTP/1.1 200 OK" for this response before ever calling us, and under
		// FastCGI that is what decides the status — so a device's 302 arrived at
		// the browser as a 200 with a Location nobody acted on, and its page
		// stayed blank. The streaming path always did both; this one now does
		// too.
		$status = (int)$result['status'] ?: 200;
		foreach ((array)$result['headers'] as $name => $value) {
			$output->setHeader($name . ': ' . $value);
		}
		// Set after the headers, never before: PHP turns any response that
		// carries a WWW-Authenticate header into a 401 the moment the header is
		// set. An H.VIEW recorder answers its sign-in with a 200 that carries
		// one, the browser was handed a 401 instead, put up its own password
		// box over the recorder's page, and the sign-in never went on.
		$output->setHeader('HTTP/1.1 ' . $status . ' ' . (ProxyService::REASONS[$status] ?? 'Status'));
		$output->setHttpResponseCode($status);
		// Cross-origin permission, where a sandboxed page needs it, is added in
		// cors() and is never "*".
		// Nextcloud sends no-referrer on everything it serves, which is right
		// for Nextcloud and wrong here: a camera at one site turns every page
		// after the sign-in away unless the request says which of its own pages
		// it came from. Same-origin keeps the referer inside this server — it
		// never leaves for anywhere else — and the proxy rewrites it into the
		// device's own address before sending it on.
		$output->setHeader('Referrer-Policy: same-origin');
		$body = (string)$result['body'];
		// A page that came back with nothing at all cannot say so itself, and
		// NetBase cannot look into a sandboxed window. Only for a page being
		// shown in a frame; a script's empty answer stays empty.
		if ($sandboxed && ($status === 200 || $status >= 400) && $body === ''
			&& $this->request->getHeader('Sec-Fetch-Mode') === 'navigate' && $this->request->getHeader('Sec-Fetch-Dest') === 'iframe') {
			$output->setHeader('Content-Type: text/html; charset=utf-8');
			$body = '<!doctype html><script>parent.postMessage({netbase:"empty"},"*")</script>' . $this->locate();
		}
		$output->setOutput($body);
	}

	/** What the browser asked for, as far as a device may need to know. */
	private function browserHeaders(?array $jar = null): array {
		$wanted = ['accept', 'accept-language', 'range', 'if-none-match', 'if-modified-since', 'content-type', 'x-requested-with'];
		$headers = [];
		foreach ($wanted as $name) {
			$value = (string)$this->request->getHeader($name);
			if ($value !== '') {
				$headers[$name] = $value;
			}
		}
		// A sandboxed page's cookies are kept here; what the browser holds on
		// this name belongs to somebody else.
		$page = $jar === null ? $this->pageCookies() : implode('; ', array_map(static fn ($k, $v) => $k === '' ? $v : $k . '=' . $v, array_keys($jar), $jar));
		if ($page !== '') {
			$headers['cookie'] = $page;
		}
		// Where the request came from, said in the device's own terms. A camera
		// here refuses every page after the sign-in unless it is told, and the
		// browser's own Referer names this server, which means nothing to it
		// and gives away where the window lives. The proxy service turns this
		// into the device's address before sending it.
		$referer = (string)$this->request->getHeader('Referer');
		if ($referer !== '') {
			$headers['referer'] = $referer;
		}
		return $headers;
	}

	/**
	 * The cookies the device's own page set, and only those.
	 *
	 * A camera here signs in and then remembers it in a cookie the page writes
	 * itself, which the device reads back on the next request; without it the
	 * device sent the window straight back to the login screen. Those cookies
	 * live on this server's name, alongside Nextcloud's, so the ones belonging
	 * to Nextcloud are left out by name — the session above all, which must
	 * never leave this origin.
	 */
	private function pageCookies(): string {
		$mine = [];
		foreach ($_COOKIE as $name => $value) {
			$lower = strtolower((string)$name);
			if (str_starts_with($lower, 'oc') || str_starts_with($lower, 'nc_')
				|| str_starts_with($lower, '__host-') || str_starts_with($lower, '__secure-')
				|| $lower === 'cookie_test' || !is_string($value)) {
				continue;
			}
			$mine[] = $name . '=' . $value;
		}
		return implode('; ', $mine);
	}

	/**
	 * The device's page has to be allowed to be itself.
	 *
	 * Nextcloud's own policy is built for Nextcloud's own code: it pins scripts
	 * to a nonce, which a device's interface cannot know, and forbids being put
	 * in a frame at all. An empty policy is left untouched by the middleware, so
	 * this builds the whole thing — permissive towards the page, but still
	 * nailed to this origin, which is only ever the proxy itself.
	 */
	/** Where the windows' addresses begin. */
	private function here(): string {
		// Taken from the route: on a server without pretty addresses it has
		// "/index.php" in it, and a policy without that blocked every file.
		$route = rtrim($this->urls->linkToRoute('netbase.proxy.open', ['token' => 'T', 'path' => '']), '/');
		return $this->urls->getAbsoluteURL(substr($route, 0, (int)strrpos($route, '/')) . '/');
	}

	/**
	 * The device's page has to be allowed to be itself — and nothing else.
	 *
	 * Nextcloud's own policy is built for Nextcloud's own code: it pins scripts
	 * to a nonce a device cannot know. This one is permissive about what the
	 * page may do and strict about where it may reach: every source is the
	 * proxy's own path, so whatever the page loads, submits or asks for goes
	 * back through the proxy. Even shown with an origin of its own, it cannot
	 * call a Nextcloud endpoint.
	 */
	private function policy(): EmptyContentSecurityPolicy {
		$here = $this->here();
		$policy = new EmptyContentSecurityPolicy();
		$policy->allowInlineStyle(true);
		$policy->addAllowedScriptDomain($here);
		$policy->addAllowedScriptDomain("'unsafe-inline'");
		// Written as sources rather than as allowEvalScript(), which Nextcloud 34
		// no longer has: a device page that needs eval gets the same permission
		// on every version NetBase supports.
		$policy->addAllowedScriptDomain("'unsafe-eval'");
		$policy->addAllowedScriptDomain("'wasm-unsafe-eval'");
		$policy->addAllowedStyleDomain($here);
		$policy->addAllowedStyleDomain("'unsafe-inline'");
		foreach ([$here, 'data:', 'blob:'] as $source) {
			$policy->addAllowedImageDomain($source);
			$policy->addAllowedMediaDomain($source);
			$policy->addAllowedFontDomain($source);
			$policy->addAllowedObjectDomain($source);
		}
		$policy->addAllowedConnectDomain($here);
		$policy->addAllowedFrameDomain($here);
		$policy->addAllowedWorkerSrcDomain($here);
		$policy->addAllowedWorkerSrcDomain('blob:');
		$policy->addAllowedFormActionDomain($here);
		// The window itself is inside NetBase, which is this origin.
		$policy->addAllowedFrameAncestorDomain("'self'");
		return $policy;
	}

	/**
	 * The device wants a password, and the browser will not ask for one.
	 *
	 * A window kept away from Nextcloud has no origin of its own, and browsers
	 * refuse to show their sign-in box in one. So NetBase asks instead, and
	 * keeps the answer for this person and this device only.
	 */
	private function passwordPage(string $token, string $path, string $realm): string {
		$action = rtrim($this->urls->linkToRoute('netbase.proxy.open', ['token' => $token, 'path' => $path]), '/') . ($path === '' ? '/' : '');
		$title = $this->l->t('This device is asking for a user name and password');
		$hint = $realm !== ''
			? $this->l->t('It calls the protected part “%s”.', [$realm])
			: $this->l->t('NetBase will remember it for you, for this device only.');
		$html = '<!doctype html><meta charset="utf-8"><title>' . htmlspecialchars($title, ENT_QUOTES) . '</title><style>'
			. 'body{margin:0;display:flex;align-items:center;justify-content:center;height:100vh;'
			. 'font:15px/1.6 -apple-system,BlinkMacSystemFont,"Noto Sans JP",sans-serif;background:#f4f6fb;color:#1e293b}'
			. 'form{width:min(28em,90vw);padding:28px;background:#fff;border-radius:14px;box-shadow:0 1px 3px rgba(15,23,42,.1)}'
			. 'b{display:block;font-size:1.05em;margin-bottom:4px}p{margin:0 0 18px;color:#64748b;font-size:.9em}'
			. 'label{display:block;margin-bottom:12px}span{display:block;font-size:.85em;margin-bottom:4px}'
			. 'input{width:100%;box-sizing:border-box;padding:9px 11px;border:1px solid #cbd5e1;border-radius:8px;font:inherit}'
			. 'button{margin-top:6px;padding:9px 18px;border:0;border-radius:8px;background:#0f766e;color:#fff;font:inherit;cursor:pointer}'
			. '</style><form method="post" action="' . htmlspecialchars($action, ENT_QUOTES) . '">'
			. '<b>🔒 ' . htmlspecialchars($title, ENT_QUOTES) . '</b>'
			. '<p>' . htmlspecialchars($hint, ENT_QUOTES) . '</p>'
			. '<label><span>' . htmlspecialchars($this->l->t('User name'), ENT_QUOTES) . '</span>'
			. '<input name="__netbase_user" autocomplete="username" autofocus></label>'
			. '<label><span>' . htmlspecialchars($this->l->t('Password'), ENT_QUOTES) . '</span>'
			. '<input name="__netbase_pass" type="password" autocomplete="current-password"></label>'
			. '<button type="submit">' . htmlspecialchars($this->l->t('Sign in'), ENT_QUOTES) . '</button>'
			. '</form>' . $this->locate();
		return $html;
	}

	/** NetBase's own pages report their place, so the window's address line is right, and again when asked. */
	private function locate(): string {
		return '<script>(function(){function here(){try{parent.postMessage({netbase:"here",href:location.pathname+location.search},"*")}catch(e){}}'
			. 'addEventListener("message",function(e){if(e.source===parent&&e.data&&e.data.netbase==="hello"){here()}});here()})()</script>';
	}

	/** The window shows whatever comes back, so an error has to be readable. */
	private function problem(string $message, int $status): DataDisplayResponse {
		return new DataDisplayResponse($this->problemPage($message), $status, ['Content-Type' => 'text/html; charset=utf-8']);
	}

	private function problemPage(string $message): string {
		$html = '<!doctype html><meta charset="utf-8"><style>'
			. 'body{margin:0;display:flex;align-items:center;justify-content:center;height:100vh;'
			. 'font:15px/1.6 -apple-system,BlinkMacSystemFont,"Noto Sans JP",sans-serif;background:#f4f6fb;color:#1e293b}'
			. 'div{max-width:36em;padding:28px;background:#fff;border-radius:14px;box-shadow:0 1px 3px rgba(15,23,42,.1)}'
			. 'b{display:block;margin-bottom:8px}</style><div><b>⚠</b>'
			. htmlspecialchars($message, ENT_QUOTES) . '</div>' . $this->locate();
		return $html;
	}
}
