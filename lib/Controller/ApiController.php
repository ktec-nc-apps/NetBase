<?php

declare(strict_types=1);

namespace OCA\NetBase\Controller;

use OCA\NetBase\AppInfo\Application;
use OCA\NetBase\Db\DeviceMapper;
use OCA\NetBase\Db\ScanMapper;
use OCA\NetBase\Service\BenchmarkService;
use OCA\NetBase\Service\DeviceProbeService;
use OCA\NetBase\Service\TelnetService;
use OCA\NetBase\Service\BrowserService;
use OCA\NetBase\Service\ProxyService;
use OCA\NetBase\Service\DeviceCompatService;
use OCA\NetBase\Service\DiscoveryService;
use OCA\NetBase\Service\DnsService;
use OCA\NetBase\Service\EndpointService;
use OCA\NetBase\Service\FontService;
use OCA\NetBase\Service\ExecService;
use OCA\NetBase\Service\L10nService;
use OCA\NetBase\Service\MailService;
use OCA\NetBase\Service\ProbeService;
use OCA\NetBase\Service\PtyService;
use OCA\NetBase\Service\ShellGateService;
use OCA\NetBase\Service\SshService;
use OCA\NetBase\Service\TermCodec;
use OCA\NetBase\Service\TermLogService;
use OCA\NetBase\Service\TransferService;
// NETBASE-STORE-REMOVED: use OCA\NetBase\Service\NmapService;
use OCA\NetBase\Service\OuiService;
use OCA\NetBase\Service\PermissionService;
use OCA\NetBase\Service\RequirementsService;
use OCA\NetBase\Service\ScanService;
use OCA\NetBase\Service\ToolService;
use OCA\NetBase\Service\DeviceDiagService;
use OCA\NetBase\Service\DiagnoseService;
use OCA\NetBase\Service\WakeService;
use OCA\NetBase\Service\WhoisAvailabilityService;
use OCA\NetBase\Http\ProxyResponse;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\IOutput;
use OCP\AppFramework\Http\Response;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PasswordConfirmationRequired;
use OCP\AppFramework\Http\DataDisplayResponse;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\JSONResponse;
use OCP\ISession;
use OCP\IConfig;
use OCP\IRequest;
use OCP\IURLGenerator;
use Psr\Log\LoggerInterface;

