<?php
/**
 * Regression test: the tar reader file transfer uses where the far end has no
 * shell (TransferService::untar), on archives made to be awkward: names that
 * climb out ("../"), a symbolic link to /etc/passwd, long names written the
 * pax way and the GNU way, names starting "./" (which PharData could not list
 * at all, the reason this reader exists), a Japanese name, and a file that is
 * not a tar.
 *
 * Run: php tests/untar_test.php
 */
require __DIR__ . '/../lib/Service/ArchiveFormats.php';
require __DIR__ . '/../lib/Service/L10nService.php';
require __DIR__ . '/../lib/Service/TransferService.php';
foreach (['OCP\\Files\\Folder', 'OCP\\Files\\File', 'OCP\\Files\\IRootFolder', 'Psr\\Log\\LoggerInterface'] as $i) {
    if (!interface_exists($i)) { eval('namespace ' . substr($i, 0, strrpos($i, '\\')) . '; interface ' . substr($i, strrpos($i, '\\') + 1) . ' {}'); }
}
if (!interface_exists('OCP\\IL10N')) { eval('namespace OCP; interface IL10N {}'); }
use OCA\NetBase\Service\{TransferService, L10nService};
const TRICKY = 'H4sICDLU1GoC/3RyaWNreS50YXIA7djBSsMwHAbwnH2KvsCSJmnXXaQePfoK0XY6Nruydthru0dQ8SKCoBfnG/g4geFjmCmIdEKVmQrr94PS0EsPf758aSmbjmle5MQi1+h73vvdqN8N/8t6/TwQXkAcl7RgnuVqZl5Jumk4SuI9Al1FKZunljeA5vx79fxLify34lhFiH+HTUbJ2PY7mvNfW3O3H3DiCBbnJyxVWXYRIf+W9n9G2cGRKg5jFcUze/P/Zu6fMxeBV5+/EC5xCuz/1vHBwElVfrZPWbQFFm+BTabJaS9R53Fv+EPrEwt660/yb3/sv/7+k5z3cf5rp/9N9BCkLuf///vf9eRG/3OB/m+D9D/qf3XzuLp9fn26Y3pxrat7XT3oxRI1u+vCMGTmCm3+Amrsf77x/9eXHP3fBl0udfmiq0tdXiHpAAAAAAAAALvpDSYmviQAKAAA';
const GNU = 'H4sIAEbU1GoC/+3TMQrDMAxAUc09hU9gy42x1x7Al8hkSsGBxIEeP5RAIUPGNJT8t0hoFd866x55qCU/60uOoau9qT6l777eU4p3MVl+YJ5aPxojF2VdOYlt7ya4wP8/UccQdvtXDdv+Ox99EKP0f7hS5xsVAAAAAAAAAAAAAAAA/K8FS/+elgAoAAA=';
$l = new class extends L10nService { public function __construct() {} public function t(string $text, array $p = []): string { return vsprintf($text, $p); } };
$ts = (new ReflectionClass(TransferService::class))->newInstanceWithoutConstructor();
(new ReflectionProperty(TransferService::class, 'l'))->setValue($ts, $l);
$x = new ReflectionMethod(TransferService::class, 'extractHere');
$fail = 0; function ok($c, $m) { global $fail; echo ($c ? "ok   " : "FAIL ") . $m . "\n"; if (!$c) $fail++; }
$base = sys_get_temp_dir() . '/nbtar-' . getmypid(); @mkdir($base); @mkdir("$base/in"); @mkdir("$base/x");
file_put_contents("$base/in/t.tar.gz", base64_decode(TRICKY));
$x->invoke($ts, "$base/in/t.tar.gz", 'tgz', "$base/x");
$files = []; foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator("$base/x", FilesystemIterator::SKIP_DOTS)) as $f) { $files[] = substr($f->getPathname(), strlen("$base/x/")); }
sort($files);
ok(in_array('ok.txt', $files, true) && file_get_contents("$base/x/ok.txt") === "fine\n", 'a "./" name is read (GNU tar makes these)');
ok(!file_exists("$base/up.txt") && !in_array('up.txt', $files, true), '"../up.txt" is passed over');
ok(!file_exists("$base/x/link") && !is_link("$base/x/link"), 'a symbolic link is not made');
ok(count(array_filter($files, fn ($f) => str_contains($f, 'long-name-'))) === 1, 'a pax long name (over 100 characters) comes out whole');
ok(file_exists("$base/x/日本語/ファイル.txt") && file_get_contents("$base/x/日本語/ファイル.txt") === "にほんご\n", 'a Japanese name');
@mkdir("$base/y"); file_put_contents("$base/in/g.tar", gzdecode(base64_decode(GNU)));
$x->invoke($ts, "$base/in/g.tar", 'tar', "$base/y");
ok(file_exists("$base/y/" . str_repeat('g', 120) . '.txt'), 'a GNU long name');
@mkdir("$base/z"); file_put_contents("$base/in/b.tar", str_repeat('not a tar at all', 64));
try { $x->invoke($ts, "$base/in/b.tar", 'tar', "$base/z"); ok(false, 'a damaged tar should stop'); } catch (RuntimeException $e) { ok(str_contains($e->getMessage(), 'damaged'), 'a file that is not a tar stops with a reason'); }
$bz2 = function_exists('bzcompress'); // some builds of PHP have no bzip2, and then none is offered
// A download that broke off: wherever it was cut, the files after the cut are missing.
$tar = ''; foreach (['a', 'b', 'c'] as $n) { $h = str_pad("$n.txt", 100, "\0") . "0000644\0" . "0000000\0" . "0000000\0" . "00000000144\0" . "00000000000\0" . '        0' . str_repeat("\0", 355);
    $tar .= substr_replace($h, sprintf('%06o', array_sum(array_map('ord', str_split($h)))) . "\0 ", 148, 8) . str_pad(str_repeat($n, 100), 512, "\0"); }
