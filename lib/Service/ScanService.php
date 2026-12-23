<?php

declare(strict_types=1);

namespace OCA\NetBase\Service;

use OCA\NetBase\Db\DeviceEntity;
use OCA\NetBase\Db\DeviceMapper;
use OCA\NetBase\Db\ScanEntity;
use OCA\NetBase\Db\ScanMapper;
use OCP\IConfig;
use Psr\Log\LoggerInterface;

/**
 * Runs a sweep in slices.
 *
 * A /16 is 65,534 addresses, which no single web request should try to finish.
 * The scan therefore keeps its position in the database and the browser asks
 * for the next slice, so progress is visible and nothing runs long enough to
 * hit a PHP or proxy timeout.
 */
class ScanService {
	public const PHASES = ['arp', 'sweep', 'names', 'mcast', 'ports', 'rdns', 'done'];

	/**
	 * How many connections one request's worth of port checking is allowed.
	 *
	 * A device that answers nothing at all costs the full timeout for every
	 * 512 sockets, so this is what decides how long a step can run: four
	 * thousand attempts is about seven seconds against the most silent device
	 * on the network, and worth a round trip against the most talkative.
	 */
	public const PORT_BUDGET = 4096;

	/**
	 * Addresses per sweep step beyond this server's own subnets. Each batch
	 * there is a TCP sweep of DiscoveryService::REACH_PORTS, which waits out
	 * its 1.5 s timeout once per 512 sockets: 48 × 20 ports is two of them,
	 * about three seconds a step, and a /24 in about twenty.
	 */
	public const BEYOND_CHUNK = 48;

	/**
	 * The waits offered for a port to answer, in seconds.
	 *
	 * A closed port that refuses is instant whatever this is set to; the wait
	 * only ever applies to a port that says nothing at all, which is what a
	 * firewall and a sleeping device both look like. Shorter is quicker and
	 * misses more.
	 */
	public const PORT_WAITS = [0.3, 0.9, 2.0];

	/**
	 * How long a device that can only be heard stays listed after its last
	 * announcement.
	 *
	 * The listener runs every five minutes; this is generous against a late
	 * cron run rather than against the device, which announces itself every
	 * forty-five seconds. Something genuinely unplugged drops off the list
	 * within twenty minutes.
	 */
	public const HEARD_FOR = 1200;

	/** After how long without a step a running scan counts as left behind, in seconds. */
	private const STANDING = 300;

	/**
	 * How many addresses with a new MAC have their name asked in one read of
	 * the ARP table. A lookup through a container network's DNS takes a few
	 * milliseconds; this bounds the wait where the DNS is slow to say nothing.
	 */
	private const NEW_MAC_NAMES = 64;

	/**
	 * Seconds after the on-link check before an address that kept silent on
	 * an old MAC is touched once more. Linux goes on sending to a MAC it has on
	 * file: 5 s before it checks the entry (delay_first_probe_time), then three
	 * probes a second apart, and only then asks the whole network again. A
	 * container that came back with a new MAC is unreachable for those 8 s.
	 */
	private const RECHECK_AFTER = 9.0;

	/** Said when a target is off the local network. English here; the controller translates it. */
	public const NOT_LOCAL = 'NetBase scans only the local network: private address ranges and the networks this server is attached to.';

	/**
	 * The types classify() can guess. Anything else in dtype was chosen by
	 * hand — a template no scan can guess (MANUAL_TYPES) or the user's own
	 * words — and scans leave it alone.
	 */
	public const AUTO_TYPES = ['router', 'router_wifi', 'hub', 'switch', 'switch3', 'ap', 'onu', 'pc', 'server', 'sbc', 'nas', 'phone', 'tablet', 'printer', 'camera', 'nvr', 'dvr', 'tv', 'av', 'speaker', 'mediaplayer', 'game', 'ups', 'iot', 'smarthub', 'plug', 'light', 'sensor', 'voip', 'host', 'unknown'];

	/**
	 * The key in a device's extra data that records a type picked by hand,
	 * holding the type itself. A type picked from the list may well be one a
	 * scan can guess (a router, a camera), and without this the next scan took
	 * it for its own guess and guessed again (forum #69: a router became "Host").
	 */
	public const TYPE_CHOSEN = 'typeChosen';

	/**
	 * Lines a scan's diagnosis keeps at most. It is read by a person and
	 * pasted into a forum post, so it has to stop somewhere.
	 */
	public const TRACE_MAX = 600;

	/**
	 * The diagnosis of the scan being stepped, when one was asked for: what
	 * the scan did, line by line, kept in the scan's queue between requests.
	 * Device names and MACs stay out of it, so it can be posted as it is.
	 *
	 * @var list<string>|null
	 */
	private ?array $trace = null;
	private float $traceT0 = 0.0;
	/**
	 * The names the diagnosis has met, each with the label it is shown under
	 * (lower-case name => "name-1"). A diagnosis is pasted into reports, so it
	 * shows no device name and no whole MAC address (GitHub #4): the same name
	 * always gets the same label, which is enough to follow "the same device"
	 * through it. Kept in the scan's queue between steps, like the lines.
	 *
	 * @var array<string, string>
	 */
	private array $traceNames = [];

	/** Templates the picker offers that only a person can tell apart. */
	public const MANUAL_TYPES = ['repeater', 'firewall', 'vpn', 'lb', 'gateway', 'laptop', 'hypervisor', 'watch', 'mfp', 'scanner', 'projector', 'pos', 'barcode', 'cardreader', 'timeclock', 'signage', 'digicam', 'webcam', 'intercom', 'access', 'alarm', 'settop', 'ereader', 'aircon', 'airpurifier', 'solar', 'pcs', 'battery', 'chargectrl', 'evcharger', 'smartmeter', 'hems', 'generator', 'pdu', 'thermostat', 'thsensor', 'motion', 'contact', 'leak', 'lock', 'vacuum', 'robot', 'remote', 'scale', 'pet', 'pbx', 'conference', 'plc', 'industrial', 'container'];

	/** This server's default gateway (gatewayIp()), once known. */
	private ?string $gateway = null;
	/** MAC addresses in the ARP table as last read in this request (null: not read yet). @var array<string, true>|null */
	private ?array $macsNow = null;

	/**
	 * Rows removed in this request from an address another machine took, with
	 * nothing a person wrote on them, by name: when the machine of that name
	 * turns up on another address in the same request (a reboot shuffles the
	 * containers' addresses all at once), its ports go to its new row (GitHub #4).
	 * Not kept beyond the request, so nothing is left lying in the table.
	 * @var array<string, DeviceEntity>
	 */
	private array $goneByName = [];

	public function __construct(
		private DiscoveryService $discovery,
		private OuiService $oui,
		private DeviceMapper $devices,
		private ScanMapper $scans,
		private IConfig $config,
		private LoggerInterface $logger,
	) {
	}

	/**
	 * @param list<string> $targets CIDR blocks or single addresses
	 */
	public function start(?string $userId, array $targets, array $options = []): ScanEntity {
		$targets = array_values(array_filter(array_map('trim', $targets)));
		if ($targets === []) {
			foreach ($this->discovery->suggestedTargets() as $suggestion) {
				$targets[] = $suggestion['cidr'];
			}
		}

		$plan = [];
		$total = 0;
		foreach ($targets as $target) {
			$size = $this->planSize($target);
			if ($size === 0) {
				continue;
			}
			// A sweep stays on the local network: a private range, or a network
			// this server is attached to. A public range is refused rather than
			// swept from here (review 2026-10-04, medium 7).
			if (!$this->discovery->isLocalTarget($target)) {
				throw new \InvalidArgumentException(self::NOT_LOCAL);
			}
			$plan[] = ['target' => $target, 'size' => $size];
			$total += $size;
		}
		if ($plan === []) {
			throw new \InvalidArgumentException('No valid scan target');
		}

		$normalised = $this->normaliseOptions($options);
		// The host limit guards the address-by-address sweep. In ARP-only mode
		// there is no sweep — only the kernel's neighbour table is read and its
		// entries (at most the ARP cache, ~1024) are touched — so the CIDR's size
		// is irrelevant. Enforcing it there wrongly rejected "Port scan" on a /16
		// network (e.g. 10.0.0.0/16 = 65536 > the limit), which is exactly the
		// common case: a home/office LAN that happens to be a /16.
		if (empty($normalised['arpOnly'])) {
			$maxHosts = (int)$this->config->getAppValue('netbase', 'max_hosts', '65536');
			if ($total > $maxHosts) {
				throw new WordedInvalidArgumentException('Scan target exceeds the configured limit of %s addresses', [(string)$maxHosts]);
			}
		}
		$scan = new ScanEntity();
		$scan->setUserId($userId);
		$scan->setTargets(json_encode($targets));
		$scan->setOptions(json_encode($normalised));
		$scan->setPhase($normalised['arpOnly'] ? 'arp' : 'sweep');
		$scan->setState('running');
		$scan->setCursor(0);
		$scan->setTotal($total);
		$scan->setFound(0);
		$queue = [
			'plan' => $plan, 'ips' => [], 'idx' => 0,
			'asked' => [], 'named' => [], 'retried' => [], 'retrying' => false,
			'mcastDone' => false, 'retryDone' => false,
		];
		$scan->setStarted(time());
		$scan->setUpdated(time());
		if ($normalised['diagnose']) {
			$this->trace = [];
			$this->traceNames = [];
			$this->traceT0 = microtime(true);
			$this->traceStart($targets, $plan, $normalised);
		}

		// Only the devices inside what this scan looks at are set back to offline
		// until they answer. Setting every device offline — as it used to — meant
		// that re-scanning one LAN marked every device of another LAN offline,
		// though nothing there had been looked at (reported on the forum, #59:
		// two LANs, .20 and .40, each going offline when the other was scanned).
		$this->endStanding();
		$before = $this->devices->findAll(100000);
		$within = self::idsWithin($before, $plan);
		// Kept with the scan, for the case that it does not get to the end.
		$queue['wasOnline'] = array_values(array_intersect($within, array_map(
			static fn (DeviceEntity $d): int => (int)$d->getId(),
			array_filter($before, static fn (DeviceEntity $d): bool => (bool)$d->getOnline()),
		)));
		$this->devices->markOffline($within);
		$this->note('set offline until they answer: ' . count($within) . ' devices in the range');
		// What can only be heard, and was heard lately, is still here. It has
		// no way of answering a scan, so a scan cannot say otherwise.
		$this->devices->keepRecentlyHeard(time() - self::HEARD_FOR);
		if ($this->trace !== null) {
			$kept = array_filter($this->devices->findAll(100000), static fn (DeviceEntity $d) => $d->getOnline() && self::inPlan($plan, (string)$d->getIp()));
			$this->note('kept online without asking, as seen in the last ' . intdiv(self::HEARD_FOR, 60) . ' min and never in the ARP table: '
				. count($kept) . ' — ' . self::someIps(array_map(static fn (DeviceEntity $d) => (string)$d->getIp(), $kept)));
		}
		// Fold together any address that ended up on more than one row before
		// now (a device whose MAC changed, or an older build that duplicated
		// it), so the list starts clean rather than only the addresses this
		// scan happens to re-find.
		$this->dedupeExisting();
		if ($this->trace !== null) {
			$queue['diag'] = $this->trace;
			$queue['diagT0'] = $this->traceT0;
			$queue['diagNames'] = $this->traceNames;
			$this->trace = null;
		}
		$scan->setQueue(json_encode($queue));
		return $this->scans->insert($scan);
	}

	/**
	 * Advance one scan by roughly $budget seconds of work.
	 *
	 * @return array{scan: array, devices: list<array>}
	 */
	public function step(int $scanId, float $budget = 2.5): array {
		$scan = $this->scans->find($scanId);
		if ($scan === null) {
			throw new \RuntimeException('Scan not found');
		}
		if ($scan->getState() !== 'running') {
			return ['scan' => $scan->jsonSerialize(), 'devices' => $this->devicesJson()];
		}

		$queue = json_decode((string)$scan->getQueue(), true) ?: ['plan' => [], 'ips' => [], 'idx' => 0];
		$options = json_decode((string)$scan->getOptions(), true) ?: $this->normaliseOptions([]);
		$deadline = microtime(true) + $budget;
		if (!empty($options['diagnose'])) {
			$this->trace = $queue['diag'] ?? [];
			$this->traceT0 = (float)($queue['diagT0'] ?? microtime(true));
			$this->traceNames = is_array($queue['diagNames'] ?? null) ? $queue['diagNames'] : [];
		}

		try {
			while (microtime(true) < $deadline && $scan->getPhase() !== 'done') {
				// The multicast step blocks for several seconds while it listens.
				// Announce that step and hand the response back first, so the
				// browser shows "listening" instead of freezing on the previous
				// step's label for the whole wait.
				if ($scan->getPhase() === 'mcast' && empty($queue['mcastAnnounced'])) {
					$queue['mcastAnnounced'] = true;
					$this->progress($scan, 'mcastListen', 0, 0);
					break;
				}
				$phase = (string)$scan->getPhase();
				if (($queue['diagPhase'] ?? '') !== $phase && $this->trace !== null) {
					$queue['diagPhase'] = $phase;
					$this->note('-- phase: ' . $phase);
				}
				match ($scan->getPhase()) {
					'arp' => $this->stepArp($scan, $queue, $options),
					'sweep' => $this->stepSweep($scan, $queue, $options),
					'names' => $this->stepNames($scan, $queue, $options),
					'mcast' => $this->stepMulticast($scan, $queue, $options),
					'ports' => $this->stepPorts($scan, $queue, $options),
					'rdns' => $this->stepRdns($scan, $queue, $options),
					'recheck' => $this->stepRecheck($scan, $queue, $options, $deadline),
					default => $scan->setPhase('done'),
				};
				if ($scan->getPhase() === 'done' && !empty($queue['recheck']) && empty($queue['recheckDone'])) {
					$scan->setPhase('recheck');
				}
			}
		} catch (\Throwable $e) {
			$this->logger->error('NetBase scan failed: ' . $e->getMessage(), ['exception' => $e, 'app' => 'netbase']);
			$scan->setState('error');
			$scan->setMessage($e->getMessage());
			$this->devices->markOnlineAgain($queue['wasOnline'] ?? []);
			$this->note('the scan failed: ' . $e->getMessage());
		}

		if ($scan->getPhase() === 'done' && $scan->getState() === 'running') {
			$scan->setState('done');
			$scan->setFinished(time());
			$scan->setCursor($scan->getTotal());
		}
		if ($this->trace !== null) {
			if ($scan->getState() !== 'running') {
				$this->traceEnd($queue['plan'] ?? []);
			}
			$queue['diag'] = $this->trace;
			$queue['diagNames'] = $this->traceNames;
			$this->trace = null;
		}
		$scan->setQueue(json_encode($queue));
		$scan->setUpdated(time());
		$scan->setFound(count($queue['ips'] ?? []));
		// What "Scan finished" reports: the devices online inside the range that
		// was scanned. The whole list's online count included every other LAN,
		// which since 0.9.0 a scan no longer sets offline, and read as though all
		// of them had been scanned (forum #69).
		if ($scan->getState() === 'done') {
			$online = array_filter($this->devices->findAll(100000), static fn (DeviceEntity $d) => (bool)$d->getOnline());
			$scan->setFound(count(self::idsWithin($online, $queue['plan'] ?? [])));
		}
		$this->scans->update($scan);

		$out = ['scan' => $scan->jsonSerialize(), 'devices' => $this->devicesJson()];
		// the addresses a sweep may not have asked for (the neighbour table stayed full): told when it ends
		if ($scan->getState() === 'done' && (int)($queue['missed'] ?? 0) > 0) {
			$out['scan']['missed'] = (int)$queue['missed'];
		}
		if ($scan->getState() !== 'running' && isset($queue['diag'])) {
			$out['scan']['diag'] = implode("\n", $queue['diag']);
		}
		return $out;
	}

