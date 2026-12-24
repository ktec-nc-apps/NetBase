<?php

declare(strict_types=1);

namespace OCA\NetBase\Service;

use OCP\IConfig;
use Psr\Log\LoggerInterface;

/**
 * The lookup tools that sit next to the device list.
 *
 * Everything here works on a stock PHP install: whois speaks port 43 directly,
 * DNS uses the resolver built into PHP, and TLS inspection uses the OpenSSL
 * stream wrapper. External binaries are used only where there is no other way
 * (ping, traceroute), and their absence is reported rather than fatal.
 */
class ToolService {
	private const WHOIS_IANA = 'whois.iana.org';

	/** RIR whois servers, used when IANA does not hand us a referral. */
	private const RIR_SERVERS = [
		'arin' => 'whois.arin.net',
		'ripe' => 'whois.ripe.net',
		'apnic' => 'whois.apnic.net',
		'lacnic' => 'whois.lacnic.net',
		'afrinic' => 'whois.afrinic.net',
	];

	public function __construct(
		private ExecService $exec,
		private DiscoveryService $discovery,
		private L10nService $l,
		private IConfig $config,
		private LoggerInterface $logger,
	) {
	}

	// ---------------------------------------------------------------- validation

	/** A hostname or IP literal, with anything shell-ish rejected outright. */
	public function validateHost(string $host): string {
		$host = trim($host);
		if ($host === '' || strlen($host) > 253) {
			throw new \InvalidArgumentException('Empty or over-long host');
		}
		if (filter_var($host, FILTER_VALIDATE_IP) !== false) {
			return $host;
		}
		$idn = $host;
		if (function_exists('idn_to_ascii') && preg_match('/[^\x20-\x7e]/', $host)) {
			$converted = idn_to_ascii($host, IDNA_DEFAULT, INTL_IDNA_VARIANT_UTS46);
			if (is_string($converted) && $converted !== '') {
				$idn = $converted;
			}
		}
		if (!preg_match('/^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i', $idn)) {
			throw new \InvalidArgumentException($this->l->t('Not a valid host name: %s', [$host]));
		}
		return $idn;
	}

	/**
	 * A host a tool is about to connect to. Everything validateHost() checks, and then
	 * where the name actually points: the server itself (127.0.0.0/8, ::1, 0.0.0.0/8)
	 * and link-local addresses (169.254.0.0/16 — which holds the cloud metadata
	 * service — and fe80::/10) are refused unless an administrator has allowed them.
	 * Every address the name resolves to is checked, not only the first (review X3, N1,
	 * S5; owner's decision 2026-09-25).
	 */
	public function reach(string $host): string {
		$host = $this->validateHost(trim($host, '[]'));
		if ($this->config->getAppValue('netbase', 'allow_self_targets', 'no') === 'yes') {
			return $host;
		}
		foreach ($this->addressesOf($host) as $ip) {
			if (self::isSelfOrLinkLocal($ip)) {
				throw new \InvalidArgumentException($this->l->t('NetBase does not connect to this server itself or to link-local addresses. An administrator can allow it in the NetBase settings.'));
			}
		}
		return $host;
	}

	/**
	 * The same check, answering with the addresses that were looked at, for a
	 * connection that is then held to them: a name can answer differently a
	 * moment later.
	 *
	 * @return list<string>
	 */
	public function reachAt(string $host): array {
		$host = $this->validateHost(trim($host, '[]'));
		$addresses = $this->addressesOf($host);
		if ($this->config->getAppValue('netbase', 'allow_self_targets', 'no') !== 'yes') {
			foreach ($addresses as $ip) {
				if (self::isSelfOrLinkLocal($ip)) {
					throw new \InvalidArgumentException($this->l->t('NetBase does not connect to this server itself or to link-local addresses. An administrator can allow it in the NetBase settings.'));
				}
			}
		}
		return $addresses;
	}

	/** @return list<string> every address a host name resolves to (the literal itself for an IP) */
	public function addressesOf(string $host): array {
		if (filter_var($host, FILTER_VALIDATE_IP) !== false) {
			return [$host];
		}
		$out = [];
		foreach ((array)@gethostbynamel($host) as $ip) {
			if (is_string($ip) && $ip !== '') {
				$out[] = $ip;
			}
		}
		foreach ((array)@dns_get_record($host, DNS_AAAA) as $r) {
			if (!empty($r['ipv6'])) {
				$out[] = (string)$r['ipv6'];
			}
		}
		// names the resolver library knows but DNS does not (/etc/hosts: "localhost" and friends)
		if ($out === []) {
			$one = @gethostbyname($host);
			if ($one !== $host && filter_var($one, FILTER_VALIDATE_IP) !== false) {
				$out[] = $one;
			}
		}
		return array_values(array_unique($out));
	}

	/** 127.0.0.0/8, 0.0.0.0/8, 169.254.0.0/16, ::1, ::, fe80::/10, and the same inside ::ffff: */
	public static function isSelfOrLinkLocal(string $ip): bool {
		$bin = @inet_pton($ip);
		if ($bin === false) {
			return false;
		}
		if (strlen($bin) === 16) {
			// an IPv4 address written the IPv6 way is judged as the IPv4 address
			if (substr($bin, 0, 12) === str_repeat("\0", 10) . "\xff\xff") {
				$bin = substr($bin, 12);
			} else {
				if ($bin === str_repeat("\0", 15) . "\1" || $bin === str_repeat("\0", 16)) {
					return true;
				}
				return (ord($bin[0]) === 0xfe) && ((ord($bin[1]) & 0xc0) === 0x80);
			}
		}
		$a = ord($bin[0]);
		return $a === 127 || $a === 0 || ($a === 169 && ord($bin[1]) === 254);
	}

	/**
	 * A name to look up in DNS, which is not the same thing as a host name:
	 * service records live under labels like _25._tcp and _dmarc, and those
	 * are perfectly valid to ask for.
	 */
	public function validateDnsName(string $name): string {
		$name = trim($name, " \t\n\r\0\x0B.");
		if ($name === '' || strlen($name) > 253) {
			throw new \InvalidArgumentException('Empty or over-long name');
		}
		if (filter_var($name, FILTER_VALIDATE_IP) !== false) {
			return $name;
		}
		foreach (explode('.', $name) as $label) {
			if ($label === '' || strlen($label) > 63 || !preg_match('/^[*_a-z0-9]([-_a-z0-9]*[*_a-z0-9])?$/i', $label)) {
				throw new \InvalidArgumentException($this->l->t('Not a valid DNS name: %s', [$name]));
			}
		}
		return $name;
	}

	// ---------------------------------------------------------------- whois

	/**
	 * @return array{query: string, kind: string, chain: list<array{server: string, response: string}>, fields: array<string,string>}
	 */
	public function whois(string $query, int $maxReferrals = 2): array {
		$query = trim($query);
		$isIp = filter_var($query, FILTER_VALIDATE_IP) !== false;
		if (!$isIp) {
			$query = $this->validateHost($query);
		}

		$server = self::WHOIS_IANA;
		$chain = [];
		$seen = [];
		for ($hop = 0; $hop <= $maxReferrals; $hop++) {
			if (isset($seen[$server])) {
				break;
			}
			$seen[$server] = true;
			try {
				$response = $this->whoisAsk($server, $query, $isIp);
			} catch (\InvalidArgumentException $e) {
				// The name came out of the answer before this one, and it is no
				// host to ask (a web address, a server NetBase does not go to).
				// What has been learnt so far stands.
				if ($chain === []) {
					throw $e;
				}
				break;
			}
			$chain[] = ['server' => $server, 'response' => $response];
			$next = $this->whoisReferral($response);
			if ($next === null || $next === $server) {
				break;
			}
			$server = $next;
		}

		// The last server has the last word. When it is down, does not know the
		// name or speaks something else (rwhois), the one that named it is still
		// right. IANA's own answer is about the ending or the whole /8, so it
		// counts only when it is the only one.
		$body = end($chain)['response'] ?? '';
		$fields = [];
		foreach (array_reverse(count($chain) > 1 ? array_slice($chain, 1) : $chain) as $hop) {
			$fields = $isIp ? $this->parseIpWhois($hop['response']) : $this->parseDomainWhois($hop['response']);
			if ($fields !== []) {
				break;
			}
		}
		return [
			'query' => $query,
			'kind' => $isIp ? 'ip' : 'domain',
			'chain' => $chain,
			'fields' => $fields,
			// Whether the domain looks unregistered (free to take). null for an
			// address, where the question does not apply.
			'available' => $isIp ? null : $this->domainLooksAvailable($body, $fields),
		];
	}

