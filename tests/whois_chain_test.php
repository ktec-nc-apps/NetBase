<?php
/**
 * Regression test: a WHOIS lookup asked on from server to server.
 *
 * IANA names the registry, the registry names the registrar's server, and the
 * last of them may be down, may not know the name, may not be a server at all
 * (ARIN names rwhois servers, on another port), or may answer in Latin-1. What
 * the registry said is still the answer then.
 *
 * The servers are played here: nothing is sent out and no Nextcloud is needed.
 *
 * Run: php tests/whois_chain_test.php
 */
namespace OCP {
	if (!interface_exists(IConfig::class)) { interface IConfig {} }
}

namespace OCA\NetBase\Service {
	function gethostbynamel(string $name) { return ['192.0.2.43']; }
	function dns_get_record(string $name, int $type) { return []; }
	/** A server that says what $GLOBALS['whois'] has for it; one without an entry is down. */
	function stream_socket_client(string $address, &$errno = null, &$errstr = null, ?float $timeout = null) {
		$host = preg_replace('#^tcp://(.*):43$#', '$1', $address);
		if (!isset($GLOBALS['whois'][$host])) { $errstr = 'Connection refused'; return false; }
		[$ours, $theirs] = stream_socket_pair(STREAM_PF_UNIX, STREAM_SOCK_STREAM, 0);
		// Lines end with CRLF on the wire (RFC 3912 2).
		fwrite($theirs, str_replace("\n", "\r\n", $GLOBALS['whois'][$host]));
		stream_socket_shutdown($theirs, STREAM_SHUT_WR);
		$GLOBALS['keep'][] = $theirs;
		return $ours;
	}
}

namespace {
	use OCA\NetBase\Service\L10nService;
	use OCA\NetBase\Service\ToolService;

	foreach (['ToolService', 'L10nService'] as $c) { require __DIR__ . "/../lib/Service/$c.php"; }
	class Words extends L10nService { public function __construct() {} public function t(string $s, array $p = []): string { return $p === [] ? $s : vsprintf($s, $p); } }
	class Settings implements \OCP\IConfig { public function getAppValue($a, $k, $d = '') { return $d; } }

	$tools = (new ReflectionClass(ToolService::class))->newInstanceWithoutConstructor();
	(new ReflectionProperty(ToolService::class, 'config'))->setValue($tools, new Settings());
	(new ReflectionProperty(ToolService::class, 'l'))->setValue($tools, new Words());

	$fail = 0;
	$check = static function (string $name, bool $ok, $got = '') use (&$fail): void {
		echo ($ok ? 'PASS' : 'FAIL') . "  $name" . ($ok ? '' : '  (' . (is_string($got) ? $got : json_encode($got, JSON_INVALID_UTF8_SUBSTITUTE)) . ')') . "\n";
		if (!$ok) { $fail++; }
	};
	$ask = static function (string $query, array $servers) use ($tools): array {
		$GLOBALS['whois'] = $servers;
		try {
			return $tools->whois($query);
		} catch (\Throwable $e) {
			return ['chain' => [], 'fields' => [], 'available' => null, 'thrown' => $e->getMessage()];
		}
	};

	$iana = "domain:       COM\n\nrefer:        whois.verisign-grs.com\n\nstatus:       ACTIVE\n";
	$registry = static fn (string $registrar): string => "   Domain Name: EXAMPLE.COM\n   Registrar WHOIS Server: $registrar\n   Updated Date: 2026-01-02T00:00:00Z\n"
		. "   Creation Date: 1995-08-14T04:00:00Z\n   Registry Expiry Date: 2027-08-13T04:00:00Z\n   Registrar: Example Registrar, Inc.\n   Name Server: A.IANA-SERVERS.NET\n";
	$known = ['registrar' => 'Example Registrar, Inc.', 'created' => '1995-08-14T04:00:00Z', 'updated' => '2026-01-02T00:00:00Z', 'expires' => '2027-08-13T04:00:00Z', 'nameservers' => 'a.iana-servers.net'];
	$sorted = static function (array $a): array { ksort($a); return $a; };