	public function cancel(int $scanId): void {
		$scan = $this->scans->find($scanId);
		if ($scan !== null && $scan->getState() === 'running') {
			$this->breakOff($scan);
		}
	}

	/**
	 * End a scan before it is through.
	 *
	 * It set the devices in its range offline until they answer, and the ones it
	 * had not come to yet would stay so. What was online before is again; what
	 * it did find stays found.
	 */
	private function breakOff(ScanEntity $scan): void {
		$scan->setState('cancelled');
		$scan->setFinished(time());
		$this->scans->update($scan);
		$queue = json_decode((string)$scan->getQueue(), true);
		$this->devices->markOnlineAgain(is_array($queue['wasOnline'] ?? null) ? $queue['wasOnline'] : []);
	}

	/** End the scans whose page was closed: nothing moves them any more. */
	public function endStanding(): void {
		foreach ($this->scans->standing(time() - self::STANDING) as $scan) {
			$this->breakOff($scan);
		}
	}

	// ---------------------------------------------------------------- phases

	/**
	 * The ARP table, read, and nothing else.
	 *
	 * What the option says on the screen. No address is probed, nothing is
	 * asked of any device, no port is opened and no name is looked up: the
	 * kernel's table is read and the scan is over. It lists what this server
	 * has already spoken to and no more, which is the whole point of it.
	 */
	private function stepArp(ScanEntity $scan, array &$queue, array $options): void {
		$this->absorbSelf($queue, $options);
		$this->absorbNeighbours($queue, $options);
		// Reading the table cannot tell a device that is here now from one
		// powered off minutes ago — its entry lingers as STALE with the old MAC.
		// So confirm the addresses on file with a quick TCP touch (no range
		// walk): the ones still here answer and are marked online, the rest stay
		// offline. This is what makes a re-scan's online/offline current.
		$this->confirmLiveness($queue, $options);
		$total = max(1, count($queue['ips'] ?? []));
		$scan->setCursor($scan->getTotal());
		$this->progress($scan, 'arp', $total, $total);
		// Skipping the sweep is skipping the walk through every address. What
		// follows is the part worth having — the names, the ports, the reverse
		// lookups — and it runs on whatever the table and the multicast turned
		// up, exactly as it would after a sweep.
		$scan->setPhase($options['names'] ? 'names' : ($options['ports'] ? 'ports' : 'rdns'));
	}

	private function stepSweep(ScanEntity $scan, array &$queue, array $options): void {
		$budget = DiscoveryService::sweepBudget($this->discovery->neighbourLimits()['gc3']);
		// A slice never takes more of the neighbour table than it can hold (see sweepBudget), and
		// one that found the table full is done again with a smaller one.
		$chunk = min((int)$options['chunk'], $budget['chunk'], (int)($queue['shrink'] ?? PHP_INT_MAX));
		$cursor = (int)$scan->getCursor();
		$total = (int)$scan->getTotal();

		if ($cursor === 0) {
			$this->absorbSelf($queue, $options);
		}
		// Read first: a device that woke up slowly — Wi-Fi power save easily
		// adds a few hundred milliseconds — will have answered the previous
		// slice by now, and this read costs nothing.
		$this->absorbNeighbours($queue, $options);

		$ips = $this->addressSlice($queue['plan'], $cursor, $chunk);
		// Addresses beyond this server's own subnets never reach the neighbour
		// table: NetBase in a bridged container (Nextcloud AIO, Docker, Podman)
		// sees only the bridge, and a LAN behind a router is not on-link either.
		// Those are found by whether they accept a connection, which costs a
		// timeout per batch, so such a step takes fewer addresses.
		$beyond = $this->discovery->offLinkOnly($ips);
		if ($beyond !== [] && $chunk > self::BEYOND_CHUNK) {
			$chunk = self::BEYOND_CHUNK;
			$ips = $this->addressSlice($queue['plan'], $cursor, $chunk);
			$beyond = $this->discovery->offLinkOnly($ips);
		}
		$near = array_values(array_diff($ips, $beyond));
		if ($near !== []) {
			// The entries of the slice before are still in the table until the kernel may take them
			// back: wait as long as sending this one at the table's pace takes.
			$wait = (float)($queue['sweepAt'] ?? 0) + (float)($queue['sweepN'] ?? 0) / $budget['rate'] - microtime(true);
			if ($wait > 0) {
				usleep((int)(min($wait, 4.0) * 1000000));
			}
			$fulls = $this->discovery->neighbourFulls();
			$queue['sweepAt'] = microtime(true);
			$queue['sweepN'] = count($near);
			$this->discovery->primeNeighbours($near, (int)$options['rate']);
			usleep((int)($options['settle'] * 1000));
			// The table was full while this slice was probed: some of its addresses were never asked
			// for. Give the kernel the time to take the failed entries back, and do the slice again,
			// smaller — three times at most, then go on (and say so in the diagnosis).
			$now = $this->discovery->neighbourFulls();
			if ($fulls !== null && $now !== null && $now > $fulls) {
				$tries = (int)($queue['retry'] ?? 0);
				if ($tries < 3 && $chunk > 64) {
					$queue['retry'] = $tries + 1;
					$queue['shrink'] = max(64, intdiv($chunk, 2));
					$this->note('sweep ' . $near[0] . ' - ' . $near[count($near) - 1] . ': the neighbour table was full ' . ($now - $fulls)
						. ' times; the slice is done again with ' . $queue['shrink'] . ' addresses');
					$this->absorbNeighbours($queue, $options, false);
					$queue['sweepAt'] = microtime(true) + 3.5;
					return;
				}
				$queue['missed'] = (int)($queue['missed'] ?? 0) + count($near);
				$this->note('sweep ' . $near[0] . ' - ' . $near[count($near) - 1] . ': the neighbour table was full ' . ($now - $fulls)
					. ' times and stays so; some of these addresses may not have been asked for. A larger table (sysctl net.ipv4.neigh.default.gc_thresh3) avoids it');
			}
			$queue['retry'] = 0;
		}
		if ($beyond !== []) {
			$reached = $this->discovery->reachBeyond($beyond);
			$this->noteReach('beyond-link sweep ' . $beyond[0] . ' - ' . $beyond[count($beyond) - 1], $beyond, $reached, false);
			$this->absorbReached($queue, $reached);
		}
		$this->absorbNeighbours($queue, $options, false);

		$cursor = min($total, $cursor + $chunk);
		$scan->setCursor($cursor);
		$this->progress($scan, 'sweep', $cursor, $total);
		if ($cursor >= $total) {
			// One more read: replies that arrived late still land in the table.
			usleep(200000);
			$this->absorbNeighbours($queue, $options);
			// The walk resolves addresses new to the table, but a previously
			// known device that is now off leaves a stale entry the walk does
			// not clear. Confirm the on-file addresses by TCP so the gone ones
			// drop offline rather than lingering on their old MAC.
			$this->confirmLiveness($queue, $options);
			$queue['idx'] = 0;
			$scan->setPhase($options['names'] ? 'names' : ($options['ports'] ? 'ports' : 'rdns'));
		}
	}

	private function stepNames(ScanEntity $scan, array &$queue, array $options): void {
		$asked = $queue['asked'] ?? [];      // sent a first query to
		$named = $queue['named'] ?? [];      // answered with a usable name
		$retried = $queue['retried'] ?? [];  // sent the slower second query to
		$retrying = !empty($queue['retrying']);

		if (!$retrying && ($queue['ips'] ?? []) === []) {
			$this->absorbNeighbours($queue, $options);
		}
		$pending = $retrying
			? array_values(array_diff($asked, $named, $retried))
			: array_values(array_diff($queue['ips'] ?? [], $asked));
		$batch = array_slice($pending, 0, 128);

		if ($batch === []) {
			$queue['idx'] = 0;
			if ($retrying) {
				// The second round only ever runs at the very end of a scan.
				$queue['retrying'] = false;
				$scan->setPhase('done');
				return;
			}
			// Multicast discovery turns up addresses the sweep never saw, so it
			// runs before names are considered complete, and this phase is
			// entered once more afterwards for whatever it added.
			if ($options['multicast'] && empty($queue['mcastDone'])) {
				$scan->setPhase('mcast');
				return;
			}
			$scan->setPhase($options['ports'] ? 'ports' : 'rdns');
			return;
		}

		$wait = $retrying ? 2.0 : 1.2;
		$netbios = $this->discovery->netbios($batch, $wait);
		$mdns = $this->discovery->mdns($batch, $wait);

		foreach ($batch as $ip) {
			$update = [];
			if (isset($netbios[$ip])) {
				$update['hostname'] = $netbios[$ip]['host'] !== '' ? $netbios[$ip]['host'] : null;
				$update['workgroup'] = $netbios[$ip]['workgroup'] !== '' ? $netbios[$ip]['workgroup'] : null;
				$update['mac'] = $netbios[$ip]['mac'] !== '' ? $netbios[$ip]['mac'] : null;
				$update['source'] = 'netbios';
				if (!empty($update['hostname'])) {
					$update['nameFrom'] = 'netbios';
				}
			}
			if (isset($mdns[$ip])) {
				$name = preg_replace('/\.local$/i', '', $mdns[$ip]) ?? $mdns[$ip];
				if (empty($update['hostname'])) {
					$update['hostname'] = $name;
					$update['nameFrom'] = 'mdns';
				}
				$update['mdns'] = $mdns[$ip];
				$update['source'] = isset($update['source']) ? $update['source'] . ',mdns' : 'mdns';
			}
			if ($update !== []) {
				$this->upsert($ip, null, $update);
				$queue['named'][] = $ip;
			}
			if ($retrying) {
				$queue['retried'][] = $ip;
			} else {
				$queue['asked'][] = $ip;
			}
		}

		$total = count($queue['ips'] ?? []);
		$this->progress($scan, $retrying ? 'names2' : 'names', min(count($queue['asked'] ?? []), $total), $total);
	}

	/**
	 * Listen, without scanning, for devices that can only announce themselves.
	 *
	 * A camera left on its factory 192.168.1.120 while this server is on
	 * 10.0.x shares the wire but not the network: it hears a question and its
	 * answer goes to a gateway that is not there. All that ever reaches us is
	 * its own unprompted announcement — measured at one every 45 seconds — so
	 * a scan's few-second listen finds it about one time in five. Sitting on
	 * the group for a minute finds it every time, which is a job for the
	 * background, not for someone waiting at the screen.
	 *
	 * @return list<string> the addresses heard
	 */
	public function listen(float $seconds = 50.0): array {
		$wires = [];
		foreach ($this->discovery->interfaces() as $if) {
			if ($if['loopback'] || !$if['up'] || $if['addresses'] === []) {
				continue;
			}
			foreach ($if['addresses'] as $addr) {
				if ($addr['family'] === 'inet') {
					$wires[] = ['index' => (int)$if['index'], 'ip' => $addr['ip']];
					break;
				}
			}
		}
		if ($wires === []) {
			return [];
		}
		$heard = [];
		$channels = $this->discovery->announcementChannels();
		foreach ($this->discovery->multicastHearMany($wires, $channels, $seconds) as $ip => $said) {
			$update = $this->fromAnnouncements($ip, $said);
			if ($update === []) {
				continue;
			}
			$this->upsert($ip, null, $update);
			$heard[] = $ip;
		}
		return array_values(array_unique($heard));
	}

