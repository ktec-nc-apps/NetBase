<?php
/**
 * Regression test: what MailService reads out of a domain's mail records.
 *
 * The records come from a table in here instead of the DNS. What is right is
 * taken from the standards: blocklists RFC 5782, SPF RFC 7208, DKIM RFC 6376.
 *
 * Run: php tests/mail_domain_test.php
 */
namespace OCP { if (!interface_exists(IL10N::class)) { interface IL10N {} } }
namespace Psr\Log { if (!interface_exists(LoggerInterface::class)) { interface LoggerInterface {} } }

namespace OCA\NetBase\Service {
	/** The DNS: name and type to values, [] for a name that is not there, false for no answer. */
	function dns_get_record(string $name, int $type = DNS_ANY): array|false {
		$GLOBALS['asked'] = ($GLOBALS['asked'] ?? 0) + 1;
		$values = $GLOBALS['dns'][$name][$type === DNS_TXT ? 'TXT' : 'A'] ?? ($GLOBALS['dns'][$name] ?? []);
		if (!is_array($values) || !array_is_list($values)) {
			return $values === false ? false : [];
		}
		return array_map(static fn (string $v): array => $type === DNS_TXT ? ['txt' => $v, 'entries' => [$v]] : ['ip' => $v], $values);
	}
}

namespace {
	use OCA\NetBase\Service\L10nService;
	use OCA\NetBase\Service\MailService;

	foreach (['L10nService', 'MailService'] as $c) { require __DIR__ . "/../lib/Service/$c.php"; }
	class Words extends L10nService { public function __construct() {} public function t(string $s, array $p = []): string { return $p === [] ? $s : vsprintf($s, $p); } }
	$mail = (new ReflectionClass(MailService::class))->newInstanceWithoutConstructor();
	(new ReflectionProperty(MailService::class, 'l'))->setValue($mail, new Words());

	$fail = 0;
	$check = static function (string $name, bool $ok, $got = '') use (&$fail): void {
		echo ($ok ? 'PASS' : 'FAIL') . "  $name" . ($ok ? '' : '  (' . json_encode($got) . ')') . "\n";
		if (!$ok) { $fail++; }
	};

	// ---- blocklists. Every list names 127.0.0.2 so that it can be tried, and
	// never 127.0.0.1 (RFC 5782 5); what it answers is in 127.0.0.0/8 (2.3).
	$answers = [
		'zen.spamhaus.org' => [[], []], //                       hides itself from a public resolver
		'bl.spamcop.net' => [['127.0.0.2'], ['127.0.0.2']], //   lists the address
		'b.barracudacentral.org' => [[], ['127.0.0.2']], //      does not list it
		'dnsbl.sorbs.net' => [['198.51.100.7'], ['198.51.100.7']], // a domain someone else has now
		'psbl.surriel.com' => [false, false], //                 does not answer
		'all.s5h.net' => [['127.255.255.254'], ['127.255.255.254']], // says it refuses
		'dnsbl-1.uceprotect.net' => [['127.0.0.2'], ['127.0.0.2']],
	];
	$dns = [];
	foreach ($answers as $zone => [$address, $test]) {
		$dns["5.2.0.192.$zone"] = ['A' => $address];
		$dns["2.0.0.127.$zone"] = ['A' => $test];
	}
	$dns['1.0.0.127.dnsbl-1.uceprotect.net'] = ['A' => ['127.0.0.2']]; // names every address there is
	$got = [];
	foreach ($mail->blocklists('192.0.2.5') as $r) {
		$got[$r['zone']] = $r['listed'] ? 'listed' : ($r['blocked'] ? 'no answer' : 'clean');
	}
	$check('a list that names the address, and one that does not', $got['bl.spamcop.net'] === 'listed' && $got['b.barracudacentral.org'] === 'clean', $got);
	$check('a list that refuses in so many words', $got['all.s5h.net'] === 'no answer', $got);
	$check('a list that does not know its own test entry has not said the address is clean', $got['zen.spamhaus.org'] === 'no answer', $got);
	$check('nor has one that does not answer', $got['psbl.surriel.com'] === 'no answer', $got);
	$check('an address outside 127.0.0.0/8 is not a listing', $got['dnsbl.sorbs.net'] === 'no answer', $got);
	$check('a list that names every address says nothing about this one', $got['dnsbl-1.uceprotect.net'] === 'no answer', $got);

