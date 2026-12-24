<?php

declare(strict_types=1);

/**
 * The SSH library NetBase carries: it signs in with every kind of key and
 * cipher a server is likely to offer, reads and writes files, and gives up on
 * a server that does not keep to the protocol before anybody has signed in.
 *
 * Run as root: php tests/ssh_library_test.php
 *
 * It starts itself again in namespaces of its own, with this machine's sshd and
 * an account that exists only there. NBSRC: another copy of NetBase to test.
 */
use OCA\NetBase\Vendor\phpseclib3\Crypt\PublicKeyLoader;
use OCA\NetBase\Vendor\phpseclib3\Net\SFTP;
use OCA\NetBase\Vendor\phpseclib3\Net\SSH2;

if (posix_geteuid() !== 0 || !is_file('/usr/sbin/sshd')) {
	echo "SKIPPED: this test needs root and sshd\n";
	exit(0);
}
if (getenv('NB_INSIDE') === false) {
	putenv('NB_INSIDE=1');
	passthru('unshare -mnpf --kill-child --mount-proc ' . escapeshellarg(PHP_BINARY) . ' ' . escapeshellarg(__FILE__), $code);
	exit($code);
}
$src = getenv('NBSRC') ?: dirname(__DIR__);
spl_autoload_register(static function (string $c) use ($src): void {
	if (str_starts_with($c, 'OCA\\NetBase\\') && is_file($f = $src . '/lib/' . strtr(substr($c, 12), '\\', '/') . '.php')) {
		require $f;
	}
});
require (getenv('NCLIB') ?: '/var/www/nextcloud') . '/3rdparty/autoload.php';
$sys = static function (string $c): void {
	exec($c . ' 2>&1', $out, $rc);
	if ($rc !== 0) {
		fwrite(STDERR, "could not prepare: $c\n" . implode("\n", $out) . "\n");
		exit(2);
	}
};
$fail = 0;
$check = static function (string $what, bool $ok, mixed $got = null) use (&$fail): void {
	echo ($ok ? 'PASS  ' : 'FAIL  ') . $what . ($ok ? '' : '   got ' . json_encode($got)) . "\n";
	$fail += $ok ? 0 : 1;
};
$try = static function (callable $do): mixed {
	try {
		return $do();
	} catch (\Throwable $e) {
		return get_class($e) . ': ' . $e->getMessage();
	}
};

$W = '/mnt';
$sys('ip link set lo up && mount -t tmpfs -o size=64m,mode=0755 tmpfs /mnt && mount -t tmpfs -o size=1m,mode=0755 tmpfs /run && mkdir -p /run/sshd /mnt/home && chown 64999:64999 /mnt/home');
file_put_contents("$W/passwd", file_get_contents('/etc/passwd') . "nbselftest:x:64999:64999::$W/home:/bin/sh\n");
file_put_contents("$W/shadow", "root:*:1::::::\nsshd:*:1::::::\nnbselftest:" . crypt('pass word', '$6$nbsalt$') . ":19000::::::\n");
chmod("$W/shadow", 0600);
$sys("mount --bind $W/passwd /etc/passwd && mount --bind $W/shadow /etc/shadow");
$authorized = '';
foreach (['ed25519' => '', 'rsa' => '-b 3072', 'ecdsa' => '-b 256'] as $type => $more) {
	$sys("ssh-keygen -q -t $type $more -N '' -f $W/host_$type && ssh-keygen -q -t $type $more -N '' -f $W/key_$type && ssh-keygen -q -t $type $more -N 'a phrase' -f $W/locked_$type");
	$authorized .= file_get_contents("$W/key_$type.pub") . file_get_contents("$W/locked_$type.pub");
}
$sys("ssh-keygen -q -t rsa -b 3072 -m PEM -N 'a phrase' -f $W/locked_pem");
file_put_contents("$W/authorized", $authorized . file_get_contents("$W/locked_pem.pub"));
$port = 2300;
$serve = static function (string $host, string $more = '') use (&$port, $W, $sys): int {
	$port++;
	file_put_contents("$W/sshd$port", "Port $port\nListenAddress 127.0.0.1\nHostKey $W/host_$host\nPidFile none\nUsePAM no\nStrictModes no\nPasswordAuthentication yes\nAuthorizedKeysFile $W/authorized\nSubsystem sftp internal-sftp\nMaxStartups 100\n$more\n");
	$sys("/usr/sbin/sshd -f $W/sshd$port");
	// It goes to the background before it listens; on a busy machine that takes a moment.
	for ($i = 0; $i < 100 && !($there = @fsockopen('127.0.0.1', $port, $no, $why, 1)); $i++) {
		usleep(50000);
	}
	if ($there) {
		fclose($there);
	}
	return $port;
};
/** Sign in, run something, and take a file there and back. */
$round = static function (int $port, mixed $secret) use ($W): string|bool {
	$sftp = new SFTP('127.0.0.1', $port, 10);
	if (!$sftp->login('nbselftest', $secret)) {
		return 'not signed in';
	}
	$data = random_bytes(300000);
	foreach (['sent' => $sftp->put("$W/home/f", $data), 'the same' => $sftp->get("$W/home/f") === $data, 'as long' => $sftp->filesize("$W/home/f") === 300000] as $what => $ok) {
		if (!$ok) {
			return "a file was not $what: " . $sftp->getLastSFTPError();
		}
	}
	$ssh = new SSH2('127.0.0.1', $port, 10);
	return $ssh->login('nbselftest', $secret) && trim((string)$ssh->exec('echo "it works"')) === 'it works' ? true : 'the command did not run';
};
$key = static fn (string $name, string $phrase = '') => PublicKeyLoader::load((string)file_get_contents("$W/$name"), $phrase === '' ? false : $phrase);