	/**
	 * A domain looks free when the registry has no record of it. Registration
	 * data (a registrar, a creation date) means it is taken; otherwise a clear
	 * "no match" from the registry is what says it is available. Anything else
	 * is treated as taken, so a doubtful case is shown for the eye to judge
	 * rather than wrongly called free.
	 */
	private function domainLooksAvailable(string $body, array $fields): bool {
		if ($fields !== []) {
			return false;
		}
		$b = strtolower($body);
		foreach ([
			'no match', 'not found', 'no entries found', 'no data found', 'no object found',
			'not registered', 'no matching record', 'domain not found', 'nothing found',
			'status: available', 'status: free', 'is available for registration', 'available for registration',
		] as $needle) {
			if (str_contains($b, $needle)) {
				return true;
			}
		}
		return false;
	}

	private function whoisAsk(string $server, string $query, bool $isIp): string {
		$server = $this->reach($server);
		$errno = 0;
		$errstr = '';
		$fp = @stream_socket_client('tcp://' . $server . ':43', $errno, $errstr, 6.0);
		if ($fp === false) {
			return '[could not reach ' . $server . ': ' . $errstr . ']';
		}
		stream_set_timeout($fp, 8);
		// RIPE-style servers need -B for full contact output; ARIN needs n + for networks.
		$line = $query;
		if ($isIp && str_contains($server, 'arin')) {
			$line = 'n + ' . $query;
		}
		fwrite($fp, $line . "\r\n");
		$out = '';
		while (!feof($fp) && strlen($out) < 262144) {
			$chunk = fread($fp, 8192);
			if ($chunk === false || $chunk === '') {
				break;
			}
			$out .= $chunk;
		}
		fclose($fp);
		// WHOIS has no way to say what encoding it answers in (RFC 3912 4).
		// Most servers use UTF-8; the RIPE Database uses Latin-1 on this port.
		if (!mb_check_encoding($out, 'UTF-8')) {
			$out = (string)mb_convert_encoding($out, 'UTF-8', 'ISO-8859-1');
		}
		return trim($out);
	}

	private function whoisReferral(string $response): ?string {
		foreach (['/^[ \t]*refer:[ \t]*(\S+)/mi', '/^[ \t]*Registrar WHOIS Server:[ \t]*(\S+)/mi', '/^[ \t]*whois:[ \t]*(\S+)/mi', '/^[ \t]*ReferralServer:[ \t]*(?:r?whois:\/\/)?([^:\s]+)/mi'] as $pattern) {
			if (preg_match($pattern, $response, $m)) {
				$candidate = strtolower(trim($m[1]));
				if ($candidate !== '' && filter_var('http://' . $candidate, FILTER_VALIDATE_URL) !== false) {
					return $candidate;
				}
			}
		}
		return null;
	}

	/**
	 * The registration details, from whichever shape the registry answers in.
	 *
	 * Most registries write `Label: value`. JPRS, which answers for every .jp,
	 * writes `[Label]` and then spaces — no colon — and for an organisational
	 * domain it puts an index in front: `a. [ドメイン名]`. The Japanese labels
	 * were in the patterns below from the start, but every one of them demanded
	 * a colon that JPRS never sends, so they could not match and a .jp domain
	 * came back with nothing at all. The bracket form is therefore read by its
	 * own pass, after the colon form and only for what the colon form missed.
	 */
	private function parseDomainWhois(string $body): array {
		$map = [
			'registrar' => '/^[ \t]*Registrar:[ \t]*(.+)$/mi',
			'created' => '/^[ \t]*(?:Creation Date|Created On|Registered on|Domain Registration Date):[ \t]*(.+)$/mi',
			'updated' => '/^[ \t]*(?:Updated Date|Last Modified):[ \t]*(.+)$/mi',
			'expires' => '/^[ \t]*(?:Registry Expiry Date|Expiration Date|Expires on):[ \t]*(.+)$/mi',
			'status' => '/^[ \t]*Domain Status:[ \t]*(.+)$/mi',
			'registrant' => '/^[ \t]*(?:Registrant Organization|Registrant Name):[ \t]*(.+)$/mi',
			'abuse' => '/^[ \t]*Registrar Abuse Contact Email:[ \t]*(.+)$/mi',
		];
		$fields = [];
		foreach ($map as $key => $pattern) {
			if (preg_match($pattern, $body, $m) && trim($m[1]) !== '') {
				$fields[$key] = trim($m[1]);
			}
		}
		if (preg_match_all('/^[ \t]*Name Server:[ \t]*(\S+)[ \t\r]*$/mi', $body, $m)) {
			$fields['nameservers'] = implode(', ', array_unique(array_map('strtolower', $m[1])));
		}

		$fields += $this->parseBracketWhois($body);
		return $fields;
	}

	/**
	 * JPRS's shape: `[Label]` and spaces, optionally behind an index letter.
	 *
	 * An organisational domain (co.jp, ad.jp and the rest) has no expiry line
	 * of its own — the date is inside the status, as `Connected (2027/01/31)`
	 * — so it is taken from there rather than reported as missing. A label
	 * with nothing after it is left out: JPRS does send empty ones.
	 *
	 * The `\r` in the name-server line-end is not decoration. A whois server
	 * answers over a socket and ends its lines with CRLF, so a pattern anchored
	 * with `[ \t]*$` matches nothing at all — the carriage return sits between
	 * the value and the end of the line. The other fields survive it only
	 * because the caller trims what they capture.
	 *
	 * @return array<string, string>
	 */
	private function parseBracketWhois(string $body): array {
		/** The label, or labels, each field may be written under. */
		$labels = [
			'registrant' => ['組織名', 'Organization', '登録者名', 'Registrant'],
			'created' => ['登録年月日', 'Created on'],
			'updated' => ['最終更新', 'Last Updated'],
			'expires' => ['有効期限'],
			'status' => ['状態', 'Status'],
		];
		$fields = [];
		foreach ($labels as $key => $names) {
			foreach ($names as $name) {
				$pattern = '/^[ \t]*(?:[a-z]\.[ \t]*)?\[' . preg_quote($name, '/') . '\][ \t]+(\S.*)$/mu';
				if (preg_match($pattern, $body, $m) && trim($m[1]) !== '') {
					$fields[$key] = trim($m[1]);
					break;
				}
			}
		}
		// An organisational domain keeps its expiry inside the status line.
		if (!isset($fields['expires']) && isset($fields['status'])
			&& preg_match('/\((\d{4}\/\d{2}\/\d{2})\)/', $fields['status'], $m)) {
			$fields['expires'] = $m[1];
		}
		if (preg_match_all('/^[ \t]*(?:[a-z]\.[ \t]*)?\[(?:Name Server|ネームサーバ)\][ \t]+(\S+)[ \t\r]*$/mu', $body, $m)) {
			$fields['nameservers'] = implode(', ', array_unique(array_map('strtolower', $m[1])));
		}
		return $fields;
	}