class ApiController extends Controller {
	public function __construct(
		IRequest $request,
		private DiscoveryService $discovery,
		private ScanService $scanService,
		private ToolService $tools,
// NETBASE-STORE-REMOVED: 		private NmapService $nmap,
		private BenchmarkService $bench,
		private RequirementsService $requirements,
		private EndpointService $endpoints,
		private TransferService $transfer,
		private MailService $mail,
		private ProbeService $probe,
		private SshService $ssh,
		private PtyService $pty,
		private ShellGateService $shellGate,
		private TermLogService $termLog,
		private FontService $fonts,
		private ISession $session,
		private DnsService $dnsService,
		private BrowserService $browser,
		private DeviceProbeService $deviceProbe,
		private TelnetService $telnet,
		private ProxyService $proxy,
		private DeviceCompatService $compat,
		private IURLGenerator $urls,
		private OuiService $oui,
		private ExecService $exec,
		private L10nService $l10n,
		private PermissionService $permissions,
		private DeviceMapper $devices,
		private ScanMapper $scans,
		private IConfig $config,
		private LoggerInterface $logger,
		private WhoisAvailabilityService $avail,
		private WakeService $wake,
		private DeviceDiagService $diag,
		private DiagnoseService $diagnose,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	/**
	 * Whether this refusal is only for want of the master key.
	 *
	 * Told apart before the message is translated, because the English source
	 * is the one fixed thing about it — matching a translated sentence would
	 * break in every language but one.
	 */
	private function needsMasterKey(\Throwable $e): bool {
		return str_contains($e->getMessage(), 'master password');
	}

	/**
	 * What went wrong, in the reader's own language.
	 *
	 * Errors are raised deep in the services as plain English, which is the
	 * source language everything else in NetBase is written in too. Turning
	 * them here means one place instead of an l10n dependency threaded through
	 * every service — and a message with no translation simply comes back as
	 * it was written, which is the old behaviour.
	 */
	private function say(\Throwable $e): string {
		return $this->l10n->said($e);
	}

	/**
	 * A failure, as the browser is told about it.
	 *
	 * A validation failure is a 400 with its message. A refusal is 403 only for
	 * an account that may not do this (or a master key that must be given
	 * first); any other refusal is 400, so the page does not take it for an
	 * expired session and send it again (review C2, A3). Anything else is a
	 * fault in NetBase or below it: it goes to the log in full, and the browser
	 * is told a fixed sentence rather than the exception's own words, which can
	 * name paths, hosts and library internals (review 2026-10-04, low 13).
	 */
	private function failure(\Throwable $e): JSONResponse {
		if ($e instanceof \InvalidArgumentException) {
			return $this->answer(['error' => $this->say($e)], Http::STATUS_BAD_REQUEST);
		}
		if ($e instanceof \RuntimeException) {
			$key = $this->needsMasterKey($e);
			$code = ($e instanceof \OCA\NetBase\Service\ForbiddenException || $key) ? Http::STATUS_FORBIDDEN : Http::STATUS_BAD_REQUEST;
			return $this->answer(['error' => $this->say($e), 'needsKey' => $key], $code);
		}
		$this->logger->error('NetBase: ' . $e->getMessage(), ['exception' => $e, 'app' => 'netbase']);
		return new JSONResponse(['error' => $this->unexpected()], Http::STATUS_INTERNAL_SERVER_ERROR);
	}

	/** What the browser is told when something unforeseen broke: the details are in the log, not on the screen. */
	private function unexpected(): string {
		return $this->l10n->t('Something went wrong on the server. The details are in the Nextcloud log.');
	}

	/**
	 * The words a streamed response may carry about a failure: the exception's
	 * own only when they were written for the reader (a validation failure or a
	 * refusal); a fault of any other kind is logged and reported in one fixed
	 * sentence (review 2026-10-04, low 13).
	 */
	private function shown(\Throwable $e): string {
		if ($e instanceof \InvalidArgumentException || $e instanceof \RuntimeException) {
			return $this->say($e);
		}
		$this->logger->error('NetBase: ' . $e->getMessage(), ['exception' => $e, 'app' => 'netbase']);
		return $this->unexpected();
	}

	/**
	 * An answer for the page. Much of what the tools hand back was written by
	 * somebody else — a banner, a header, a TXT record, a server's own error —
	 * and need not be UTF-8, which JSON has to be (RFC 8259 8.1). A byte that is
	 * not is shown as the replacement character; without this one such byte
	 * turned the whole answer into a fault of the server.
	 *
	 * @param array<string, mixed> $data
	 */
	private function answer(array $data, int $status = Http::STATUS_OK): JSONResponse {
		return new JSONResponse($data, $status, [], JSON_INVALID_UTF8_SUBSTITUTE);
	}

	/** Wrap a handler so a validation or permission failure becomes a clean JSON error. */
	private function guard(callable $handler, string $tool): JSONResponse {
		try {
			$this->permissions->require($tool);
			return $this->answer($handler());
		} catch (\Throwable $e) {
			return $this->failure($e);
		}
	}

	/**
	 * The same shape as guard(), but the only key is being an administrator.
	 *
	 * The local shell is not one of the grantable tools — no setting can hand
	 * it to a group — so it is gated on administrator rights directly rather
	 * than on a tool name.
	 */
	/** The terminal faces the browser is offered; anything else is refused. */
	private const TERM_FONTS = ['system', 'menlo', 'dejavu', 'noto', 'gothic', 'plain'];

	/**
	 * The environment a shell starts with, for this account.
	 *
	 * The language is only ever one the server actually has: a LANG naming a
	 * locale that is not installed leaves the shell complaining on every
	 * command instead of speaking the language asked for. The rest is what the
	 * administrator wrote, one NAME=value to a line.
	 *
	 * @return array<string, string>
	 */
	private function shellEnvironment(string $uid): array {
		$env = [];
		$lang = $this->config->getUserValue($uid, 'netbase', 'shell_lang', '');
		if ($lang !== '' && in_array($lang, $this->shellLocales(), true)) {
			$env['LANG'] = $lang;
			$env['LC_ALL'] = $lang;
		}
		foreach (preg_split('/\r\n|\r|\n/', $this->config->getUserValue($uid, 'netbase', 'shell_env', '')) ?: [] as $line) {
			$line = trim($line);
			if ($line === '' || !str_contains($line, '=')) {
				continue;
			}
			[$name, $value] = explode('=', $line, 2);
			$name = trim($name);
			if (preg_match('/^[A-Za-z_][A-Za-z0-9_]*$/', $name) !== 1) {
				continue;
			}
			$env[$name] = str_replace(["\0", "\r", "\n"], '', $value);
		}
		return $env;
	}

	/** The terminal types offered first; any other well-formed name may be typed. */
	private const TERM_TYPES = ['xterm-256color', 'xterm', 'vt100', 'vt220', 'linux', 'screen-256color', 'tmux-256color', 'ansi'];

	/** A terminal type as a server would take it. */
	private static function termTypeOk(string $type): bool {
		return preg_match('/^[A-Za-z0-9][A-Za-z0-9._+-]{0,31}$/', $type) === 1;
	}

	/**
	 * This person's SSH terminal settings, TeraTerm's way: the terminal type,
	 * the character encoding and the keep-alive, and the variables sent to the
	 * server as OpenSSH's SendEnv would (the server takes only the names its
	 * AcceptEnv lists — LANG and LC_* on Debian and Ubuntu).
	 *
	 * @return array{term: string, env: array<string, string>, encoding: string, keepalive: int}
	 */
	private function termOptions(string $uid): array {
		$type = $this->config->getUserValue($uid, 'netbase', 'term_type', 'xterm-256color');
		$encoding = $this->config->getUserValue($uid, 'netbase', 'term_encoding', 'utf-8');
		$env = [];
		foreach (preg_split('/\r\n|\r|\n/', $this->config->getUserValue($uid, 'netbase', 'term_env', '')) ?: [] as $line) {
			[$name, $value] = array_pad(explode('=', trim($line), 2), 2, null);
			$name = trim((string)$name);
			if ($value === null || preg_match('/^[A-Za-z_][A-Za-z0-9_]{0,63}$/', $name) !== 1) {
				continue;
			}
			$env[$name] = (string)preg_replace('/[\x00-\x1f\x7f]/', '', $value);
		}
		return [
			'term' => self::termTypeOk($type) ? $type : 'xterm-256color',
			'env' => array_slice($env, 0, 32, true),
			'encoding' => TermCodec::valid($encoding) ? $encoding : 'utf-8',
			'keepalive' => max(0, min(600, (int)$this->config->getUserValue($uid, 'netbase', 'term_keepalive', '0'))),
		];
	}

	/**
	 * The UTF-8 locales this server has.
	 *
	 * The picker offers these and nothing else, so a language can never be set
	 * to one the machine cannot produce.
	 *
	 * @return list<string>
	 */
	/** Kept for the request: reading settings asks for this more than once. */
	private ?array $localeCache = null;

	private function shellLocales(): array {
		if ($this->localeCache !== null) {
			return $this->localeCache;
		}
		$result = $this->exec->run('locale', ['-a'], 5.0);
		if (empty($result['ok'])) {
			return [];
		}
		$found = [];
		foreach (preg_split('/\r\n|\r|\n/', (string)$result['stdout']) ?: [] as $name) {
			$name = trim($name);
			if ($name !== '' && preg_match('/utf-?8$/i', $name) === 1 && !in_array($name, $found, true)) {
				$found[] = $name;
			}
		}
		sort($found);
		return array_slice($found, 0, 200);
	}

	private function guardAdmin(callable $handler): JSONResponse {
		try {
			$this->permissions->requireAdmin();
			return $this->answer($handler());
		} catch (\Throwable $e) {
			return $this->failure($e);
		}
	}

	/** The signed-in user, or a clean error for an endpoint that stores things. */
	private function uid(): string {
		$uid = $this->permissions->uid();
		if ($uid === null) {
			throw new \RuntimeException('Not signed in');
		}
		return $uid;
	}

	/**
	 * Saved connections are shared plumbing for the mail and file tools, so a
	 * user who may use either one may manage them.
	 *
	 * @param list<string> $tools
	 */
	private function guardAny(callable $handler, array $tools): JSONResponse {
		foreach ($tools as $tool) {
			if ($this->permissions->can($tool)) {
				return $this->guard($handler, $tool);
			}
		}
		return $this->guard($handler, $tools[0]);
	}

	// ---------------------------------------------------------------- status

	#[NoAdminRequired]
	public function status(): JSONResponse {
		$binaries = [];
		// NETBASE-STORE-REMOVED: 'nmap', 'ping', 'traceroute', 'tracepath', 'mtr' dropped from the list
		foreach (['whois', 'dig', 'arp-scan', 'avahi-browse', 'ss', 'netstat', 'snmpwalk', 'nbtscan'] as $binary) {
			$binaries[$binary] = $this->exec->available($binary);
		}
		// The local shell is administrator-only and not a grantable tool, so
		// its visibility rides alongside the tool map rather than in it.
		$can = $this->permissions->permissions();
		$can['shell'] = $this->permissions->isAdmin();
		return new JSONResponse([
			'version' => $this->config->getAppValue('netbase', 'installed_version', ''),
			'can' => $can,
			'canScan' => $this->permissions->can('scan'),
			'isAdmin' => $this->permissions->isAdmin(),
			'interfaces' => $this->permissions->can('scan') ? $this->discovery->interfaces() : [],
			'defaultRoute' => $this->permissions->can('scan') ? $this->discovery->defaultRoute() : [],
			'routedNetworks' => $this->permissions->can('scan') ? $this->discovery->routedNetworks() : [],
			'targets' => $this->permissions->can('scan') ? $this->discovery->suggestedTargets() : [],
			'binaries' => $binaries,
			'ouiEntries' => $this->oui->count(),
			// NETBASE-STORE-REMOVED: nmap availability
			'nmap' => ['available' => false],
			'fingerprintPorts' => DiscoveryService::FINGERPRINT_PORTS,
			'detailedPorts' => DiscoveryService::DETAILED_PORTS,
			// The browser shows what each pace costs in seconds, so it reads the
			// real numbers rather than keeping a copy of them.
			'portWaits' => ScanService::PORT_WAITS,
			'portBudget' => ScanService::PORT_BUDGET,
			'pacing' => array_combine(
				array_map('strval', ScanService::PACE_RATES),
				array_map(fn (int $r) => $this->scanService->pacing($r), ScanService::PACE_RATES),
			),
			'paceDefault' => ScanService::PACE_DEFAULT,
			'neighbourLimits' => $this->discovery->neighbourLimits(),
			'neighbourCount' => $this->discovery->neighbourCount(),
			'arpFlush' => $this->permissions->can('scan') ? $this->discovery->arpFlushInfo() : ['available' => false],
			'sockets' => extension_loaded('sockets'),
			'procOpen' => function_exists('proc_open'),
			// The local shell needs proc_open and python3; the tab warns when
			// they are missing rather than offering a button that cannot work.
			'localShell' => ['available' => $this->permissions->isAdmin() && $this->pty->localShellAvailable()],
			'sshPresets' => SshService::PRESETS,
			'preview' => $this->permissions->can('preview') && $this->browser->available(),
			'transfer' => $this->transfer->capabilities(),
		]);
	}

	// ---------------------------------------------------------------- devices

	#[NoAdminRequired]
	public function devices(): JSONResponse {
		return $this->guard(fn () => ['devices' => array_map(
			static fn ($d) => $d->jsonSerialize(),
			$this->devices->findAll()
		)], 'devices');
	}

	/**
	 * Every port on one device, a slice at a time.
	 *
	 * The browser asks again with `next` until `done`, so asking about all
	 * 65,535 never sits in one request long enough to be cut off.
	 */
	#[NoAdminRequired]
	public function devicePorts(string $ip, int $from = 1, float $wait = 0.3, bool $save = false, array $open = []): JSONResponse {
		return $this->guard(function () use ($ip, $from, $wait, $save, $open) {
			$slice = $this->deviceProbe->ports($ip, $from, $wait);
			if ($save && $slice['done']) {
				// The browser has been collecting as it went; what it hands back
				// on the last slice is the whole answer — plus one patient look
				// at the ports worth being sure about, which a brisk walk of
				// sixty-five thousand cannot afford to give.
				$all = array_map('intval', $open);
				$all = array_values(array_unique(array_merge($all, $this->deviceProbe->careful($ip))));
				sort($all);
				$slice['open'] = $all;
				$this->deviceProbe->remember($ip, $all, null);
			}
			return $slice;
		}, 'scan');
	}

	/** Which of a device's open ports actually serve a web page. */
	#[NoAdminRequired]
	public function deviceWeb(string $ip, array $ports = [], bool $save = true): JSONResponse {
		return $this->guard(function () use ($ip, $ports, $save) {
			$pages = $this->deviceProbe->web($ip, $ports);
			if ($save) {
				$this->deviceProbe->remember($ip, null, array_column($pages, 'port'));
			}
			return ['pages' => $pages];
		}, 'scan');
	}

	/**
	 * Add one device by its address.
	 *
	 * For a device a scan does not turn up: one with no open port to probe, or
	 * any device at all when NetBase runs in a container (Nextcloud AIO, Docker)
	 * whose bridge hides the LAN's neighbour table. Only an address on the
	 * local network is taken — a private range, or a network this server is
	 * attached to — the same rule a scan follows. It is then asked once whether
	 * it answers, so the row starts out online or offline as it really is.
	 */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function addDevice(string $ip = '', ?string $label = null, string $mac = ''): JSONResponse {
		return $this->guard(function () use ($ip, $label, $mac) {
			// The MAC for Wake-on-LAN, for a device that is off and so cannot be asked.
			$wakeMac = null;
			if (trim($mac) !== '') {
				$wakeMac = WakeService::normalizeMac($mac);
				if ($wakeMac === null) {
					throw new \InvalidArgumentException('Enter a MAC address such as aa:bb:cc:dd:ee:ff, or leave it empty.');
				}
			}
			$ip = trim($ip);
			if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) === false) {
				throw new \InvalidArgumentException('Enter an IPv4 address, such as 192.168.1.20.');
			}
			if (!$this->discovery->isLocalTarget($ip)) {
				throw new \InvalidArgumentException(ScanService::NOT_LOCAL);
			}
			$here = $this->discovery->onLinkOnly([$ip]) !== []
				? $this->discovery->alive([$ip]) !== []
				: $this->discovery->reachBeyond([$ip]) !== [];
			$device = $this->scanService->upsert($ip, null, ['source' => 'manual', 'present' => $here]);
			$label = $label !== null ? trim($label) : '';
			if ($label !== '' || $wakeMac !== null) {
				if ($label !== '') {
					$device->setLabel(mb_substr($label, 0, 255));
				}
				if ($wakeMac !== null) {
					$device->setWakeMac($wakeMac);
				}
				$device = $this->devices->update($device);
			}
			return ['device' => $device->jsonSerialize(), 'online' => $here];
		}, 'scan');
	}

	#[NoAdminRequired]
	public function updateDevice(int $id, ?string $label = null, ?string $tags = null, ?string $notes = null, ?bool $known = null, ?string $dtype = null, ?string $location = null, ?string $room = null, ?string $mount = null, ?string $wakeMac = null): JSONResponse {
		return $this->guard(function () use ($id, $label, $tags, $notes, $known, $dtype, $location, $room, $mount, $wakeMac) {
			$device = $this->devices->find($id);
			if ($device === null) {
				throw new \InvalidArgumentException('Device not found');
			}
			if ($label !== null) {
				$device->setLabel($label !== '' ? mb_substr($label, 0, 255) : null);
			}
			if ($tags !== null) {
				$device->setTags($tags !== '' ? mb_substr($tags, 0, 255) : null);
			}
			if ($notes !== null) {
				$device->setNotes($notes !== '' ? $notes : null);
			}
			// Where it is: the floor or place (location), the room, and where in the room it
			// is installed (mount). Each one line, with
			// control characters and runs of spaces folded, to the column's 255.
			$oneLine = fn (string $v): string => trim((string)preg_replace('/\s+/u', ' ', (string)preg_replace('/[\x00-\x1F\x7F]/u', ' ', $v)));
			if ($location !== null) {
				$location = $oneLine($location);
				$device->setLocation($location !== '' ? mb_substr($location, 0, 255) : null);
			}
			if ($room !== null) {
				$room = $oneLine($room);
				$device->setRoom($room !== '' ? mb_substr($room, 0, 255) : null);
			}
			if ($mount !== null) {
				$mount = $oneLine($mount);
				$device->setMount($mount !== '' ? mb_substr($mount, 0, 255) : null);
			}
			// The MAC for Wake-on-LAN, typed by hand; empty clears it.
			if ($wakeMac !== null) {
				$norm = trim($wakeMac) === '' ? null : WakeService::normalizeMac($wakeMac);
				if (trim($wakeMac) !== '' && $norm === null) {
					throw new \InvalidArgumentException('Enter a MAC address such as aa:bb:cc:dd:ee:ff, or leave it empty.');
				}
				$device->setWakeMac($norm);
			}
			if ($known !== null) {
				$device->setKnown($known);
			}
			// A template key or the user's own words ("Container"): trimmed, with
			// control characters dropped, to the 32 characters the column holds.
			$dtype = $dtype !== null ? trim((string)preg_replace('/[\x00-\x1F\x7F]/u', '', $dtype)) : '';
			// The edit dialogs send the type every time, so only a type that
			// differs from the one shown was picked; a guess saved along with a
			// name is still a guess. A picked type is kept by every later scan,
			// and picking "Unknown" hands the device back to the scans' guess.
			$dtype = mb_substr($dtype, 0, 32);
			if ($dtype !== '' && $dtype !== (string)$device->getDtype()) {
				$device->setDtype($dtype);
				ScanService::markTypeChosen($device, $dtype === 'unknown' ? null : $dtype);
			}
			return ['device' => $this->devices->update($device)->jsonSerialize()];
		}, 'scan');
	}

	#[NoAdminRequired]
	public function deleteDevice(int $id): JSONResponse {
		return $this->guard(function () use ($id) {
			$this->devices->deleteById($id);
			return ['deleted' => $id];
		}, 'scan');
	}

	/**
	 * Ping one device in the list.
	 *
	 * A device is named by its row, never by an address the caller supplies, so
	 * this cannot be aimed at anything the list does not already hold — and the
	 * service refuses an address that is not on one of this server's own
	 * subnets. Reading the list is the permission it takes, because this only
	 * ever asks a question about a row already on it.
	 */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function pingDevice(int $id, int $count = 4): JSONResponse {
		return $this->guard(function () use ($id, $count) {
			$device = $this->devices->find($id);
			if ($device === null) {
				throw new \InvalidArgumentException('No such device');
			}
			$ip = (string)$device->getIp();
			if ($ip === '') {
				// The menu entry is not offered for a row without an address, so
				// this is only reached by a request made by hand.
				throw new \InvalidArgumentException('That device has no address');
			}
			return $this->tools->pingDevice($ip, $count);
		}, 'devices');
	}

	// ---------------------------------------------------------------- scanning

	#[NoAdminRequired]
	public function scanAdvice(array $targets = [], string $pace = ''): JSONResponse {
		return $this->guard(fn () => $this->scanService->neighbourAdvice(
			$targets !== [] ? $targets : array_column($this->discovery->suggestedTargets(), 'cidr'),
			$pace !== '' ? $pace : \OCA\NetBase\Service\ScanService::PACE_DEFAULT
		), 'scan');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 60)]
	public function scanStart(array $targets = [], array $options = []): JSONResponse {
		return $this->guard(function () use ($targets, $options) {
			$scan = $this->scanService->start($this->permissions->uid(), $targets, $options);
			return ['scan' => $scan->jsonSerialize()];
		}, 'scan');
	}

	#[NoAdminRequired]
	public function scanStep(int $id): JSONResponse {
		return $this->guard(fn () => $this->scanService->step($id), 'scan');
	}

	#[NoAdminRequired]
	public function scanCancel(int $id): JSONResponse {
		return $this->guard(function () use ($id) {
			$this->scanService->cancel($id);
			return ['cancelled' => $id];
		}, 'scan');
	}

	#[NoAdminRequired]
	public function arpFlush(): JSONResponse {
		return $this->guard(fn () => $this->discovery->arpFlush(), 'scan');
	}

	/** The environment report for a problem report (administrators only; it reads, it does not scan). */
	public function diagnose(bool $mask = true): JSONResponse {
		return $this->guardAdmin(fn () => $this->diagnose->report($mask, true));
	}

	#[NoAdminRequired]
	public function scanHistory(): JSONResponse {
		return $this->guard(fn () => ['scans' => array_map(
			static fn ($s) => $s->jsonSerialize(),
			$this->scans->recent()
		)], 'scan');
	}

	// ---------------------------------------------------------------- tools

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function whois(string $query): JSONResponse {
		return $this->guard(fn () => $this->tools->whois($query), 'whois');
	}

	#[NoAdminRequired]
	public function availTiers(): JSONResponse {
		return $this->guard(fn () => $this->avail->tiers(), 'whois');
	}

	#[NoAdminRequired]
	// The "all" tier is ~1180 endings = ~50 windows of 24; at 30/60 the client's
	// own paging tripped NetBase's rate limit mid-run. Raised so a full sweep of
	// any one tier fits, while still capping abuse.
	#[UserRateLimit(limit: 150, period: 60)]
	public function availCheck(string $label, string $tier = 'core', int $offset = 0, int $limit = 0): JSONResponse {
		return $this->guard(fn () => $this->avail->check($label, $tier, $offset, $limit), 'whois');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 120, period: 60)]
	public function dns(string $host, array $types = []): JSONResponse {
		return $this->guard(fn () => $this->tools->dns($host, $types), 'dns');
	}

	#[NoAdminRequired]
	public function reverse(string $ip): JSONResponse {
		return $this->guard(fn () => $this->tools->reverseLookup($ip), 'dns');
	}

	// NETBASE-STORE-REMOVED: ping, traceroute and the TCP port check
