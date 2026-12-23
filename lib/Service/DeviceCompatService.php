<?php

declare(strict_types=1);

namespace OCA\NetBase\Service;

use OCA\NetBase\Db\DeviceMapper;
use OCP\IConfig;

/**
 * The devices an administrator has put into compatibility mode.
 *
 * A device page is normally sandboxed: it has no access to Nextcloud. Some
 * pages do not work that way (frames above all), and for those an
 * administrator may lift the sandbox, device by device. The choice is kept
 * here on the server and looked at again for every answer the proxy gives.
 *
 * It is kept by address, with the MAC the device had when it was made. If
 * another machine is found at that address, or the MAC can no longer be told,
 * the choice does not apply. Where no MAC was known when it was made (a device
 * on another subnet), the address is all there is to go by.
 */
class DeviceCompatService {
	private const KEY = 'proxy_compat';

	public function __construct(
		private IConfig $config,
		private DeviceMapper $devices,
		private DiscoveryService $discovery,
	) {
	}

	/** The IP address a window's base names, or null: a host name cannot be put into the mode. */
	public static function addressOf(string $base): ?string {
		$host = trim((string)parse_url($base, PHP_URL_HOST), '[]');
		if (filter_var($host, FILTER_VALIDATE_IP) === false) {
			return null;
		}
		return inet_ntop((string)inet_pton($host)) ?: null;
	}

	/** Whether the device at this base may be shown without the sandbox, now. */
	public function allows(string $base): bool {
		$ip = self::addressOf($base);
		$entry = $ip === null ? null : ($this->all()[$ip] ?? null);
		if (!is_array($entry)) {
			return false;
		}
		$mac = (string)($entry['mac'] ?? '');
		return $mac === '' || $this->macAt($ip) === $mac;
	}

	public function enable(string $base, string $userId): void {
		$ip = self::addressOf($base);
		if ($ip === null) {
			throw new \InvalidArgumentException('Compatibility mode can only be turned on for a device opened by its IP address.');
		}
		$all = $this->all();
		$all[$ip] = ['mac' => $this->macAt($ip), 'by' => $userId, 'at' => time()];
		$this->store($all);
	}

	public function disable(string $base): void {
		$ip = self::addressOf($base);
		$all = $this->all();
		if ($ip !== null && isset($all[$ip])) {
			unset($all[$ip]);
			$this->store($all);
		}
	}

	/** The MAC of whatever answers at an address: the live neighbour table first, then the device list. */
	private function macAt(string $ip): string {
		$live = $this->discovery->neighbours()[$ip]['mac'] ?? null;
		if ($live === null && str_contains($ip, '.')) {
			// Not spoken to lately. Asked for once, so that a machine that has
			// taken the address over is seen before the list is believed.
			$this->discovery->primeNeighbours([$ip]);
			usleep(150000);
			$live = $this->discovery->neighbours()[$ip]['mac'] ?? null;
		}
		if ($live !== null) {
			return strtolower((string)$live);
		}
		$mac = '';
		$seen = -1;
		foreach ($this->devices->findAllByIp($ip) as $device) {
			if ((string)$device->getMac() !== '' && (int)$device->getLastSeen() > $seen) {
				$seen = (int)$device->getLastSeen();
				$mac = strtolower((string)$device->getMac());
			}
		}
		return $mac;
	}

	/** @return array<string, array{mac: string, by: string, at: int}> */
	private function all(): array {
		return (array)json_decode($this->config->getAppValue('netbase', self::KEY, '{}'), true);
	}

	private function store(array $all): void {
		$this->config->setAppValue('netbase', self::KEY, (string)json_encode((object)$all));
	}
}