	private function parseIpWhois(string $body): array {
		$map = [
			'range' => '/^[ \t]*(?:inetnum|NetRange|a\.\s*\[.*\]):[ \t]*(.+)$/mi',
			'cidr' => '/^[ \t]*CIDR:[ \t]*(.+)$/mi',
			'name' => '/^[ \t]*(?:netname|NetName):[ \t]*(.+)$/mi',
			'org' => '/^[ \t]*(?:org-name|Organization|OrgName|descr):[ \t]*(.+)$/mi',
			'country' => '/^[ \t]*(?:country|Country):[ \t]*(.+)$/mi',
			'abuse' => '/^[ \t]*(?:abuse-mailbox|OrgAbuseEmail):[ \t]*(.+)$/mi',
			'asn' => '/^[ \t]*(?:origin|OriginAS):[ \t]*(.+)$/mi',
		];
		$fields = [];
		foreach ($map as $key => $pattern) {
			if (preg_match($pattern, $body, $m) && trim($m[1]) !== '') {
				$fields[$key] = trim($m[1]);
			}
		}
		return $fields;
	}

	// ---------------------------------------------------------------- dns

	public function dns(string $host, array $types = []): array {
		$host = $this->validateHost($host);
		// CAA must be the DNS_CAA bitmask constant, not the wire type number
		// 257: dns_get_record() rejects a raw type with a ValueError, which @
		// does not suppress in PHP 8.
		$all = ['A' => DNS_A, 'AAAA' => DNS_AAAA, 'CNAME' => DNS_CNAME, 'MX' => DNS_MX, 'NS' => DNS_NS, 'TXT' => DNS_TXT, 'SOA' => DNS_SOA, 'SRV' => DNS_SRV, 'CAA' => DNS_CAA, 'PTR' => DNS_PTR];
		$wanted = $types === [] ? ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'TXT', 'SOA'] : array_values(array_intersect(array_map('strtoupper', $types), array_keys($all)));

		$records = [];
		foreach ($wanted as $type) {
			$found = @dns_get_record($host, $all[$type]);
			if (!is_array($found)) {
				continue;
			}
			foreach ($found as $record) {
				$records[] = [
					'type' => $record['type'] ?? $type,
					'ttl' => $record['ttl'] ?? null,
					'value' => $this->dnsValue($record),
				];
			}
		}

		$analysis = [];
		foreach ($records as $record) {
			if (($record['type'] ?? '') !== 'TXT') {
				continue;
			}
			if (stripos($record['value'], 'v=spf1') === 0) {
				$analysis['spf'] = $record['value'];
			}
		}
		$dmarc = @dns_get_record('_dmarc.' . $host, DNS_TXT);
		if (is_array($dmarc) && $dmarc !== []) {
			$analysis['dmarc'] = $this->dnsValue($dmarc[0]);
		}

		return ['host' => $host, 'records' => $records, 'analysis' => $analysis];
	}

	private function dnsValue(array $record): string {
		return match ($record['type'] ?? '') {
			'A' => (string)($record['ip'] ?? ''),
			'AAAA' => (string)($record['ipv6'] ?? ''),
			'CNAME', 'NS', 'PTR' => (string)($record['target'] ?? ''),
			'MX' => sprintf('%d %s', (int)($record['pri'] ?? 0), $record['target'] ?? ''),
			'TXT' => (string)($record['txt'] ?? implode('', $record['entries'] ?? [])),
			'SOA' => sprintf('%s %s serial=%s refresh=%s retry=%s expire=%s min=%s', $record['mname'] ?? '', $record['rname'] ?? '', $record['serial'] ?? '', $record['refresh'] ?? '', $record['retry'] ?? '', $record['expire'] ?? '', $record['minimum-ttl'] ?? ''),
			'SRV' => sprintf('%d %d %d %s', (int)($record['pri'] ?? 0), (int)($record['weight'] ?? 0), (int)($record['port'] ?? 0), $record['target'] ?? ''),
			default => trim(implode(' ', array_map(static fn ($v) => is_scalar($v) ? (string)$v : '', $record))),
		};
	}

	public function reverseLookup(string $ip): array {
		if (filter_var($ip, FILTER_VALIDATE_IP) === false) {
			throw new \InvalidArgumentException('Not an IP address');
		}
		$name = @gethostbyaddr($ip);
		return ['ip' => $ip, 'name' => ($name !== false && $name !== $ip) ? $name : null];
	}

	// ---------------------------------------------------------------- reachability

	/**
	 * Ping one device on the local network and report what came back.
	 *
	 * This is deliberately not the general ping tool. That one takes a host —
	 * any host, a name or an address anywhere — and it is not offered here. The
	 * question this answers is the narrow one the device list raises: "that row
	 * says the device is not answering; is it really gone?" So the caller
	 * passes an address that is already in the list, and it is checked against
	 * this server's own subnets, or the private ranges, before a single packet
	 * is sent. Any other address is refused rather than pinged: NetBase does
	 * not send ICMP out to the internet.
	 *
	 * NetBase is unprivileged, so this is the `ping` binary, which normally
	 * carries cap_net_raw for exactly this purpose. Where it is missing — a
	 * confined install may not ship it — that is reported as a plain fact
	 * rather than as a device that failed to answer, because the two mean very
	 * different things.
	 *
	 * @return array{ip: string, stats: array, findings: list<array{level: string, area: string, text: string}>, output: string, available: bool}
	 */
	public function pingDevice(string $ip, int $count = 4): array {
		if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) === false) {
			throw new \InvalidArgumentException('Not an IP address');
		}
		// On one of this server's subnets, or in a private range: NetBase in a
		// bridged container (Nextcloud AIO, Docker) sees the LAN only through
		// its bridge, and the devices it found there must be pingable too.
		if ($this->discovery->onLinkOnly([$ip]) === [] && !$this->discovery->isLocalTarget($ip)) {
			throw new \InvalidArgumentException($this->l->t('%s is not on a network this server is connected to, so it cannot be pinged from here.', [$ip]));
		}
		if (!$this->exec->available('ping')) {
			return [
				'ip' => $ip,
				'stats' => [],
				'findings' => [['level' => 'warn', 'area' => 'Ping', 'text' => $this->l->t('The ping command is not installed on this server, so reachability cannot be tested this way.')]],
				'output' => '',
				'available' => false,
			];
		}

		$count = max(1, min(10, $count));
		// -n keeps a reverse lookup out of the timing, and -W is how long a
		// single reply is waited for.
		//
		// There is deliberately no -w. With a deadline set, ping reads -c as
		// "wait for this many replies until the deadline expires" rather than
		// "send this many packets", so against a silent device it keeps sending
		// past the count: asking for two sent four. The count on its own bounds
		// the run — a packet a second, then one last wait — and the timeout
		// below is the backstop if the process misbehaves.
		$result = $this->exec->run(
			'ping',
			['-n', '-c', (string)$count, '-W', '1', $ip],
			(float)($count + 5),
		);

		$stats = [];
		if (preg_match('/(\d+) packets transmitted, (\d+) (?:packets )?received.*?([\d.]+)% packet loss/s', $result['stdout'], $m)) {
			$stats = ['sent' => (int)$m[1], 'received' => (int)$m[2], 'loss' => (float)$m[3]];
		}
		if (preg_match('#min/avg/max/[a-z]+ = ([\d.]+)/([\d.]+)/([\d.]+)/([\d.]+)#', $result['stdout'], $m)) {
			$stats += ['min' => (float)$m[1], 'avg' => (float)$m[2], 'max' => (float)$m[3], 'mdev' => (float)$m[4]];
		}

		// A bare "100% packet loss" reads as "the device is down", and often it
		// is not: plenty of devices and firewalls ignore ping while answering
		// perfectly well on a port. Say what the number means.
		$findings = [];
		$loss = $stats['loss'] ?? null;
		if ($loss === null) {
			$findings[] = ['level' => 'warn', 'area' => 'Ping', 'text' => $this->l->t('No answer at all — the name may not resolve, or nothing on the way let the request through.')];
		} elseif ($loss >= 100.0) {
			$findings[] = ['level' => 'warn', 'area' => 'Ping', 'text' => $this->l->t('Nothing came back. Many devices and firewalls ignore ping while still answering on a port, so try the TCP check before calling it offline.')];
		} elseif ($loss > 0.0) {
			$findings[] = ['level' => 'warn', 'area' => 'Ping', 'text' => $this->l->t('%s%% of the packets went missing. On a wired network that points at a cable or a port; on Wi-Fi, at range or interference.', [(string)$loss])];
		} else {
			$findings[] = ['level' => 'ok', 'area' => 'Ping', 'text' => $this->l->t('Every packet came back.')];
		}
		if (isset($stats['mdev']) && $stats['mdev'] > 30.0) {
			$findings[] = ['level' => 'warn', 'area' => 'Ping', 'text' => $this->l->t('Round-trip times vary by %s ms. That much jitter is felt in calls and remote sessions.', [(string)$stats['mdev']])];
		}
		if (isset($stats['avg']) && $stats['avg'] > 200.0) {
			$findings[] = ['level' => 'warn', 'area' => 'Ping', 'text' => $this->l->t('An average of %s ms is high enough to be noticeable in anything interactive.', [(string)$stats['avg']])];
		}

		return [
			'ip' => $ip,
			'stats' => $stats,
			'findings' => $findings,
			'output' => $result['stdout'] ?: $result['stderr'],
			'available' => true,
		];
	}

	// NETBASE-STORE-REMOVED: ping and traceroute
