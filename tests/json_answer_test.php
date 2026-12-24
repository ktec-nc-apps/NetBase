<?php
/**
 * Regression test: an answer that is not all UTF-8 still reaches the page.
 *
 * Banners, headers, TXT records and the error texts of servers are other
 * people's bytes. One of them in Latin-1 made Nextcloud answer 500 with nothing
 * in it, because JSON has to be UTF-8 (RFC 8259 8.1).
 *
 * Needs the Nextcloud autoloader for JSONResponse.
 * Run: php tests/json_answer_test.php   (NC_ROOT=/var/www/nextcloud by default)
 */
$nc = getenv('NC_ROOT') ?: '/var/www/nextcloud';
require $nc . '/lib/composer/autoload.php';
foreach (['PermissionService', 'L10nService'] as $c) { require __DIR__ . "/../lib/Service/$c.php"; }
require __DIR__ . '/../lib/Controller/ApiController.php';

use OCA\NetBase\Controller\ApiController;
use OCA\NetBase\Service\L10nService;
use OCA\NetBase\Service\PermissionService;

class Allowed extends PermissionService { public function __construct() {} public function require(string $tool): void {} public function requireAdmin(): void {} }
class Words extends L10nService { public function __construct() {} public function said(\Throwable $e): string { return $e->getMessage(); } }

$ctl = (new ReflectionClass(ApiController::class))->newInstanceWithoutConstructor();
(new ReflectionProperty(ApiController::class, 'permissions'))->setValue($ctl, new Allowed());
(new ReflectionProperty(ApiController::class, 'l10n'))->setValue($ctl, new Words());

$fail = 0;
$check = static function (string $name, bool $ok, string $got = '') use (&$fail): void {
	echo ($ok ? 'PASS' : 'FAIL') . "  $name" . ($ok ? '' : "  ($got)") . "\n";
	if (!$ok) { $fail++; }
};
$body = static function (string $guard, array $args) use ($ctl): array {
	$response = (new ReflectionMethod(ApiController::class, $guard))->invokeArgs($ctl, $args);
	try {
		return [$response->getStatus(), json_decode($response->render(), true)];
	} catch (\Throwable $e) {
		return [500, ['thrown' => $e->getMessage()]];
	}
};
$latin = "220 M\xfcnchen FTP";
foreach (['guard' => ['ssh'], 'guardAdmin' => []] as $guard => $more) {
	[$code, $data] = $body($guard, [static fn () => ['banner' => $latin, 'port' => 21], ...$more]);
	$check("$guard: the answer arrives", $code === 200 && ($data['port'] ?? 0) === 21, json_encode($data));
	$check("$guard: with the odd byte marked", ($data['banner'] ?? '') === "220 M\u{FFFD}nchen FTP", json_encode($data));
	[$code, $data] = $body($guard, [static fn () => throw new \RuntimeException($latin), ...$more]);
	$check("$guard: so does an error in a server's words", $code === 400 && ($data['error'] ?? '') === "220 M\u{FFFD}nchen FTP", json_encode([$code, $data]));
	[$code, $data] = $body($guard, [static fn () => ['name' => '日本語'], ...$more]);
	$check("$guard: UTF-8 is left as it is", ($data['name'] ?? '') === '日本語', json_encode($data));
}

echo $fail === 0 ? "\nall good\n" : "\n$fail failed\n";
exit($fail === 0 ? 0 : 1);
