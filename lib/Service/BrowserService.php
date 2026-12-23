<?php

declare(strict_types=1);

namespace OCA\NetBase\Service;

use OCP\ITempManager;
use Psr\Log\LoggerInterface;

/**
 * A picture of a device's own web page.
 *
 * A link tells you a port answers; a picture tells you what the thing is. When
 * a headless Chromium is installed, NetBase drives it once, from this server,
 * and hands the browser a PNG — which also means the page can be seen from
 * outside the LAN, where opening the link itself would not work.
 *
 * The browser runs with a throwaway profile in a temporary directory that is
 * deleted afterwards, so nothing about the visited page survives the request.
 */
class BrowserService {
	private const BINARIES = ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable', 'chrome'];
	private const MAX_BYTES = 8388608;

	public function __construct(
		private ExecService $exec,
		private ToolService $tools,
		private ITempManager $tempManager,
		private LoggerInterface $logger,
		private L10nService $l,
	) {
	}

	/** The headless browser this server has, if it has one. */
	public function binary(): ?string {
		foreach (self::BINARIES as $candidate) {
			$path = $this->exec->which($candidate);
			if ($path !== null) {
				return $candidate;
			}
		}
		return null;
	}

	public function available(): bool {
		return $this->binary() !== null;
	}

	/**
	 * Render one page and return the PNG.
	 *
	 * @return array{ok: bool, image: string, seconds: float, url: string, error: ?string, width: int, height: int}
	 */
	public function screenshot(string $url, int $width = 1280, int $height = 900, int $waitMs = 4000, bool $fullPage = false): array {
		$url = $this->validateUrl($url);
		$hosts = $this->hostsOf($url);
		$width = max(320, min(2560, $width));
		$height = max(240, min(2000, $height));
		$waitMs = max(500, min(15000, $waitMs));

		$binary = $this->binary();
		if ($binary === null) {
			return ['ok' => false, 'image' => '', 'seconds' => 0.0, 'url' => $url, 'error' => 'No headless browser is installed on this server', 'width' => $width, 'height' => $height];
		}

		$dir = $this->tempManager->getTemporaryFolder('netbase-shot');
		if ($dir === false) {
			return ['ok' => false, 'image' => '', 'seconds' => 0.0, 'url' => $url, 'error' => $this->l->t('No writable temporary directory'), 'width' => $width, 'height' => $height];
		}
		$shot = rtrim($dir, '/') . '/page.png';
		$profile = rtrim($dir, '/') . '/profile';
		@mkdir($profile, 0700, true);

		$args = [
			'--headless',
			'--disable-gpu',
			// Chromium's sandbox needs privileges PHP does not have; the page is
			// rendered in a throwaway profile that is deleted straight after.
			'--no-sandbox',
			'--disable-dev-shm-usage',
			'--disable-crash-reporter',
			'--disable-extensions',
			'--disable-background-networking',
			'--no-first-run',
			'--no-default-browser-check',
			'--hide-scrollbars',
			'--force-device-scale-factor=1',
			// Device web interfaces almost always have a self-signed certificate.
			'--ignore-certificate-errors',
			// The page's own hosts, at the addresses that were checked, and nothing
			// else: neither a redirect nor a part of the page leads elsewhere.
			'--host-resolver-rules=' . self::only($hosts),
			'--user-data-dir=' . $profile,
			'--window-size=' . $width . ',' . $height,
			'--virtual-time-budget=' . $waitMs,
			'--screenshot=' . $shot,
		];
		if ($fullPage) {
			$args[] = '--screenshot-full-page';
		}
		$args[] = $url;

		$started = microtime(true);
		$result = $this->exec->run($binary, $args, ($waitMs / 1000) + 20.0, 65536, [
			// Chromium writes its profile and caches under HOME and refuses to
			// start when that is not writable, which it is not for the web user.
			'HOME' => $dir,
			'XDG_CONFIG_HOME' => $dir,
			'XDG_CACHE_HOME' => $dir,
		]);
		$seconds = round(microtime(true) - $started, 2);

		$image = '';
		if (is_readable($shot) && filesize($shot) > 0 && filesize($shot) <= self::MAX_BYTES) {
			$image = (string)file_get_contents($shot);
		}
		$this->cleanup($dir);

		if ($image === '') {
			$this->logger->info('NetBase: page render produced no image', ['url' => $url, 'stderr' => mb_substr($result['stderr'], -400)]);
			return ['ok' => false, 'image' => '', 'seconds' => $seconds, 'url' => $url, 'error' => $this->l->t('The page could not be rendered. It may not have answered in time.'), 'width' => $width, 'height' => $height];
		}
		return ['ok' => true, 'image' => $image, 'seconds' => $seconds, 'url' => $url, 'error' => null, 'width' => $width, 'height' => $height];
	}