// 	// ---------------------------------------------------------------- reachability
//
// 	public function ping(string $host, int $count = 4, bool $ipv6 = false): array {
// 		$host = $this->validateHost($host);
// 		$count = max(1, min(20, $count));
// 		$binary = $ipv6 && $this->exec->available('ping6') ? 'ping6' : 'ping';
// 		$args = ['-c', (string)$count, '-W', '2', '-n'];
// 		if ($ipv6 && $binary === 'ping') {
// 			$args[] = '-6';
// 		}
// 		$args[] = $host;
// 		$result = $this->exec->run($binary, $args, (float)($count * 2 + 5));
//
// 		$stats = [];
// 		if (preg_match('/(\d+) packets transmitted, (\d+) (?:packets )?received.*?([\d.]+)% packet loss/s', $result['stdout'], $m)) {
// 			$stats = ['sent' => (int)$m[1], 'received' => (int)$m[2], 'loss' => (float)$m[3]];
// 		}
// 		if (preg_match('#min/avg/max/[a-z]+ = ([\d.]+)/([\d.]+)/([\d.]+)/([\d.]+)#', $result['stdout'], $m)) {
// 			$stats += ['min' => (float)$m[1], 'avg' => (float)$m[2], 'max' => (float)$m[3], 'mdev' => (float)$m[4]];
// 		}
// 		// A bare "100% packet loss" reads as "the device is down", and often it
// 		// is not: plenty of devices and firewalls simply ignore ping. Say what
// 		// the number means, and what to do next.
// 		$findings = [];
// 		$loss = $stats['loss'] ?? null;
// 		if ($loss === null && $result['code'] !== 127) {
// 			$findings[] = ['level' => 'warn', 'area' => 'Ping', 'text' => $this->l->t('No answer at all — the name may not resolve, or nothing on the way let the request through.')];
// 		} elseif ($loss !== null && $loss >= 100.0) {
// 			$findings[] = ['level' => 'warn', 'area' => 'Ping', 'text' => $this->l->t('Nothing came back. Many devices and firewalls ignore ping while still answering on a port, so try the TCP check before calling it offline.')];
// 		} elseif ($loss !== null && $loss > 0.0) {
// 			$findings[] = ['level' => 'warn', 'area' => 'Ping', 'text' => $this->l->t('%s%% of the packets went missing. On a wired network that points at a cable or a port; on Wi-Fi, at range or interference.', [(string)$loss])];
// 		} elseif ($loss !== null) {
// 			$findings[] = ['level' => 'ok', 'area' => 'Ping', 'text' => $this->l->t('Every packet came back.')];
// 		}
// 		if (isset($stats['mdev']) && $stats['mdev'] > 30.0) {
// 			$findings[] = ['level' => 'warn', 'area' => 'Ping', 'text' => $this->l->t('Round-trip times vary by %s ms. That much jitter is felt in calls and remote sessions.', [(string)$stats['mdev']])];
// 		}
// 		if (isset($stats['avg']) && $stats['avg'] > 200.0) {
// 			$findings[] = ['level' => 'warn', 'area' => 'Ping', 'text' => $this->l->t('An average of %s ms is high enough to be noticeable in anything interactive.', [(string)$stats['avg']])];
// 		}
//
// 		return ['host' => $host, 'stats' => $stats, 'findings' => $findings, 'output' => $result['stdout'] ?: $result['stderr'], 'available' => $result['code'] !== 127];
// 	}
//
// 	public function traceroute(string $host, int $maxHops = 20): array {
// 		$host = $this->validateHost($host);
// 		$maxHops = max(1, min(40, $maxHops));
// 		foreach ([['traceroute', ['-n', '-q', '1', '-w', '2', '-m', (string)$maxHops, $host]], ['tracepath', ['-n', '-m', (string)$maxHops, $host]]] as [$binary, $args]) {
// 			if (!$this->exec->available($binary)) {
// 				continue;
// 			}
// 			$result = $this->exec->run($binary, $args, 60.0);
// 			return ['host' => $host, 'tool' => $binary, 'output' => $result['stdout'] ?: $result['stderr'], 'available' => true];
// 		}
// 		return ['host' => $host, 'tool' => null, 'output' => '', 'available' => false];
// 	}

	// NETBASE-STORE-REMOVED: per-hop path quality (mtr)
// 	/**
// 	 * Per-hop packet loss and latency along a route.
// 	 *
// 	 * Traceroute shows where the packets go; this shows where they suffer,
// 	 * which is usually the question actually being asked.
// 	 */
// 	public function pathQuality(string $host, int $count = 10): array {
// 		$host = $this->validateHost($host);
// 		$count = max(3, min(60, $count));
// 		if (!$this->exec->available('mtr')) {
// 			return ['available' => false, 'host' => $host, 'hops' => []];
// 		}
// 		$result = $this->exec->run('mtr', ['--json', '-n', '-c', (string)$count, $host], (float)($count * 2 + 20));
// 		$parsed = json_decode($result['stdout'], true);
// 		if (!is_array($parsed) || !isset($parsed['report']['hubs'])) {
// 			return [
// 				'available' => true,
// 				'host' => $host,
// 				'hops' => [],
// 				'error' => trim($result['stderr']) ?: 'mtr returned no usable output',
// 			];
// 		}
// 		$hops = [];
// 		foreach ($parsed['report']['hubs'] as $hub) {
// 			$hops[] = [
// 				'hop' => (int)($hub['count'] ?? 0),
// 				'host' => (string)($hub['host'] ?? '???'),
// 				'loss' => round((float)($hub['Loss%'] ?? 0), 1),
// 				'sent' => (int)($hub['Snt'] ?? 0),
// 				'last' => round((float)($hub['Last'] ?? 0), 1),
// 				'avg' => round((float)($hub['Avg'] ?? 0), 1),
// 				'best' => round((float)($hub['Best'] ?? 0), 1),
// 				'worst' => round((float)($hub['Wrst'] ?? 0), 1),
// 				'jitter' => round((float)($hub['StDev'] ?? 0), 1),
// 			];
// 		}
// 		return ['available' => true, 'host' => $host, 'count' => $count, 'hops' => $hops];
// 	}

	// NETBASE-STORE-REMOVED: TCP port check