foreach (['ed25519', 'rsa', 'ecdsa'] as $type) {
	$at = $serve($type);
	$r = $try(fn () => $round($at, $key("key_$type")));
	$check("signs in with a $type key at a server with one", $r === true, $r);
	$r = $try(fn () => $round($at, $key("locked_$type", 'a phrase')));
	$check("and with a $type key that has a passphrase", $r === true, $r);
}
$at = $serve('ed25519');
$r = $try(fn () => $round($at, $key('locked_pem', 'a phrase')));
$check('signs in with a key in the older PEM form', $r === true, $r);
$r = $try(fn () => $round($at, 'pass word'));
$check('signs in with a password', $r === true, $r);
$r = $try(fn () => (new SSH2('127.0.0.1', $at, 10))->login('nbselftest', 'wrong'));
$check('a wrong password is refused', $r === false, $r);
foreach (['KexAlgorithms' => ['curve25519-sha256', 'ecdh-sha2-nistp256', 'ecdh-sha2-nistp521', 'diffie-hellman-group-exchange-sha256', 'diffie-hellman-group14-sha256', 'diffie-hellman-group16-sha512'],
	'Ciphers' => ['aes256-gcm@openssh.com', 'chacha20-poly1305@openssh.com', 'aes128-ctr', 'aes256-ctr']] as $what => $names) {
	foreach ($names as $name) {
		$there = $serve('ed25519', "$what $name");
		$r = $try(fn () => $round($there, $key('key_ed25519')));
		$check("works over $name", $r === true, $r);
	}
}

// ---- a terminal, as NetBase opens one, held open and read in short turns
$r = $try(function () use ($serve, $key): string|bool {
	$ssh = new \OCA\NetBase\Service\TermSsh('127.0.0.1', $serve('ed25519', 'AcceptEnv LC_*'), 10);
	$ssh->setWindowSize(100, 30);
	$ssh->setTerminal('vt100');
	$ssh->setEnvironment(['LC_TEST' => 'from here']);
	if (!$ssh->login('nbselftest', $key('key_ed25519'))) {
		return 'not signed in';
	}
	$ssh->openShell();
	$until = static function (string $what) use ($ssh): string {
		$all = '';
		$ssh->setTimeout(0.2);
		for ($i = 0; $i < 25 && !str_contains($all, $what); $i++) {
			$all .= (string)$ssh->read();
		}
		return $all;
	};
	$until('$ ');
	for ($i = 0; $i < 5; $i++) {
		$ssh->read();   // nothing to say
	}
	$ssh->write("echo \"<\$TERM \$LC_TEST \$(stty size)>\"\n");
	$said = $until('>' . "\r\n");
	if (!str_contains($said, '<vt100 from here 30 100>')) {
		return $said;
	}
	$ssh->write("seq 1 40000 | tail -c 100000; echo en''d\n");
	$said = $until("end\r\n");
	return str_contains($said, "39999\r\n40000\r\nend") && $ssh->isConnected() ? true : 'cut short: ' . substr($said, -60);
});
$check('a terminal stays open, with its size, type and variables', $r === true, $r);

// ---- a server that does not keep to the protocol
/** One that says what it is given and then waits. */
$speak = static function (string $bytes) use (&$port): array {
	$port++;
	$server = stream_socket_server("tcp://127.0.0.1:$port");
	$pid = pcntl_fork();
	if ($pid === 0) {
		$c = stream_socket_accept($server, 20);
		@fwrite($c, $bytes);
		sleep(8);
		posix_kill(getmypid(), SIGKILL);
	}
	fclose($server);
	return [$port, $pid];
};
[$there, $pid] = $speak(str_repeat("hello\r\n", 3000) . "SSH-2.0-test\r\n");
$r = $try(fn () => (new SSH2('127.0.0.1', $there, 5))->login('nbselftest', 'x'));
$check('one that goes on without saying what it is is given up', is_string($r) && str_contains($r, 'Too much data'), $r);
posix_kill($pid, SIGKILL);
$frame = static function (string $payload): string {
	$pad = 8 - (strlen($payload) + 5) % 8;
	$pad += $pad < 4 ? 8 : 0;
	return pack('NC', strlen($payload) + $pad + 1, $pad) . $payload . str_repeat("\0", $pad);
};
[$there, $pid] = $speak("SSH-2.0-test\r\n" . $frame(chr(52)));
$r = $try(fn () => (new SSH2('127.0.0.1', $there, 5))->login('nbselftest', 'x'));
$check('one that begins with anything but the key exchange is given up at once', is_string($r) && str_contains($r, 'Expected SSH_MSG_KEXINIT'), $r);
posix_kill($pid, SIGKILL);

echo $fail ? "$fail FAILED\n" : "ALL PASS\n";
exit($fail ? 1 : 0);