	// ---- DKIM: "v=" may be left out (RFC 6376 3.6.1)

	$key = openssl_pkey_get_details(openssl_pkey_new(['private_key_bits' => 2048]))['key'];
	$p = preg_replace('/-----[^-]+-----|\s/', '', $key);
	$dns = [
		's1._domainkey.example.com' => ['TXT' => ["k=rsa; p=$p"]],
		's2._domainkey.example.com' => ['TXT' => ["v=DKIM1; k=rsa; p=$p"]],
		'k1._domainkey.example.com' => ['TXT' => ["v=DKIM2; p=$p"]], // another version is to be left alone
		'mail._domainkey.example.com' => ['TXT' => ['v=spf1 -all']], //    a wildcard record
	];
	$findings = [];
	$got = (new ReflectionMethod(MailService::class, 'dkim'))->invokeArgs($mail, ['example.com', [], &$findings]);
	$got = array_column($got, 'bits', 'selector');
	$check('a DKIM key without "v=DKIM1" is found', $got === ['s1' => 2048, 's2' => 2048], $got);

	// ---- SPF

	$spf = static function (string $record, array $others = []) use ($mail): array {
		$GLOBALS['dns'] = ['example.com' => ['TXT' => [$record]]] + array_map(static fn (string $v): array => ['TXT' => [$v]], $others);
		$findings = [];
		$r = (new ReflectionMethod(MailService::class, 'spf'))->invokeArgs($mail, ['example.com', &$findings]);
		return [$r['lookups'], array_values(array_unique(array_column($findings, 'level')))];
	};
	// "redirect" hands the whole question to another record (6.1), its "all" included.
	$got = $spf('v=spf1 redirect=_spf.example.net', ['_spf.example.net' => 'v=spf1 include:a.example.net include:b.example.net ~all',
		'a.example.net' => 'v=spf1 ip4:192.0.2.0/24 ~all', 'b.example.net' => 'v=spf1 ip4:198.51.100.0/24 ~all']);
	$check('a record that redirects to a good one is good, at 3 lookups', $got === [3, ['ok']], $got);
	$got = $spf('v=spf1 redirect=_spf.example.net', ['_spf.example.net' => 'v=spf1 ip4:192.0.2.0/24']);
	$check('one that redirects to a record without "all" is not', $got === [1, ['warn', 'ok']], $got);
	$got = $spf('v=spf1 mx -all redirect=_spf.example.net', ['_spf.example.net' => 'v=spf1 a mx ptr ~all']);
	$check('"redirect" next to "all" is ignored', $got === [1, ['ok']], $got);
	// No sign means "+" (4.6.2).
	$got = $spf('v=spf1 mx all');
	$check('"all" without a sign allows everyone, as "+all" does', $got === [1, ['bad', 'ok']], $got);
	// include, a, mx, ptr and exists each cost a lookup (4.6.4), with or without a name or a prefix length (5.3, 5.4).
	$got = $spf('v=spf1 a/24 mx/24 a:www.example.com/24 include:a.example.net -all', ['a.example.net' => 'v=spf1 a mx a/24 mx//64 ptr ip4:192.0.2.1 -all']);
	$check('every term that costs a lookup is counted: 4 here and 5 in the included record', $got[0] === 9, $got);
	$got = $spf('v=spf1 include:a.example.net include:b.example.net -all', ['a.example.net' => 'v=spf1 a mx a:x.example mx:y.example -all', 'b.example.net' => 'v=spf1 a mx a:z.example mx:w.example a:v.example -all']);
	$check('eleven of them are over the limit of ten', $got[0] === 11 && in_array('bad', $got[1], true), $got);
	// A record is somebody else's text: however much it takes in, this server asks for a bounded part of it.
	$many = 'v=spf1 ' . implode(' ', array_map(static fn (int $i): string => "include:n$i.example.net", range(1, 60))) . ' -all';
	$asked = 0;
	$got = $spf($many, array_fill_keys(array_map(static fn (int $i): string => "n$i.example.net", range(1, 60)), 'v=spf1 a -all'));
	$check('a record with 60 includes is over the limit, and not all of them are asked for', $got[0] > 10 && in_array('bad', $got[1], true) && $asked < 20, [$got, $asked]);

	echo $fail === 0 ? "\nall good\n" : "\n$fail failed\n";
	exit($fail === 0 ? 0 : 1);
}
