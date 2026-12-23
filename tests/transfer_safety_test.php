<?php

/**
 * Regression test: a transfer that fails must not cost a file.
 *
 * Every failure here really happens: small file systems that fill up, a real
 * Nextcloud quota stream, connections that break off, renames a server
 * refuses, folders that cannot be listed. Each is tried over FTP (the small
 * server in tests/transfer), SFTP without a shell, SFTP with one, and SCP
 * (this machine's own sshd). After each, the files that were there before have
 * to be there still, whole, and the failure has to have been reported.
 *
 * Run as root: php tests/transfer_safety_test.php
 *
 * It starts itself again in network and mount namespaces of its own: the
 * servers listen where nothing else can reach them, and the mounts are gone
 * when it ends. Nothing is written outside them. Nextcloud's own source
 * is read for its interfaces and its quota stream; NCLIB says where it is
 * (/var/www/nextcloud by default). Without root, sshd or that source it is
 * skipped, and says so.
 */

declare(strict_types=1);

namespace OCP {
	class Server {
		public static function get(string $c): object {
			return new class {
				public function reach(string $h): string {
					return $h;
				}
			};
		}
	}
}

namespace {
	$nc = getenv('NCLIB') ?: '/var/www/nextcloud';
	foreach ([[posix_geteuid() === 0, 'root'], [is_file('/usr/sbin/sshd'), 'sshd'], [is_dir($nc . '/lib/public'), "Nextcloud's source in $nc"], [extension_loaded('ftp'), 'the ftp extension']] as [$have, $what]) {
		if (!$have) {
			echo "SKIPPED: this test needs $what\n";
			exit(0);
		}
	}
	if (getenv('NB_TRANSFER_INSIDE') === false) {
		putenv('NB_TRANSFER_INSIDE=1');
		// -p and --kill-child: the servers end with the test, however it ends.
		passthru('unshare -mnpf --kill-child --mount-proc ' . escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__FILE__) . ' ' . implode(' ', array_map('escapeshellarg', array_slice($argv, 1))), $code);
		exit($code);
	}

	// Everything is on file systems in memory that only this mount namespace has.
	$W = '/mnt';
	$R = $W . '/far';
	$sys = static function (string $c): void {
		exec($c . ' 2>&1', $out, $rc);
		if ($rc !== 0) {
			fwrite(STDERR, "could not prepare: $c\n" . implode("\n", $out) . "\n");
			exit(2);
		}
	};
	$q = 'escapeshellarg';

	// ---- the far end
	$sys('ip link set lo up && mount -t tmpfs -o size=64m,mode=0755 tmpfs /mnt && mount -t tmpfs -o size=1m,mode=0755 tmpfs /run');
	mkdir($R);
	mkdir("$W/tmp");
	mkdir("$W/local");
	mkdir("$W/quotadir");
	$sys("mount -t tmpfs -o size=8m tmpfs {$q("$W/local")}");
	putenv("TMPDIR=$W/tmp");
	// An ordinary account of this test only, in copies of the account files that
	// only this mount namespace sees. root would be allowed to read everything.
	file_put_contents("$W/passwd", file_get_contents('/etc/passwd') . "nbselftest:x:64999:64999::$R:/bin/sh\n");
	file_put_contents("$W/shadow", "root:*:1::::::\nsshd:*:1::::::\nnbselftest:*:1::::::\n");
	chmod("$W/shadow", 0600);
	$sys("mount --bind {$q("$W/passwd")} /etc/passwd && mount --bind {$q("$W/shadow")} /etc/shadow");
	$sys("ssh-keygen -q -t ed25519 -N '' -f {$q("$W/host")} && ssh-keygen -q -t ed25519 -N '' -f {$q("$W/key")}");
	$sys('mkdir -p /run/sshd');
	copy("$W/key.pub", "$W/authorized");
	$ssh = static function (int $port, string $more) use ($W, $sys, $q): void {
		file_put_contents("$W/sshd$port", "Port $port\nListenAddress 127.0.0.1\nHostKey $W/host\nPidFile none\nUsePAM no\nStrictModes no\nAllowUsers nbselftest\n"
			. "PasswordAuthentication no\nAuthorizedKeysFile $W/authorized\nMaxStartups 100\n$more\n");
		$sys("/usr/sbin/sshd -f {$q("$W/sshd$port")} -E {$q("$W/sshd$port.log")}");
	};
	$ssh(2201, "Subsystem sftp internal-sftp\nForceCommand internal-sftp");
	$ssh(2202, "Subsystem sftp internal-sftp\nSetEnv TMPDIR=$W/tmp");
	$ftpd = proc_open(['python3', __DIR__ . '/transfer/ftpd.py', $R, '2121', "$W/control"], [1 => ['file', "$W/ftpd.log", 'a'], 2 => ['file', "$W/ftpd.log", 'a']], $pipes);
	for ($i = 0; $i < 50 && !($s = @fsockopen('127.0.0.1', 2121)); $i++) {
		usleep(100000);
	}
	chmod("$W/tmp", 01777);
	$control = static fn (array $c) => file_put_contents("$W/control", json_encode((object)$c));

	// ---- NetBase
	require $nc . '/3rdparty/autoload.php';
	spl_autoload_register(static function (string $c) use ($nc): void {
		$f = null;
		foreach (['OCP\\' => $nc . '/lib/public/', 'OC\\' => $nc . '/lib/private/', 'OCA\\NetBase\\' => __DIR__ . '/../lib/'] as $ns => $dir) {
			if (str_starts_with($c, $ns)) {
				$f = $dir . str_replace('\\', '/', substr($c, strlen($ns))) . '.php';
			}
		}
		if ($f !== null && is_file($f)) {
			require $f;
		}
	});
	/** An object of an interface (or class) whose methods are the closures given, and otherwise answer null. */
	function make(string $of, array $do): object {
		static $n = 0;
		$n++;
		$r = new ReflectionClass($of);
		$code = "class Made$n " . ($r->isInterface() ? 'implements' : 'extends') . " \\$of { public array \$do = []; public function __construct() {}\n";
		foreach ($r->getMethods(ReflectionMethod::IS_PUBLIC) as $m) {
			if ($m->isStatic() || $m->isConstructor() || $m->isFinal()) {
				continue;
			}
			$ps = [];
			foreach ($m->getParameters() as $p) {
				$ps[] = ($p->hasType() ? $p->getType() . ' ' : '') . ($p->isPassedByReference() ? '&' : '') . ($p->isVariadic() ? '...' : '') . '$' . $p->getName()
					. ($p->isOptional() && !$p->isVariadic() ? '=' . ($p->isDefaultValueAvailable() ? var_export($p->getDefaultValue(), true) : 'null') : '');
			}
			$void = in_array((string)$m->getReturnType(), ['void', 'never'], true);
			$code .= "public function {$m->getName()}(" . implode(', ', $ps) . ')' . ($m->hasReturnType() ? ': ' . $m->getReturnType() : '')
				. " { \$f = \$this->do['{$m->getName()}'] ?? null; " . ($void ? 'if ($f) { $f(...func_get_args()); }' : 'return $f ? $f(...func_get_args()) : null;') . " }\n";
		}
		eval($code . '}');
		$c = "Made$n";
		$o = new $c();
		$o->do = $do;
		return $o;
	}
	require_once $nc . '/3rdparty/autoload.php';

	/** The reader's Nextcloud: $dir, holding at most $quota bytes, or -1 for no quota, or null where the free space is not known. */
	$quota = -1;
	$dir = "$W/quotadir";
	$used = static function () use (&$dir): int {
		clearstatcache();
		return array_sum(array_map('filesize', glob("$dir/*") ?: []));
	};
	$storage = make('OCP\Files\Storage\IStorage', [
		'filesize' => static function (string $p) use (&$dir) {
			clearstatcache();
			return @filesize("$dir/$p");
		},
		'free_space' => static function () use (&$quota, &$dir, $used) {
			return $quota === null ? \OCP\Files\FileInfo::SPACE_UNKNOWN : ($quota < 0 ? (int)disk_free_space($dir) : max(0, $quota - $used()));
		},
	]);
	$file = static function (string $n) use (&$file, &$dir, &$quota, $used, $storage) {
		return make('OCP\Files\File', [
			'getName' => static fn () => $n,
			'getInternalPath' => static fn () => $n,
			'getPath' => static fn () => "/$n",
			'getStorage' => static fn () => $storage,
			'getMTime' => static fn () => 1,
			'getSize' => static function () use (&$dir, $n) {
				clearstatcache();
				return filesize("$dir/$n");
			},
			'fopen' => static function (string $m) use (&$dir, &$quota, $n, $used) {
				// As Nextcloud's storage does it: the limit is what is free before the file is opened.
				if ($m === 'r' || $quota === null || $quota < 0) {
					return fopen("$dir/$n", $m);
				}
				$free = max(0, $quota - $used());
				return $free === 0 ? false : \OC\Files\Stream\Quota::wrap(fopen("$dir/$n", $m), $free);
			},
			'getContent' => static function () use (&$dir, $n) {
				return file_get_contents("$dir/$n");
			},
			'putContent' => static function ($d) use (&$dir, $n) {
				if (@file_put_contents("$dir/$n", $d) === false) {
					throw new RuntimeException('no');
				}
			},
			'delete' => static function () use (&$dir, $n) {
				unlink("$dir/$n");
			},
		]);
	};
	$folder = make('OCP\Files\Folder', [
		'nodeExists' => static function ($n) use (&$dir) {
			return file_exists("$dir/$n");
		},
		'get' => static fn ($n) => $file($n),
		'newFile' => static function ($n) use (&$dir, $file) {
			touch("$dir/$n");
			return $file($n);
		},
		'getPath' => static fn () => '',
		'getInternalPath' => static fn () => '',
	]);
	$home = make('OCP\Files\Folder', ['get' => static fn ($n) => $n === 'T' ? $folder : $file(basename($n))]);
	$words = new class extends \OCA\NetBase\Service\L10nService {
		public function __construct() {
		}
		public function t(string $t, array $p = []): string {
			return vsprintf($t, $p);
		}
		public function said(\Throwable $e): string {
			return $e->getMessage();
		}
	};
	$key = file_get_contents("$W/key");
	$endpoints = make(\OCA\NetBase\Service\EndpointService::class, [
		'credentials' => static fn () => ['key' => $key, 'passphrase' => '', 'password' => ''],
		'secret' => static fn () => '',
		'option' => static fn ($e, $k, $d = null) => $d,
	]);
	$service = new \OCA\NetBase\Service\TransferService($endpoints, make('OCP\Files\IRootFolder', ['getUserFolder' => static fn () => $home]), $words, make('Psr\Log\LoggerInterface', []));

	// ---- the checks
	$fail = 0;
	$pass = 0;
	$now = '';
	$check = static function (string $what, bool $ok, $got = null) use (&$fail, &$pass, &$now): void {
		$ok ? $pass++ : $fail++;
		echo ($ok ? 'PASS' : 'FAIL') . "  $now: $what" . ($ok || $got === null ? '' : '   got ' . substr((string)json_encode($got), 0, 300)) . "\n";
	};
	$far = static fn (string $p) => @file_get_contents("$R/$p");
	$near = static function (string $n) use (&$dir) {
		return @file_get_contents("$dir/$n");
	};
	/** The far end again as it is before each check. */
	$fresh = static function () use ($R, $W, $sys, $q, $control, &$dir, &$quota): void {
		$control([]);
		exec("umount {$q("$R/small")} 2>/dev/null");
		exec("chmod -R u+rwX {$q($R)}; find {$q($R)} -mindepth 1 -delete; find {$q("$W/quotadir")} {$q("$W/local")} -mindepth 1 -delete");
		mkdir("$R/a");
		mkdir("$R/b");
		mkdir("$R/small");
		symlink('a', "$R/link");
		$sys("mount -t tmpfs -o size=256k,mode=0777 tmpfs {$q("$R/small")}");
		$dir = "$W/quotadir";
		$quota = -1;
	};
	$put = static function (string $p, string $bytes) use ($R): void {
		file_put_contents("$R/$p", $bytes);
	};
	$own = static fn () => exec("chown -R nbselftest:64999 {$q($R)}");
	/** Fill the far end's small disk, leaving about $left bytes. */
	$fill = static function (int $left) use ($R): void {
		$f = fopen("$R/small/filler", 'w');
		$block = str_repeat('.', 4096);
		while (disk_free_space("$R/small") > $left && @fwrite($f, $block) === 4096) {
			clearstatcache();
		}
		fclose($f);
	};
	$litter = static function () use ($R, &$dir): array {
		exec("find {$GLOBALS['q']($R)} {$GLOBALS['q']($dir)} -name '*.netbase-*'", $out);
		return array_map('basename', $out);
	};

	foreach (['ftp' => ['ftp', 2121, 'ftp'], 'sftp' => ['sftp', 2201, 'sftp'], 'sftp+shell' => ['sftp', 2202, 'sftp'], 'scp' => ['ssh', 2202, 'scp']] as $name => [$kind, $port, $prefer]) {
		if (isset($argv[1]) && $argv[1] !== $name) {
			continue;
		}
		$now = $name;
		$ftp = $name === 'ftp';
		$P = $ftp ? '' : $R;
		$end = new \OCA\NetBase\Db\EndpointEntity();
		$end->setKind($kind);
		$end->setHost('127.0.0.1');
		$end->setPort($port);
		$end->setUsername($ftp ? 'anyone' : 'nbselftest');
		/** Do something and hand back the last event, the errors in it, or the exception's words. */
		$run = static function (callable $do) use (&$last): string {
			$last = [];
			$emit = static function (array $e) use (&$last): bool {
				$last = $e;
				return true;
			};
			try {
				$r = $do($emit);
				if (is_array($r)) {
					$last = $r;
				}
			} catch (\Throwable $e) {
				return get_class($e) . ': ' . $e->getMessage();
			}
			return implode('; ', $last['errors'] ?? []);
		};
		$get = static fn (string $p, string $how = 'overwrite') => $run(static fn ($emit) => $service->transferStream($end, 'u', ['direction' => 'down', 'remote' => "$P/$p", 'target' => 'T', 'onExists' => $how], $emit, $prefer));
		$send = static fn (string $n, string $to, string $how = 'overwrite') => $run(static fn ($emit) => $service->transferStream($end, 'u', ['direction' => 'up', 'local' => $n, 'remote' => "$P/$to", 'onExists' => $how], $emit, $prefer));
		$op = static fn (array $o) => $run(static fn ($emit) => $service->operate($end, 'u', $o, $emit, $prefer));

		$old = str_repeat('OLD ', 20000);          // 80,000
		$new = random_bytes(150000);

		// Everything in order: what is moved about is what arrives.
		$fresh();
		$put('a/x.bin', $new);
		$put('b/x.bin', $old);
		$own();
		$e = $get('a/x.bin');
		$check('a file is fetched whole', $e === '' && $near('x.bin') === $new, $e);
		file_put_contents("$dir/x.bin", $old);
		$e = $get('b/x.bin');
		$check('and over one that is there', $e === '' && $near('x.bin') === $old, $e);
		file_put_contents("$dir/x.bin", $old);
		$e = $get('a/x.bin');
		$check('and over a smaller one', $e === '' && $near('x.bin') === $new, $e);
		if ($name !== 'scp') {
			file_put_contents("$dir/x.bin", substr($new, 0, 70000));
			$e = $get('a/x.bin', 'resume');
			$check('and carried on from where it stopped', $e === '' && $near('x.bin') === $new, $e);
		}
		file_put_contents("$dir/up.bin", $new);
		$e = $send('up.bin', 'b');
		$check('a file is sent whole', $e === '' && $far('b/up.bin') === $new, $e);
		file_put_contents("$dir/up.bin", $old);
		$e = $send('up.bin', 'b');
		$check('and over one that is there', $e === '' && $far('b/up.bin') === $old, $e);
		if ($name !== 'scp') {
			file_put_contents("$dir/up.bin", $new);
			file_put_contents("$R/b/up.bin", substr($new, 0, 70000));
			$e = $send('up.bin', 'b', 'resume');
			$check('and carried on from where it stopped', $e === '' && $far('b/up.bin') === $new, $e);
		}
		chmod("$R/b/x.bin", 0640);
		$e = $op(['action' => 'copy', 'paths' => ["$P/a/x.bin"], 'dest' => "$P/b", 'onExists' => 'overwrite']);
		$check('a file is copied over another', $e === '' && $far('b/x.bin') === $new && $far('a/x.bin') === $new, $e);
		file_put_contents("$R/b/x.bin", $old);
		$e = $op(['action' => 'move', 'paths' => ["$P/a/x.bin"], 'dest' => "$P/b", 'onExists' => 'overwrite']);
		$check('a file is moved over another', $e === '' && $far('b/x.bin') === $new && !file_exists("$R/a/x.bin"), $e);
		$e = $op(['action' => 'move', 'paths' => ["$P/b/x.bin"], 'dest' => "$P/b", 'onExists' => 'overwrite']);
		$check('moving a file to where it is changes nothing', $e === '' && $far('b/x.bin') === $new, $e);
		$e = $op(['action' => 'copy', 'paths' => ["$P/b/x.bin"], 'dest' => "$P/b", 'onExists' => 'overwrite']);
		$check('copying a file to where it is makes a second one', $e === '' && $far('b/x.bin') === $new && $far('b/x (2).bin') === $new, $e);
		mkdir("$R/a/tree/in", 0777, true);
		$put('a/tree/in/f', 'new');
		$put('a/tree/g', 'g');
		mkdir("$R/b/tree/in", 0777, true);
		$put('b/tree/in/f', 'old');
		$put('b/tree/stays', 'stays');
		$own();
		$e = $op(['action' => 'copy', 'paths' => ["$P/a/tree"], 'dest' => "$P/b", 'onExists' => 'overwrite']);
		$check('a folder is copied into one of its name', $e === '' && [$far('b/tree/in/f'), $far('b/tree/g'), $far('b/tree/stays')] === ['new', 'g', 'stays'], [$e, $far('b/tree/in/f'), $far('b/tree/g')]);
		$check('and nothing is left lying about', $litter() === [], $litter());

		// The reader's own files: the quota, and the disk, run out.
		$fresh();
		$put('a/x.bin', $new);
		$own();
		$quota = 100000;
		$e = $get('a/x.bin');
		$check('over the quota: said, and not left as if it were whole', $e !== '' && $near('x.bin') === false, [$e, strlen((string)$near('x.bin')), $last]);
		file_put_contents("$dir/x.bin", $old);
		$quota = 200000;
		$e = $get('a/x.bin');
		$check('over the quota, replacing: said, and the old file is whole', $e !== '' && $near('x.bin') === $old, [$e, strlen((string)$near('x.bin'))]);
		$quota = 280000;
		$e = $get('a/x.bin');
		$check('the same with room for one copy but not two', $e !== '' && $near('x.bin') === $old && $litter() === [], [$e, strlen((string)$near('x.bin')), $litter()]);
		unlink("$dir/x.bin");
		$e = $run(static fn () => $service->download($end, 'u', "$P/a/x.bin", 'T', $prefer) && false);
		$quota = 100000;
		@unlink("$dir/x.bin");
		$e = $run(static fn () => $service->download($end, 'u', "$P/a/x.bin", 'T', $prefer));
		$check('the plain download says so too', $e !== '' && $near('x.bin') === false, [$e, strlen((string)$near('x.bin'))]);

		$dir = "$W/local";
		foreach (['known' => -1, 'not known' => null] as $how => $quota) {
			exec("find {$q($dir)} -mindepth 1 -delete");
			file_put_contents("$dir/x.bin", $old);
			$f = fopen("$dir/filler", 'w');
			while (disk_free_space($dir) > 200000 && @fwrite($f, str_repeat('.', 4096)) === 4096);
			fclose($f);
			$e = $get('a/x.bin');
			$check("the disk full (free space $how), replacing: said, and the old file is whole", $e !== '' && $near('x.bin') === $old && $litter() === [], [$e, strlen((string)$near('x.bin')), $litter()]);
		}
		// Room for the new file beside the old one and for the old one set aside,
		// but not for the new one in its place, where nobody can say so beforehand.
		exec("find {$q($dir)} -mindepth 1 -delete");
		file_put_contents("$dir/x.bin", $old);
		$f = fopen("$dir/filler", 'w');
		while (disk_free_space($dir) > 240000 && @fwrite($f, str_repeat('.', 4096)) === 4096);
		fclose($f);
		$quota = null;
		$e = $get('a/x.bin');
		$check('and where it fills up while the old file is written over, that is put back', $e !== '' && $near('x.bin') === $old && $litter() === [], [$e, strlen((string)$near('x.bin')), $litter()]);
		$quota = -1;
		$dir = "$W/quotadir";

		// Broken off on the way.
		if ($ftp) {
			foreach (['is said to have' => 0, 'has not been said to have' => 1] as $how => $silent) {
				$fresh();
				$put('a/x.bin', $new);
				file_put_contents("$dir/x.bin", $old);
				$control(['retr' => 60000]);
				$e = $get('a/x.bin');
				$check('fetching broken off: said, and the old file is whole', $e !== '' && $near('x.bin') === $old, [$e, strlen((string)$near('x.bin'))]);
				file_put_contents("$dir/up.bin", $new);
				$control(['stor' => 60000, 'quiet' => (bool)$silent]);
				$e = $send('up.bin', 'b');
				$check("sending that $how broken off is not called done", $e !== '' && $near('up.bin') === $new, [$e, $last]);
				$put('b/x.bin', $old);
				$e = $op(['action' => 'copy', 'paths' => ['/a/x.bin'], 'dest' => '/b', 'onExists' => 'overwrite']);
				$check('a copy broken off leaves the old file whole', $e !== '' && $far('b/x.bin') === $old && $far('a/x.bin') === $new, [$e, strlen((string)$far('b/x.bin'))]);
			}
		}

		// The far end's disk fills up.
		$fresh();
		$put('a/x.bin', $new);
		$put('small/x.bin', $old);
		$put('small/conf', $conf = str_repeat("setting = 1\n", 2000));
		$fill(20000);
		$own();
		file_put_contents("$dir/up.bin", $new);
		$e = $send('up.bin', 'small');
		$check('sending to a full disk is not called done', $e !== '', [$e, $last]);
		@unlink("$R/small/up.bin");
		$e = $op(['action' => 'copy', 'paths' => ["$P/a/x.bin"], 'dest' => "$P/small", 'onExists' => 'overwrite']);
		$check('copying to a full disk leaves the old file whole', $e !== '' && $far('small/x.bin') === $old && $far('a/x.bin') === $new, [$e, strlen((string)$far('small/x.bin'))]);
		$e = $op(['action' => 'move', 'paths' => ["$P/a/x.bin"], 'dest' => "$P/small", 'onExists' => 'overwrite']);
		$both = $far('small/x.bin') === $old && $far('a/x.bin') === $new;
		$check('so does moving to it', $e !== '' && $both, [$e, strlen((string)$far('small/x.bin')), strlen((string)$far('a/x.bin'))]);
		$check('and nothing is left lying about', $litter() === [], $litter());
		$fill(0);
		$e = $run(static fn () => $service->writeText($end, "$P/small/conf", $conf . str_repeat("added = 2\n", 9000), 'UTF-8', 'lf', $prefer));
		$check('saving text to a full disk is said, and what was there is there', $e !== '' && $far('small/conf') === $conf, [$e, strlen((string)$far('small/conf'))]);
		$e = $op(['action' => 'convert', 'paths' => ["$P/small/conf"], 'encTo' => 'UTF-16LE', 'output' => 'overwrite']);
		$check('so is converting it', $e !== '' && $far('small/conf') === $conf, [$e, strlen((string)$far('small/conf'))]);

		// The rename is refused: another file system for SFTP, a refusal for FTP.
		if ($name !== 'scp') {
			$fresh();
			$put('a/x.bin', $new);
			$put('small/x.bin', $old);
			$own();
			$control(['rnto' => 1]);
			$e = $op(['action' => 'move', 'paths' => ["$P/a/x.bin"], 'dest' => "$P/small", 'onExists' => 'overwrite']);
			$check('a move the server refuses costs neither file', $e !== '' && $far('small/x.bin') === $old && $far('a/x.bin') === $new && $litter() === [], [$e, strlen((string)$far('small/x.bin')), $litter()]);
			$control(['rnto' => 1]);
			$e = $run(static fn () => $service->manage($end, 'rename', "$P/a/x.bin", "$P/small/x.bin", '', $prefer));
			$check('neither does a rename to a name that is taken', $e !== '' && $far('small/x.bin') === $old && $far('a/x.bin') === $new, $e);
		}
		$fresh();
		$put('a/y.bin', $new);
		$put('b/y.bin', $old);
		$own();
		$e = $run(static fn () => $service->manage($end, 'rename', "$P/a/y.bin", "$P/b/y.bin", '', $prefer));
		$check('a rename does not replace a file without asking', $e !== '' && $far('b/y.bin') === $old && $far('a/y.bin') === $new, $e);

		// The place it goes to is the place it is in, by way of a link.
		$e = $op(['action' => 'move', 'paths' => ["$P/a/y.bin"], 'dest' => "$P/link", 'onExists' => 'overwrite']);
		$check('moving a file onto itself through a link does not lose it', $far('a/y.bin') === $new, $e);
		$e = $op(['action' => 'copy', 'paths' => ["$P/a/y.bin"], 'dest' => "$P/link", 'onExists' => 'overwrite']);
		$check('nor does copying it', $far('a/y.bin') === $new, $e);
		$e = $op(['action' => 'copy', 'paths' => ["$P/b/y.bin"], 'dest' => "$P/link", 'onExists' => 'ask']);
		$check('a name taken in a folder reached through a link is asked about', $far('a/y.bin') === $new && ($last['conflicts'] ?? []) !== [], [$e, $last]);

		// A folder that cannot be listed is not an empty one.
		$fresh();
		$put('b/y.txt', 'PRECIOUS');
		$put('a/y.txt', 'other');
		$own();
		if ($ftp) {
			$control(['list' => 'fail']);
		} else {
			chmod("$R/b", 0300);
		}
		$e = $op(['action' => 'newfile', 'paths' => ["$P/b/y.txt"]]);
		$check('not listed: a new file does not empty the one that is there', $e !== '' && $far('b/y.txt') === 'PRECIOUS', $e);
		file_put_contents("$dir/y.txt", 'mine');
		$e = $send('y.txt', 'b', 'ask');
		$check('not listed: sending asks, or stops', $far('b/y.txt') === 'PRECIOUS' && ($e !== '' || ($last['stage'] ?? '') === 'exists'), [$e, $last]);
		if (!$ftp) {
			$e = $op(['action' => 'copy', 'paths' => ["$P/a/y.txt"], 'dest' => "$P/b", 'onExists' => 'ask']);
			$check('not listed: copying asks', $far('b/y.txt') === 'PRECIOUS' && ($last['conflicts'] ?? []) !== [], [$e, $last]);
			$e = $send('y.txt', 'b/', 'overwrite');
			$check('not listed: a file can still be sent there', $e === '' && $far('b/y.txt') === 'mine', $e);
			$e = $op(['action' => 'newfile', 'paths' => ["$P/b/z.txt"]]);
			$check('and a new one made', $e === '' && $far('b/z.txt') === '', $e);
			chmod("$R/b", 0000);
			$e = $run(static fn () => $service->listDirectory($end, "$P/b", '', $prefer));
			$check('and it is not shown as empty', $e !== '', [$e, $last]);
		} else {
			$control(['list' => 'fail', 'size' => false]);
			$e = $op(['action' => 'newfile', 'paths' => ['/b/y.txt']]);
			$check('not listed and no sizes: it stops', $e !== '' && $far('b/y.txt') === 'PRECIOUS', $e);
			$control(['list' => 'dos', 'mlsd' => false]);
			$e = $op(['action' => 'newfile', 'paths' => ['/b/y.txt']]);
			$check('a listing in DOS form is understood well enough', $e !== '' && $far('b/y.txt') === 'PRECIOUS', $e);
		}

		// Archives take the place of the old one only when they are whole.
		$fresh();
		$put('small/a.bin', $new);
		$put('small/old.zip', $zip = 'an older archive');
		$put('small/old.tar.gz', $zip);
		$put('b/notes.txt.gz', substr((string)gzencode(random_bytes(50000)), 0, 30000) . 'damaged');
		$put('b/notes.txt', $old);
		$fill(20000);
		$own();
		foreach (['zip' => 'old.zip', 'tgz' => 'old.tar.gz'] as $format => $n) {
			$e = $op(['action' => 'compress', 'paths' => ["$P/small/a.bin"], 'format' => $format, 'name' => $n, 'onExists' => 'overwrite']);
			$check("$format on a full disk: the archive before it is whole", $e !== '' && $far("small/$n") === $zip && $litter() === [], [$e, strlen((string)$far("small/$n")), $litter()]);
		}
		if (!in_array($name, ['ftp', 'sftp'], true)) {
			$e = $op(['action' => 'extract', 'paths' => ["$P/b/notes.txt.gz"], 'onExists' => 'overwrite']);
			$check('a damaged archive does not empty the file it was to replace', $e !== '' && $far('b/notes.txt') === $old, [$e, strlen((string)$far('b/notes.txt'))]);
		}
		file_put_contents("$R/b/notes.txt.gz", gzencode('opened'));
		$e = $op(['action' => 'extract', 'paths' => ["$P/b/notes.txt.gz"], 'onExists' => 'overwrite']);
		$check('a sound one replaces it', $e === '' && $far('b/notes.txt') === 'opened', $e);
		$fresh();
		$put('a/a.bin', $new);
		$put('a/old.zip', $zip);
		$own();
		$e = $op(['action' => 'compress', 'paths' => ["$P/a/a.bin"], 'format' => 'zip', 'name' => 'old.zip', 'onExists' => 'overwrite']);
		$z = new ZipArchive();
		$check('a new archive takes the place of the old one', $e === '' && $z->open("$R/a/old.zip") === true && $z->getFromName('a.bin') === $new && $litter() === [], [$e, $litter()]);

		// Into Nextcloud, an archive made there.
		file_put_contents("$dir/old.zip", $old);
		$quota = 90000;
		$e = $op(['action' => 'compress', 'paths' => ["$P/a/a.bin"], 'format' => 'zip', 'name' => 'old.zip', 'where' => 'nextcloud', 'dest' => 'T', 'onExists' => 'overwrite']);
		$check('an archive for Nextcloud that does not fit leaves the old one whole', $e !== '' && $near('old.zip') === $old, [$e, strlen((string)$near('old.zip'))]);
		$e = $op(['action' => 'compress', 'paths' => ["$P/a/a.bin"], 'format' => 'zip', 'name' => 'new.zip', 'where' => 'nextcloud', 'dest' => 'T', 'onExists' => 'overwrite']);
		$check('nor is half of a new one kept', $e !== '' && $near('new.zip') === false, [$e, strlen((string)$near('new.zip'))]);
		$quota = -1;

		// A folder as one ZIP says what it could not take.
		$put('a/secret', 'x');
		chmod("$R/a/secret", 0000);
		if (!$ftp) {
			$e = $run(static fn () => $service->downloadFolder($end, 'u', "$P/a", 'T', $prefer));
			$check('a folder fetched as ZIP counts the files it could not read', $e === '' && ($last['unread'] ?? null) === 1, [$e, $last]);
		}
		chmod("$R/a/secret", 0600);
	}

	// The left pane's own conversion.
	$now = 'Nextcloud';
	$fresh();
	$dir = "$W/local";
	file_put_contents("$dir/note.txt", $text = str_repeat("line\n", 30000));
	$f = fopen("$dir/filler", 'w');
	while (@fwrite($f, str_repeat('.', 4096)) === 4096);
	fclose($f);
	$r = $service->localText('u', 'convert', ['note.txt'], ['encTo' => 'UTF-16LE', 'output' => 'overwrite']);
	$check('converting a text that no longer fits leaves it as it was', $r['done'] === 0 && $r['errors'] !== [] && $near('note.txt') === $text, [$r['errors'], strlen((string)$near('note.txt'))]);

	proc_terminate($ftpd);
	if ($fail > 0 && getenv('NB_LOGS')) {
		foreach (glob("$W/*.log") as $log) {
			echo "\n$log\n" . substr((string)file_get_contents($log), -3000);
		}
	}
	echo "\n$pass passed, $fail failed\n";
	exit($fail === 0 ? 0 : 1);
}