	$r = $ask('example.com', ['whois.iana.org' => $iana, 'whois.verisign-grs.com' => $registry('whois.registrar.example'),
		'whois.registrar.example' => "Domain Name: example.com\nRegistrar: Example Registrar, Inc.\nRegistrant Organization: Example Ltd.\n"]);
	$check('the registrar has the last word', ($r['fields']['registrant'] ?? '') === 'Example Ltd.' && count($r['chain']) === 3 && $r['available'] === false, $r);

	$r = $ask('example.com', ['whois.iana.org' => $iana, 'whois.verisign-grs.com' => $registry('whois.registrar.example')]);
	$check('with the registrar down, the registry\'s answer is shown', $sorted($r['fields']) === $sorted($known), $r['fields']);

	$r = $ask('example.com', ['whois.iana.org' => $iana, 'whois.verisign-grs.com' => $registry('whois.registrar.example'), 'whois.registrar.example' => "No match for domain \"EXAMPLE.COM\".\n"]);
	$check('a registrar that does not know the name does not make it free', $r['available'] === false && $sorted($r['fields']) === $sorted($known), $r);

	foreach (['http://www.registrar.example/whois', 'whois.registrar_example.com'] as $odd) {
		$r = $ask('example.com', ['whois.iana.org' => $iana, 'whois.verisign-grs.com' => $registry($odd)]);
		$check("a registrar's server written as $odd does not end the lookup", $sorted($r['fields']) === $sorted($known), $r['thrown'] ?? $r);
	}

	$r = $ask('nosuch.com', ['whois.iana.org' => $iana, 'whois.verisign-grs.com' => "No match for domain \"NOSUCH.COM\".\n"]);
	$check('a name the registry has not got is free', $r['available'] === true && $r['fields'] === [], $r);
	$r = $ask('example.com', ['whois.iana.org' => $iana]);
	$check('with the registry down nothing is claimed', $r['available'] === false && $r['fields'] === [], $r);

	// ARIN's shape, with a referral to an rwhois server that does not speak WHOIS.
	$r = $ask('192.0.2.1', ['whois.iana.org' => "refer:        whois.arin.net\n\ninetnum:      192.0.0.0 - 192.255.255.255\norganisation: Administered by ARIN\n",
		'whois.arin.net' => "NetRange:       192.0.2.0 - 192.0.2.255\nCIDR:           192.0.2.0/24\nNetName:        TEST-NET-1\nOrgName:        Example Hosting\nCountry:        US\n\nReferralServer:  rwhois://rwhois.example.net:4321\n"]);
	$check('an address whose holder runs an rwhois server', ($r['fields']['range'] ?? '') === '192.0.2.0 - 192.0.2.255' && ($r['fields']['name'] ?? '') === 'TEST-NET-1', $r);

	// The RIPE Database answers in Latin-1 on port 43
	// (https://docs.db.ripe.net/RIPE-Database-Structure/Character-Encoding/).
	$ripe = static fn (string $org): string => "inetnum:        198.51.100.0 - 198.51.100.255\nnetname:        TEST-NET-2\norg-name:       $org\ncountry:        DE\n";
	$iana = "refer:        whois.ripe.net\n";
	$r = $ask('198.51.100.1', ['whois.iana.org' => $iana, 'whois.ripe.net' => $ripe("Stadtwerke M\xfcnchen")]);
	$check('Latin-1 is read as Latin-1', ($r['fields']['org'] ?? '') === 'Stadtwerke München' && str_contains(end($r['chain'])['response'], 'München'), $r);
	$r = $ask('198.51.100.1', ['whois.iana.org' => $iana, 'whois.ripe.net' => $ripe('株式会社例')]);
	$check('and UTF-8 as UTF-8', ($r['fields']['org'] ?? '') === '株式会社例', $r);

	echo $fail === 0 ? "\nall good\n" : "\n$fail failed\n";
	exit($fail === 0 ? 0 : 1);
}