// 	#[NoAdminRequired]
// 	#[UserRateLimit(limit: 60, period: 60)]
// 	public function ping(string $host, int $count = 4, bool $ipv6 = false): JSONResponse {
// 		return $this->guard(fn () => $this->tools->ping($host, $count, $ipv6), 'ping');
// 	}
//
// 	#[NoAdminRequired]
// 	#[UserRateLimit(limit: 20, period: 60)]
// 	public function traceroute(string $host, int $maxHops = 20): JSONResponse {
// 		return $this->guard(fn () => $this->tools->traceroute($host, $maxHops), 'ping');
// 	}
//
// 	#[NoAdminRequired]
// 	#[UserRateLimit(limit: 60, period: 60)]
// 	public function ports(string $host, array|string $ports = [], string $spec = ''): JSONResponse {
// 		if (is_string($ports)) {
// 			// A list typed as one string is what anyone would send by hand.
// 			$spec = $spec !== '' ? $spec : $ports;
// 			$ports = [];
// 		}
// 		return $this->guard(function () use ($host, $ports, $spec) {
// 			// A typed range ("22,80,8000-8010") beats ticking boxes when someone
// 			// already knows what they are looking for.
// 			$list = $spec !== '' ? $this->tools->expandPorts($spec) : $ports;
// 			return $this->tools->portCheck($host, $list !== [] ? $list : DiscoveryService::FINGERPRINT_PORTS);
// 		}, 'ports');
// 	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function tls(string $host, int $port = 443): JSONResponse {
		return $this->guard(fn () => $this->tools->tls($host, $port), 'tls');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function http(string $url, int $maxRedirects = 5): JSONResponse {
		return $this->guard(function () use ($url, $maxRedirects) {
			$result = $this->tools->http($url, $maxRedirects);
			$result['findings'] = $this->tools->httpFindings($result);
			return $result;
		}, 'tls');
	}

	#[NoAdminRequired]
	public function subnet(string $cidr): JSONResponse {
		return $this->guard(fn () => $this->tools->subnet($cidr), 'subnet');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 60)]
	/**
	 * Wake a device, the way the administrator chose (WakeService).
	 *
	 * Named by its row id, the device's hand-typed MAC is used when there is
	 * one and the scan's otherwise; a bare MAC is still taken for a machine
	 * that is not in the list. Where to send it is the administrator's setting
	 * alone — the request cannot point the packet anywhere else.
	 *
	 * @param int $connection the saved SSH connection, for the ssh method
	 */
	public function wol(int $id = 0, string $mac = '', int $connection = 0): JSONResponse {
		return $this->guard(function () use ($id, $mac, $connection) {
			$ip = '';
			if ($id > 0) {
				$device = $this->devices->find($id);
				if ($device === null) {
					throw new \InvalidArgumentException('Device not found');
				}
				$mac = (string)($device->getWakeMac() ?: $device->getMac());
				$ip = (string)$device->getIp();
				if ($mac === '') {
					throw new \InvalidArgumentException('This device has no MAC address. Enter it in the device\'s details first.');
				}
			}
			$via = null;
			if ($this->wake->settings()['method'] === 'ssh') {
				$this->permissions->require('sshexec');
				if ($connection <= 0) {
					throw new \InvalidArgumentException('Choose the saved SSH connection to send Wake-on-LAN through.');
				}
				$via = $this->endpoints->get($connection, $this->uid());
				$this->config->setUserValue($this->uid(), 'netbase', 'wol_connection', (string)$connection);
			}
			return $this->wake->send($mac, $ip, $via);
		}, 'wol');
	}

	#[NoAdminRequired]
	public function serverInfo(): JSONResponse {
		return $this->guard(fn () => $this->tools->serverInfo(), 'server');
	}

	#[NoAdminRequired]
	public function macLookup(string $mac): JSONResponse {
		return $this->guard(fn () => $this->oui->describe($mac), 'subnet');
	}

	// ---------------------------------------------------------------- benchmarks

	#[NoAdminRequired]
	public function counters(): JSONResponse {
		return $this->guard(fn () => $this->bench->interfaceCounters(), 'bench');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 10, period: 300)]
	public function speedTest(int $megabytes = 25, bool $upload = true, string $via = 'auto'): JSONResponse {
		return $this->guard(fn () => $this->bench->speedTest($megabytes, $upload, $via), 'bench');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 60)]
	public function dnsBenchmark(array $resolvers = [], int $rounds = 2): JSONResponse {
		return $this->guard(fn () => $this->bench->dnsBenchmark($resolvers, $rounds), 'bench');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function httpTiming(string $url): JSONResponse {
		return $this->guard(fn () => $this->bench->httpTiming($url), 'bench');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 20, period: 300)]
	public function iperf(string $host, int $port = 5201, int $seconds = 10, bool $reverse = false, int $streams = 1): JSONResponse {
		return $this->guard(fn () => $this->bench->iperf($host, $port, $seconds, $reverse, $streams), 'bench');
	}

	// NETBASE-STORE-REMOVED: path quality (mtr)
// 	#[NoAdminRequired]
// 	#[UserRateLimit(limit: 20, period: 60)]
// 	public function pathQuality(string $host, int $count = 10): JSONResponse {
// 		return $this->guard(fn () => $this->tools->pathQuality($host, $count), 'ping');
// 	}

	// ---------------------------------------------------------------- requirements

	#[NoAdminRequired]
	public function requirements(): JSONResponse {
		return new JSONResponse($this->requirements->report($this->permissions->isAdmin()));
	}

	// NETBASE-STORE-REMOVED: nmap endpoint