	/**
	 * What a device's own announcements tell us about it.
	 *
	 * Nothing here was asked for and nothing here can be checked, so only what
	 * the device states about itself is recorded — its address, the dialect it
	 * speaks, and the port it says its own interface is on.
	 *
	 * @param list<array{port: int, body: string}> $said
	 */
	private function fromAnnouncements(string $ip, array $said): array {
		$update = [];
		$ports = [];
		foreach ($said as $one) {
			$body = $one['body'];
			switch ($one['port']) {
				case 1900:
					$where = preg_match('/^LOCATION:\s*(\S+)/mi', $body, $m) ? trim($m[1]) : '';
					$server = preg_match('/^SERVER:\s*(.+)$/mi', $body, $m2) ? trim($m2[1]) : '';
					$update['source'] = 'ssdp';
					if ($where !== '' || $server !== '') {
						$update['ssdp'] = trim($server . ' ' . $where);
					}
					// A device that cannot be reached can still be believed
					// about itself. The camera says where its own interface
					// is — port 49152, in one case — and that is worth
					// recording even though nothing here can connect to it.
					$told = $this->portFromUrl($where, $ip);
					if ($told !== null) {
						$ports[$told] = true;
					}
					// The kind of thing it is, when it names one.
					if (preg_match('#urn:schemas-upnp-org:device:([A-Za-z0-9]+):#', $body, $m3)) {
						$update['model'] = $m3[1];
					}
					break;
				case 3702:
					$update['source'] = 'wsd';
					if (preg_match('#<[^>]*Types[^>]*>(.*?)</[^>]*Types>#s', $body, $m)) {
						$update['wsd'] = trim($m[1]);
					}
					if (preg_match('#<[^>]*XAddrs[^>]*>(.*?)</[^>]*XAddrs>#s', $body, $m)) {
						foreach (preg_split('/\s+/', trim($m[1])) as $addr) {
							$told = $this->portFromUrl($addr, $ip);
							if ($told !== null) {
								$ports[$told] = true;
							}
						}
					}
					break;
				case 5353:
					$update['source'] = 'mdns';
					break;
				case 5355:
					$update['source'] = 'llmnr';
					break;
			}
		}
		if ($ports !== []) {
			$update['addPorts'] = array_map('intval', array_keys($ports));
			sort($update['addPorts']);
		}
		return $update;
	}

	/**
	 * What an SSDP announcement tells us about the device that sent it.
	 *
	 * @param list<string> $said
	 */
	private function fromAnnouncement(string $ip, array $said): array {
		$body = implode("\n", $said);
		$where = preg_match('/^LOCATION:\s*(\S+)/mi', $body, $m2) ? trim($m2[1]) : '';
		$update = [
			'source' => 'ssdp',
			'ssdp' => trim(
				(preg_match('/^SERVER:\s*(.+)$/mi', $body, $m) ? trim($m[1]) : '') . ' ' . $where
			),
		];
		// A device that cannot be reached can still be believed about itself.
		// The camera says where its own interface is — port 49152, in one
		// case — and that is worth recording even though nothing here can
		// connect to it.
		$told = $this->portFromUrl($where, $ip);
		if ($told !== null) {
			$update['addPorts'] = [$told];
		}
		return $update;
	}

	private function stepMulticast(ScanEntity $scan, array &$queue, array $options): void {
		foreach ($this->discovery->interfaces() as $if) {
			if ($if['loopback'] || !$if['up'] || $if['addresses'] === []) {
				continue;
			}
			$source = '';
			foreach ($if['addresses'] as $addr) {
				if ($addr['family'] === 'inet') {
					$source = $addr['ip'];
					break;
				}
			}
			if ($source === '') {
				continue;
			}
			foreach ($this->discovery->wsDiscovery((int)$if['index'], $source, 1.2) as $ip => $info) {
				$this->upsert($ip, null, [
					'source' => 'wsd',
					'wsd' => $info['types'],
				]);
			}
			foreach ($this->discovery->ssdp((int)$if['index'], $source, 1.2) as $ip => $info) {
				$this->upsert($ip, null, [
					'source' => 'ssdp',
					'ssdp' => trim($info['server'] . ' ' . $info['location']),
				]);
			}
			// And what announces itself without being asked. A device on
			// another network sharing this wire — a camera left on its factory
			// 192.168.1.120 — hears the question but cannot answer it, because
			// our address is off its subnet and its reply goes to a gateway
			// that is not there. Its own announcements arrive regardless.
			$search = "M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: ssdp:all\r\n\r\n";
			foreach ($this->discovery->multicastHear($source, '239.255.255.250', 1900, 8.0, (int)$if['index'], $search) as $ip => $said) {
				$this->upsert($ip, null, $this->fromAnnouncement($ip, $said));
			}
			foreach ($this->discovery->multicastHear($source, '224.0.0.251', 5353, 1.5, (int)$if['index']) as $ip => $said) {
				$this->upsert($ip, null, ['source' => 'mdns']);
			}
		}
		$this->absorbNeighbours($queue, $options);
		$queue['idx'] = 0;
		$queue['mcastDone'] = true;
		$queue['retrying'] = false;
		$this->progress($scan, 'mcast', 0, 0);
		$unnamed = array_diff($queue['ips'] ?? [], $queue['asked'] ?? []);
		if ($options['names'] && $unnamed !== []) {
			$scan->setPhase('names');
			return;
		}
		$scan->setPhase($options['ports'] ? 'ports' : 'rdns');
	}

	private function stepPorts(ScanEntity $scan, array &$queue, array $options): void {
		// Only the range the scan was asked for. The list also holds what was
		// learned on the way about devices elsewhere (the ARP table, the devices
		// on file beyond a router), and a port scan of 172.19.0.0/16 used to go
		// on to 192.168.100.x for most of its 48 minutes (GitHub #3).
		$plan = $queue['plan'] ?? [];
		$ips = array_values(array_filter(
			$queue['ips'] ?? [],
			static fn ($ip): bool => $plan === [] || self::inPlan($plan, (string)$ip),
		));
		$idx = (int)($queue['idx'] ?? 0);
		$ports = $this->portsFor($options);
		$count = count($ports);
		$wait = (float)$options['portWait'];

		// The work is hosts times ports. With a short list that means many
		// hosts at once; with the whole range it means one host, walked across
		// as many requests as it takes, so no single step overruns.
		// The wait is what a step costs: every 512 sockets that answer nothing
		// take the full wait, so a longer wait has to mean fewer attempts per
		// request if the step is to finish in the same few seconds.
		$budget = max(512, (int)round(self::PORT_BUDGET * (0.9 / max(0.1, $wait))));
		$window = min($count, $budget);
		$hosts = max(1, min(24, intdiv($budget, max(1, $window))));
		$batch = array_slice($ips, $idx, $hosts);
		if ($batch === [] || $count === 0) {
			$queue['idx'] = 0;
			$queue['portAt'] = 0;
			$queue['open'] = [];
			$scan->setPhase($options['rdns'] ? 'rdns' : 'done');
			return;
		}

		$at = (int)($queue['portAt'] ?? 0);
		$tested = array_flip($ports);
		$slice = array_slice($ports, $at, $window);
		$open = $this->discovery->tcpSweep($batch, $slice, $wait);
		$at += count($slice);
		$finished = $at >= $count;

		foreach ($batch as $ip) {
			$found = array_values(array_unique(array_merge($queue['open'][$ip] ?? [], $open[$ip] ?? [])));
			sort($found);
			$queue['open'][$ip] = $found;
			if (!$finished) {
				continue;
			}
			if ($found === [] && $count <= count(DiscoveryService::DETAILED_PORTS)) {
				// Nothing answered within the timeout. On the short lists it is
				// worth one slower second ask before recording a device as
				// having no services; after sixty-five thousand attempts it is
				// not.
				$retry = $this->discovery->tcpSweep([$ip], $ports, $wait * 1.8);
				$found = $retry[$ip] ?? [];
			}
			$this->upsert($ip, null, ['ports' => $found, 'portsTested' => $tested]);
			unset($queue['open'][$ip]);
		}

		if ($finished) {
			$queue['idx'] = $idx + count($batch);
			$queue['portAt'] = 0;
			$at = 0;
			$idx = (int)$queue['idx'];
		} else {
			$queue['portAt'] = $at;
		}
		// A list short enough to finish a device per step counts devices. A
		// range that takes minutes per device counts ports, because a count of
		// devices would not move at all while it ran.
		if ($window >= $count) {
			$this->progress($scan, 'ports', min($idx, count($ips)), count($ips));
		} else {
			$this->progress($scan, 'portsAll', $idx * $count + $at, count($ips) * $count);
		}
	}

	/**
	 * The port a device names in its own announcement, when the address in it
	 * is the device's own. Nothing is inferred: it is what the device said.
	 */
	private function portFromUrl(string $url, string $ip): ?int {
		if ($url === '' || preg_match('#^https?://([^/:]+)(?::(\d+))?#i', $url, $m) !== 1) {
			return null;
		}
		if ($m[1] !== $ip) {
			return null;
		}
		$port = isset($m[2]) && $m[2] !== '' ? (int)$m[2] : (str_starts_with(strtolower($url), 'https') ? 443 : 80);
		return $port > 0 && $port < 65536 ? $port : null;
	}

	/**
	 * The ports a scan actually tries.
	 *
	 * The whole range is built here rather than stored: sixty-five thousand
	 * numbers do not belong in the scan's saved options.
	 *
	 * @return list<int>
	 */
	private function portsFor(array $options): array {
		$explicit = $options['portList'] ?? [];
		if (is_array($explicit) && $explicit !== []) {
			return array_values($explicit);
		}
		return match ($options['portScan'] ?? 'common') {
			'all' => range(1, 65535),
			// Everything IANA calls well known (0 to 1023; port 0 is never
			// listened on) — where a service that expects to be found still puts
			// itself. 1024 was counted here once; it is the first registered port.
			'wellKnown' => range(1, 1023),
			// And everything above it, which is where a maker hides a web
			// interface it would rather not advertise — 22401 on a router here.
			'high' => range(1024, 65535),
			'detailed' => DiscoveryService::DETAILED_PORTS,
			default => DiscoveryService::FINGERPRINT_PORTS,
		};
	}

	private function stepRdns(ScanEntity $scan, array &$queue, array $options): void {
		$ips = $queue['ips'] ?? [];
		$idx = (int)($queue['idx'] ?? 0);
		$batch = $options['rdns'] ? array_slice($ips, $idx, 16) : [];
		if ($batch === []) {
			// Devices that stayed silent earlier get one last, slower ask now
			// that the sweep is over and the network is quiet again — print
			// servers in particular tend to answer only once the flood stops.
			$silent = array_diff($queue['asked'] ?? [], $queue['named'] ?? [], $queue['retried'] ?? []);
			if ($options['names'] && empty($queue['retryDone']) && $silent !== []) {
				$queue['retryDone'] = true;
				$queue['retrying'] = true;
				$queue['idx'] = 0;
				$scan->setPhase('names');
				return;
			}
			$scan->setPhase('done');
			return;
		}
		foreach ($this->discovery->reverseDns($batch) as $ip => $name) {
			if (in_array(strtolower($name), ['_gateway', 'localhost', 'localhost.localdomain'], true)) {
				continue;
			}
			$this->upsert($ip, null, ['rdns' => $name, 'source' => 'rdns']);
		}
		$queue['idx'] = $idx + count($batch);
		$this->progress($scan, 'rdns', min((int)$queue['idx'], count($ips)), count($ips));
	}

	/** Record progress in a form the browser can translate. */
	private function progress(ScanEntity $scan, string $key, int $done, int $total): void {
		$scan->setMessage((string)json_encode(['key' => $key, 'done' => $done, 'total' => $total]));
	}

	// ---------------------------------------------------------------- persistence

	/**
	 * This server, in its own list.
	 *
	 * A machine never asks the network for its own MAC address, so it is never
	 * in its own ARP table, and NetBase — which discovers by reading that table
	 * — could see every device on the network except the one it was running on.
	 * The kernel knows its own interfaces, so they are simply written down.
	 */
	private function absorbSelf(array &$queue, array $options): void {
		$known = array_flip($queue['ips'] ?? []);
		$interfaces = $this->discovery->interfaces();
		// Every address this server holds now, on every interface: a row of
		// this server on any other address is one it has left (see upsert).
		$own = [];
		foreach ($interfaces as $interface) {
			foreach ($interface['addresses'] ?? [] as $address) {
				if (($address['family'] ?? '') === 'inet' && ($address['ip'] ?? '') !== '') {
					$own[] = (string)$address['ip'];
				}
			}
		}
		foreach ($interfaces as $interface) {
			if ($interface['loopback'] || !$interface['up']) {
				continue;
			}
			if (($options['interface'] ?? '') !== '' && $interface['name'] !== $options['interface']) {
				continue;
			}
			foreach ($interface['addresses'] as $address) {
				if (($address['family'] ?? '') !== 'inet' || ($address['ip'] ?? '') === '') {
					continue;
				}
				$ip = (string)$address['ip'];
				// One NIC has one MAC but may hold several addresses (here eth0
				// carries 10.0.0.1 and 192.168.1.250). Keying each of them by the
				// shared MAC made them fight over a single row, so only the last
				// address kept "this server" and the others lost the badge. Each
				// of the server's own addresses is its own "this server" row,
				// keyed by IP; the MAC, when known, is still recorded for display.
				$this->upsert($ip, null, [
					'interface' => $interface['name'],
					'hostname' => gethostname() ?: null,
					'nameFrom' => 'self',
					'dtype' => 'server',
					'source' => 'self',
					'selfMac' => ($interface['mac'] ?? '') !== '' ? $interface['mac'] : null,
					'ownIps' => $own,
				]);
				if (!isset($known[$ip])) {
					$queue['ips'][] = $ip;
					$known[$ip] = true;
				}
			}
		}
	}

