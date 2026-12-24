<?php
/**
 * Regression test: the subnet calculator, against values worked out with
 * Python's ipaddress module (summarize_address_range, collapse_addresses,
 * ip_interface), not with this code.
 *
 * Run: php tests/subnet_test.php
 */
foreach (['Worded', 'WordedInvalidArgumentException', 'ToolService', 'L10nService'] as $c) { require __DIR__ . "/../lib/Service/$c.php"; }

use OCA\NetBase\Service\L10nService;
use OCA\NetBase\Service\ToolService;

class Words extends L10nService { public function __construct() {} public function t(string $s, array $p = []): string { return $p === [] ? $s : vsprintf($s, $p); } }
$tools = (new ReflectionClass(ToolService::class))->newInstanceWithoutConstructor();
(new ReflectionProperty(ToolService::class, 'l'))->setValue($tools, new Words());

$fail = 0;
$check = static function (string $name, bool $ok, $got = '') use (&$fail): void {
	echo ($ok ? 'PASS' : 'FAIL') . "  $name" . ($ok ? '' : '  (' . (is_string($got) ? $got : json_encode($got)) . ')') . "\n";
	if (!$ok) { $fail++; }
};
$try = static function (callable $f) {
	try { return $f(); } catch (\InvalidArgumentException $e) { return 'refused: ' . $e->getMessage(); }
};

// ------------------------------------------------------------- combining
foreach ([
	'0.0.0.0/8' => ['0.0.0.0/8'],
	'0.0.0.0/1' => ['0.0.0.0/1'],
	'0.0.0.0/0' => ['0.0.0.0/0'],
	'0.0.0.0/1, 128.0.0.0/1' => ['0.0.0.0/0'],
	'0.0.0.0-0.0.0.5' => ['0.0.0.0/30', '0.0.0.4/31'],
	'0.0.0.0' => ['0.0.0.0/32'],
	'10.0.0.0/25 10.0.0.128/25' => ['10.0.0.0/24'],
	'10.0.0.1-10.0.0.6' => ['10.0.0.1/32', '10.0.0.2/31', '10.0.0.4/31', '10.0.0.6/32'],
	'255.255.255.254-255.255.255.255' => ['255.255.255.254/31'],
] as $input => $blocks) {
	$got = $try(fn () => $tools->subnetAggregate($input)['blocks']);
	$check("$input is " . implode(', ', $blocks), $got === $blocks, $got);
}

// ------------------------------------------------------- one network
foreach ([
	'192.168.1.77/24' => ['192.168.1.0', '192.168.1.255', 24, 256],
	'192.168.1.77/255.255.255.0' => ['192.168.1.0', '192.168.1.255', 24, 256],
	'10.1.2.3/255.255.252.0' => ['10.1.0.0', '10.1.3.255', 22, 1024],
	'10.0.0.1/0.0.0.0' => ['0.0.0.0', '255.255.255.255', 0, 4294967296],
	'10.0.0.1/255.255.255.255' => ['10.0.0.1', '10.0.0.1', 32, 1],
	'10.0.0.1/0' => ['0.0.0.0', '255.255.255.255', 0, 4294967296],
] as $input => [$network, $broadcast, $bits, $total]) {
	$got = $try(fn () => $tools->subnet($input));
	$check("$input is $network/$bits", is_array($got) && [$got['network'], $got['broadcast'], $got['cidr'], $got['total']] === [$network, $broadcast, $bits, $total], $got);
}
foreach (['10.0.0.0/', '10.0.0.0/x', '10.0.0.0/24x', '10.0.0.0/-1', '10.0.0.0/33', '10.0.0.0/255.0.255.0', '10.0.0.0/0.0.0.255'] as $input) {
	$got = $try(fn () => $tools->subnet($input));
	$check("$input is refused", $got === 'refused: Prefix length must be 0-32', is_array($got) ? $got['network'] . '/' . $got['cidr'] : $got);
}
$got = $try(fn () => $tools->subnet('2001:db8::1/'));
$check('2001:db8::1/ is refused', $got === 'refused: Prefix length must be 0-128', is_array($got) ? $got['network'] . '/' . $got['cidr'] : $got);
$got = $try(fn () => $tools->subnet('2001:db8::1/64'));
$check('2001:db8::1/64 is 2001:db8::/64', is_array($got) && $got['network'] === '2001:db8::', $got);

echo $fail === 0 ? "\nall good\n" : "\n$fail failed\n";
exit($fail === 0 ? 0 : 1);