// 	/**
// 	 * TCP connect check with a short banner read, for one host and a port list.
// 	 */
// 	public function portCheck(string $host, array $ports, float $timeout = 1.5): array {
// 		$host = $this->validateHost($host);
// 		$ports = array_values(array_filter(array_map('intval', $ports), static fn ($p) => $p > 0 && $p < 65536));
// 		if ($ports === []) {
// 			throw new \InvalidArgumentException('No ports given');
// 		}
// 		$results = [];
// 		foreach (array_slice($ports, 0, 128) as $port) {
// 			$started = microtime(true);
// 			$target = str_contains($host, ':') ? '[' . $host . ']' : $host;
// 			$errno = 0;
// 			$errstr = '';
// 			$sock = @stream_socket_client('tcp://' . $target . ':' . $port, $errno, $errstr, $timeout);
// 			$elapsed = round((microtime(true) - $started) * 1000, 1);
// 			if ($sock === false) {
// 				$results[] = ['port' => $port, 'open' => false, 'ms' => $elapsed, 'service' => $this->serviceName($port), 'banner' => null, 'error' => $errstr];
// 				continue;
// 			}
// 			stream_set_timeout($sock, 1);
// 			stream_set_blocking($sock, false);
// 			usleep(250000);
// 			$banner = (string)@fread($sock, 512);
// 			if ($banner === '' && in_array($port, [80, 8080, 8000], true)) {
// 				@fwrite($sock, "HEAD / HTTP/1.0\r\nHost: " . $host . "\r\n\r\n");
// 				usleep(300000);
// 				$banner = (string)@fread($sock, 512);
// 			}
// 			@fclose($sock);
// 			$results[] = [
// 				'port' => $port,
// 				'open' => true,
// 				'ms' => $elapsed,
// 				'service' => $this->serviceName($port),
// 				'banner' => $banner !== '' ? mb_substr(preg_replace('/[\x00-\x08\x0b\x0c\x0e-\x1f]/', '', $banner) ?? '', 0, 300) : null,
// 				'error' => null,
// 			];
// 		}
// 		return ['host' => $host, 'results' => $results];
// 	}

	public function serviceName(int $port): string {
		$known = [
			21 => 'ftp', 22 => 'ssh', 23 => 'telnet', 25 => 'smtp', 53 => 'dns', 80 => 'http',
			110 => 'pop3', 123 => 'ntp', 135 => 'msrpc', 139 => 'netbios-ssn', 143 => 'imap',
			161 => 'snmp', 389 => 'ldap', 443 => 'https', 445 => 'microsoft-ds', 465 => 'smtps',
			515 => 'printer', 554 => 'rtsp', 587 => 'submission', 631 => 'ipp', 993 => 'imaps',
			995 => 'pop3s', 1883 => 'mqtt', 1900 => 'ssdp', 3000 => 'http-alt', 3306 => 'mysql',
			3389 => 'ms-wbt', 5000 => 'upnp/nas', 5001 => 'nas-https', 5060 => 'sip', 5432 => 'postgresql',
			5353 => 'mdns', 5900 => 'vnc', 6379 => 'redis', 8006 => 'proxmox', 8080 => 'http-proxy',
			8443 => 'https-alt', 9000 => 'http-alt', 9100 => 'jetdirect', 27017 => 'mongodb',
		];
		return $known[$port] ?? '';
	}

	// ---------------------------------------------------------------- tls / http

	public function tls(string $host, int $port = 443): array {
		$host = $this->reach($host);
		$port = max(1, min(65535, $port));
		$context = stream_context_create(['ssl' => [
			'capture_peer_cert' => true,
			'capture_peer_cert_chain' => true,
			'verify_peer' => false,
			'verify_peer_name' => false,
			'SNI_enabled' => true,
			'peer_name' => $host,
		]]);
		$errno = 0;
		$errstr = '';
		$target = str_contains($host, ':') ? '[' . $host . ']' : $host;
		$client = @stream_socket_client('ssl://' . $target . ':' . $port, $errno, $errstr, 8.0, STREAM_CLIENT_CONNECT, $context);
		if ($client === false) {
			return ['host' => $host, 'port' => $port, 'ok' => false, 'error' => $errstr ?: 'TLS handshake failed'];
		}
		$params = stream_context_get_params($client);
		$meta = stream_get_meta_data($client);
		@fclose($client);

		$cert = $params['options']['ssl']['peer_certificate'] ?? null;
		if ($cert === null) {
			return ['host' => $host, 'port' => $port, 'ok' => false, 'error' => $this->l->t('No certificate presented')];
		}
		$parsed = openssl_x509_parse($cert) ?: [];
		$sans = [];
		if (!empty($parsed['extensions']['subjectAltName'])) {
			foreach (explode(',', $parsed['extensions']['subjectAltName']) as $entry) {
				$entry = trim($entry);
				if (str_starts_with($entry, 'DNS:')) {
					$sans[] = substr($entry, 4);
				}
			}
		}
		$chain = [];
		foreach ($params['options']['ssl']['peer_certificate_chain'] ?? [] as $link) {
			$info = openssl_x509_parse($link) ?: [];
			$chain[] = [
				'subject' => $info['subject']['CN'] ?? ($info['name'] ?? ''),
				'issuer' => $info['issuer']['CN'] ?? '',
				'validTo' => isset($info['validTo_time_t']) ? (int)$info['validTo_time_t'] : null,
			];
		}
		$validTo = isset($parsed['validTo_time_t']) ? (int)$parsed['validTo_time_t'] : null;

		return [
			'host' => $host,
			'port' => $port,
			'ok' => true,
			'subject' => $parsed['subject']['CN'] ?? '',
			'issuer' => $parsed['issuer']['CN'] ?? ($parsed['issuer']['O'] ?? ''),
			'serial' => $parsed['serialNumberHex'] ?? ($parsed['serialNumber'] ?? ''),
			'signatureType' => $parsed['signatureTypeSN'] ?? '',
			'validFrom' => isset($parsed['validFrom_time_t']) ? (int)$parsed['validFrom_time_t'] : null,
			'validTo' => $validTo,
			'daysLeft' => $validTo !== null ? (int)floor(($validTo - time()) / 86400) : null,
			'expired' => $validTo !== null && $validTo < time(),
			'sans' => $sans,
			'chain' => $chain,
			'protocol' => $meta['crypto']['protocol'] ?? '',
			'cipher' => $meta['crypto']['cipher_name'] ?? '',
		];
	}

	/**
	 * The address a reference on a page means (RFC 3986 5.2), without its
	 * fragment, which is never sent.
	 */
	private static function resolveUrl(string $base, string $ref): string {
		$ref = explode('#', trim($ref), 2)[0];
		if (preg_match('#^[a-z][a-z0-9+.-]*:#i', $ref) === 1) {
			return $ref;
		}
		$b = parse_url($base) ?: [];
		$scheme = $b['scheme'] ?? 'https';
		if (str_starts_with($ref, '//')) {
			return $scheme . ':' . $ref;
		}
		$root = $scheme . '://' . ($b['host'] ?? '') . (isset($b['port']) ? ':' . $b['port'] : '');
		$from = $b['path'] ?? '/';
		[$path, $query] = array_pad(explode('?', $ref, 2), 2, null);
		if ($path === '') {
			$query ??= $b['query'] ?? null;
			return $root . $from . ($query !== null ? '?' . $query : '');
		}
		if ($path[0] !== '/') {
			$path = substr($from, 0, (int)strrpos($from, '/')) . '/' . $path;
		}
		// Dots out (5.2.4): "." is here, ".." one up, never above the top.
		$out = [];
		$parts = explode('/', substr($path, 1));
		$last = end($parts);
		foreach ($parts as $part) {
			if ($part === '..') {
				array_pop($out);
			} elseif ($part !== '.') {
				$out[] = $part;
			}
		}
		if ($last === '.' || $last === '..') {
			$out[] = '';
		}
		return $root . '/' . implode('/', $out) . ($query !== null ? '?' . $query : '');
	}

	/** Follow an HTTP(S) URL and report every hop plus the final headers. */
	public function http(string $url, int $maxRedirects = 5): array {
		if (!preg_match('#^https?://#i', $url)) {
			$url = 'https://' . $url;
		}
		if (filter_var($url, FILTER_VALIDATE_URL) === false) {
			throw new \InvalidArgumentException('Not a valid URL');
		}
		$this->reach((string)parse_url($url, PHP_URL_HOST));

		$chain = [];
		$current = $url;
		$headers = [];
		for ($hop = 0; $hop <= $maxRedirects; $hop++) {
			$context = stream_context_create([
				'http' => ['method' => 'GET', 'follow_location' => 0, 'timeout' => 10, 'ignore_errors' => true, 'header' => "User-Agent: NetBase (Nextcloud)\r\nAccept: */*\r\n"],
				'ssl' => ['verify_peer' => true, 'verify_peer_name' => true],
			]);
			$started = microtime(true);
			$body = @file_get_contents($current, false, $context, 0, 4096);
			$raw = $http_response_header ?? [];
			$ms = round((microtime(true) - $started) * 1000, 1);
			$status = 0;
			$headers = [];
			foreach ($raw as $line) {
				if (preg_match('#^HTTP/[\d.]+\s+(\d{3})#', $line, $m)) {
					$status = (int)$m[1];
					$headers = [];
					continue;
				}
				$parts = explode(':', $line, 2);
				if (count($parts) === 2) {
					$headers[strtolower(trim($parts[0]))] = trim($parts[1]);
				}
			}
			// No HTTP response line at all (status 0) means nothing answered —
			// connection refused, timed out, DNS or TLS failed. Say so, instead of
			// returning an empty result that reads as a reachable server missing
			// every security header.
			if ($status === 0) {
				throw new \RuntimeException($this->l->t('Could not connect to %s — no response (refused, timed out, or TLS/DNS failed).', [(string)parse_url($current, PHP_URL_HOST)]));
			}
			$chain[] = ['url' => $current, 'status' => $status, 'ms' => $ms, 'server' => $headers['server'] ?? ''];
			if ($status >= 300 && $status < 400 && !empty($headers['location'])) {
				$next = self::resolveUrl($current, $headers['location']);
				if (!preg_match('#^https?://#i', $next)) {
					// An address of another kind (an app's own, mail) is where the following ends.
					break;
				}
				// A redirect target is validated too, so a page cannot bounce the
				// fetch onto a loopback or internal address (SSRF).
				$this->reach((string)parse_url($next, PHP_URL_HOST));
				$current = $next;
				continue;
			}
			break;
		}

		$security = [];
		foreach (['strict-transport-security', 'content-security-policy', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy'] as $header) {
			$security[$header] = $headers[$header] ?? null;
		}
		return ['url' => $url, 'chain' => $chain, 'headers' => $headers, 'security' => $security];
	}

	// ---------------------------------------------------------------- utilities

	/** Subnet maths for IPv4 and IPv6. */
	public function subnet(string $input): array {
		$input = trim($input);
		if (!str_contains($input, '/')) {
			$input .= filter_var($input, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) ? '/64' : '/24';
		}
		[$address, $bits] = array_map('trim', explode('/', $input, 2));
		if (filter_var($bits, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) && filter_var($address, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
			$bits = self::maskBits($bits);
		}
		// Anything that is not a number is refused as one out of range is; read
		// as a number it would be 0, and 0 is every address there is.
		$bits = preg_match('/^\d{1,3}$/', (string)$bits) === 1 ? (int)$bits : -1;

		if (filter_var($address, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
			if ($bits < 0 || $bits > 32) {
				throw new \InvalidArgumentException('Prefix length must be 0-32');
			}
			$long = ip2long($address);
			$mask = $bits === 0 ? 0 : (-1 << (32 - $bits)) & 0xFFFFFFFF;
			$network = $long & $mask;
			$broadcast = $network | (~$mask & 0xFFFFFFFF);
			$size = 2 ** (32 - $bits);
			return [
				'family' => 'IPv4',
				'address' => $address,
				'cidr' => $bits,
				'netmask' => long2ip($mask),
				'wildcard' => long2ip(~$mask & 0xFFFFFFFF),
				'network' => long2ip($network),
				'broadcast' => long2ip($broadcast),
				'firstHost' => $size > 2 ? long2ip($network + 1) : long2ip($network),
				'lastHost' => $size > 2 ? long2ip($broadcast - 1) : long2ip($broadcast),
				'hosts' => $size > 2 ? $size - 2 : $size,
				'total' => $size,
				'private' => filter_var($address, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE) === false,
				'range' => long2ip($network) . ' – ' . long2ip($broadcast),
			];
		}

		if (filter_var($address, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6)) {
			if ($bits < 0 || $bits > 128) {
				throw new \InvalidArgumentException('Prefix length must be 0-128');
			}
			$packed = inet_pton($address);
			$maskBytes = '';
			for ($i = 0; $i < 16; $i++) {
				$remaining = $bits - $i * 8;
				$maskBytes .= chr($remaining >= 8 ? 0xFF : ($remaining <= 0 ? 0x00 : (0xFF << (8 - $remaining)) & 0xFF));
			}
			$network = $packed & $maskBytes;
			$last = $network | ~$maskBytes;
			return [
				'family' => 'IPv6',
				'address' => inet_ntop($packed),
				'cidr' => $bits,
				'network' => inet_ntop($network),
				'lastHost' => inet_ntop($last),
				'total' => $bits >= 64 ? number_format(2 ** (128 - $bits)) : '2^' . (128 - $bits),
				'range' => inet_ntop($network) . ' – ' . inet_ntop($last),
				'private' => str_starts_with(strtolower($address), 'fd') || str_starts_with(strtolower($address), 'fc') || str_starts_with(strtolower($address), 'fe80'),
			];
		}

		throw new \InvalidArgumentException('Not an IP address');
	}

	/** The prefix length a mask such as 255.255.255.0 stands for, or -1 when its ones do not all come first. */
	private static function maskBits(string $mask): int {
		$ones = rtrim(sprintf('%032b', ip2long($mask)), '0');
		return str_contains($ones, '0') ? -1 : strlen($ones);
	}

	/** Wake-on-LAN magic packet. */
	public function wakeOnLan(string $mac, string $broadcast = '255.255.255.255', int $port = 9): array {
		$hex = strtoupper(preg_replace('/[^0-9A-Fa-f]/', '', $mac) ?? '');
		if (strlen($hex) !== 12) {
			throw new \InvalidArgumentException('Not a MAC address');
		}
		if (filter_var($broadcast, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) === false) {
			throw new \InvalidArgumentException('Not a broadcast address');
		}
		$packet = str_repeat("\xFF", 6) . str_repeat(hex2bin($hex), 16);
		if (!$this->discovery->hasSockets()) {
			// A magic packet goes to a broadcast address, and SO_BROADCAST can
			// only be set through ext-sockets.
			return ['sent' => false, 'error' => $this->l->t('Wake-on-LAN needs the PHP sockets extension, which is not installed')];
		}
		$sock = @socket_create(AF_INET, SOCK_DGRAM, SOL_UDP);
		if ($sock === false) {
			return ['sent' => false, 'error' => $this->l->t('Could not open a UDP socket')];
		}
		@socket_set_option($sock, SOL_SOCKET, SO_BROADCAST, 1);
		$sent = @socket_sendto($sock, $packet, strlen($packet), 0, $broadcast, max(1, min(65535, $port)));
		socket_close($sock);
		return ['sent' => $sent !== false, 'mac' => strtolower(implode(':', str_split(strtolower($hex), 2))), 'broadcast' => $broadcast, 'port' => $port];
	}

	/** This server's own network picture. */
	public function serverInfo(): array {
		$listeners = [];
		if ($this->exec->available('ss')) {
			$result = $this->exec->run('ss', ['-tulnp'], 8.0);
			$listeners = array_slice(array_filter(explode("\n", $result['stdout'])), 0, 200);
		} elseif ($this->exec->available('netstat')) {
			$result = $this->exec->run('netstat', ['-tuln'], 8.0);
			$listeners = array_slice(array_filter(explode("\n", $result['stdout'])), 0, 200);
		}

		$resolvers = [];
		foreach (@file('/etc/resolv.conf') ?: [] as $line) {
			if (preg_match('/^\s*nameserver\s+(\S+)/', $line, $m)) {
				$resolvers[] = $m[1];
			}
		}

		return [
			'hostname' => gethostname(),
			'interfaces' => $this->discovery->interfaces(),
			'defaultRoute' => $this->discovery->defaultRoute(),
			'resolvers' => $resolvers,
			'listeners' => $listeners,
			'neighbours' => count($this->discovery->neighbours()),
		];
	}
	// ---------------------------------------------------------------- extras

	/**
	 * Which TLS versions a server will actually negotiate.
	 *
	 * A certificate that is valid says nothing about whether the server still
	 * answers to TLS 1.0, which is what an auditor asks about.
	 *
	 * @return array<string, mixed>
	 */
	public function tlsVersions(string $host, int $port = 443, float $timeout = 5.0): array {
		$host = $this->reach($host);
		$port = max(1, min(65535, $port));
		$versions = [
			'TLSv1.0' => STREAM_CRYPTO_METHOD_TLSv1_0_CLIENT,
			'TLSv1.1' => STREAM_CRYPTO_METHOD_TLSv1_1_CLIENT,
			'TLSv1.2' => STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT,
		];
		if (defined('STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT')) {
			$versions['TLSv1.3'] = STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT;
		}

		$results = [];
		$reached = false;
		foreach ($versions as $name => $method) {
			$context = stream_context_create(['ssl' => [
				'verify_peer' => false, 'verify_peer_name' => false, 'SNI_enabled' => true,
				'peer_name' => $host, 'crypto_method' => $method, 'security_level' => 0,
			]]);
			$errno = 0;
			$errstr = '';
			$target = str_contains($host, ':') && filter_var($host, FILTER_VALIDATE_IP) !== false ? '[' . $host . ']' : $host;
			$client = @stream_socket_client('tcp://' . $target . ':' . $port, $errno, $errstr, $timeout, STREAM_CLIENT_CONNECT, $context);
			$supported = false;
			$cipher = null;
			if ($client !== false) {
				$reached = true;
				stream_set_timeout($client, (int)$timeout);
				if (@stream_socket_enable_crypto($client, true, $method) === true) {
					$supported = true;
					$meta = stream_get_meta_data($client);
					$cipher = $meta['crypto']['cipher_name'] ?? null;
				}
				@fclose($client);
			}
			$results[$name] = ['supported' => $supported, 'cipher' => $cipher];
		}
		// A host that was never reached has refused no version of TLS.
		if (!$reached) {
			throw new \RuntimeException($this->l->t('Could not connect to %s — no response (refused, timed out, or TLS/DNS failed).', [$host]));
		}

		$findings = [];
		foreach (['TLSv1.0', 'TLSv1.1'] as $old) {
			if (($results[$old]['supported'] ?? false) === true) {
				$findings[] = ['level' => 'warn', 'area' => 'TLS', 'text' => $this->l->t('%s is still accepted. Browsers and payment rules dropped it years ago.', [$old])];
			}
		}
		if (($results['TLSv1.2']['supported'] ?? false) === false && ($results['TLSv1.3']['supported'] ?? false) === false) {
			$findings[] = ['level' => 'bad', 'area' => 'TLS', 'text' => $this->l->t('Neither TLS 1.2 nor TLS 1.3 could be negotiated. Modern clients cannot connect.')];
		} elseif ($findings === []) {
			$findings[] = ['level' => 'ok', 'area' => 'TLS', 'text' => $this->l->t('Only current TLS versions are accepted.')];
		}
		return ['host' => $host, 'port' => $port, 'versions' => $results, 'findings' => $findings];
	}

	// NETBASE-STORE-REMOVED: TCP ping
// 	/**
// 	 * Latency measured by opening a TCP connection, for the many hosts and
// 	 * networks that drop ICMP but answer on a port.
// 	 *
// 	 * @return array<string, mixed>
// 	 */
// 	public function tcpPing(string $host, int $port = 443, int $count = 5, float $timeout = 3.0): array {
// 		$host = $this->validateHost($host);
// 		$port = max(1, min(65535, $port));
// 		$count = max(1, min(20, $count));
// 		$target = str_contains($host, ':') && filter_var($host, FILTER_VALIDATE_IP) !== false ? '[' . $host . ']' : $host;
// 		$times = [];
// 		$failures = 0;
// 		for ($i = 0; $i < $count; $i++) {
// 			$errno = 0;
// 			$errstr = '';
// 			$started = microtime(true);
// 			$socket = @stream_socket_client('tcp://' . $target . ':' . $port, $errno, $errstr, $timeout);
// 			if ($socket === false) {
// 				$failures++;
// 			} else {
// 				$times[] = round((microtime(true) - $started) * 1000, 2);
// 				@fclose($socket);
// 			}
// 			if ($i < $count - 1) {
// 				usleep(200000);
// 			}
// 		}
// 		sort($times);
// 		$stats = [];
// 		if ($times !== []) {
// 			$sum = array_sum($times);
// 			$stats = [
// 				'min' => $times[0],
// 				'max' => $times[count($times) - 1],
// 				'avg' => round($sum / count($times), 2),
// 				'median' => $times[intdiv(count($times), 2)],
// 			];
// 		}
// 		return [
// 			'host' => $host, 'port' => $port, 'sent' => $count, 'received' => count($times),
// 			'loss' => round($failures / $count * 100, 1), 'times' => $times, 'stats' => $stats,
// 			'service' => $this->serviceName($port),
// 		];
// 	}

	// NETBASE-STORE-REMOVED: path MTU discovery
// 	/**
// 	 * The largest packet that reaches a host without fragmentation.
// 	 *
// 	 * A path that silently drops big packets is the classic cause of "the page
// 	 * starts loading and then stops", and nothing else finds it quickly.
// 	 *
// 	 * @return array<string, mixed>
// 	 */
// 	public function mtuDiscover(string $host, int $low = 1200, int $high = 1472): array {
// 		$host = $this->validateHost($host);
// 		if (!$this->exec->available('ping')) {
// 			return ['host' => $host, 'available' => false, 'mtu' => null];
// 		}
// 		// 1472 bytes of payload plus 28 of header is the standard 1500-byte
// 		// Ethernet MTU, which is the ceiling worth searching for.
// 		$low = max(548, min(8972, $low));
// 		$high = max($low, min(8972, $high));
// 		$best = null;
// 		// Binary search over the payload size; 28 bytes of IP and ICMP header
// 		// sit on top of it.
// 		while ($low <= $high) {
// 			$middle = intdiv($low + $high, 2);
// 			$result = $this->exec->run('ping', ['-c', '1', '-W', '2', '-M', 'do', '-s', (string)$middle, '-n', $host], 6.0);
// 			$ok = $result['code'] === 0;
// 			if ($ok) {
// 				$best = $middle;
// 				$low = $middle + 1;
// 			} else {
// 				$high = $middle - 1;
// 			}
// 		}
// 		return [
// 			'host' => $host,
// 			'available' => true,
// 			'payload' => $best,
// 			'mtu' => $best !== null ? $best + 28 : null,
// 			'findings' => [$best === null
// 				? ['level' => 'warn', 'area' => 'MTU', 'text' => $this->l->t('No packet size in the range got through. The host may be dropping ICMP entirely.')]
// 				: ($best + 28 < 1500
// 					? ['level' => 'warn', 'area' => 'MTU', 'text' => $this->l->t('The path carries at most %d bytes, below the usual 1500. Tunnels and PPPoE links do this, and it breaks large transfers when routers stay quiet about it.', [$best + 28])]
// 					: ['level' => 'ok', 'area' => 'MTU', 'text' => $this->l->t('The full 1500-byte path is clear.')])],
// 		];
// 	}

	/**
	 * Split a network into equal smaller ones — the everyday VLAN question.
	 *
	 * @return array<string, mixed>
	 */
	public function subnetSplit(string $cidr, int $newPrefix): array {
		$base = $this->subnet($cidr);
		if (($base['family'] ?? '') !== 'IPv4') {
			throw new \InvalidArgumentException('Splitting is available for IPv4 networks');
		}
		$oldPrefix = (int)$base['cidr'];
		if ($newPrefix <= $oldPrefix || $newPrefix > 32) {
			throw new \InvalidArgumentException($this->l->t('The new prefix must be longer than /%d and at most /32', [$oldPrefix]));
		}
		$count = 2 ** ($newPrefix - $oldPrefix);
		if ($count > 1024) {
			throw new \InvalidArgumentException($this->l->t('That would make %d networks; split into 1024 or fewer', [$count]));
		}
		$size = 2 ** (32 - $newPrefix);
		$start = ip2long((string)$base['network']);
		$out = [];
		for ($i = 0; $i < $count; $i++) {
			$networkLong = $start + $i * $size;
			$broadcastLong = $networkLong + $size - 1;
			$out[] = [
				'cidr' => long2ip($networkLong) . '/' . $newPrefix,
				'network' => long2ip($networkLong),
				'firstHost' => $size > 2 ? long2ip($networkLong + 1) : long2ip($networkLong),
				'lastHost' => $size > 2 ? long2ip($broadcastLong - 1) : long2ip($broadcastLong),
				'broadcast' => long2ip($broadcastLong),
				'hosts' => $size > 2 ? $size - 2 : $size,
			];
		}
		return ['from' => $base['network'] . '/' . $oldPrefix, 'newPrefix' => $newPrefix, 'count' => $count, 'subnets' => $out];
	}

	/**
	 * Turn a list of addresses, ranges and networks into the shortest set of
	 * CIDR blocks that covers exactly the same addresses.
	 *
	 * @return array<string, mixed>
	 */
	public function subnetAggregate(string $input): array {
		$ranges = [];
		foreach (preg_split('/[\s,]+/', trim($input)) ?: [] as $entry) {
			if ($entry === '') {
				continue;
			}
			if (str_contains($entry, '/')) {
				$parsed = $this->subnet($entry);
				if (($parsed['family'] ?? '') !== 'IPv4') {
					throw new \InvalidArgumentException('Aggregation is available for IPv4');
				}
				$ranges[] = [ip2long((string)$parsed['network']), ip2long((string)$parsed['broadcast'])];
				continue;
			}
			if (str_contains($entry, '-')) {
				[$from, $to] = array_map('trim', explode('-', $entry, 2));
				if (filter_var($from, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) === false || filter_var($to, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) === false) {
					throw new \InvalidArgumentException($this->l->t('Not an IPv4 range: %s', [$entry]));
				}
				$ranges[] = [min(ip2long($from), ip2long($to)), max(ip2long($from), ip2long($to))];
				continue;
			}
			if (filter_var($entry, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) === false) {
				throw new WordedInvalidArgumentException('Not an IPv4 address: %s', [$entry]);
			}
			$ranges[] = [ip2long($entry), ip2long($entry)];
		}
		if ($ranges === []) {
			throw new \InvalidArgumentException('Nothing to aggregate');
		}

		sort($ranges);
		$merged = [];
		foreach ($ranges as $range) {
			$last = count($merged) - 1;
			if ($last >= 0 && $range[0] <= $merged[$last][1] + 1) {
				$merged[$last][1] = max($merged[$last][1], $range[1]);
				continue;
			}
			$merged[] = $range;
		}

		$blocks = [];
		$total = 0;
		foreach ($merged as [$start, $end]) {
			$total += $end - $start + 1;
			while ($start <= $end) {
				// The biggest block that both starts here and fits.
				$maxSize = 0;
				while (($start % (2 ** ($maxSize + 1))) === 0 && (2 ** ($maxSize + 1)) <= ($end - $start + 1)) {
					$maxSize++;
				}
				$blocks[] = long2ip($start) . '/' . (32 - $maxSize);
				$start += 2 ** $maxSize;
			}
		}
		return [
			'input' => count($ranges), 'ranges' => array_map(static fn ($r) => long2ip($r[0]) . ' - ' . long2ip($r[1]), $merged),
			'blocks' => $blocks, 'addresses' => $total,
		];
	}

	/** "22,80,443,8000-8010" or "top" into a list of port numbers. */
	public function expandPorts(string $input, int $limit = 1024): array {
		$ports = [];
		foreach (preg_split('/[\s,]+/', trim($input)) ?: [] as $part) {
			if ($part === '') {
				continue;
			}
			if (preg_match('/^(\d+)\s*-\s*(\d+)$/', $part, $m)) {
				$from = max(1, (int)$m[1]);
				$to = min(65535, (int)$m[2]);
				for ($port = $from; $port <= $to && count($ports) < $limit; $port++) {
					$ports[$port] = true;
				}
				continue;
			}
			$port = (int)$part;
			if ($port > 0 && $port < 65536) {
				$ports[$port] = true;
			}
			if (count($ports) >= $limit) {
				break;
			}
		}
		$list = array_keys($ports);
		sort($list);
		return array_slice($list, 0, $limit);
	}

	/** What the security headers of an HTTP response add up to. */
	public function httpFindings(array $http): array {
		$headers = $http['headers'] ?? [];
		$security = $http['security'] ?? [];
		$findings = [];
		$final = end($http['chain']) ?: [];
		$url = (string)($final['url'] ?? ($http['url'] ?? ''));
		if (str_starts_with($url, 'https://')) {
			if (empty($security['strict-transport-security'])) {
				$findings[] = ['level' => 'warn', 'area' => 'HSTS', 'text' => $this->l->t('No Strict-Transport-Security header, so a first visit can still be pushed to plain HTTP.')];
			} else {
				$findings[] = ['level' => 'ok', 'area' => 'HSTS', 'text' => $this->l->t('Strict-Transport-Security is set: %s', [(string)$security['strict-transport-security']])];
			}
		}
		if (empty($security['content-security-policy'])) {
			$findings[] = ['level' => 'info', 'area' => 'CSP', 'text' => $this->l->t('No Content-Security-Policy header.')];
		}
		if (empty($security['x-content-type-options'])) {
			$findings[] = ['level' => 'info', 'area' => 'Headers', 'text' => $this->l->t('No X-Content-Type-Options: nosniff header.')];
		}
		if (!empty($headers['server']) && preg_match('/\d+\.\d+/', (string)$headers['server'])) {
			$findings[] = ['level' => 'info', 'area' => 'Server', 'text' => $this->l->t('The Server header gives the exact version: %s', [(string)$headers['server']])];
		}
		foreach ($http['chain'] ?? [] as $hop) {
			if (str_starts_with((string)$hop['url'], 'http://') && count($http['chain']) === 1) {
				$findings[] = ['level' => 'warn', 'area' => 'HTTP', 'text' => $this->l->t('This URL served content over plain HTTP without redirecting to HTTPS.')];
			}
		}
		return $findings;
	}
}