	/**
	 * Confirm which on-file addresses are actually here now, with a TCP touch,
	 * and mark those online. The neighbour table cannot answer this — a stale
	 * entry keeps a dead device's MAC — and priming does not refresh it, so the
	 * reliable, root-free test is whether the host answers a connection at all
	 * (open or refused). Off-link addresses are left to what they announce.
	 */
	private function confirmLiveness(array &$queue, array $options): void {
		$ips = $queue['ips'] ?? [];
		foreach ($this->devices->findAll() as $d) {
			$ip = (string)$d->getIp();
			if ($ip !== '') {
				$ips[] = $ip;
			}
		}
		$ips = array_values(array_unique($ips));
		$near = $this->discovery->onLinkOnly($ips);
		if ($near !== []) {
			$t = microtime(true);
			$up = $this->discovery->alive($near);
			$this->devices->markOnline($up);
			// The touch made the kernel ask each of them for its MAC, so the
			// table now says who is at each address. Read it before anything is
			// written by address: a container that came back with a new MAC, or
			// on another container's address, is sorted out here, and the ports
			// found next go to the right row. Without this read, a port scan with
			// an empty table wrote one container's ports onto another's row
			// (GitHub #3).
			if ($up !== []) {
				$this->absorbNeighbours($queue, $options);
			}
			$this->planRecheck($queue, array_values(array_diff($near, $up)));
			// A device that answered is here now, so the phases that follow (the
			// ports, the names) cover it too, as long as it lies in the range.
			// Only those in the ARP table used to: after a restart a container
			// that had not spoken to this server yet answered this check but was
			// skipped by "Port scan", so its ports stayed empty (GitHub #3).
			$known = array_flip($queue['ips'] ?? []);
			foreach ($up as $ip) {
				$ip = (string)$ip;
				if (!isset($known[$ip]) && self::inPlan($queue['plan'] ?? [], $ip)) {
					$queue['ips'][] = $ip;
					$known[$ip] = true;
				}
			}
			$this->note(sprintf('on-link check of the addresses on file: %d asked, %d answered (%d ms); no answer: %s',
				count($near), count($up), (int)round((microtime(true) - $t) * 1000), self::someIps(array_diff($near, $up))));
		}
		// Beyond the server's subnets the neighbour table knows nothing, so a
		// device found there earlier is here now only if it still accepts a
		// connection. Those that do join this scan, so a port scan or a name
		// lookup that follows covers them as well.
		$beyond = $this->discovery->offLinkOnly($ips);
		if ($beyond !== []) {
			$reached = $this->discovery->reachKnown($beyond);
			$this->noteReach('beyond-link check of the addresses on file', $beyond, $reached);
			$this->absorbReached($queue, $reached);
		}
	}

	/**
	 * Note the addresses to touch once more at the end of the scan: silent now,
	 * but still in the ARP table with the MAC of a device whose MAC may change.
	 *
	 * The kernel keeps a neighbour entry it no longer needs (STALE) for as
	 * long as the table is small, and sends to that MAC first. So the first
	 * scan after a container restarted reached the old MAC, heard nothing, and
	 * the container looked gone. By the end of the scan the kernel has given up
	 * on the old MAC, and one more touch finds the container on its new one.
	 * NetBase runs without root and cannot clear the entry itself. A device
	 * with a MAC burned into its card is not touched again: if it is silent, it
	 * is off, and waiting for it would only slow every scan down.
	 *
	 * @param list<string> $silent
	 */
	private function planRecheck(array &$queue, array $silent): void {
		if ($silent === []) {
			return;
		}
		$table = $this->discovery->neighbours();
		$ips = [];
		foreach ($silent as $ip) {
			$ip = (string)$ip;
			$entry = $table[$ip] ?? null;
			if ($entry === null || ($entry['mac'] ?? '') === '' || !self::inPlan($queue['plan'] ?? [], $ip)) {
				continue;
			}
			if (in_array(strtoupper((string)($entry['state'] ?? '')), ['FAILED', 'INCOMPLETE'], true)) {
				continue;
			}
			$row = $this->devices->findByIp($ip);
			if ($row !== null && $this->macMayChange($row)) {
				$ips[] = $ip;
			}
		}
		if ($ips === []) {
			return;
		}
		$queue['recheck'] = array_values(array_unique(array_merge($queue['recheck'] ?? [], $ips)));
		$queue['recheckAt'] = microtime(true) + self::RECHECK_AFTER;
		$this->note('silent, on a MAC that may have changed, to be touched again at the end: ' . self::someIps($ips));
	}

	/**
	 * The last step when planRecheck() noted anything: touch those addresses
	 * once more, read the ARP table (which settles who answers there now, see
	 * upsert()), and check the ports of those that answered.
	 */
	private function stepRecheck(ScanEntity $scan, array &$queue, array $options, float $deadline): void {
		$left = (float)($queue['recheckAt'] ?? 0) - microtime(true);
		if ($left > 0) {
			usleep((int)(min($left, max(0.0, $deadline - microtime(true))) * 1000000));
			if ((float)($queue['recheckAt'] ?? 0) > microtime(true)) {
				return;
			}
		}
		$ips = $queue['recheck'] ?? [];
		$t = microtime(true);
		$up = $ips !== [] ? $this->discovery->alive($ips) : [];
		$this->note(sprintf('second touch of %d silent addresses: %d answered (%d ms): %s', count($ips), count($up),
			(int)round((microtime(true) - $t) * 1000), self::someIps($up)));
		if ($up !== []) {
			$this->devices->markOnline($up);
			$this->absorbNeighbours($queue, $options);
			$ports = $options['ports'] ? $this->portsFor($options) : [];
			// The short lists only: the whole range would take minutes per device.
			if ($ports !== [] && count($ports) <= count(DiscoveryService::DETAILED_PORTS)) {
				$open = $this->discovery->tcpSweep(array_values($up), $ports, (float)$options['portWait']);
				foreach ($up as $ip) {
					$this->upsert((string)$ip, null, ['ports' => $open[$ip] ?? [], 'portsTested' => array_flip($ports)]);
				}
			}
		}
		// Those that kept silent: by now the kernel has asked them for their MAC
		// and heard nothing (FAILED, or the entry is gone), so they are not here,
		// though an entry the kernel still trusted set them online at the start
		// of the scan. A device that only keeps its ports shut still answers the
		// kernel, keeps its entry, and stays online.
		$silent = array_values(array_diff($ips, $up));
		if ($silent !== []) {
			$table = $this->discovery->neighbours();
			$gone = [];
			foreach ($silent as $ip) {
				$entry = $table[$ip] ?? null;
				if ($entry === null || ($entry['mac'] ?? '') === ''
					|| in_array(strtoupper((string)($entry['state'] ?? '')), ['FAILED', 'INCOMPLETE'], true)) {
					$row = $this->devices->findByIp($ip);
					if ($row !== null) {
						$gone[] = (int)$row->getId();
					}
				}
			}
			if ($gone !== []) {
				$this->devices->markOffline($gone);
				$this->note('no answer to the second touch nor to the kernel, set offline: ' . count($gone));
			}
		}
		$queue['recheckDone'] = true;
		$scan->setPhase('done');
	}

	/** Whether this device's MAC may change: a random one, or a device a person marked as a container. */
	private function macMayChange(DeviceEntity $d): bool {
		$type = strtolower(trim((string)$d->getDtype()));
		if (self::typeChosen($d) && in_array($type, ['container', 'コンテナ'], true)) {
			return true;
		}
		$mac = (string)$d->getMac();
		return $mac !== '' && $this->oui->describe($mac)['local'];
	}

	/** One line of the diagnosis for a reachBeyond() call. */
	private function noteReach(string $what, array $asked, array $reached, bool $listSilent = true): void {
		if ($this->trace === null) {
			return;
		}
		$last = $this->discovery->lastReach;
		$why = '';
		if (!empty($last['guard'])) {
			$why = ' — EVERY address answered, so something in between answers for all of them and none was taken';
		} elseif (!empty($last['middle'])) {
			$why = ' — unused addresses in ' . implode(', ', array_map(static fn ($p) => $p . '.0/24', $last['middle']))
				. ' answered too, so something in between answers for them and none there was taken';
		} elseif (!empty($last['canaries'])) {
			$why = ' — checked against ' . $last['canaries'] . ' unused addresses, none of them answered';
		}
		$this->note(sprintf('%s: %d asked, %d accepted a connection (%d ms)%s; %s',
			$what, count($asked), count($reached), (int)($last['ms'] ?? 0),
			$why,
			$listSilent
				? 'no answer: ' . self::someIps(array_diff($asked, array_keys($reached)))
				: 'accepted: ' . self::someIps(array_keys($reached))));
	}

	/**
	 * Record the devices beyond this server's subnets that accepted a
	 * connection. There is no MAC to be had across a router, so the row is
	 * keyed by its address until a later phase (NetBIOS) learns one.
	 *
	 * @param array<string, list<int>> $reached
	 */
	private function absorbReached(array &$queue, array $reached): void {
		$known = array_flip($queue['ips'] ?? []);
		foreach ($reached as $ip => $ports) {
			$this->upsert((string)$ip, null, ['source' => 'tcp', 'present' => true, 'addPorts' => $ports]);
			if (!isset($known[$ip])) {
				$queue['ips'][] = (string)$ip;
				$known[$ip] = true;
			}
		}
	}

	/** Read the ARP table and record everything new in it. */
	private function absorbNeighbours(array &$queue, array $options, bool $noteIt = true): void {
		$known = array_flip($queue['ips'] ?? []);
		$table = $this->discovery->neighbours();
		if ($this->trace !== null && $noteIt) {
			$states = [];
			foreach ($table as $entry) {
				$state = (string)($entry['state'] ?? '');
				if ($state === '') {
					$state = ($entry['reachable'] ?? true) ? 'complete' : 'stale';
				}
				$states[$state] = ($states[$state] ?? 0) + 1;
			}
			$inPlan = array_filter(array_map('strval', array_keys($table)), static fn (string $ip) => self::inPlan($queue['plan'] ?? [], $ip));
			$parts = [];
			foreach ($states as $s => $n) {
				$parts[] = $n . ' ' . strtolower($s);
			}
			$this->note('ARP table read: ' . count($table) . ' entries (' . ($parts !== [] ? implode(', ', $parts) : 'none')
				. '), ' . count($inPlan) . ' of them in the range: ' . self::someIps($inPlan));
		}
		$this->macsNow = [];
		foreach ($table as $entry) {
			if (($entry['mac'] ?? '') !== '') {
				$this->macsNow[strtolower((string)$entry['mac'])] = true;
			}
		}
		$names = $this->namesOfNewMacs($table, $options);
		foreach ($table as $ip => $entry) {
			if (($options['interface'] ?? '') !== '' && $entry['interface'] !== $options['interface']) {
				continue;
			}
			$update = [
				'interface' => $entry['interface'],
				'source' => 'arp',
				// A stale ARP entry (a device powered off but not yet evicted)
				// keeps its old MAC, so it must not be counted as online; only a
				// neighbour the kernel has confirmed lately does. Older readers
				// without state say reachable=true, preserving prior behaviour.
				'present' => $entry['reachable'] ?? true,
			];
			if (isset($names[(string)$ip])) {
				$update['rdns'] = $names[(string)$ip];
				$update['source'] = 'arp,rdns';
			}
			$this->upsert($ip, $entry['mac'], $update);
			if (!isset($known[$ip])) {
				$queue['ips'][] = $ip;
				$known[$ip] = true;
			}
		}
	}

	/**
	 * The names of the addresses that now answer with a MAC never seen before,
	 * where a row with another MAC holds the address.
	 *
	 * That is what a container looks like after a restart: Docker 28 and Podman
	 * give it a new random MAC every time, and the address may be another
	 * container's from before. Its name is what stays, and the DNS of the
	 * container network gives it for the address in a few milliseconds. Asked
	 * here, before the row is written, so upsert() can tell at once whether it
	 * is the same device (same name) or another one (its own name, so what a
	 * person wrote goes to the right row). Only "Scan the network" used to ask
	 * for names, so after "Port scan" a restarted container showed as a new,
	 * unnamed device (GitHub #3).
	 *
	 * @param array<string, array> $table the ARP table
	 * @return array<string, string> address => name
	 */
	private function namesOfNewMacs(array $table, array $options): array {
		$ask = [];
		// A row set aside waits for its name. A device that comes back on an
		// address nobody held is asked too, or it stays unnamed until "Scan
		// the network" and what a person wrote waits with it.
		$waiting = $this->devices->findParked() !== [];
		foreach ($table as $ip => $entry) {
			$mac = strtolower((string)($entry['mac'] ?? ''));
			if ($mac === '' || (($options['interface'] ?? '') !== '' && $entry['interface'] !== $options['interface'])) {
				continue;
			}
			if ($this->devices->findByKey($mac) !== null) {
				continue;
			}
			$was = $this->devices->findByIp((string)$ip);
			if ($was !== null && ($was->getMac() ?? '') !== '' && strtolower((string)$was->getMac()) !== $mac) {
				$ask[] = (string)$ip;
			} elseif ($was === null && ($waiting || $this->oui->describe($mac)['local'])) {
				// And a random MAC on an address nobody held: a container that
				// started again on a free address, whose row is still on the
				// address it left (see rowMovedHere).
				$ask[] = (string)$ip;
			}
		}
		if ($ask === []) {
			return [];
		}
		$t = microtime(true);
		$names = [];
		foreach ($this->discovery->reverseDns(array_slice($ask, 0, self::NEW_MAC_NAMES)) as $ip => $name) {
			if (!in_array(strtolower((string)$name), ['_gateway', 'localhost', 'localhost.localdomain'], true)) {
				$names[(string)$ip] = (string)$name;
			}
		}
		$this->note(sprintf('new MAC on an address on file, or a random one on a new address%s: %d, names asked (%d ms): %s', $waiting ? ' (a set-aside row waits for its name)' : '', count($ask),
			(int)round((microtime(true) - $t) * 1000),
			$names === [] ? 'none answered' : implode(', ', array_map(fn ($ip, $n) => $ip . ' ' . $this->who((string)$n), array_keys($names), $names))));
		return $names;
	}

	/**
	 * Whether the device now on an address, with a MAC unlike the row's, is the
	 * device of that row: it gives the same name as the row has.
	 *
	 * Only for a device whose MAC says it may change — a random MAC (a
	 * container, a phone's private address) — or one a person marked as a
	 * container. A MAC burned into a network card does not change, so another
	 * one on the address is another machine, even with the same name (two
	 * "raspberrypi"). A name made from the address (192-168-1-5.example) stays
	 * with the address whoever holds it, so it proves nothing.
	 */
	private function sameDeviceByName(DeviceEntity $was, string $mac, string $ip, array $update): bool {
		$type = strtolower(trim((string)$was->getDtype()));
		$markedContainer = self::typeChosen($was) && in_array($type, ['container', 'コンテナ'], true);
		if (!$markedContainer && !$this->oui->describe($mac)['local']) {
			return false;
		}
		$now = '';
		foreach (['rdns', 'hostname', 'mdns'] as $field) {
			$now = self::nameKey((string)($update[$field] ?? ''), $ip);
			if ($now !== '') {
				break;
			}
		}
		if ($now === '') {
			return false;
		}
		$extra = $was->getExtra() ? (json_decode((string)$was->getExtra(), true) ?: []) : [];
		foreach ([(string)$was->getHostname(), (string)($extra['rdns'] ?? ''), (string)($extra['mdns'] ?? '')] as $name) {
			if (self::nameKey($name, $ip) === $now) {
				return true;
			}
		}
		return false;
	}