// 	// ---------------------------------------------------------------- nmap
//
// 	#[NoAdminRequired]
// 	#[UserRateLimit(limit: 20, period: 60)]
// 	public function nmapScan(array $targets = [], string $preset = 'quick', array $extra = []): JSONResponse {
// 		return $this->guard(fn () => $this->nmap->scan($targets, $preset, $extra), 'nmap');
// 	}

	// ---------------------------------------------------------------- saved connections

	#[NoAdminRequired]
	public function connections(): JSONResponse {
		return $this->guardAny(fn () => [
			'connections' => $this->endpoints->list($this->uid()),
			'kinds' => EndpointService::KINDS,
			'groups' => EndpointService::GROUPS,
			'capabilities' => $this->transfer->capabilities(),
			// Where connections are kept, and whether that is usable yet: the
			// list is empty for "none saved" and for "nowhere to save them",
			// and the browser has to be able to tell those apart.
			'setup' => $this->endpoints->setup($this->uid()),
		], ['files', 'mail', 'sshexec']);
	}

	/** Where connections are kept: the collections, the fields, the mapping. */
	#[NoAdminRequired]
	public function connSetup(): JSONResponse {
		return $this->guardAny(fn () => ['setup' => $this->endpoints->setup($this->uid())], ['files', 'mail', 'sshexec']);
	}

	/**
	 * Hand over the RegiBase master password for this browser session.
	 *
	 * The password is not stored and not returned; only the key derived from it
	 * is held, in the session, until that session ends.
	 */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 20, period: 300)]
	public function connUnlock(string $password = ''): JSONResponse {
		return $this->guardAny(function () use ($password) {
			$ok = $this->endpoints->unlock($this->uid(), $password);
			return ['ok' => $ok, 'setup' => $this->endpoints->setup($this->uid())];
		}, ['files', 'mail', 'sshexec']);
	}

	/** Give the key up now, rather than waiting for the session to end. */
	#[NoAdminRequired]
	public function connLock(): JSONResponse {
		return $this->guardAny(function () {
			$this->endpoints->lock();
			return ['ok' => true, 'setup' => $this->endpoints->setup($this->uid())];
		}, ['files', 'mail', 'sshexec']);
	}

	/** Point NetBase at a collection, and say which field means what. */
	#[NoAdminRequired]
	public function connMapping(string $group = '', int $collection = 0, array $mapping = []): JSONResponse {
		return $this->guardAny(
			fn () => ['setup' => $this->endpoints->mapTo($this->uid(), $group, $collection, $mapping)],
			['files', 'mail', 'sshexec'],
		);
	}

	/** Build a collection shaped for connections, for somebody starting out. */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 10, period: 300)]
	public function connCollection(string $group = '', string $name = ''): JSONResponse {
		return $this->guardAny(
			fn () => ['setup' => $this->endpoints->createCollection($this->uid(), $group, $name)],
			['files', 'mail', 'sshexec'],
		);
	}

	#[NoAdminRequired]
	public function saveConnection(array $connection = []): JSONResponse {
		return $this->guardAny(fn () => ['connection' => $this->endpoints->save($this->uid(), $connection)], ['files', 'mail', 'sshexec']);
	}

	#[NoAdminRequired]
	public function updateConnection(int $id, array $connection = []): JSONResponse {
		return $this->guardAny(fn () => ['connection' => $this->endpoints->save($this->uid(), $connection, $id)], ['files', 'mail', 'sshexec']);
	}

	#[NoAdminRequired]
	public function deleteConnection(int $id): JSONResponse {
		return $this->guardAny(function () use ($id) {
			$this->endpoints->delete($id, $this->uid());
			return ['ok' => true];
		}, ['files', 'mail', 'sshexec']);
	}

	/** One button that means the right thing for whichever kind of server it is. */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function testConnection(int $id): JSONResponse {
		return $this->guardAny(function () use ($id) {
			$endpoint = $this->endpoints->get($id, $this->uid());
			$kind = (string)$endpoint->getKind();
			if (in_array($kind, ['ftp', 'sftp'], true)) {
				$this->permissions->require('files');
				return $this->transfer->test($endpoint);
			}
			if (in_array($kind, ['smtp', 'imap', 'pop3'], true)) {
				$this->permissions->require('mail');
				return $this->mail->login($endpoint);
			}
			$this->permissions->require('ssh');
			return $this->probe->ssh((string)$endpoint->getHost(), (int)$endpoint->getPort() ?: 22);
		}, ['files', 'mail', 'sshexec']);
	}

	// ---------------------------------------------------------------- file transfer

	/**
	 * A saved connection when an id is given, or a one-off one built from the
	 * details in the request — so a server can be opened without saving
	 * anything first.
	 *
	 * @param array<string, mixed> $connection
	 */
	private function endpointFor(int $id, array $connection): \OCA\NetBase\Db\EndpointEntity {
		return $id > 0
			? $this->endpoints->get($id, $this->uid())
			: $this->endpoints->transient($this->uid(), $connection);
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 120, period: 60)]
	/**
	 * @param string $sudoPassword typed on the spot when the reader asks to look
	 *                              as root. It is used for this one request and
	 *                              kept nowhere — not in the settings, not in
	 *                              RegiBase, not on disk — so it has to be given
	 *                              again next time. That is the point of it.
	 */
	public function filesList(int $id = 0, string $path = '', array $connection = [], string $sudoPassword = '', string $prefer = '', string $sudoUser = ''): JSONResponse {
		return $this->guard(fn () => $this->transfer->actAs($sudoUser)->listDirectory($this->endpointFor($id, $connection), $path, $sudoPassword, $prefer), 'files');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	/**
	 * @param bool $folder the row is a folder: bring it back as one ZIP file
	 *                     rather than refusing, which is what it did before.
	 */
	public function filesDownload(string $path, int $id = 0, string $target = 'NetBase', array $connection = [], string $prefer = '', bool $folder = false, string $sudoPassword = '', string $sudoUser = ''): JSONResponse {
		return $this->guard(function () use ($id, $connection, $path, $target, $prefer, $folder, $sudoPassword, $sudoUser) {
			$endpoint = $this->endpointFor($id, $connection);
			$this->transfer->actAs($sudoUser);
			return $folder
				? $this->transfer->downloadFolder($endpoint, $this->uid(), $path, $target, $prefer, $sudoPassword)
				: $this->transfer->download($endpoint, $this->uid(), $path, $target, $prefer);
		}, 'files');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function filesUpload(string $source, int $id = 0, string $remoteDir = '', array $connection = [], string $prefer = ''): JSONResponse {
		return $this->guard(fn () => $this->transfer->upload($this->endpointFor($id, $connection), $this->uid(), $source, $remoteDir, $prefer), 'files');
	}

	/**
	 * One transfer, reported line by line while it runs.
	 *
	 * A file worth moving takes long enough that silence looks like a hang, so
	 * the bytes are sent back as they pass. Closing the page stops the transfer
	 * rather than leaving it running into a window nobody is watching.
	 */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 120, period: 60)]
	public function filesTransfer(
		string $direction = 'down', int $id = 0, string $remote = '', string $local = '',
		string $target = 'NetBase', array $connection = [], string $prefer = '', string $sudoPassword = '',
		bool $folder = false, string $sudoUser = '', string $onExists = '', bool $keepTime = false, int $rate = 0,
	): Response {
		if (!$this->permissions->can('files')) {
			return new JSONResponse(['error' => $this->l10n->t('Not allowed')], Http::STATUS_FORBIDDEN);
		}
		$response = new ProxyResponse(function (IOutput $output) use ($direction, $id, $remote, $local, $target, $connection, $prefer, $sudoPassword, $folder, $sudoUser, $onExists, $keepTime, $rate): void {
			// The session lock would be held for the whole transfer, which stops
			// every other request from this browser until it finishes.
			$this->session->close();
			while (ob_get_level() > 0) {
				@ob_end_flush();
			}
			@ini_set('zlib.output_compression', '0');
			@set_time_limit(0);
			// Carry on when the browser goes: the callback then sees connection_aborted() and
			// returns, so the finally blocks run — the shell is ended, a half-written file is
			// removed. With false, PHP stopped mid-write and skipped all of that (review A1).
			ignore_user_abort(true);
			$emit = static function (array $line): bool {
				echo json_encode($line, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) . "\n";
				@flush();
				return connection_aborted() === 0;
			};
			try {
				$endpoint = $this->endpointFor($id, $connection);
				$this->transfer->actAs($sudoUser);
				if ($folder && $direction === 'up') {
					$this->transfer->uploadFolder($endpoint, $this->uid(), $local, $remote, $emit, $prefer, $sudoPassword, [
						'onExists' => $onExists !== '' ? $onExists : 'ask', 'keepTime' => $keepTime, 'rate' => $rate,
					]);
				} else {
					$this->transfer->transferStream($endpoint, $this->uid(), [
						'direction' => $direction, 'remote' => $remote, 'local' => $local, 'target' => $target,
						'onExists' => $onExists !== '' ? $onExists : 'ask', 'keepTime' => $keepTime, 'rate' => $rate,
					], $emit, $prefer, $sudoPassword);
				}
			} catch (\Throwable $e) {
				// The status line has already gone out, so a failure has to be
				// reported in the body like everything else.
				$emit(['stage' => 'error', 'message' => $this->shown($e)]);
			}
		});
		$response->addHeader('Content-Type', 'application/x-ndjson');
		$response->addHeader('Cache-Control', 'no-store');
		$response->addHeader('X-Accel-Buffering', 'no');
		return $response;
	}

	/** A file's contents, as text, for a window to show and edit. */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 120, period: 60)]
	public function filesText(string $path, int $id = 0, array $connection = [], string $prefer = '', string $sudoPassword = '', string $sudoUser = ''): JSONResponse {
		return $this->guard(fn () => $this->transfer->actAs($sudoUser)->readText($this->endpointFor($id, $connection), $path, $prefer, $sudoPassword), 'files');
	}

	/** Edited text, put back the way it came. */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function filesSaveText(
		string $path, string $text, int $id = 0, string $encoding = 'UTF-8', string $newline = 'lf',
		array $connection = [], string $prefer = '', string $sudoPassword = '', string $sudoUser = '',
	): JSONResponse {
		return $this->guard(fn () => $this->transfer->actAs($sudoUser)->writeText(
			$this->endpointFor($id, $connection), $path, $text, $encoding, $newline, $prefer, $sudoPassword
		), 'files');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	/** @param string $sudoPassword as filesList(): for this request only, stored nowhere. */
	public function filesManage(string $action, string $path, int $id = 0, string $extra = '', array $connection = [], string $sudoPassword = '', string $prefer = '', string $sudoUser = ''): JSONResponse {
		return $this->guard(fn () => $this->transfer->actAs($sudoUser)->manage($this->endpointFor($id, $connection), $action, $path, $extra, $sudoPassword, $prefer), 'files');
	}

	/**
	 * Copy, move, compress, change permissions recursively, make an empty file,
	 * search, or look entries up — streamed like a transfer, because copying or
	 * compressing a large folder can take longer than a request may stay silent.
	 *
	 * @param list<string> $paths
	 */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 120, period: 60)]
	public function filesOp(
		string $action, array $paths = [], int $id = 0, array $connection = [], string $prefer = '',
		string $sudoPassword = '', string $sudoUser = '', string $dest = '', string $name = '', string $format = 'zip',
		string $where = 'server', string $onExists = 'ask', string $mode = '', string $recurse = '', string $path = '', string $pattern = '',
		string $encFrom = 'auto', string $encTo = 'keep', string $newline = 'keep', string $bom = 'keep', bool $allowLoss = false,
		string $output = 'copy', string $into = 'folder',
	): Response {
		if (!$this->permissions->can('files')) {
			return new JSONResponse(['error' => $this->l10n->t('Not allowed')], Http::STATUS_FORBIDDEN);
		}
		$op = compact('action', 'paths', 'dest', 'name', 'format', 'where', 'onExists', 'mode', 'recurse', 'path', 'pattern',
			'encFrom', 'encTo', 'newline', 'bom', 'allowLoss', 'output', 'into');
		$response = new ProxyResponse(function (IOutput $output) use ($op, $id, $connection, $prefer, $sudoPassword, $sudoUser): void {
			$this->session->close();
			while (ob_get_level() > 0) {
				@ob_end_flush();
			}
			@ini_set('zlib.output_compression', '0');
			@set_time_limit(0);
			ignore_user_abort(true);
			$emit = static function (array $line): bool {
				echo json_encode($line, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) . "\n";
				@flush();
				return connection_aborted() === 0;
			};
			try {
				$this->transfer->actAs($sudoUser)->operate($this->endpointFor($id, $connection), $this->uid(), $op, $emit, $prefer, $sudoPassword);
			} catch (\Throwable $e) {
				$emit(['stage' => 'error', 'message' => $this->shown($e)]);
			}
		});
		$response->addHeader('Content-Type', 'application/x-ndjson');
		$response->addHeader('Cache-Control', 'no-store');
		$response->addHeader('X-Accel-Buffering', 'no');
		return $response;
	}


	/**
	 * How fast files move to and from a saved file-transfer connection,
	 * streamed so a large test file on a slow line does not look hung.
	 */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 20, period: 60)]
	public function benchTransfer(int $id, int $megabytes = 10, string $folder = '', string $prefer = ''): Response {
		if (!$this->permissions->can('files') || !$this->permissions->can('bench')) {
			return new JSONResponse(['error' => $this->l10n->t('Not allowed')], Http::STATUS_FORBIDDEN);
		}
		$response = new ProxyResponse(function (IOutput $output) use ($id, $megabytes, $folder, $prefer): void {
			$this->session->close();
			while (ob_get_level() > 0) {
				@ob_end_flush();
			}
			@ini_set('zlib.output_compression', '0');
			@set_time_limit(0);
			ignore_user_abort(true);
			$emit = static function (array $line): bool {
				echo json_encode($line, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) . "\n";
				@flush();
				return connection_aborted() === 0;
			};
			try {
				$this->transfer->speedTest($this->endpointFor($id, []), $megabytes, $folder, $emit, $prefer);
			} catch (\Throwable $e) {
				$emit(['stage' => 'error', 'message' => $this->shown($e)]);
			}
		});
		$response->addHeader('Content-Type', 'application/x-ndjson');
		$response->addHeader('Cache-Control', 'no-store');
		$response->addHeader('X-Accel-Buffering', 'no');
		return $response;
	}

	/** New folder, rename or delete on the reader's own side of the file transfer screen. */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 120, period: 60)]
	public function ncFilesOp(string $action, string $path = '', string $name = '', array $paths = [],
		string $encFrom = 'auto', string $encTo = 'keep', string $newline = 'keep', string $bom = 'keep', bool $allowLoss = false, string $output = 'copy'): JSONResponse {
		if ($action === 'inspect' || $action === 'convert') {
			// Gathered out here: an arrow function sees only the variables it names,
			// and compact() names them in strings, so inside it they would be missing.
			$op = compact('encFrom', 'encTo', 'newline', 'bom', 'allowLoss', 'output');
			return $this->guard(fn () => $this->transfer->localText($this->uid(), $action, array_map('strval', $paths), $op), 'files');
		}
		return $this->guard(fn () => $this->transfer->localOp($this->uid(), $action, $path, $name), 'files');
	}

	/** The user's own Nextcloud files, for choosing a key, a source or a target. */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 240, period: 60)]
	public function nextcloudFiles(string $path = '', bool $foldersOnly = false, bool $create = false): JSONResponse {
		return $this->guardAny(fn () => $this->transfer->browseNextcloud($this->uid(), $path, $foldersOnly, $create), ['files', 'mail', 'sshexec']);
	}

	// ---------------------------------------------------------------- mail

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 60)]
	public function mailAudit(string $domain, array $selectors = [], bool $blocklists = true): JSONResponse {
		return $this->guard(fn () => $this->mail->audit($domain, $selectors, $blocklists), 'mail');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function mailProbe(string $host, int $port = 0, string $protocol = 'smtp', string $mode = 'auto'): JSONResponse {
		return $this->guard(fn () => $this->mail->probe($host, $port, $protocol, $mode), 'mail');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 20, period: 300)]
	public function mailRelayTest(string $host, int $port = 25, string $mode = 'starttls'): JSONResponse {
		return $this->guard(fn () => $this->mail->relayTest($host, $port, $mode), 'mail');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 10, period: 300)]
	public function mailSend(string $to, int $id = 0, string $subject = '', string $body = '', array $connection = []): JSONResponse {
		return $this->guard(fn () => $this->mail->send($this->endpointFor($id, $connection), $to, $subject, $body), 'mail');
	}

	/** Sign in to a mailbox, saved or just typed in. */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 60)]
	public function mailLogin(int $id = 0, array $connection = []): JSONResponse {
		return $this->guard(fn () => $this->mail->login($this->endpointFor($id, $connection)), 'mail');
	}

	/** The newest messages in a mailbox, saved or just typed in. Reading changes nothing there. */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function mailMessages(int $id = 0, array $connection = [], string $folder = '', int $offset = 0, int $limit = 50, string $search = ''): JSONResponse {
		return $this->guard(fn () => $this->mail->messages($this->endpointFor($id, $connection), $folder, $offset, $limit, 20.0, $search), 'mail');
	}

	/** One message, to read. */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 120, period: 60)]
	public function mailMessage(string $ref, int $id = 0, array $connection = [], string $folder = '', bool $markSeen = false): JSONResponse {
		return $this->guard(fn () => $this->mail->message($this->endpointFor($id, $connection), $folder, $ref, 30.0, $markSeen), 'mail');
	}

	/** A message written here — new, a reply or a forward — sent, and filed in Sent. */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 300)]
	public function mailCompose(int $id = 0, array $connection = [], string $to = '', string $cc = '', string $bcc = '', string $subject = '',
		string $body = '', string $inReplyTo = '', string $references = '', array $attach = [], bool $saveSent = true,
		array $answered = [], array $forwarded = []): JSONResponse {
		$mail = compact('to', 'cc', 'bcc', 'subject', 'body', 'inReplyTo', 'references', 'attach', 'saveSent', 'answered', 'forwarded');
		return $this->guard(fn () => $this->mail->compose($this->endpointFor($id, $connection), $this->uid(), $mail), 'mail');
	}

	/** Mark, move or delete messages in a mailbox. */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 120, period: 60)]
	public function mailAction(string $action, array $refs = [], int $id = 0, array $connection = [], string $folder = '', string $target = ''): JSONResponse {
		return $this->guard(fn () => $this->mail->mailAction($this->endpointFor($id, $connection), $action, $folder, array_map('strval', $refs), $target), 'mail');
	}

	/** One attachment, put into the reader's own Nextcloud files. */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function mailAttachment(string $ref, int $part, int $id = 0, array $connection = [], string $folder = '', string $target = 'NetBase'): JSONResponse {
		return $this->guard(function () use ($ref, $part, $id, $connection, $folder, $target) {
			$file = $this->mail->attachment($this->endpointFor($id, $connection), $folder, $ref, $part);
			return $this->transfer->saveToFiles($this->uid(), $target !== '' ? $target : 'NetBase', $file['name'], $file['data']);
		}, 'mail');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 60)]
	public function mailBlocklist(string $ip): JSONResponse {
		return $this->guard(fn () => ['ip' => $ip, 'results' => $this->mail->blocklists($ip)], 'mail');
	}

	// ---------------------------------------------------------------- keeping results

	/**
	 * Put what a tool found into the person's own Nextcloud files.
	 */
	#[NoAdminRequired]
	public function saveResult(string $name, string $content, string $folder = 'NetBase'): JSONResponse {
		$uid = $this->permissions->uid();
		if ($uid === null) {
			return new JSONResponse(['error' => $this->l10n->t('Not signed in')], Http::STATUS_UNAUTHORIZED);
		}
		try {
			$saved = $this->transfer->saveToFiles($uid, $folder, $name, $content);
		} catch (\Throwable $e) {
			return $this->failure($e);
		}
		return new JSONResponse($saved);
	}

	// ---------------------------------------------------------------- device windows

	/**
	 * Hand back the address of a window that shows one device's own web page.
	 *
	 * The window is served by this server, so it works from anywhere the
	 * Nextcloud does — which a link to 192.168.x.y never would. Whether the
	 * address may be opened at all is settled here, once, and the answer is
	 * carried in the ticket.
	 */
	#[NoAdminRequired]
	public function proxyTicket(string $base) {
		try {
			$this->permissions->require('preview');
			$token = $this->proxy->issue($base, (string)$this->permissions->uid());
		} catch (\Throwable $e) {
			return $this->failure($e);
		}
		// The trailing slash matters: everything the device page points at is
		// resolved against this address, and without it the last segment — the
		// ticket itself — would be replaced instead of appended to.
		return new JSONResponse([
			'url' => rtrim($this->urls->linkToRoute('netbase.proxy.open', ['token' => $token, 'path' => '']), '/') . '/',
			// For the window's frame only: the proxy decides for itself again
			// with every answer.
			'compat' => $this->compat->allows($base),
			'key' => $this->proxy->bridgeKey((string)$this->permissions->uid()),
		]);
	}

	/**
	 * Whether what the proxy last put into this person's window of a device is
	 * a file shown as it is. The window asks when nothing in it answers: a text
	 * or a picture cannot, and neither can a page that has left the window.
	 */
	#[NoAdminRequired]
	public function proxyShown(string $base): JSONResponse {
		return $this->guard(fn () => ['file' => $this->proxy->showsFile($this->uid(), $base)], 'preview');
	}

	/**
	 * Turn compatibility mode on for one device: its page is then shown without
	 * the sandbox and can act with the Nextcloud rights of whoever opens it.
	 * Administrators only (no NoAdminRequired), with the CSRF check, and the
	 * password confirmed lately.
	 */
	#[PasswordConfirmationRequired]
	public function proxyCompatOn(string $base): JSONResponse {
		return $this->guardAdmin(function () use ($base) {
			$this->compat->enable($this->proxy->validateBase($base), $this->uid());
			return ['compat' => true];
		});
	}

	/**
	 * How Wake-on-LAN is sent, including the command that is run for it.
	 * Administrators only, with the password confirmed lately.
	 */
	#[PasswordConfirmationRequired]
	public function saveWake(array $wake): JSONResponse {
		return $this->guardAdmin(function () use ($wake) {
			$this->wake->save($wake);
			return ['ok' => true];
		});
	}

	/** Back to the sandbox. Administrators only. */
	public function proxyCompatOff(string $base): JSONResponse {
		return $this->guardAdmin(function () use ($base) {
			$this->compat->disable($base);
			return ['compat' => false];
		});
	}

	/**
	 * Start or finish recording what a device's window does — its Diagnose
	 * button. Only the person's own recording of the device, and only for one
	 * who may open device pages at all. Finishing hands back what the server
	 * saw and forgets it.
	 */
	#[NoAdminRequired]
	public function deviceDiag(string $base, string $action = 'start') {
		try {
			$this->permissions->require('preview');
			$base = $this->proxy->validateBase($base);
			$uid = (string)$this->permissions->uid();
			if ($action === 'start') {
				$this->diag->start($uid, $base);
				return new JSONResponse(['ok' => true]);
			}
			$data = $this->diag->stop($uid, $base);
			return new JSONResponse(['ok' => true, 'entries' => $data['entries'] ?? [], 'started' => $data['started'] ?? 0]);
		} catch (\Throwable $e) {
			return $this->failure($e);
		}
	}

	// ---------------------------------------------------------------- page preview

	/**
	 * A device's own web page, rendered on this server and returned as an
	 * image. It is a picture, not a frame: nothing from the page runs in the
	 * browser, and a page only this server can reach still shows up.
	 */
	/**
	 * A picture of the page a device window is showing.
	 *
	 * The server's own headless browser is pointed at the window's proxy
	 * address rather than at the device, so it goes through the same ticket and
	 * the same stored session: what comes back is the page as the person is
	 * seeing it, signed in, and not the login screen they got past ten minutes
	 * ago. The ticket has to be theirs — redeeming it here is what checks that.
	 *
	 * Fetched by the page without a request token (the answer is an image), so
	 * the CSRF check is waived here as it is for preview() below.
	 */
	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function windowShot(string $token, string $path = '', int $width = 1280, int $height = 900) {
		try {
			$this->permissions->require('preview');
			$ticket = $this->proxy->redeem($token);
			if ($ticket['userId'] !== $this->permissions->uid()) {
				throw new \RuntimeException('That window belongs to somebody else');
			}
			$url = rtrim($this->urls->getAbsoluteURL(
				$this->urls->linkToRoute('netbase.proxy.open', ['token' => $token, 'path' => ltrim($path, '/')])
			), '/');
			$result = $this->browser->screenshot($url . ($path === '' ? '/' : ''), $width, $height, 5000, false);
		} catch (\Throwable $e) {
			return $this->failure($e);
		}
		if (!$result['ok']) {
			return new JSONResponse(['error' => $result['error']], Http::STATUS_BAD_GATEWAY);
		}
		$response = new DataDisplayResponse($result['image'], Http::STATUS_OK, ['Content-Type' => 'image/png']);
		$response->cacheFor(0);
		return $response;
	}

	/**
	 * Loaded as an <img src>, which carries no request token; without the
	 * attributes being on this method — they used to sit above the docblock of
	 * windowShot() and so belonged to it — every preview failed with 412
	 * (review 2026-10-04, medium 2).
	 */
	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function preview(string $url, int $width = 1280, int $height = 900, int $wait = 4000, bool $full = false) {
		try {
			$this->permissions->require('preview');
			$result = $this->browser->screenshot($url, $width, $height, $wait, $full);
		} catch (\Throwable $e) {
			return $this->failure($e);
		}
		if (!$result['ok']) {
			return new JSONResponse(['error' => $result['error']], Http::STATUS_BAD_GATEWAY);
		}
		$response = new DataDisplayResponse($result['image'], Http::STATUS_OK, ['Content-Type' => 'image/png']);
		// A snapshot of a live device is worth nothing once it is stale.
		$response->cacheFor(0);
		return $response;
	}

	// ---------------------------------------------------------------- SSH commands

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function sshRun(string $command, int $id = 0, array $connection = []): JSONResponse {
		return $this->guard(fn () => $this->ssh->run($this->endpointFor($id, $connection), $command), 'sshexec');
	}

	/** One line typed into the console window. */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 240, period: 60)]
	public function sshShell(string $command, int $id = 0, string $cwd = '', array $connection = []): JSONResponse {
		return $this->guard(fn () => $this->ssh->shell($this->endpointFor($id, $connection), $command, $cwd), 'sshexec');
	}

	/**
	 * A terminal, held open for as long as the browser keeps listening.
	 *
	 * This request does not return until the session ends. It is the session:
	 * the SSH connection lives in its memory, so the moment it goes the
	 * connection goes with it, and nothing is left holding a login open.
	 */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 300)]
	public function ptyOpen(string $session, int $id = 0, array $connection = [], int $cols = 80, int $rows = 24): Response {
		if (!$this->permissions->can('sshexec')) {
			return new JSONResponse(['error' => $this->l10n->t('Not allowed')], Http::STATUS_FORBIDDEN);
		}
		try {
			$uid = (string)$this->uid();
			$endpoint = $this->endpointFor($id, $connection);
			// Whether this terminal is recorded, and where it is going, are settled
			// here: the callback below closes the session before the first byte
			// moves, and a closed session can no longer be read for settings.
			$this->termLog->begin($uid, $session, 'ssh', (string)$endpoint->getHost());
		} catch (\Throwable $e) {
			// A connection id that is not theirs, a master key not yet given, a
			// bad address: answered as 400 or 403 with a message, like every other
			// request, rather than as a 500 (review 2026-10-04, low 14).
			return $this->failure($e);
		}
		$options = $this->termOptions($uid);
		$response = new ProxyResponse(function (IOutput $output) use ($endpoint, $uid, $session, $cols, $rows, $options): void {
			// Nextcloud locks the session file for the length of a request.
			// This one lasts as long as the terminal does, and every keystroke
			// arrives as a request of its own — so the lock has to go now, or
			// nothing typed would ever be served.
			$this->session->close();
			while (ob_get_level() > 0) {
				@ob_end_flush();
			}
			@ini_set('zlib.output_compression', '0');
			@set_time_limit(0);
			// Carry on when the browser goes: the callback then sees connection_aborted() and
			// returns, so the finally blocks run — the shell is ended, a half-written file is
			// removed. With false, PHP stopped mid-write and skipped all of that (review A1).
			ignore_user_abort(true);
			$this->pty->serve($endpoint, $uid, $session, $cols, $rows, function (string $chunk) use ($uid, $session): bool {
				if ($chunk !== '') {
					$this->termLog->said($uid, $session, $chunk);
					echo $chunk;
				} else {
					// A byte the terminal throws away, so that a silent shell
					// still tells us whether the browser is still there.
					echo "\0";
				}
				@flush();
				return connection_aborted() === 0;
			}, $options);
			// Whatever was still being gathered when the window went — usually
			// the command that was running — is kept rather than thrown away.
			$this->termLog->finish($uid, $session);
		});
		// These belong on the response, not inside the callback: Nextcloud has
		// already sent the headers by the time the callback runs, and nginx
		// would otherwise hold the output in a buffer of its own until enough
		// piled up — which for a terminal is the whole point missed.
		$response->addHeader('Content-Type', 'application/octet-stream');
		$response->addHeader('Cache-Control', 'no-store');
		$response->addHeader('X-Accel-Buffering', 'no');
		return $response;
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 6000, period: 60)]
	public function ptyType(string $session, string $data = ''): JSONResponse {
		return $this->guard(function () use ($session, $data) {
			$uid = (string)$this->uid();
			$this->termLog->typed($uid, $session, $data);
			return ['ok' => $this->pty->type($uid, $session, $data)];
		}, 'sshexec');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 300, period: 60)]
	public function ptySize(string $session, int $cols = 80, int $rows = 24): JSONResponse {
		return $this->guard(fn () => ['ok' => $this->pty->resize((string)$this->uid(), $session, $cols, $rows)], 'sshexec');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 300, period: 60)]
	public function ptyClose(string $session): JSONResponse {
		return $this->guard(function () use ($session) {
			$uid = (string)$this->uid();
			$ok = $this->pty->hangUp($uid, $session);
			$this->termLog->finish($uid, $session);
			return ['ok' => $ok];
		}, 'sshexec');
	}

	/**
	 * The speed test, sent out as it runs.
	 *
	 * Built like the terminal: the request is the measurement, and each sample
	 * is written the moment it is taken, one JSON object to a line. The browser
	 * reads them as they arrive and draws the line; when it goes away, the
	 * write fails and the transfer is abandoned rather than left running.
	 */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 20, period: 300)]
	public function speedTestLive(int $megabytes = 25, bool $upload = true, string $via = 'auto'): Response {
		if (!$this->permissions->can('bench')) {
			return new JSONResponse(['error' => $this->l10n->t('Not allowed')], Http::STATUS_FORBIDDEN);
		}
		$response = new ProxyResponse(function (IOutput $output) use ($megabytes, $upload, $via): void {
			// The session lock would be held for the whole measurement, which
			// stops every other request from this browser until it finishes.
			$this->session->close();
			while (ob_get_level() > 0) {
				@ob_end_flush();
			}
			@ini_set('zlib.output_compression', '0');
			@set_time_limit(0);
			// Carry on when the browser goes: the callback then sees connection_aborted() and
			// returns, so the finally blocks run — the shell is ended, a half-written file is
			// removed. With false, PHP stopped mid-write and skipped all of that (review A1).
			ignore_user_abort(true);
			$this->bench->speedTestStream($megabytes, $upload, function (array $sample): bool {
				echo json_encode($sample, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE) . "\n";
				@flush();
				return connection_aborted() === 0;
			}, $via);
		});
		$response->addHeader('Content-Type', 'application/x-ndjson');
		$response->addHeader('Cache-Control', 'no-store');
		$response->addHeader('X-Accel-Buffering', 'no');
		return $response;
	}

	/**
	 * One of this server's own fonts, for a terminal to be drawn in.
	 *
	 * Loaded by a stylesheet rather than by a script, so it carries no token;
	 * it gives out nothing but a font file that is already on the list, and
	 * only to someone signed in. The browser keeps it, so this is paid once.
	 */
	#[NoAdminRequired]
	#[NoCSRFRequired]
	public function font(string $id): Response {
		$font = $this->fonts->find($id);
		if ($font === null) {
			return new JSONResponse(['error' => $this->l10n->t('Unknown font')], Http::STATUS_NOT_FOUND);
		}
		$body = @file_get_contents($font['file']);
		if ($body === false) {
			return new JSONResponse(['error' => $this->l10n->t('The font could not be read')], Http::STATUS_NOT_FOUND);
		}
		$type = str_ends_with(strtolower($font['file']), '.otf') ? 'font/otf' : 'font/ttf';
		$response = new DataDisplayResponse($body, Http::STATUS_OK, ['Content-Type' => $type]);
		$response->addHeader('Cache-Control', 'private, max-age=604800');
		return $response;
	}

	// ---------------------------------------------------------------- local shell

	/**
	 * Ask to open a shell on this server, and set the gate going.
	 *
	 * Administrators only. On a closed network the answer is "open"; online it
	 * is "verify" (a code has just been emailed) or "no-email" (set an address
	 * first). Nothing about the code is returned — only where it was sent.
	 */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 12, period: 300)]
	public function shellBegin(): JSONResponse {
		return $this->guardAdmin(fn () => $this->shellGate->begin());
	}

	/** Hand back a code that was emailed, to open the gate. */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 20, period: 300)]
	public function shellVerify(string $code = ''): JSONResponse {
		return $this->guardAdmin(fn () => $this->shellGate->verify($code));
	}

	/**
	 * A shell on this server, held open for as long as the browser listens.
	 *
	 * Like ptyOpen(), this request is the session. It opens only for an
	 * administrator who has passed the gate (a closed network, or a verified
	 * code); without that ticket it refuses before a single byte is streamed.
	 */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 300)]
	public function shellOpen(string $session, int $cols = 80, int $rows = 24): Response {
		if (!$this->permissions->isAdmin()) {
			return new JSONResponse(['error' => $this->l10n->t('Administrator rights are required')], Http::STATUS_FORBIDDEN);
		}
		if (!$this->shellGate->hasTicket()) {
			return new JSONResponse(['error' => $this->l10n->t('Not verified')], Http::STATUS_FORBIDDEN);
		}
		try {
			$uid = (string)$this->uid();
			// The most powerful thing this app does, so it leaves a record: who
			// opened a shell, from where, and which gate let them through. Written
			// before the session is closed, while the route is still readable.
			$this->logger->info('NetBase: a shell was opened on this server', [
				'app' => 'netbase',
				'user' => $uid,
				'remoteAddress' => $this->request->getRemoteAddress(),
				'gate' => $this->shellGate->route(),
			]);
			// Read before the session is closed, and handed to the shell as it starts.
			$env = $this->shellEnvironment($uid);
			// Likewise settled here, for the same reason: once the stream begins
			// there is no session left to ask.
			$this->termLog->begin($uid, $session, 'shell', (string)$this->urls->getBaseUrl());
		} catch (\Throwable $e) {
			// Answered as 400 or 403 with a message rather than as a 500 (review 2026-10-04, low 14).
			return $this->failure($e);
		}
		$response = new ProxyResponse(function (IOutput $output) use ($uid, $session, $cols, $rows, $env): void {
			$this->session->close();
			while (ob_get_level() > 0) {
				@ob_end_flush();
			}
			@ini_set('zlib.output_compression', '0');
			@set_time_limit(0);
			// Carry on when the browser goes: the callback then sees connection_aborted() and
			// returns, so the finally blocks run — the shell is ended, a half-written file is
			// removed. With false, PHP stopped mid-write and skipped all of that (review A1).
			ignore_user_abort(true);
			$this->pty->serveLocal($uid, $session, $cols, $rows, function (string $chunk) use ($uid, $session): bool {
				if ($chunk !== '') {
					$this->termLog->said($uid, $session, $chunk);
				}
				echo $chunk !== '' ? $chunk : "\0";
				@flush();
				return connection_aborted() === 0;
			}, $env);
			$this->termLog->finish($uid, $session);
		});
		$response->addHeader('Content-Type', 'application/octet-stream');
		$response->addHeader('Cache-Control', 'no-store');
		$response->addHeader('X-Accel-Buffering', 'no');
		return $response;
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 6000, period: 60)]
	public function shellType(string $session, string $data = ''): JSONResponse {
		return $this->guardAdmin(function () use ($session, $data) {
			$uid = (string)$this->uid();
			$this->termLog->typed($uid, $session, $data);
			return ['ok' => $this->pty->type($uid, $session, $data)];
		});
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 300, period: 60)]
	public function shellSize(string $session, int $cols = 80, int $rows = 24): JSONResponse {
		return $this->guardAdmin(fn () => ['ok' => $this->pty->resize((string)$this->uid(), $session, $cols, $rows)]);
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 300, period: 60)]
	public function shellClose(string $session): JSONResponse {
		return $this->guardAdmin(function () use ($session) {
			$uid = (string)$this->uid();
			$ok = $this->pty->hangUp($uid, $session);
			$this->termLog->finish($uid, $session);
			return ['ok' => $ok];
		});
	}

	// ---------------------------------------------------------------- what was done

	/**
	 * The terminal sessions this account has kept.
	 *
	 * Only ever this account's own: a recorded session belongs to whoever sat
	 * at it, and there is no endpoint that reads anybody else's. Guarded by
	 * the right to use a terminal at all — which an administrator always has,
	 * so the shell's own sessions are covered by the same door.
	 */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 120, period: 60)]
	public function termLogSessions(): JSONResponse {
		return $this->guard(fn () => ['sessions' => $this->termLog->sessions((string)$this->uid())], 'sshexec');
	}

	/** One recorded session, step by step. */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 120, period: 60)]
	public function termLogRead(string $session): JSONResponse {
		return $this->guard(fn () => ['steps' => $this->termLog->read((string)$this->uid(), $session)], 'sshexec');
	}

	/** Throw one recorded session away, or every one this account has. */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function termLogForget(string $session = ''): JSONResponse {
		return $this->guard(fn () => ['removed' => $this->termLog->forget((string)$this->uid(), $session)], 'sshexec');
	}

	/**
	 * One line typed at a device over Telnet.
	 *
	 * Guarded by the same right as running a command over SSH: it is the same
	 * act, on equipment too old to offer anything better.
	 */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 240, period: 60)]
	public function telnetRun(string $host, int $port = 23, string $user = '', string $password = '', string $command = ''): JSONResponse {
		return $this->guard(fn () => $this->telnet->run($host, $port, $user, $password, $command), 'sshexec');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function sshPreset(string $preset, int $id = 0, array $connection = []): JSONResponse {
		return $this->guard(fn () => $this->ssh->preset($this->endpointFor($id, $connection), $preset), 'sshexec');
	}

	// ---------------------------------------------------------------- DNS in depth

	#[NoAdminRequired]
	#[UserRateLimit(limit: 120, period: 60)]
	public function dnsQuery(string $host, string $type = 'A', string $server = '', bool $dnssec = false): JSONResponse {
		return $this->guard(fn () => $this->dnsService->query($host, $type, $server, $dnssec), 'dns');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 60)]
	public function dnsCompare(string $host, string $type = 'A', array $resolvers = []): JSONResponse {
		return $this->guard(fn () => $this->dnsService->compare($host, $type, $resolvers), 'dns');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 60)]
	public function dnsTrace(string $host, string $type = 'A'): JSONResponse {
		return $this->guard(fn () => $this->dnsService->trace($host, $type), 'dns');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 20, period: 300)]
	public function dnsZoneTransfer(string $zone, string $nameserver = ''): JSONResponse {
		return $this->guard(fn () => $this->dnsService->zoneTransfer($zone, $nameserver), 'dns');
	}

	// ---------------------------------------------------------------- deeper tool checks

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 60)]
	public function tlsVersions(string $host, int $port = 443): JSONResponse {
		return $this->guard(fn () => $this->tools->tlsVersions($host, $port), 'tls');
	}

	// NETBASE-STORE-REMOVED: TCP ping