foreach (['in the next header' => 1124, 'in the padding after a file' => 900, 'in a file' => 550] as $where => $cut) {
    file_put_contents("$base/in/cut.tgz", gzencode(substr($tar, 0, $cut)));
    @mkdir("$base/c$cut");
    try { $x->invoke($ts, "$base/in/cut.tgz", 'tgz', "$base/c$cut"); ok(false, "cut $where: should stop"); } catch (RuntimeException $e) { ok(str_contains($e->getMessage(), 'damaged'), "cut $where: stops with a reason"); }
}
foreach (['tgz' => gzencode($tar, 0)] + ($bz2 ? ['tbz2' => bzcompress($tar)] : []) as $format => $packed) { // cut so that what can still be unpacked ends between two files
    file_put_contents("$base/in/cut.$format", $format === 'tgz' ? substr($packed, 0, 10 + 5 + 2048) : substr($packed, 0, -20));
    @mkdir("$base/c$format");
    try { $x->invoke($ts, "$base/in/cut.$format", $format, "$base/c$format"); ok(false, "$format cut between two files: should stop"); } catch (RuntimeException $e) { ok(str_contains($e->getMessage(), 'damaged'), "$format cut between two files: stops with a reason"); }
}
foreach (['tar' => $tar, 'tgz' => gzencode($tar)] + ($bz2 ? ['tbz2' => bzcompress($tar)] : []) as $format => $packed) {
    @mkdir("$base/w$format"); file_put_contents("$base/in/w.$format", $packed);
    $x->invoke($ts, "$base/in/w.$format", $format, "$base/w$format");
    ok(file_get_contents("$base/w$format/c.txt") === str_repeat('c', 100), "a whole $format without the closing zero blocks is read, as GNU tar does");
}
// pbzip2 writes a file as many bzip2 streams, one after another: all of them are the file.
if ($bz2) {
    file_put_contents("$base/in/p.tbz2", bzcompress(substr($tar, 0, 1024)) . bzcompress(substr($tar, 1024) . str_repeat("\0", 1024)));
    @mkdir("$base/p");
    $x->invoke($ts, "$base/in/p.tbz2", 'tbz2', "$base/p");
    ok(is_file("$base/p/a.txt") && is_file("$base/p/c.txt"), 'a tar.bz2 in several streams (pbzip2) is read to its end');
}
$one = new ReflectionMethod(TransferService::class, 'unpackHere');
$text = str_repeat("0123456789abcdef", 90000) . random_bytes(1500000);
foreach (['gz' => 'gzencode'] + ($bz2 ? ['bz2' => 'bzcompress'] : []) as $format => $pack) {
    $single = $pack($text);
    $two = $single . $pack('more');
    $try = static function (string $packed) use ($one, $ts, $base, $format): ?string { file_put_contents("$base/in/one", $packed); @unlink("$base/out"); return $one->invoke($ts, "$base/in/one", $format, "$base/out") ? file_get_contents("$base/out") : null; };
    ok($try($single) === $text, "$format: a file comes out as it was");
    ok($try($two) === $text . 'more', "$format: one in several parts comes out whole");
    ok($try($single . $two) === $text . $text . 'more', "$format: also when each part is long (bgzip, or files put one after another)");
    ok($try($single . $two . substr($single, 0, -20)) === null, "$format: and one whose last part was cut short is refused");
    ok($try(substr($single, 0, -20)) === null && $try($single . substr($single, 0, -20)) === null && $try(substr($single, 0, 900000)) === null, "$format: one that was cut short is refused");
    ok($try(substr_replace($single, 'XXXXXXXX', 900000, 8)) === null, "$format: a damaged one is refused");
}
file_put_contents("$base/in/one", 'not a gzip file at all');
ok($one->invoke($ts, "$base/in/one", 'gz', "$base/out") === false, 'a file that is no gzip at all is refused');
file_put_contents("$base/in/one", gzencode($text) . str_repeat("\0", 70000));
ok($one->invoke($ts, "$base/in/one", 'gz', "$base/out") && file_get_contents("$base/out") === $text, 'gz: zeros filling up the last block of a tape are no damage');
exec('rm -rf ' . escapeshellarg($base));
echo $fail ? "$fail FAILED\n" : "ALL OK\n";