	/**
	 * The row of the device now at $ip with a new MAC, left on the address it
	 * held before. Only when the name tells it (sameDeviceByName: a random MAC
	 * or a device marked as a container, and the same name), when its old MAC
	 * is in the ARP table no more — a MAC still there is that device, still
	 * there — and when one row only fits. Not this server's own row.
	 */
	private function rowMovedHere(string $mac, string $ip, array $update): ?DeviceEntity {
		if ($this->macsNow === null || ($update['rdns'] ?? $update['hostname'] ?? $update['mdns'] ?? '') === '') {
			return null;
		}
		$found = [];
		foreach ($this->devices->findAll(100000) as $d) {
			$at = (string)$d->getIp();
			$old = strtolower((string)$d->getMac());
			if ($at === '' || $at === $ip || $old === '' || $old === $mac || isset($this->macsNow[$old]) || self::isSelfRow($d)) {
				continue;
			}
			if ($this->sameDeviceByName($d, $mac, $ip, $update)) {
				$found[] = $d;
			}
		}
		return count($found) === 1 ? $found[0] : null;
	}

	/**
	 * A device that started again on another address while the ARP table still
	 * showed its old MAC on the old one got a row of its own: the old row could
	 * not be taken while its MAC still looked present (rowMovedHere). Once that
	 * MAC is gone, what a person wrote on the old row comes to this one, with
	 * the ports and the first sighting, and the old row goes.
	 */
	private function adoptLeftBehind(DeviceEntity $d): void {
		$mac = strtolower((string)$d->getMac());
		$name = (string)$d->getHostname();
		if ($this->macsNow === null || $mac === '' || !isset($this->macsNow[$mac]) || $name === '' || self::isSelfRow($d)) {
			return;
		}
		$old = $this->rowMovedHere($mac, (string)$d->getIp(), ['rdns' => $name]);
		if ($old === null || (int)$old->getId() === (int)$d->getId()) {
			return;
		}
		$this->carrySameDevice($old, $d);
		$d->setDtype($this->classify($d));
		$this->devices->update($d);
		$this->devices->delete($old);
		$this->note((string)$d->getIp() . ': the row ' . $this->who((string)$name) . ' left on ' . (string)$old->getIp() . ' (MAC ' . (string)$old->getMac()
			. ', gone now) was folded into this one' . (self::typeChosen($d) ? ' (picked type ' . $d->getDtype() . ')' : ''));
	}

	/**
	 * A name as compared to tell a device by: its first label, in lower case
	 * ("mariadb00.lg.net" and "MARIADB00" are one name). Empty for no name and
	 * for a name made from the address itself, which says nothing about which
	 * device holds the address.
	 */
	public static function nameKey(string $name, string $ip): string {
		$name = strtolower(rtrim(trim($name), '.'));
		if ($name === '' || in_array($name, ['_gateway', 'localhost', 'localhost.localdomain'], true)) {
			return '';
		}
		$octets = explode('.', $ip);
		if (count($octets) === 4) {
			$numbers = preg_split('/\D+/', $name, -1, PREG_SPLIT_NO_EMPTY) ?: [];
			$numbers = array_map(static fn ($n) => (string)(int)$n, $numbers);
			if (in_array($octets[3], $numbers, true) && in_array($octets[2], $numbers, true)) {
				return '';
			}
			if (str_contains($name, vsprintf('%02x%02x%02x%02x', array_map('intval', $octets)))) {
				return '';
			}
		}
		$first = explode('.', $name)[0];
		return $first === $ip ? '' : $first;
	}