	/** How many redirects a page may begin with. */
	private const REDIRECTS = 5;

	/**
	 * The hosts a page may be fetched from: its own, and those its address is
	 * redirected to, each checked like the first (a device often sends its
	 * address on to its name, or to https).
	 *
	 * @return array<string, string> host => address
	 */
	private function hostsOf(string $url): array {
		$hosts = [];
		for ($i = 0; $i <= self::REDIRECTS; $i++) {
			$parts = parse_url($this->validateUrl($url)) ?: [];
			$host = strtolower(trim((string)($parts['host'] ?? ''), '[]'));
			$addresses = $this->tools->reachAt($host);
			if ($addresses === []) {
				break;
			}
			$hosts[$host] = $addresses[0];
			$next = function_exists('curl_init') ? $this->redirect($url, $host, $addresses[0], $parts) : '';
			if (!preg_match('#^https?://#i', $next)) {
				break;
			}
			$url = $next;
		}
		return $hosts;
	}

	/** Where an address is redirected to, or ''. Only the head of the answer is read. */
	private function redirect(string $url, string $host, string $address, array $parts): string {
		$port = (int)($parts['port'] ?? 0) ?: (strtolower((string)($parts['scheme'] ?? '')) === 'https' ? 443 : 80);
		$curl = curl_init($url);
		curl_setopt_array($curl, [
			CURLOPT_RESOLVE => $host === $address ? [] : [$host . ':' . $port . ':' . (str_contains($address, ':') ? '[' . $address . ']' : $address)],
			CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
			CURLOPT_FOLLOWLOCATION => false,
			CURLOPT_PROXY => '',
			CURLOPT_CONNECTTIMEOUT => 4,
			CURLOPT_TIMEOUT => 6,
			CURLOPT_SSL_VERIFYPEER => false,
			CURLOPT_SSL_VERIFYHOST => 0,
			CURLOPT_WRITEFUNCTION => static fn (): int => 0,
		]);
		curl_exec($curl);
		$next = (string)curl_getinfo($curl, CURLINFO_REDIRECT_URL);
		curl_close($curl);
		return $next;
	}

	/**
	 * Chromium's rules for looking up hosts: these, and no others.
	 *
	 * @param array<string, string> $hosts
	 */
	private static function only(array $hosts): string {
		$rules = [];
		foreach ($hosts as $host => $address) {
			$shown = str_contains($address, ':') ? '[' . $address . ']' : $address;
			$rules[] = (string)$host === $address ? 'EXCLUDE ' . $shown : 'MAP ' . $host . ' ' . $shown;
		}
		return implode(' , ', [...$rules, 'MAP * ~NOTFOUND']);
	}

	private function validateUrl(string $url): string {
		$url = trim($url);
		if (!preg_match('#^https?://#i', $url)) {
			$url = 'http://' . $url;
		}
		$parts = parse_url($url);
		if ($parts === false || empty($parts['host'])) {
			throw new \InvalidArgumentException('Not a valid address');
		}
		if (!in_array(strtolower($parts['scheme'] ?? ''), ['http', 'https'], true)) {
			throw new \InvalidArgumentException('Only http and https pages can be shown');
		}
		$this->tools->reach(trim($parts['host'], '[]'));
		$port = (int)($parts['port'] ?? 0);
		if ($port < 0 || $port > 65535) {
			throw new \InvalidArgumentException('Not a valid port');
		}
		return $url;
	}

	private function cleanup(string $dir): void {
		if (!is_dir($dir)) {
			return;
		}
		$items = new \RecursiveIteratorIterator(
			new \RecursiveDirectoryIterator($dir, \FilesystemIterator::SKIP_DOTS),
			\RecursiveIteratorIterator::CHILD_FIRST,
		);
		foreach ($items as $item) {
			$item->isDir() ? @rmdir($item->getPathname()) : @unlink($item->getPathname());
		}
		@rmdir($dir);
	}
}
