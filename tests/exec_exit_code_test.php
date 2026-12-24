<?php
/**
 * Regression test: ExecService tells how a command ended.
 *
 * NetBase runs on the PHP versions Nextcloud 30 and later take, which start at
 * 8.1. Before 8.3 the exit code of a process is handed out once: when
 * proc_get_status() has seen the process end, proc_close() answers -1. Every
 * command that worked was reported as failed there. On 8.3 and later this
 * passes either way, so run it with an older PHP as well:
 *
 *   podman run --rm --network none -v "$PWD":/app:ro php:8.2-cli-alpine php /app/tests/exec_exit_code_test.php
 *
 * Run: php tests/exec_exit_code_test.php
 */
require __DIR__ . '/../lib/Service/ExecService.php';

use OCA\NetBase\Service\ExecService;

$exec = (new ReflectionClass(ExecService::class))->newInstanceWithoutConstructor();
$fail = 0;
$check = static function (string $name, bool $ok, string $got = '') use (&$fail): void {
	echo ($ok ? 'PASS' : 'FAIL') . "  $name" . ($ok ? '' : "  ($got)") . "\n";
	if (!$ok) { $fail++; }
};

echo 'PHP ' . PHP_VERSION . "\n";
foreach (['at once' => 'echo done', 'after a while' => 'sleep 0.4; echo done'] as $when => $script) {
	$r = $exec->run('sh', ['-c', $script], 5.0);
	$check("a command that ends well $when", $r['ok'] === true && $r['code'] === 0 && trim($r['stdout']) === 'done', json_encode($r));
}
$r = $exec->run('sh', ['-c', 'echo sorry >&2; exit 3'], 5.0);
$check('a command that fails says with what', $r['ok'] === false && $r['code'] === 3 && trim($r['stderr']) === 'sorry', json_encode($r));
$r = $exec->run('sh', ['-c', 'sleep 5'], 0.3);
$check('a command that takes too long is not a success', $r['ok'] === false && str_contains($r['stderr'], 'timed out'), json_encode($r));

echo $fail === 0 ? "\nall good\n" : "\n$fail failed\n";
exit($fail === 0 ? 0 : 1);
