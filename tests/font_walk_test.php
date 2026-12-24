<?php
/**
 * Regression test: a font folder that may not be opened hides only itself.
 *
 * Without fontconfig the fonts are found by walking the folders. One folder of
 * them that belongs to somebody else ended the walk, and the fonts after it were
 * missing from the settings.
 *
 * Run: php tests/font_walk_test.php   (root looks everywhere, so as root it steps down first)
 */
use OCA\NetBase\Service\FontService;

require __DIR__ . '/../lib/Service/FontService.php';
$root = sys_get_temp_dir() . '/nbfonts-' . bin2hex(random_bytes(4));
$names = ['AMono', 'BMono', 'CMono', 'DMono', 'EMono', 'FMono'];
mkdir($root);
foreach ($names as $n) {
	mkdir("$root/$n");
	file_put_contents("$root/$n/$n.ttf", 'font');
	mkdir("$root/shut-$n", 0);
	chmod("$root/shut-$n", 0);
}
if (posix_geteuid() === 0) { posix_seteuid(65534); }
$svc = (new ReflectionClass(FontService::class))->newInstanceWithoutConstructor();
$found = array_map(static fn (array $f): string => basename($f['file'], '.ttf'), (new ReflectionMethod(FontService::class, 'viaWalk'))->invoke($svc, [$root]));
if (posix_getuid() === 0) { posix_seteuid(0); }
sort($found);
foreach ($names as $n) { unlink("$root/$n/$n.ttf"); rmdir("$root/$n"); chmod("$root/shut-$n", 0700); rmdir("$root/shut-$n"); }
rmdir($root);

$ok = $found === $names;
echo ($ok ? 'PASS' : 'FAIL') . '  the fonts beside a folder that may not be opened are found' . ($ok ? "\n\nall good\n" : '  (' . implode(', ', $found) . ")\n\n1 failed\n");
exit($ok ? 0 : 1);