// 	#[NoAdminRequired]
// 	#[UserRateLimit(limit: 60, period: 60)]
// 	public function tcpPing(string $host, int $port = 443, int $count = 5): JSONResponse {
// 		return $this->guard(fn () => $this->tools->tcpPing($host, $port, $count), 'ping');
// 	}

	// NETBASE-STORE-REMOVED: path MTU discovery
// 	#[NoAdminRequired]
// 	#[UserRateLimit(limit: 20, period: 300)]
// 	public function mtuDiscover(string $host): JSONResponse {
// 		return $this->guard(fn () => $this->tools->mtuDiscover($host), 'ping');
// 	}

	#[NoAdminRequired]
	public function subnetSplit(string $cidr, int $prefix): JSONResponse {
		return $this->guard(fn () => $this->tools->subnetSplit($cidr, $prefix), 'subnet');
	}

	#[NoAdminRequired]
	public function subnetAggregate(string $input): JSONResponse {
		return $this->guard(fn () => $this->tools->subnetAggregate($input), 'subnet');
	}

	// ---------------------------------------------------------------- service probes

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function probeSsh(string $host, int $port = 22, bool $authMethods = false): JSONResponse {
		return $this->guard(fn () => $this->probe->ssh($host, $port, true, $authMethods), 'ssh');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function probeTelnet(string $host, int $port = 23): JSONResponse {
		return $this->guard(fn () => $this->probe->telnet($host, $port), 'ssh');
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function probeNtp(string $host = 'pool.ntp.org'): JSONResponse {
		return $this->guard(fn () => $this->probe->ntp($host), 'ntp');
	}

	// ---------------------------------------------------------------- languages

	/**
	 * The languages NetBase ships, taken from the files themselves so a new
	 * translation appears in the picker as soon as it is dropped in.
	 *
	 * @return list<array{code: string, name: string}>
	 */
	private function availableLanguages(): array {
		$names = [
			'ja' => '日本語', 'en' => 'English', 'zh_CN' => '简体中文', 'es' => 'Español',
			'fr' => 'Français', 'de' => 'Deutsch', 'ru' => 'Русский', 'pt_PT' => 'Português (Portugal)', 'pt_BR' => 'Português (Brasil)',
			'ar' => 'العربية', 'hi' => 'हिन्दी', 'ko' => '한국어', 'it' => 'Italiano',
			'tr' => 'Türkçe', 'id' => 'Bahasa Indonesia', 'vi' => 'Tiếng Việt', 'th' => 'ไทย',
			'fa' => 'فارسی', 'pl' => 'Polski', 'uk' => 'Українська', 'cs' => 'Čeština',
		];
		$out = [];
		foreach (glob(__DIR__ . '/../../l10n/*.json') ?: [] as $path) {
			$code = basename($path, '.json');
			if (isset(Application::SAME_AS[$code])) {
				continue;
			}
			$out[] = ['code' => $code, 'name' => $names[$code] ?? $code];
		}
		usort($out, static fn (array $a, array $b) => strcmp($a['code'], $b['code']));
		return $out;
	}

	/** The NetBase language setting; a "pt" or "zh" stored before the rename is read as the code it now means. */
	private function storedLanguage(string $uid): string {
		$lang = $this->config->getUserValue($uid, 'netbase', 'language', 'auto');
		return Application::OLD_LANGUAGES[$lang] ?? $lang;
	}

	/** @return list<string> */
	private function languageCodes(): array {
		return array_map(static fn (array $l): string => $l['code'], $this->availableLanguages());
	}

	/** The dictionary for one language, for switching without reloading the page. */
	#[NoAdminRequired]
	public function getI18n(string $lang): JSONResponse {
		if (!in_array($lang, $this->languageCodes(), true)) {
			return new JSONResponse(['error' => $this->l10n->t('Unknown language')], Http::STATUS_NOT_FOUND);
		}
		$path = realpath(__DIR__ . '/../../l10n/' . $lang . '.json');
		$base = realpath(__DIR__ . '/../../l10n');
		if ($path === false || $base === false || !str_starts_with($path, $base)) {
			return new JSONResponse(['error' => $this->l10n->t('Unknown language')], Http::STATUS_NOT_FOUND);
		}
		$data = json_decode((string)file_get_contents($path), true);
		return new JSONResponse(['translations' => $data['translations'] ?? []]);
	}

	// ---------------------------------------------------------------- settings

	#[NoAdminRequired]
	public function getSettings(): JSONResponse {
		$uid = $this->permissions->uid();
		return new JSONResponse([
			'language' => $uid ? $this->storedLanguage($uid) : 'auto',
			'languages' => $this->availableLanguages(),
			'theme' => $uid ? $this->config->getUserValue($uid, 'netbase', 'theme', 'auto') : 'auto',
			// How Wake-on-LAN is sent, and the SSH connection last used for it. The
			// command itself is the administrator's and stays on the admin page.
			'wol' => [
				'method' => $this->wake->settings()['method'],
				'connection' => (int)($uid ? $this->config->getUserValue($uid, 'netbase', 'wol_connection', '0') : 0),
			],
			'lastTargets' => $uid ? $this->config->getUserValue($uid, 'netbase', 'last_targets', '') : '',
			// Where the file chooser starts when an SSH key is being picked.
			// Keys tend to live in one folder, and hunting for it every time is
			// a small annoyance repeated on every connection.
			'keyFolder' => $uid ? $this->config->getUserValue($uid, 'netbase', 'key_folder', '') : '',
			// How the terminal is drawn, for this person: one of the faces the
			// browser can be relied on to have, and a size in points.
			'termFont' => $uid ? $this->config->getUserValue($uid, 'netbase', 'term_font', 'system') : 'system',
			'termFontSize' => (int)($uid ? $this->config->getUserValue($uid, 'netbase', 'term_font_size', '13') : 13),
			// The rest of the terminal, as TeraTerm sets it up: the type, the
			// variables and the encoding the server is given, what Enter and
			// Backspace send, and how the screen behaves.
			'termType' => $uid ? $this->config->getUserValue($uid, 'netbase', 'term_type', 'xterm-256color') : 'xterm-256color',
			'termTypes' => self::TERM_TYPES,
			'termEnv' => $uid ? $this->config->getUserValue($uid, 'netbase', 'term_env', '') : '',
			'termEncoding' => $uid ? $this->config->getUserValue($uid, 'netbase', 'term_encoding', 'utf-8') : 'utf-8',
			'termEncodings' => array_map(static fn (array $e): string => $e[1], TermCodec::ENCODINGS),
			'termKeepalive' => (int)($uid ? $this->config->getUserValue($uid, 'netbase', 'term_keepalive', '0') : 0),
			'termNewline' => $uid ? $this->config->getUserValue($uid, 'netbase', 'term_newline', 'cr') : 'cr',
			'termBackspace' => $uid ? $this->config->getUserValue($uid, 'netbase', 'term_backspace', 'del') : 'del',
			'termScrollback' => (int)($uid ? $this->config->getUserValue($uid, 'netbase', 'term_scrollback', '5000') : 5000),
			'termCursor' => $uid ? $this->config->getUserValue($uid, 'netbase', 'term_cursor', 'block') : 'block',
			'termCursorBlink' => $uid ? $this->config->getUserValue($uid, 'netbase', 'term_cursor_blink', '1') === '1' : true,
			// What a shell starts with: a language the server actually has, and
			// whatever else this administrator wants set.
			'shellLang' => $uid ? $this->config->getUserValue($uid, 'netbase', 'shell_lang', '') : '',
			'shellEnv' => $uid ? $this->config->getUserValue($uid, 'netbase', 'shell_env', '') : '',
			'shellLocales' => $this->permissions->isAdmin() ? $this->shellLocales() : [],
			// What a terminal leaves behind afterwards. Nothing, until somebody
			// says how many steps to keep; then that many per window, and each
			// window dropped once it has been left alone for this many days.
			'termLogOn' => $uid ? $this->config->getUserValue($uid, 'netbase', 'term_log_on', '0') === '1' : false,
			// Whether the page keeps the record of the last diagnosed scan in the
			// browser tab (session storage), so it can be opened again after
			// going to another Nextcloud page and back. Off until it is asked for.
			'scanDiagKeep' => $uid ? $this->config->getUserValue($uid, 'netbase', 'scan_diag_keep', '0') === '1' : false,
			// Reported whether or not it is switched on, so the field shows the
			// figure it would use rather than a zero.
			'termLogSteps' => (int)($uid ? $this->config->getUserValue($uid, 'netbase', 'term_log_steps', '5000') : 5000),
			'termLogDays' => $uid ? $this->termLog->keepDays($uid) : 30,
			// The fonts this server could lend the terminal. Only offered to
			// someone who can open one.
			'serverFonts' => ($this->permissions->isAdmin() || $this->permissions->can('sshexec')) ? $this->fonts->fonts() : [],
			// How long acting as root survives with nobody touching anything.
			// Minutes; 0 means it does not expire on its own. Ten to start with,
			// because the cost of it lapsing is one password and the cost of it
			// lasting is somebody else's root shell.
			'rootIdleMinutes' => (int)($uid ? $this->config->getUserValue($uid, 'netbase', 'root_idle_minutes', '10') : 10),
			// File transfer: keep the original's time on the copy, and hold each
			// direction to a speed (KB/s, 0 for none) — FileZilla's two settings.
			'filesKeepTime' => $uid && $this->config->getUserValue($uid, 'netbase', 'files_keep_time', '0') === '1',
			'filesLimitDown' => (int)($uid ? $this->config->getUserValue($uid, 'netbase', 'files_limit_down', '0') : 0),
			'filesLimitUp' => (int)($uid ? $this->config->getUserValue($uid, 'netbase', 'files_limit_up', '0') : 0),
			// Places on each connection the reader keeps going back to, with the
			// Nextcloud folder that goes with each. Keyed by connection.
			'fileBookmarks' => $uid ? ((json_decode($this->config->getUserValue($uid, 'netbase', 'file_bookmarks', '{}'), true) ?: new \stdClass())) : new \stdClass(),
			// The order the tools are listed in, as this person arranged them.
			'tabOrder' => $uid ? array_values(array_filter(explode(',', $this->config->getUserValue($uid, 'netbase', 'tab_order', '')))) : [],
			// Devices whose own page this person has agreed to show in full.
			'trustedDevices' => $uid ? (array)(json_decode($this->config->getUserValue($uid, 'netbase', 'trusted_devices', '[]'), true) ?: []) : [],
			'tools' => PermissionService::TOOLS,
			// The administrator's own settings — who may use what, the font
			// directory on this server — are for an administrator's screen only;
			// the page shows them to nobody else, so nobody else is sent them
			// (review 2026-10-04, low 11).
			'admin' => $this->permissions->isAdmin() ? [
				'levels' => $this->permissions->levels(),
				'groups' => $this->permissions->groups(),
				'hideEmptyMenu' => $this->permissions->hidesEmptyMenu(),
				'maxHosts' => (int)$this->config->getAppValue('netbase', 'max_hosts', '65536'),
				'fontDir' => $this->config->getAppValue('netbase', 'font_dir', ''),
			] : null,
		]);
	}

	#[NoAdminRequired]
	public function setSettings(array $settings = []): JSONResponse {
		$uid = $this->permissions->uid();
		if ($uid === null) {
			return new JSONResponse(['error' => $this->l10n->t('Not signed in')], Http::STATUS_UNAUTHORIZED);
		}
		foreach ([
			'language' => 'language', 'theme' => 'theme', 'lastTargets' => 'last_targets',
			'keyFolder' => 'key_folder', 'termFont' => 'term_font', 'termFontSize' => 'term_font_size',
			'termType' => 'term_type', 'termEncoding' => 'term_encoding', 'termKeepalive' => 'term_keepalive',
			'termNewline' => 'term_newline', 'termBackspace' => 'term_backspace', 'termScrollback' => 'term_scrollback',
			'termCursor' => 'term_cursor', 'termCursorBlink' => 'term_cursor_blink',
			'shellLang' => 'shell_lang',
			'termLogOn' => 'term_log_on', 'termLogSteps' => 'term_log_steps', 'termLogDays' => 'term_log_days',
			'scanDiagKeep' => 'scan_diag_keep',
			'rootIdleMinutes' => 'root_idle_minutes',
			'filesKeepTime' => 'files_keep_time', 'filesLimitDown' => 'files_limit_down', 'filesLimitUp' => 'files_limit_up',
		] as $key => $stored) {
			if (!isset($settings[$key])) {
				continue;
			}
			$value = mb_substr((string)$settings[$key], 0, 512);
			if ($key === 'language') {
				$value = Application::OLD_LANGUAGES[$value] ?? $value;
			}
			if ($key === 'language' && $value !== 'auto' && !in_array($value, $this->languageCodes(), true)) {
				continue;
			}
			// Only a face the app offers, one of this server's own fonts, or a
			// size that stays readable.
			if ($key === 'termFont' && !in_array($value, self::TERM_FONTS, true)
				&& !(str_starts_with($value, 'server:') && $this->fonts->find(substr($value, 7)) !== null)) {
				continue;
			}
			if ($key === 'termFontSize') {
				$value = (string)max(9, min(24, (int)$value));
			}
			if ($key === 'termType' && !self::termTypeOk($value)) {
				continue;
			}
			if ($key === 'termEncoding' && !TermCodec::valid($value)) {
				continue;
			}
			if ($key === 'termKeepalive') {
				$value = (string)max(0, min(600, (int)$value));
			}
			if ($key === 'termNewline' && !in_array($value, ['cr', 'crlf'], true)) {
				continue;
			}
			if ($key === 'termBackspace' && !in_array($value, ['del', 'bs'], true)) {
				continue;
			}
			if ($key === 'termScrollback') {
				$value = (string)max(100, min(100000, (int)$value));
			}
			if ($key === 'termCursor' && !in_array($value, ['block', 'underline', 'bar'], true)) {
				continue;
			}
			if ($key === 'termCursorBlink') {
				$value = ($value === '1' || $value === 'true') ? '1' : '0';
			}
			// Only a locale this machine has, and only for an administrator:
			// the shell is theirs alone.
			if ($key === 'shellLang' && $value !== '' && (!$this->permissions->isAdmin() || !in_array($value, $this->shellLocales(), true))) {
				continue;
			}
			// How much of a terminal is kept. No steps means keep none, which
			// is where this starts and where it stays unless it is changed.
			if ($key === 'termLogOn' || $key === 'scanDiagKeep') {
				$value = ($value === '1' || $value === 'true') ? '1' : '0';
			}
			if ($key === 'termLogSteps') {
				$value = (string)max(1, min(10000, (int)$value));
			}
			if ($key === 'termLogDays') {
				$value = (string)max(1, min(3650, (int)$value));
			}
			// 0 is "do not expire"; anything else is clamped to something a person
			// could actually mean. A day of root is not a setting, it is a mistake.
			if ($key === 'rootIdleMinutes') {
				$n = (int)$value;
				$value = (string)($n <= 0 ? 0 : max(1, min(120, $n)));
			}
			if ($key === 'filesKeepTime') {
				$value = ($value === '1' || $value === 'true') ? '1' : '0';
			}
			if ($key === 'filesLimitDown' || $key === 'filesLimitUp') {
				$value = (string)max(0, min(10485760, (int)$value));
			}
			$this->config->setUserValue($uid, 'netbase', $stored, $value);
		}
		if (isset($settings['fileBookmarks']) && is_array($settings['fileBookmarks'])) {
			// Kept as given, within bounds: a hundred connections, fifty places each,
			// and nothing but the three strings a place has.
			$kept = [];
			foreach (array_slice($settings['fileBookmarks'], 0, 100, true) as $conn => $list) {
				if (!is_array($list) || !is_string($conn) || strlen($conn) > 300) {
					continue;
				}
				$places = [];
				foreach (array_slice($list, 0, 50) as $b) {
					if (!is_array($b) || !is_string($b['remote'] ?? null)) {
						continue;
					}
					$places[] = [
						'name' => mb_substr((string)($b['name'] ?? ''), 0, 120),
						'remote' => mb_substr((string)$b['remote'], 0, 1024),
						'local' => mb_substr((string)($b['local'] ?? ''), 0, 1024),
					];
				}
				if ($places !== []) {
					$kept[$conn] = $places;
				}
			}
			$this->config->setUserValue($uid, 'netbase', 'file_bookmarks', (string)json_encode($kept, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
		}
		if (isset($settings['tabOrder']) && is_array($settings['tabOrder'])) {
			// Only real tools, each once. A tool left out simply keeps its place
			// at the end, which is what happens when NetBase gains a new one.
			$order = [];
			foreach ($settings['tabOrder'] as $tool) {
				$tool = (string)$tool;
				if (isset(PermissionService::TOOLS[$tool]) && !in_array($tool, $order, true)) {
					$order[] = $tool;
				}
			}
			$this->config->setUserValue($uid, 'netbase', 'tab_order', implode(',', $order));
		}
		// The shell's own environment, one NAME=value to a line. Kept as written
		// so it can be edited back, and read line by line when a shell starts.
		if (isset($settings['shellEnv']) && $this->permissions->isAdmin()) {
			$lines = [];
			foreach (preg_split('/\r\n|\r|\n/', (string)$settings['shellEnv']) ?: [] as $line) {
				$line = trim(str_replace("\0", '', $line));
				if ($line !== '') {
					$lines[] = mb_substr($line, 0, 512);
				}
			}
			$this->config->setUserValue($uid, 'netbase', 'shell_env', mb_substr(implode("\n", array_slice($lines, 0, 64)), 0, 8192));
		}
		// Variables sent with an SSH shell, one NAME=value to a line, kept as
		// written so they can be edited back.
		if (isset($settings['termEnv'])) {
			$lines = [];
			foreach (preg_split('/\r\n|\r|\n/', (string)$settings['termEnv']) ?: [] as $line) {
				$line = trim(str_replace("\0", '', $line));
				if ($line !== '') {
					$lines[] = mb_substr($line, 0, 512);
				}
			}
			$this->config->setUserValue($uid, 'netbase', 'term_env', mb_substr(implode("\n", array_slice($lines, 0, 32)), 0, 4096));
		}
		if (isset($settings['trustedDevices']) && is_array($settings['trustedDevices'])) {
			$trusted = [];
			foreach (array_slice($settings['trustedDevices'], 0, 200) as $base) {
				$base = mb_substr((string)$base, 0, 255);
				if (preg_match('#^https?://[^\s/]+$#', $base) === 1 && !in_array($base, $trusted, true)) {
					$trusted[] = $base;
				}
			}
			$this->config->setUserValue($uid, 'netbase', 'trusted_devices', (string)json_encode($trusted));
		}
		if ($this->permissions->isAdmin() && isset($settings['admin']) && is_array($settings['admin'])) {
			$admin = $settings['admin'];
			// Checked before anything is stored, so a mistyped address is refused
			// with the whole form rather than half of it saved.
			try {
				if ($this->wake->changesCommand($admin)) {
					throw new \InvalidArgumentException('Confirm your password to change how Wake-on-LAN is sent.');
				}
				$this->wake->save($admin);
			} catch (\InvalidArgumentException $e) {
				return new JSONResponse(['error' => $this->l10n->said($e)], Http::STATUS_BAD_REQUEST);
			}
			if (isset($admin['levels']) && is_array($admin['levels'])) {
				$this->permissions->setLevels(array_map('strval', $admin['levels']));
			}
			if (isset($admin['groups'])) {
				$this->permissions->setGroups((string)$admin['groups']);
			}
			if (isset($admin['hideEmptyMenu'])) {
				$this->permissions->setHidesEmptyMenu((bool)$admin['hideEmptyMenu']);
			}
			if (isset($admin['maxHosts'])) {
				$this->config->setAppValue('netbase', 'max_hosts', (string)max(256, min(1048576, (int)$admin['maxHosts'])));
			}
			// the server itself and link-local addresses; refused unless this is on (review X3)
			if (isset($admin['allowSelf'])) {
				$this->config->setAppValue('netbase', 'allow_self_targets', $admin['allowSelf'] ? 'yes' : 'no');
			}
			// A fragile device that returns 5xx under load: cap simultaneous connections to one
			// device, and retry a GET/HEAD that comes back 5xx (a small device that answers 500 when a page loads all its parts at once).
			if (isset($admin['proxyMaxConn'])) {
				$this->config->setAppValue('netbase', 'proxy_max_conn', (string)max(0, min(64, (int)$admin['proxyMaxConn'])));
			}
			if (isset($admin['proxyRetries'])) {
				$this->config->setAppValue('netbase', 'proxy_retries', (string)max(0, min(10, (int)$admin['proxyRetries'])));
			}
			if (isset($admin['proxyRetryMs'])) {
				$this->config->setAppValue('netbase', 'proxy_retry_ms', (string)max(0, min(5000, (int)$admin['proxyRetryMs'])));
			}
			// One more folder to look in for fonts, for a server that keeps
			// them somewhere of its own.
			if (isset($admin['fontDir'])) {
				$dir = trim(str_replace(["\0", "\n", "\r"], '', (string)$admin['fontDir']));
				$this->config->setAppValue('netbase', 'font_dir', mb_substr($dir, 0, 512));
			}
		}
		return $this->getSettings();
	}
}