	/**
	 * Create or refresh one device row. Only fields we actually learned are
	 * touched, so a later phase never erases what an earlier one found.
	 */
	public function upsert(string $ip, ?string $mac, array $update): DeviceEntity {
		$mac = $mac !== null && $mac !== '' ? strtolower($mac) : null;
		if ($mac === null && isset($update['mac'])) {
			$mac = $update['mac'] !== null ? strtolower((string)$update['mac']) : null;
		}
		$key = $mac !== null ? $mac : 'ip:' . $ip;

		$device = $this->devices->findByKey($key);
		if ($device === null) {
			// An address is held by one device at a time. If it is already on a
			// row, take that row over rather than start a second one — even when
			// the MAC differs, which is exactly what a privacy (randomised) MAC
			// looks like each time it rotates. Otherwise every rotation, and
			// every phase that learns a MAC after one that did not, left another
			// row and the same IP appeared twice in the list.
			$byIp = $this->devices->findByIp($ip);
			// This server, on an address it has not held before. In a container
			// the address may be one another container held until a restart
			// (GitHub #3: Nextcloud moved from .9 to .8, where lg7s had been).
			// Without a MAC to compare, the rule below took that container's
			// row for this server's, and with it the type a person had picked,
			// the notes and the name: the container then came back as a new,
			// unnamed device. This server's own row moves with it instead, and
			// the other device's row is left to mergeDuplicateIps, which sends
			// what a person wrote on it to the device of that name.
			if (($update['source'] ?? '') === 'self') {
				if ($byIp !== null && !self::isSelfRow($byIp) && ($byIp->getMac() ?? '') !== ''
					&& strtolower((string)$byIp->getMac()) !== strtolower((string)($update['selfMac'] ?? ''))) {
					$byIp = null;
				}
				if ($byIp === null && ($left = $this->selfRowLeft($update)) !== null) {
					$this->note($ip . ': this server, before on ' . (string)$left->getIp() . ', keeps its row');
					$left->setDkey($key);
					$byIp = $left;
				}
			}
			// Attach to the row that holds this address only when it is the same
			// device — same MAC, or a MAC-less placeholder waiting for one. When
			// the address is now on a different MAC (a new machine took the
			// lease), start a fresh row rather than re-labelling the old device
			// as the new one; the stale row is removed by mergeDuplicateIps.
			if ($byIp !== null && ($mac === null || $byIp->getMac() === null || $byIp->getMac() === $mac)) {
				if ($mac !== null) {
					$byIp->setDkey($key);
					$byIp->setMac($mac);
				}
				$device = $byIp;
			} elseif ($byIp !== null && $mac !== null && $this->sameDeviceByName($byIp, $mac, $ip, $update)) {
				// Another MAC, but the same name: the same device, back with a new
				// MAC (a restarted container). It keeps its row — the name, the
				// type, the notes and the ports — and only the MAC is new.
				$this->note($ip . ': new MAC ' . $mac . ' (was ' . (string)$byIp->getMac() . '), same name ' . $this->who((string)($update['rdns'] ?? $update['hostname'] ?? $update['mdns'] ?? '') ?: (string)$byIp->getHostname()) . ': the same device, its row is kept');
				$byIp->setDkey($key);
				$byIp->setMac($mac);
				$device = $byIp;
			}
			if ($device === null && $mac !== null && ($moved = $this->rowMovedHere($mac, $ip, $update)) !== null) {
				// The same device, started again on another address: a free one,
				// or one another device has left. Its row is still on the old
				// address, under a MAC no longer in the ARP table. It keeps that
				// row — the name, the type, the notes and the ports — instead
				// of a new, unnamed one beside it.
				$this->note($ip . ': new MAC ' . $mac . ', same name ' . $this->who((string)$moved->getHostname()) . ' as the row on '
					. (string)$moved->getIp() . ', whose MAC ' . (string)$moved->getMac() . ' is gone: the same device, moved here, its row is kept');
				$moved->setDkey($key);
				$moved->setMac($mac);
				$device = $moved;
			}
		}
		$isNew = $device === null;
		if ($isNew) {
			$device = new DeviceEntity();
			$device->setDkey($key);
			$device->setFirstSeen(time());
		}
		$before = $this->trace !== null && !$isNew
			? [(string)$device->getDtype(), (bool)$device->getOnline(), (string)$device->getPorts(), self::typeChosen($device)]
			: null;
		// Only a positive signal turns a device online and updates "last seen";
		// the scan set everything offline at the start, so a "not present"
		// reading (a stale ARP entry) leaves both as they are rather than
		// claiming a powered-off device was seen just now.
		if ($update['present'] ?? true) {
			$device->setOnline(true);
			$device->setLastSeen(time());
		}
		$device->setMac($mac ?? $device->getMac());
		// The server's own MAC, recorded for display only: it is not the row's
		// key (a NIC's several addresses each get their own row), so it fills in
		// a blank without ever pulling two addresses onto one row.
		if (!empty($update['selfMac']) && ($device->getMac() === null || $device->getMac() === ''
			|| (($update['source'] ?? '') === 'self' && self::isSelfRow($device)))) {
			$device->setMac(strtolower((string)$update['selfMac']));
		}
		$device->setIp($ip);

		if (!empty($update['hostname'])) {
			$device->setHostname($this->cleanName((string)$update['hostname']));
		}
		if (!empty($update['workgroup'])) {
			$device->setWorkgroup($this->cleanName((string)$update['workgroup']));
		}
		if (!empty($update['interface'])) {
			$device->setInterface((string)$update['interface']);
		}
		if (isset($update['ports']) && is_array($update['ports'])) {
			$ports = isset($update['portsTested']) && is_array($update['portsTested'])
				? self::mergePorts($device->getPorts(), $update['ports'], $update['portsTested'])
				: $update['ports'];
			$device->setPorts($ports === [] ? null : implode(',', $ports));
		}
		// A port a device announced is one to add to what is already known,
		// never the whole list. A scan speaks for every port it tried and may
		// take one away; an announcement speaks for one port only. Written as
		// the whole truth it wiped the rest: a camera here announces its own
		// page on port 49152 every forty-five seconds, so within a minute of
		// any scan the eight ports it had found were down to that one, and the
		// web-page search that followed had nothing left to try but 49152 and
		// never saw port 80.
		if (isset($update['addPorts']) && is_array($update['addPorts'])) {
			$known = array_values(array_filter(array_map(
				'intval',
				explode(',', (string)$device->getPorts()),
			)));
			foreach ($update['addPorts'] as $told) {
				$told = (int)$told;
				if ($told > 0 && $told < 65536 && !in_array($told, $known, true)) {
					$known[] = $told;
				}
			}
			sort($known);
			$device->setPorts($known === [] ? null : mb_substr(implode(',', $known), 0, 512));
		}
		if (!empty($update['source'])) {
			$sources = array_filter(explode(',', (string)$device->getSources()));
			foreach (explode(',', (string)$update['source']) as $source) {
				if ($source !== '' && !in_array($source, $sources, true)) {
					$sources[] = $source;
				}
			}
			$device->setSources(implode(',', $sources));
		}

		$extra = $device->getExtra() ? (json_decode((string)$device->getExtra(), true) ?: []) : [];
		foreach (['mdns', 'wsd', 'ssdp', 'llmnr', 'rdns', 'model'] as $field) {
			if (!empty($update[$field])) {
				$extra[$field] = (string)$update[$field];
			}
		}
		// Which lookup produced the name that is shown, so a device can say how
		// it was identified. Recorded only when this update actually set a name.
		if (!empty($update['hostname']) && !empty($update['nameFrom'])) {
			$extra['nameFrom'] = (string)$update['nameFrom'];
		}

		// Look up the vendor from the row's actual MAC, not just the one passed
		// in: the server's own row learns its MAC through 'selfMac' with a null
		// $mac, and without this its vendor stayed blank ("Not registered").
		$effectiveMac = $device->getMac();
		if ($effectiveMac !== null && $effectiveMac !== '') {
			$described = $this->oui->describe($effectiveMac);
			$vendor = $described['vendor'];
			if ($vendor === '' && $described['local']) {
				$vendor = '__randomized__';
			}
			$device->setVendor($vendor !== '' ? $vendor : null);
		}

		$device->setDtype($this->classify($device));

		// Reverse DNS is the last resort for a name, so note it as the source.
		if (empty($device->getHostname()) && !empty($extra['rdns'])) {
			$device->setHostname($this->cleanName((string)$extra['rdns']));
			$extra['nameFrom'] = 'rdns';
		}

		if ($extra !== []) {
			$device->setExtra(json_encode($extra, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
		}

		if ($this->trace !== null) {
			$via = (string)($update['source'] ?? (isset($update['ports']) ? 'port scan' : (isset($update['hostname']) ? 'name' : 'update')));
			if ($before === null) {
				$this->note(sprintf('%s new row (%s): %s, type %s, ports %s', $ip, $via,
					$device->getOnline() ? 'online' : 'offline', (string)$device->getDtype(), (string)$device->getPorts() ?: '-'));
			} else {
				$changes = [];
				if ($before[1] !== (bool)$device->getOnline()) {
					$changes[] = ($before[1] ? 'online' : 'offline') . ' -> ' . ($device->getOnline() ? 'online' : 'offline');
				}
				if ($before[0] !== (string)$device->getDtype()) {
					$changes[] = 'type ' . $before[0] . ($before[3] ? ' (picked)' : '') . ' -> ' . (string)$device->getDtype();
				}
				if ($before[2] !== (string)$device->getPorts()) {
					$changes[] = 'ports ' . ($before[2] ?: '-') . ' -> ' . ((string)$device->getPorts() ?: '-');
				}
				if ($changes !== []) {
					$this->note($ip . ' (' . $via . '): ' . implode('; ', $changes));
				}
			}
		}
		$saved = $isNew ? $this->devices->insert($device) : $this->devices->update($device);
		$this->mergeDuplicateIps($saved);
		$this->adoptParked($saved);
		$this->adoptLeftBehind($saved);
		return $saved;
	}

	/**
	 * One row per address. A device whose MAC changes (a privacy address that
	 * rotates, or a lease handed to another machine) could leave an older row
	 * still holding the same IP; this folds any such row into the one that
	 * holds the address now, carrying across a user's own label and notes and
	 * the union of the ports and sources, then deletes it — so the list never
	 * shows the same IP twice.
	 */
	private function mergeDuplicateIps(DeviceEntity $keep): void {
		$ip = (string)$keep->getIp();
		if ($ip === '') {
			return;
		}
		$keepMac = ($keep->getMac() ?? '') !== '' ? $keep->getMac() : null;
		$changed = false;
		foreach ($this->devices->findAllByIp($ip) as $other) {
			if ($other->getId() === $keep->getId()) {
				continue;
			}
			$otherMac = ($other->getMac() ?? '') !== '' ? $other->getMac() : null;
			// Same device, or a MAC-less placeholder for it: carry across what
			// one copy knows and the other lacks. But two different MACs on one
			// address mean the address was handed to another machine (an old PC
			// giving up its lease to an Alexa): the departed device's name, type
			// and ports must NOT follow the address to the new occupant, so its
			// row is simply dropped.
			$sameDevice = $keepMac === null || $otherMac === null || $keepMac === $otherMac;
			// This server's row may have no MAC (one it cannot read); a row with
			// a MAC of its own on the same address is still another device.
			if (self::isSelfRow($keep) !== self::isSelfRow($other) && ($keepMac ?? $otherMac) !== null && $keepMac !== $otherMac) {
				$sameDevice = false;
			}
			if ($sameDevice) {
				if (!$keep->getLabel() && $other->getLabel()) { $keep->setLabel($other->getLabel()); $changed = true; }
				if (!$keep->getTags() && $other->getTags()) { $keep->setTags($other->getTags()); $changed = true; }
				if (!$keep->getNotes() && $other->getNotes()) { $keep->setNotes($other->getNotes()); $changed = true; }
				if (!$keep->getLocation() && $other->getLocation()) { $keep->setLocation($other->getLocation()); $changed = true; }
				if (!$keep->getRoom() && $other->getRoom()) { $keep->setRoom($other->getRoom()); $changed = true; }
				if (!$keep->getMount() && $other->getMount()) { $keep->setMount($other->getMount()); $changed = true; }
				if (!$keep->getHostname() && $other->getHostname()) { $keep->setHostname($other->getHostname()); $changed = true; }
				if ($other->getKnown() && !$keep->getKnown()) { $keep->setKnown(true); $changed = true; }
				$ports = $this->mergePortList((string)$keep->getPorts(), (string)$other->getPorts());
				if ($ports !== (string)$keep->getPorts()) { $keep->setPorts($ports === '' ? null : $ports); $changed = true; }
				$sources = $this->mergeCsvSet((string)$keep->getSources(), (string)$other->getSources());
				if ($sources !== (string)$keep->getSources()) { $keep->setSources($sources === '' ? null : $sources); $changed = true; }
				if ($keep->getFirstSeen() !== null && $other->getFirstSeen() !== null && $other->getFirstSeen() < $keep->getFirstSeen()) {
					$keep->setFirstSeen($other->getFirstSeen());
					$changed = true;
				}
				// A type picked by hand on either copy is the device's. Left behind on
				// the copy that is deleted, it was lost and the next guess took over
				// (forum #72: a Synology picked as "NAS" turned back into "Host").
				if (self::typeChosen($other) && !self::typeChosen($keep)) {
					$chosen = (string)$other->getDtype();
					$keep->setDtype($chosen);
					if (in_array($chosen, self::AUTO_TYPES, true)) {
						self::markTypeChosen($keep, $chosen);
					}
					$changed = true;
				}
				$this->note($ip . ': two rows for the same device, folded into one' . (self::typeChosen($keep) ? ' (picked type ' . $keep->getDtype() . ')' : ''));
			} else {
				// Two different MACs on one address: a container that came back with a
				// new MAC, or an address handed to another machine. Only what a person
				// wrote (name, notes, tags, a type picked by hand) is worth keeping, and
				// it goes to the machine it was written about — found by its host name,
				// which a container keeps across restarts. It used to follow the address,
				// and when a restart shuffled the addresses the HAProxy note turned up on
				// a Redis node (NCC #34). Everything the old machine said about itself
				// (ports, names, vendor) goes with its row.
				// The address this server leaves its network by is a router, or
				// the host a container network belongs to, whatever MAC answers
				// for it: a Docker bridge comes back with a new MAC when the
				// network is created again, but it is the same host (GitHub #3:
				// 172.19.0.1 turned into a new, unnamed "PC" after an OS update).
				$gateway = $ip === $this->gatewayIp();
				$carried = $gateway || $this->sameName($keep, $other);
				if ($carried) {
					// The same name is the same container, and the address this
					// server leaves by is the same gateway: its ports too. They
					// showed empty after every refresh that found the bridge under
					// a new MAC, until the next port scan (GitHub #4). If another
					// router has taken the address, the port scan replaces them.
					$changed = $this->carrySameDevice($other, $keep) || $changed;
				} elseif (($other->getHostname() ?? '') !== ''
					&& ($home = $this->rowNamed((string)$other->getHostname(), [(int)$other->getId(), (int)$keep->getId()])) !== null) {
					// The machine of that name is on another address already: the
					// row goes to it, ports and all, whether or not a person wrote
					// on it (GitHub #4).
					if ($this->carrySameDevice($other, $home)) {
						$home->setDtype($this->classify($home));
						$this->devices->update($home);
					}
					$this->note($ip . ': an older row with another MAC was folded into the row of its name on ' . (string)$home->getIp()
						. (self::typeChosen($other) ? ' (picked type ' . $other->getDtype() . ')' : ''));
					$this->devices->delete($other);
					continue;
				} elseif ($this->hasOwn($other) && ($other->getHostname() ?? '') !== '') {
					// Not seen yet under its new address: kept aside, without an
					// address, until a device with that name turns up (adoptParked).
					$other->setIp(null);
					$other->setOnline(false);
					$this->devices->update($other);
					$this->note($ip . ': an older row with another MAC was set aside until its name turns up again');
					continue;
				}
				if (!$this->hasOwn($other) && ($name = strtolower(trim((string)$other->getHostname()))) !== '') {
					$this->goneByName[$name] = $other;
				}
				$this->note($ip . ': an older row with another MAC was removed' . (!$this->hasOwn($other) ? ''
					: ($carried ? ' (what a person wrote on it moved to this row)'
						: ' (what a person wrote on it was lost: it has no name to find its device by' . (self::typeChosen($other) ? '; picked type ' . $other->getDtype() : '') . ')')));
			}
			$this->devices->delete($other);
		}
		if ($changed) {
			$keep->setDtype($this->classify($keep));
			$this->devices->update($keep);
		}
	}

	/** Whether the row is this server's own (written from its interfaces, not found on the network). */
	public static function isSelfRow(DeviceEntity $d): bool {
		return in_array('self', explode(',', (string)$d->getSources()), true);
	}

	/**
	 * This server's row on an address it no longer holds: it moved (a container
	 * started again on another address, a new DHCP lease). Only a row written
	 * from the same interface, and only when the server holds that address on
	 * no interface now.
	 */
	private function selfRowLeft(array $update): ?DeviceEntity {
		$own = array_map('strval', $update['ownIps'] ?? []);
		$interface = (string)($update['interface'] ?? '');
		foreach ($this->devices->findAll(100000) as $d) {
			$at = (string)$d->getIp();
			if ($at !== '' && !in_array($at, $own, true) && self::isSelfRow($d)
				&& ($interface === '' || (string)$d->getInterface() === $interface)) {
				return $d;
			}
		}
		return null;
	}

	/** Whether a person wrote anything on the row: a name, notes, tags, a location, a room, a mounting spot or a hand-picked type. */
	private function hasOwn(DeviceEntity $d): bool {
		return ($d->getLabel() ?? '') !== '' || ($d->getNotes() ?? '') !== '' || ($d->getTags() ?? '') !== ''
			|| ($d->getLocation() ?? '') !== '' || ($d->getRoom() ?? '') !== '' || ($d->getMount() ?? '') !== ''
			|| self::typeChosen($d);
	}

	/** This server's default gateway, read once per request. */
	private function gatewayIp(): string {
		if ($this->gateway === null) {
			$this->gateway = (string)($this->discovery->defaultRoute()['gateway'] ?? '');
		}
		return $this->gateway;
	}

	private function sameName(DeviceEntity $a, DeviceEntity $b): bool {
		$x = strtolower(trim((string)$a->getHostname()));
		return $x !== '' && $x === strtolower(trim((string)$b->getHostname()));
	}

	/** Copy what a person wrote from one row to another that lacks it. @return bool whether $to changed */
	private function carryOwn(DeviceEntity $from, DeviceEntity $to): bool {
		$changed = false;
		if (!$to->getLabel() && $from->getLabel()) { $to->setLabel($from->getLabel()); $changed = true; }
		if (!$to->getTags() && $from->getTags()) { $to->setTags($from->getTags()); $changed = true; }
		if (!$to->getNotes() && $from->getNotes()) { $to->setNotes($from->getNotes()); $changed = true; }
		if (!$to->getLocation() && $from->getLocation()) { $to->setLocation($from->getLocation()); $changed = true; }
		if (!$to->getRoom() && $from->getRoom()) { $to->setRoom($from->getRoom()); $changed = true; }
		if (!$to->getMount() && $from->getMount()) { $to->setMount($from->getMount()); $changed = true; }
		if (self::typeChosen($from) && !self::typeChosen($to)) {
			$chosen = (string)$from->getDtype();
			$to->setDtype($chosen);
			if (in_array($chosen, self::AUTO_TYPES, true)) {
				self::markTypeChosen($to, $chosen);
			}
			$changed = true;
		}
		return $changed;
	}

	/**
	 * Copy one row of a device into another row of the same device, told by its
	 * name: what a person wrote (carryOwn), and also the ports and the first
	 * sighting, which are the device's own. A container that comes back on
	 * another address after a reboot kept its name and picked type but lost its
	 * ports until the next port scan (GitHub #4). Only for a device known by
	 * name to be the same: an address handed to another machine keeps using
	 * carryOwn alone.
	 *
	 * @return bool whether $to changed
	 */
	private function carrySameDevice(DeviceEntity $from, DeviceEntity $to): bool {
		$changed = $this->carryOwn($from, $to);
		$ports = $this->mergePortList((string)$to->getPorts(), (string)$from->getPorts());
		if ($ports !== (string)$to->getPorts()) {
			$to->setPorts($ports === '' ? null : $ports);
			$changed = true;
		}
		if ($from->getFirstSeen() !== null && ($to->getFirstSeen() === null || $from->getFirstSeen() < $to->getFirstSeen())) {
			$to->setFirstSeen($from->getFirstSeen());
			$changed = true;
		}
		return $changed;
	}

	/** The row that carries this host name now (an address, and not one of $except). */
	private function rowNamed(string $hostname, array $except): ?DeviceEntity {
		$want = strtolower(trim($hostname));
		foreach ($this->devices->findAll() as $d) {
			if (!in_array((int)$d->getId(), $except, true) && ($d->getIp() ?? '') !== ''
				&& strtolower(trim((string)$d->getHostname())) === $want) {
				return $d;
			}
		}
		return null;
	}

	/**
	 * A device that has just told us its name takes back what a person wrote on the row
	 * that was set aside for that name (see mergeDuplicateIps).
	 */
	private function adoptParked(DeviceEntity $d): void {
		$name = strtolower(trim((string)$d->getHostname()));
		if ($name === '' || ($d->getIp() ?? '') === '') {
			return;
		}
		$changed = false;
		if (isset($this->goneByName[$name]) && (int)$this->goneByName[$name]->getId() !== (int)$d->getId()) {
			$gone = $this->goneByName[$name];
			unset($this->goneByName[$name]);
			if ($this->carrySameDevice($gone, $d)) {
				$changed = true;
				$this->note((string)$d->getIp() . ': ' . $this->who((string)$d->getHostname()) . ' took back the ports of its row removed from ' . (string)$gone->getIp());
			}
		}
		foreach ($this->devices->findParked() as $parked) {
			if ((int)$parked->getId() === (int)$d->getId() || strtolower(trim((string)$parked->getHostname())) !== $name) {
				continue;
			}
			$changed = $this->carrySameDevice($parked, $d) || $changed;
			$this->devices->delete($parked);
		}
		if ($changed) {
			$d->setDtype($this->classify($d));
			$this->devices->update($d);
		}
	}

	/**
	 * Fold every duplicated address down to one row. The survivor is the row
	 * that is online, then the one with a MAC, then the most recently seen — so
	 * the live device keeps the row and the stale copy is absorbed into it.
	 */
	public function dedupeExisting(): void {
		foreach ($this->devices->duplicateIps() as $ip) {
			$rows = $this->devices->findAllByIp($ip);
			if (count($rows) < 2) {
				continue;
			}
			usort($rows, static function (DeviceEntity $a, DeviceEntity $b): int {
				$ao = $a->getOnline() ? 1 : 0;
				$bo = $b->getOnline() ? 1 : 0;
				if ($ao !== $bo) {
					return $bo - $ao;
				}
				$am = ($a->getMac() ?? '') !== '' ? 1 : 0;
				$bm = ($b->getMac() ?? '') !== '' ? 1 : 0;
				if ($am !== $bm) {
					return $bm - $am;
				}
				return (int)$b->getLastSeen() - (int)$a->getLastSeen();
			});
			$this->mergeDuplicateIps($rows[0]);
		}
	}

	/** Union of two comma-separated port lists, as sorted numbers. */
	private function mergePortList(string $a, string $b): string {
		$ports = [];
		foreach (array_merge(explode(',', $a), explode(',', $b)) as $p) {
			$p = (int)trim($p);
			if ($p > 0 && $p < 65536 && !in_array($p, $ports, true)) {
				$ports[] = $p;
			}
		}
		sort($ports);
		return mb_substr(implode(',', $ports), 0, 512);
	}

	/** Union of two comma-separated string sets, order preserved. */
	private function mergeCsvSet(string $a, string $b): string {
		$out = [];
		foreach (array_merge(explode(',', $a), explode(',', $b)) as $s) {
			$s = trim($s);
			if ($s !== '' && !in_array($s, $out, true)) {
				$out[] = $s;
			}
		}
		return implode(',', $out);
	}

	/**
	 * Best guess at what a device is, from its open ports, vendor and names.
	 * Ports beat vendor: a Buffalo NAS and a Buffalo router share a prefix.
	 */
	/** Whether a router's maker/name points to a home Wi-Fi router rather than a wired one. */
	private function wifiMaker(string $vendor, string $name): bool {
		return (bool)preg_match('/asustek|buffalo|nec platforms|aterm|tp-link|d-link|netgear|elecom|xiaomi|tenda|linksys|google.*(wifi|nest)|eero|amplifi/', $vendor)
			|| (bool)preg_match('/\\b(wifi|wi-fi|wlan|wireless|aterm|wg\\d|wsr|wrc|ax\\d{3,}|archer|deco|orbi)\\b/', $name);
	}

	/**
	 * Whether a person chose this device's type: their own words, a template
	 * no scan can guess, or any type picked by hand from the list.
	 */
	public static function typeChosen(DeviceEntity $device): bool {
		$type = (string)$device->getDtype();
		if ($type === '') {
			return false;
		}
		if (!in_array($type, self::AUTO_TYPES, true)) {
			return true;
		}
		$extra = $device->getExtra() ? json_decode((string)$device->getExtra(), true) : null;
		return is_array($extra) && ($extra[self::TYPE_CHOSEN] ?? null) === $type;
	}

	/** Record on the row that a person picked $type, or forget it ($type null). */
	public static function markTypeChosen(DeviceEntity $device, ?string $type): void {
		$extra = $device->getExtra() ? (json_decode((string)$device->getExtra(), true) ?: []) : [];
		if ($type === null) {
			unset($extra[self::TYPE_CHOSEN]);
		} else {
			$extra[self::TYPE_CHOSEN] = $type;
		}
		$device->setExtra($extra !== [] ? json_encode($extra, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : null);
	}

	public function classify(DeviceEntity $device): string {
		// A type a person chose is theirs to keep: no scan may replace it with
		// a guess, or "Container" would turn back into "Server" the next time
		// the device's port 22 was seen, and a router picked from the list into
		// "Host".
		$current = (string)$device->getDtype();
		if (self::typeChosen($device)) {
			return $current;
		}
		$ports =$device->getPorts() ? array_map('intval', explode(',', (string)$device->getPorts())) : [];
		$vendor = strtolower((string)$device->getVendor());
		// The name a person gave the device counts too: many devices announce no name at all,
		// and the model number typed as their name ("BSL-WS-G2116M") is the best clue there is.
		// A type once picked by hand is no clue to what the device is now.
		$extraText = (string)$device->getExtra();
		$extraData = $extraText !== '' ? json_decode($extraText, true) : null;
		if (is_array($extraData) && array_key_exists(self::TYPE_CHOSEN, $extraData)) {
			unset($extraData[self::TYPE_CHOSEN]);
			$extraText = $extraData !== [] ? (string)json_encode($extraData, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : '';
		}
		$name = strtolower((string)$device->getHostname() . ' ' . (string)$device->getLabel() . ' ' . $extraText);
		$has = static fn (int ...$p) => (bool)array_intersect($p, $ports);

		// VoIP handset: SIP.
		if ($has(5060, 5061)) {
			return 'voip';
		}
		// Names/vendors that say plainly what a device is (checked before the port
		// guesses, which cannot tell these apart).
		// SwitchBot's hubs have no MAC block of their own (they show Espressif's), so only
		// the name tells; and first, or "switchbot-hub-mini" would read as an L1 hub.
		if (preg_match('/switch[ _-]?bot/', $name)) {
			return 'smarthub';
		}
		// Before any rule that reads "switch": a Nintendo Switch is a game console.
		if (preg_match('/nintendo|playstation|sony interactive|\\bps[45]\\b|xbox/', $name . ' ' . $vendor)) {
			return 'game';
		}
		if (preg_match('/\\b(nvr|network video recorder)\\b/', $name)) {
			return 'nvr';
		}
		if (preg_match('/\\b(dvr|digital video recorder)\\b/', $name)) {
			return 'dvr';
		}
		if (preg_match('/\\b(onu|ont|hgw|回線終端)\\b|modem/', $name)) {
			return 'onu';
		}
		if (preg_match('/\\bups\\b|uninterruptible/', $name) || preg_match('/apc|american power|eaton|cyberpower|omron|salicru/', $vendor)) {
			return 'ups';
		}
		if (preg_match('/\\b(access[- ]?point|\\bap\\b|aironet|unifi ?ap|omada ?ap)\\b/', $name)
			|| preg_match('/(^|[^a-z0-9])(wapm|waps|wapg)-/', $name)) {
			return 'ap';
		}
		if (preg_match('/\\b(l3|layer ?3)\\b/', $name)) {
			return 'switch3';
		}
		// Switch model families, which say "switch" nowhere: Buffalo BSL/BS-GS/LSW, TP-Link
		// TL-SG/SF, D-Link DGS/DES, NETGEAR GS/XS/JGS, Cisco SG/CBS, Yamaha SWX. A Buffalo
		// BSL-WS-G2116M used to come out as a Wi-Fi router, on its maker's name alone.
		if (preg_match('/(^|[^a-z0-9])(bsl-|bs-g[su]|lsw\\d|tl-s[gf]\\d|dgs-\\d|des-\\d|sg\\d{3}|cbs\\d{3}|gs\\d{3}|xs\\d{3}|jgs\\d{3}|swx\\d{3})/', $name)) {
			return 'switch';
		}
		// Smart plugs, bulbs and cameras from makers that also sell routers (TP-Link Tapo,
		// Kasa) or whose radio is Espressif's: the model name is what tells them apart.
		if (preg_match('/tapo[ _-]?p1\\d\\d|(^|[^a-z0-9])(p1(00|05|10|15)m?|hs1\\d\\d|kp\\d{3})([^a-z0-9]|$)|smart[ _-]?plug|meross|shelly[ _-]?plug/', $name)) {
			return 'plug';
		}
		if (preg_match('/tapo[ _-]?l\\d{3}|smart[ _-]?(bulb|light)|\\bbulb\\b/', $name)) {
			return 'light';
		}
		if (preg_match('/eufy[ _-]?cam|tapo[ _-]?c\\d{3}|\\b(ip[ _-]?cam|camera|arlo|reolink|wyze[ _-]?cam|atom[ _-]?cam)\\b/', $name)) {
			return 'camera';
		}
		if (preg_match('/\\b(switch|catalyst|switching ?hub|swx|l2|layer ?2)\\b/', $name)) {
			return 'switch';
		}
		if (preg_match('/\\bhub\\b|リピータ|repeater/', $name)) {
			return 'hub';
		}
		if (preg_match('/\\bipad\\b|\\btablet\\b/', $name)) {
			return 'tablet';
		}
		if (preg_match('/\\b(echo|alexa|homepod|nest ?(audio|mini|hub)|sonos|google ?home)\\b/', $name) || preg_match('/sonos/', $vendor)) {
			return 'speaker';
		}
		if (preg_match('/googlecast|chromecast|_airplay|airplay|appletv|apple ?tv|firetv|fire ?tv|aftt|amzn.?wplay|\\broku\\b/', $name) || $has(8008, 8009, 8060)) {
			return 'mediaplayer';
		}
		if (preg_match('/\\b(bravia|aquos|regza|viera|tv|display|chromecast|android ?tv)\\b/', $name)) {
			return 'tv';
		}
		if (preg_match('/\\b(sensor|switchbot|thermo|温湿度|センサ)\\b/', $name)) {
			return 'sensor';
		}
		if ($has(9100, 515, 631)) {
			return 'printer';
		}
		if ($has(554, 8554) || preg_match('/hikvision|dahua|axis communications|panasonic i-pro|vivotek|reolink/', $vendor)) {
			return 'camera';
		}
		// A device out of reach has no ports to judge it by, but it says what
		// it is in its own announcement, and that is worth believing.
		if (preg_match('/digitalsecuritycamera|networkcamera|ipcam/', $name)) {
			return 'camera';
		}
		if ($has(445) && preg_match('/buffalo|synology|qnap|western digital|iodata|i-o data|netgear/', $vendor)) {
			return 'nas';
		}
		if ($has(5000, 5001) && $has(445)) {
			return 'nas';
		}
		if ($has(3389) || ($has(445, 139) && !$has(22))) {
			return 'pc';
		}
		if ($has(53) && $has(80, 443)) {
			return $this->wifiMaker($vendor, $name) ? 'router_wifi' : 'router';
		}
		// A managed switch answers SNMP and comes from a switch maker, but has no DNS
		// service of its own (that would make it a router).
		if ($has(161) && !$has(53) && preg_match('/allied telesis|cisco|juniper|arista|extreme|hpe|aruba|netgear|buffalo|mikrotik|dell.*emc|d-link/', $vendor)) {
			return 'switch';
		}

		// A Buffalo business access point (WAPM-1266R and kin) with no name given: SSH and telnet both open, a
		// web page, and no DNS (a router), file sharing (a NAS) or SNMP (a managed switch, above). A routine scan
		// sees only these ports (its management page on 22401 is outside the common list). Without this an
		// unnamed WAPM-1266R fell through to "Server" on its open SSH port.
		if (str_contains($vendor, 'buffalo') && $has(22) && $has(23) && $has(80, 443) && !$has(53, 445, 161)) {
			return 'ap';
		}

		$vendorMap = [
			'printer' => 'brother|epson|seiko epson|canon|ricoh|oki electric|kyocera|fuji xerox|fujifilm business|sharp corporation|konica minolta|zebra|star micronics',
			// Only makers whose boxes on a LAN are nearly always routers. Buffalo, TP-Link,
			// NETGEAR, D-Link, ELECOM, Cisco, Ubiquiti and Allied Telesis also sell switches,
			// NAS and plugs, so their name alone says nothing; the rules above (a DNS service,
			// SNMP, the model name) decide for them.
			'router' => 'yamaha|nec platforms|aterm|fortinet|juniper|mikrotik|asustek.*router',
			'phone' => 'apple.*iphone|xiaomi communications|oppo|vivo mobile|huawei device|samsung electro',
			'iot' => 'espressif|tuya|shelly|sonoff|itead|amazon technologies|google, inc|nest labs|switchbot|ampak|realtek semiconductor',
			'av' => 'sony|panasonic|lg electronics|sharp|toshiba|roku|bose|yamaha corporation of america|denon|onkyo',
			'sbc' => 'raspberry pi',
			'pc' => 'dell|hewlett packard|lenovo|micro-star|giga-byte|asustek|intel corporate|liteon|azurewave|cloud network technolog',
			'nas' => 'synology|qnap|western digital|netgear.*ready',
		];
		foreach ($vendorMap as $type => $pattern) {
			if ($vendor !== '' && preg_match('/' . $pattern . '/', $vendor)) {
				return $type === 'router' && $this->wifiMaker($vendor, $name) ? 'router_wifi' : $type;
			}
		}

		if (preg_match('/printer|print|mfp|-pr\b/', $name)) {
			return 'printer';
		}
		if ($has(22) && !$has(445)) {
			return 'server';
		}
		if ($has(80, 443)) {
			return 'host';
		}
		return $device->getDtype() ?: 'unknown';
	}

	// ---------------------------------------------------------------- helpers

	/** @return list<array> */
	private function devicesJson(): array {
		return array_map(static fn (DeviceEntity $d) => $d->jsonSerialize(), $this->devices->findAll());
	}

	/**
	 * A device's ports after a sweep, from what it had and what answered.
	 *
	 * The sweep decides only the ports it tried: one run with the short list
	 * after a detailed one used to wipe every port outside the short list.
	 * And a sweep in which nothing answered at all changes nothing — a
	 * container still starting after a restart, a device busy for a moment —
	 * rather than forgetting everything it offers (forum #59: "sometimes the
	 * ports disappear", mostly after the container was restarted).
	 *
	 * @param list<int> $found
	 * @param array<int, mixed> $tested the ports tried, as keys
	 * @return list<int>
	 */
	public static function mergePorts(?string $before, array $found, array $tested): array {
		$had = [];
		foreach (explode(',', (string)$before) as $p) {
			if (ctype_digit(trim($p))) {
				$had[] = (int)trim($p);
			}
		}
		if ($found === []) {
			return $had;
		}
		$kept = array_filter($had, static fn (int $p): bool => !isset($tested[$p]));
		$out = array_values(array_unique(array_merge($kept, array_map('intval', $found))));
		sort($out);
		return $out;
	}

	/**
	 * The devices whose address lies inside the scan's targets.
	 *
	 * @param iterable<object> $devices rows with getId() and getIp()
	 * @param list<array{target: string, size: int}> $plan
	 * @return list<int>
	 */
	public static function idsWithin(iterable $devices, array $plan): array {
		$ids = [];
		foreach ($devices as $device) {
			$ip = (string)$device->getIp();
			if ($ip !== '' && self::inPlan($plan, $ip)) {
				$ids[] = (int)$device->getId();
			}
		}
		return $ids;
	}

	/** Whether an IPv4 address is one of the targets (an address or a CIDR range). */
	public static function inPlan(array $plan, string $ip): bool {
		$addr = ip2long($ip);
		if ($addr === false) {
			return false;
		}
		foreach ($plan as $entry) {
			$target = (string)($entry['target'] ?? '');
			if (!str_contains($target, '/')) {
				if ($target === $ip) {
					return true;
				}
				continue;
			}
			[$net, $bits] = explode('/', $target, 2);
			$base = ip2long($net);
			$bits = (int)$bits;
			if ($base === false || $bits < 0 || $bits > 32) {
				continue;
			}
			$mask = $bits === 0 ? 0 : (-1 << (32 - $bits)) & 0xFFFFFFFF;
			if (($addr & $mask) === ($base & $mask)) {
				return true;
			}
		}
		return false;
	}

	private function planSize(string $target): int {
		if (str_contains($target, '/')) {
			[$net, $bits] = explode('/', $target, 2);
			$bits = (int)$bits;
			if (!filter_var($net, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) || $bits < 8 || $bits > 32) {
				return 0;
			}
			$size = 1 << (32 - $bits);
			return $size > 2 ? $size - 2 : $size;
		}
		return filter_var($target, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) ? 1 : 0;
	}

	/**
	 * The addresses at [$offset, $offset + $length) of the whole plan, without
	 * ever materialising the full list.
	 *
	 * @return list<string>
	 */
	private function addressSlice(array $plan, int $offset, int $length): array {
		$out = [];
		$seen = 0;
		foreach ($plan as $entry) {
			$size = (int)$entry['size'];
			if ($offset >= $seen + $size) {
				$seen += $size;
				continue;
			}
			$target = (string)$entry['target'];
			$localStart = max(0, $offset - $seen);
			if (!str_contains($target, '/')) {
				$out[] = $target;
			} else {
				[$net, $bits] = explode('/', $target, 2);
				$bits = (int)$bits;
				$base = ip2long($net) & (-1 << (32 - $bits));
				$blockSize = 1 << (32 - $bits);
				$first = $blockSize > 2 ? 1 : 0;
				for ($i = $localStart; $i < $size && count($out) < $length; $i++) {
					$out[] = long2ip($base + $first + $i);
				}
			}
			if (count($out) >= $length) {
				break;
			}
			$seen += $size;
			$offset = $seen;
		}
		return $out;
	}

	/**
	 * Pace the sweep against the kernel neighbour table.
	 *
	 * In 'safe' mode a slice never fills more than half the table, and the
	 * settle time gives the kernel room to retire the entries that did not
	 * answer before the next slice arrives. 'fast' mode lifts that cap; it is
	 * roughly three times quicker on a /16 but leans on forced garbage
	 * collection, so it is opt-in.
	 */
	/**
	 * The speeds a scan may be run at, as probes per second.
	 *
	 * The send rate is an accuracy setting, not only a pacing one. Every probe
	 * is an ARP broadcast, and Wi-Fi carries broadcasts slowly: pushing tens of
	 * thousands of packets per second reliably loses wireless devices that a
	 * calmer sweep finds every time. Measured on a /16 with ten devices,
	 * 20,000/s found six of them and 1,500/s found all ten — which is why the
	 * middle of this list is the default and not the end of it.
	 */
	public const PACE_RATES = [200, 500, 1500, 5000, 15000];

	public const PACE_DEFAULT = 1500;

	/** The old two-choice names, so a saved scan still means what it meant. */
	private const PACE_LEGACY = ['gentle' => 500, 'fast' => 1500];

	/** The rate meant by whatever the browser sent. */
	public function paceRate(string|int $mode): int {
		if (isset(self::PACE_LEGACY[(string)$mode])) {
			return self::PACE_LEGACY[(string)$mode];
		}
		$rate = (int)$mode;
		return in_array($rate, self::PACE_RATES, true) ? $rate : self::PACE_DEFAULT;
	}

	public function pacing(string|int $mode = self::PACE_DEFAULT): array {
		$limits = $this->discovery->neighbourLimits();
		$rate = $this->paceRate($mode);
		// The slice size is an accuracy setting too: the neighbour table holds
		// gc_thresh3 entries, and anything probed beyond that is evicted before
		// it can be read back. So a slice always stays well inside the table,
		// whatever the pace — a faster one simply sends each slice sooner and
		// waits less between them.
		$half = max(256, (int)floor($limits['gc3'] / 2));
		$quarter = max(64, (int)floor($limits['gc3'] / 4));
		// The slowest paces fill the table more gently and give slow devices
		// longer to answer; the fastest ones have nothing left to give.
		[$chunk, $settle] = match (true) {
			$rate <= 200 => [$quarter, 700],
			$rate <= 500 => [$quarter, 500],
			$rate <= 1500 => [$half, 300],
			$rate <= 5000 => [$half, 250],
			default => [$half, 200],
		};
		return ['chunk' => $chunk, 'settle' => $settle, 'rate' => $rate, 'limits' => $limits];
	}

	/**
	 * How a target compares with the neighbour table it will fill.
	 *
	 * Sweeping more addresses than gc_thresh3 makes the kernel force garbage
	 * collection — it still works, and the scan is still correct, but the
	 * kernel log fills with "neighbour table overflow" and a busy entry can be
	 * evicted. Slowing down does not avoid it, because the table only drains
	 * on the periodic GC cycle, so the honest fix is a larger table.
	 *
	 * @return array{ok: bool, hosts: int, gc3: int, advice: string}
	 */
	public function neighbourAdvice(array $targets, string|int $pace = self::PACE_DEFAULT): array {
		$hosts = 0;
		foreach ($targets as $target) {
			$hosts += $this->planSize((string)$target);
		}
		$limits = $this->discovery->neighbourLimits();
		$seconds = DiscoveryService::sweepSeconds($hosts, $limits['gc3'], $this->paceRate($pace));
		return [
			'ok' => $hosts <= $limits['gc3'],
			'hosts' => $hosts,
			'gc3' => $limits['gc3'],
			// what the sweep of this range takes, and whether that is worth telling before it starts
			'seconds' => $seconds,
			'slow' => $seconds > 60,
			'suggested' => max(1024, 2 ** (int)ceil(log(max(1024, $hosts * 2), 2))),
			'advice' => 'sysctl -w net.ipv4.neigh.default.gc_thresh3=' . max(1024, 2 ** (int)ceil(log(max(1024, $hosts * 2), 2)))
				. ' net.ipv4.neigh.default.gc_thresh2=' . (int)(max(1024, 2 ** (int)ceil(log(max(1024, $hosts * 2), 2))) / 2),
		];
	}

	private function normaliseOptions(array $options): array {
		// Three depths, because one list cannot serve every purpose: the short
		// one tells a printer from a camera without slowing the sweep, the long
		// one explains the device the short list does not, and the whole range
		// is there for the interface a maker hid on port 30443.
		$depth = in_array($options['portScan'] ?? 'common', ['common', 'detailed', 'wellKnown', 'high', 'all'], true)
			? (string)$options['portScan']
			: 'common';
		$default = match ($depth) {
			'all', 'wellKnown', 'high' => [],
			'detailed' => DiscoveryService::DETAILED_PORTS,
			default => DiscoveryService::FINGERPRINT_PORTS,
		};
		// The long ranges are built when they are needed rather than stored: a
		// thousand numbers do not belong in a scan's saved options, let alone
		// sixty-five thousand.
		$ports = in_array($depth, ['all', 'wellKnown', 'high'], true) ? [] : ($options['portList'] ?? $default);
		$ports = array_values(array_filter(array_map('intval', (array)$ports), static fn ($p) => $p > 0 && $p < 65536));
		$arpOnly = (bool)($options['arpOnly'] ?? false);
		$mode = $this->paceRate((string)($options['pace'] ?? self::PACE_DEFAULT));
		$pace = $this->pacing($mode);
		return [
			'pace' => $mode,
			'chunk' => max(64, min($pace['chunk'], (int)($options['chunk'] ?? $pace['chunk']))),
			'rate' => max(200, min(20000, (int)($options['rate'] ?? $pace['rate']))),
			'settle' => max(50, min(2000, (int)($options['settle'] ?? $pace['settle']))),
			'arpOnly' => $arpOnly,
			'names' => (bool)($options['names'] ?? true),
			'multicast' => (bool)($options['multicast'] ?? true),
			'ports' => (bool)($options['ports'] ?? true),
			'portScan' => $depth,
			// How long to wait for a port to answer. This, not the send rate,
			// is what decides how long a scan takes: a device that answers
			// nothing costs the whole wait for every 512 attempts.
			'portWait' => min(3.0, max(0.2, round((float)($options['portWait'] ?? 0.9), 2))),
			'rdns' => (bool)($options['rdns'] ?? true),
			'interface' => (string)($options['interface'] ?? ''),
			'portList' => $ports ?: $default,
			'diagnose' => (bool)($options['diagnose'] ?? false),
		];
	}

	/** One line of the diagnosis, stamped with the seconds since the scan began. */
	private function note(string $line): void {
		if ($this->trace === null) {
			return;
		}
		$line = $this->hideWho($line);
		if (count($this->trace) === self::TRACE_MAX) {
			$this->trace[] = '... (the rest is left out: the diagnosis is limited to ' . self::TRACE_MAX . ' lines)';
		}
		if (count($this->trace) > self::TRACE_MAX) {
			return;
		}
		$this->trace[] = sprintf('%7.2fs  %s', microtime(true) - $this->traceT0, $line);
	}

	/**
	 * A device name as the diagnosis shows it: a label ("name-1"), the same one
	 * every time the same name comes up. Nothing is recorded outside a diagnosis.
	 */
	private function who(string $name): string {
		$key = strtolower(trim($name));
		if ($key === '') {
			return '';
		}
		if ($this->trace === null) {
			return $name;
		}
		if (!isset($this->traceNames[$key])) {
			// "mariadb00.lg.net" and "mariadb00" are one name (as nameKey tells
			// devices by): they share a label, and each is hidden as written.
			$first = explode('.', $key)[0];
			$label = null;
			foreach ($this->traceNames as $known => $l) {
				if (explode('.', (string)$known)[0] === $first) {
					$label = $l;
					break;
				}
			}
			$this->traceNames[$key] = $label ?? 'name-' . (count(array_unique($this->traceNames)) + 1);
		}
		return $this->traceNames[$key];
	}

	/**
	 * A line of the diagnosis with nothing in it that names a device: every MAC
	 * address loses its last three bytes (the first three, the maker and the
	 * "random address" bit, are what a diagnosis needs), and any name already
	 * met is shown under its label wherever it turns up.
	 */
	private function hideWho(string $line): string {
		$line = (string)preg_replace_callback('/\b([0-9a-f]{2}(?:[:-][0-9a-f]{2}){2})([:-])[0-9a-f]{2}\2[0-9a-f]{2}\2[0-9a-f]{2}\b/i',
			static fn (array $m) => $m[1] . $m[2] . 'xx' . $m[2] . 'xx' . $m[2] . 'xx', $line);
		// The longest names first: "web.lan" inside "myweb.lan" must not be cut out of it.
		$names = $this->traceNames;
		uksort($names, static fn ($x, $y) => strlen((string)$y) <=> strlen((string)$x));
		foreach ($names as $name => $label) {
			if (strlen((string)$name) >= 3) {
				$line = str_ireplace($name, $label, $line);
			}
		}
		return $line;
	}

	/** A short list of addresses for the diagnosis: all of them up to a point, then a count. */
	private static function someIps(array $ips, int $max = 40): string {
		$ips = array_values($ips);
		if ($ips === []) {
			return '(none)';
		}
		$shown = implode(' ', array_slice($ips, 0, $max));
		return count($ips) > $max ? $shown . ' ... (+' . (count($ips) - $max) . ' more)' : $shown;
	}

	/** What the diagnosis says first: what was asked for, and where this server stands. */
	private function traceStart(array $targets, array $plan, array $options): void {
		$this->note('scan of ' . implode(', ', $targets) . ' — ' . ($options['arpOnly'] ? 'the ARP table only' : 'the whole network')
			. '; names ' . ($options['names'] ? 'on' : 'off') . ', multicast ' . ($options['multicast'] ? 'on' : 'off')
			. ', ports ' . ($options['ports'] ? $options['portScan'] . ' (wait ' . $options['portWait'] . ' s)' : 'off')
			. ', pace ' . $options['pace'] . ($options['interface'] !== '' ? ', interface ' . $options['interface'] : ''));
		$own = [];
		foreach ($this->discovery->interfaces() as $if) {
			if ($if['loopback']) {
				continue;
			}
			foreach ($if['addresses'] as $addr) {
				if (($addr['family'] ?? '') === 'inet') {
					$own[] = $if['name'] . ($if['up'] ? '' : ' (down)') . ' ' . $addr['network'] . '/' . $addr['cidr'];
				}
			}
		}
		$this->note('this server\'s own networks: ' . ($own !== [] ? implode(', ', $own) : '(none found)'));
		$route = $this->discovery->defaultRoute();
		if (($route['gateway'] ?? '') !== '') {
			$this->note('default route: ' . $route['gateway'] . ' via ' . $route['interface']);
		}
		$inPlan = array_filter($this->devices->findAll(100000), static fn (DeviceEntity $d) => self::inPlan($plan, (string)$d->getIp()));
		$this->note('on file in the range before the scan: ' . count($inPlan) . ' devices, '
			. count(array_filter($inPlan, static fn (DeviceEntity $d) => (bool)$d->getOnline())) . ' of them online');
		$ips = array_map(static fn (DeviceEntity $d) => (string)$d->getIp(), $inPlan);
		$near = $this->discovery->onLinkOnly($ips);
		$this->note('of those, on this server\'s own networks: ' . count($near) . '; beyond them (found by TCP only): ' . (count($ips) - count($near)));
	}

	/** What the diagnosis says last: every device in the range as the scan leaves it. */
	private function traceEnd(array $plan): void {
		$this->note('-- the devices in the range now');
		$rows = array_filter($this->devices->findAll(100000), static fn (DeviceEntity $d) => self::inPlan($plan, (string)$d->getIp()));
		usort($rows, static fn (DeviceEntity $a, DeviceEntity $b) => ip2long((string)$a->getIp()) <=> ip2long((string)$b->getIp()));
		$now = time();
		foreach ($rows as $d) {
			$seen = $d->getLastSeen() ? $now - (int)$d->getLastSeen() : null;
			$this->note(sprintf('%-15s %-7s type %-11s%s  ports %s  from %s  seen %s  %s',
				(string)$d->getIp(),
				$d->getOnline() ? 'online' : 'offline',
				(string)$d->getDtype(),
				self::typeChosen($d) ? ' (picked)' : '',
				(string)$d->getPorts() ?: '-',
				(string)$d->getSources() ?: '-',
				$seen === null ? 'never' : ($seen < 120 ? $seen . ' s ago' : intdiv($seen, 60) . ' min ago'),
				$d->getMac() ? 'MAC known' : 'no MAC'));
		}
	}

	private function cleanName(string $name): string {
		$name = trim(preg_replace('/[\x00-\x1f\x7f]/', '', $name) ?? '');
		return mb_substr($name, 0, 255);
	}
}
