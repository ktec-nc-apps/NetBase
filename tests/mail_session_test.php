<?php
/**
 * Regression test: what MailService makes of the things mail servers say.
 *
 * Each case runs against a stand-in on the loopback (tests/mail/standin.py)
 * that plays one conversation.
 *
 * Run: php tests/mail_session_test.php
 */
namespace OCP {
	if (!interface_exists(IL10N::class)) { interface IL10N {} }
	if (!interface_exists(IConfig::class)) { interface IConfig {} }
	/** Hands out the one service MailService asks the container for. */
	class Server { public static $tools; public static function get(string $class) { return self::$tools; } }
}
namespace Psr\Log { if (!interface_exists(LoggerInterface::class)) { interface LoggerInterface {} } }

namespace OCA\NetBase\Db {
	/** A saved connection, without a database. */
	class EndpointEntity {
		public function __construct(private string $kind, private int $port, private string $user) {}
		public function getKind() { return $this->kind; }
		public function getHost() { return '127.0.0.1'; }
		public function getPort() { return $this->port; }
		public function getUsername() { return $this->user; }
	}
}

namespace OCA\NetBase\Service {
	class EndpointService {
		public string $secret = '';
		public function secret($e): string { return $this->secret; }
		public function option($e, string $name, $default = null) { return $name === 'mode' ? 'none' : $default; }
		public function touch($e, string $result): void {}
	}
}

namespace {
	use OCA\NetBase\Db\EndpointEntity;
	use OCA\NetBase\Service\EndpointService;
	use OCA\NetBase\Service\L10nService;
	use OCA\NetBase\Service\MailService;
	use OCA\NetBase\Service\ToolService;

	$lib = __DIR__ . '/../lib/Service';
	foreach (['L10nService', 'ToolService', 'MimeMessage', 'MailService'] as $c) { require "$lib/$c.php"; }
	foreach (glob("$lib/Worded*.php") as $f) { require_once $f; }
	class Words extends L10nService {
		public function __construct() {}
		public function t(string $s, array $p = []): string { return $p === [] ? $s : vsprintf($s, $p); }
		public function said(\Throwable $e): string { return $e->getMessage(); }
	}
	class Settings implements \OCP\IConfig { public function getAppValue($a, $k, $d = '') { return $k === 'allow_self_targets' ? 'yes' : $d; } }
	$make = static function (string $class, array $with) {
		$o = (new ReflectionClass($class))->newInstanceWithoutConstructor();
		foreach ($with as $k => $v) { (new ReflectionProperty($class, $k))->setValue($o, $v); }
		return $o;
	};
	$words = new Words();
	$tools = $make(ToolService::class, ['config' => new Settings(), 'l' => $words]);
	\OCP\Server::$tools = $tools;
	$endpoints = new EndpointService();
	$mail = $make(MailService::class, ['endpoints' => $endpoints, 'tools' => $tools, 'l' => $words]);

	$fail = 0;
	$check = static function (string $name, bool $ok, $got = '') use (&$fail): void {
		$got = is_string($got) ? $got : (string)json_encode($got, JSON_UNESCAPED_UNICODE | JSON_PARTIAL_OUTPUT_ON_ERROR);
		echo ($ok ? 'PASS' : 'FAIL') . "  $name" . ($ok ? '' : '  (' . substr($got, 0, 600) . ')') . "\n";
		if (!$ok) { $fail++; }
	};

	/** Starts a server that plays this conversation; its port. */
	$dir = sys_get_temp_dir() . '/nbmail-' . bin2hex(random_bytes(4));
	mkdir($dir);
	$servers = [];
	$serve = static function (string $greeting, array $answers) use ($dir, &$servers): int {
		$file = $dir . '/' . count($servers) . '.json';
		file_put_contents($file, json_encode(['greeting' => $greeting, 'answers' => $answers]));
		$servers[] = proc_open(['python3', __DIR__ . '/mail/standin.py', $file], [1 => ['pipe', 'w']], $pipes);
		$GLOBALS['pipes'][] = $pipes;
		return (int)fgets($pipes[1]);
	};
	register_shutdown_function(static function () use ($dir, &$servers): void {
		foreach ($servers as $p) { proc_terminate($p); }
		array_map('unlink', glob("$dir/*") ?: []);
		rmdir($dir);
	});

	// ---- the conversation shown afterwards never holds the password

	$smtp = $serve('220 mail.example ESMTP', [
		['^EHLO', "250-mail.example\r\n250 AUTH LOGIN"],
		['^AUTH LOGIN$', '334 VXNlcm5hbWU6'],
		['^dXNlcg==$', '334 UGFzc3dvcmQ6'],
		['^QUIT', '221 bye'],
		['.', '235 ok'],
	]);
	$endpoints->secret = 'hunter22';
	$r = $mail->login(new EndpointEntity('smtp', $smtp, 'user'));
	$check('SMTP with AUTH LOGIN signs in', $r['ok'], $r);
	$check('its conversation does not hold the password', !str_contains(implode("\n", $r['transcript']), base64_encode('hunter22')), $r['transcript']);

	$imap = $serve('* OK ready', [
		['LOGIN', 'a3 OK done'],
		['STATUS', "* STATUS INBOX (MESSAGES 3 UNSEEN 1 RECENT 0)\r\na4 OK done"],
		['LIST', "* LIST () \"/\" INBOX\r\na5 OK done"],
		['LOGOUT', "* BYE\r\na9 OK done"],
	]);
	$endpoints->secret = 'correct horse "battery" staple';
	$r = $mail->login(new EndpointEntity('imap', $imap, 'user'));
	$text = implode("\n", $r['transcript']);
	$check('IMAP signs in with a password of several words', $r['ok'] && $r['details']['inbox']['messages'] === 3, $r);
	$check('its conversation holds no word of it', !preg_match('/correct|horse|battery|staple/', $text) && str_contains($text, 'LOGIN "user" ***'), $text);

	$pop = $serve('+OK ready', [['^USER', '+OK'], ['^PASS', '+OK'], ['^STAT', '+OK 2 300'], ['^QUIT', '+OK']]);
	$r = $mail->login(new EndpointEntity('pop3', $pop, 'user'));
	$text = implode("\n", $r['transcript']);
	$check('nor does that of POP3', $r['ok'] && !preg_match('/correct|horse|battery|staple/', $text), $text);

	// ---- a word from the server before its answer (RFC 3501 7.1: untagged OK, "may be sent at any time")

	$imap = $serve('* OK ready', [
		['LOGIN', "* OK [ALERT] The password runs out in 3 days\r\na3 OK done"],
		['STATUS', "* STATUS INBOX (MESSAGES 3 UNSEEN 1 RECENT 0)\r\na4 OK done"],
		['LIST', "* LIST () \"/\" INBOX\r\na5 OK done"],
		['LOGOUT', "* BYE\r\na9 OK done"],
	]);
	$r = $mail->login(new EndpointEntity('imap', $imap, 'user'));
	$check('a notice before the answer is not taken for a refusal', $r['ok'] && $r['details']['inbox']['messages'] === 3, $r);
	$imap = $serve('* OK ready', [['LOGIN', 'a3 NO wrong password'], ['.', '* BYE']]);
	$r = $mail->login(new EndpointEntity('imap', $imap, 'user'));
	$check('a refusal still is one', !$r['ok'] && str_contains((string)$r['error'], 'wrong password'), $r);

	// ---- lines longer than 64 KB

	// 20,000 messages match: their numbers come as one line of 128 KB.
	$uids = range(100001, 120000);
	$row = static fn (int $uid): string => "* 1 FETCH (UID $uid FLAGS () RFC822.SIZE 10 INTERNALDATE \"01-Dec-2026 09:00:00 +0900\" BODY[HEADER.FIELDS (FROM TO CC SUBJECT DATE CONTENT-TYPE)] {" . strlen("Subject: m$uid\r\n\r\n") . "}\r\nSubject: m$uid\r\n\r\n)\r\n";
	$imap = $serve('* OK ready', [
		['LOGIN', 'a3 OK done'],
		['LIST', "* LIST () \"/\" INBOX\r\nr1 OK done"],
		['EXAMINE', "* 20000 EXISTS\r\nr2 OK done"],
		['CAPABILITY', "* CAPABILITY IMAP4rev1\r\nc1 OK done"],
		['UID SEARCH', '* SEARCH ' . implode(' ', $uids) . "\r\nq1 OK done"],
		['UID FETCH 120000,119999 ', $row(120000) . $row(119999) . 'r3 OK done'],
		['UID FETCH', 'r3 OK done'],
		['LOGOUT', "* BYE\r\nr9 OK done"],
	]);
	$r = $mail->messages(new EndpointEntity('imap', $imap, 'user'), 'INBOX', 0, 2, 20.0, 'invoice');
	$check('a search that finds 20,000 messages finds them all', $r['total'] === 20000, $r['total']);
	$check('and lists the newest', array_column($r['messages'], 'ref') === ['uid:120000', 'uid:119999'] || array_column($r['messages'], 'ref') === ['uid:119999', 'uid:120000'], $r['messages']);

	$long = '<p>' . str_repeat('0123456789', 13107) . '</p>';
	$pop = $serve('+OK ready', [
		['^USER|^PASS|^QUIT', '+OK'],
		['^UIDL', "+OK\r\n1 abc\r\n."],
		['^LIST', "+OK\r\n1 131100\r\n."],
		['^TOP', "+OK\r\nSubject: long\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n$long\r\nthe end\r\n."],
	]);
	$r = $mail->message(new EndpointEntity('pop3', $pop, 'user'), '', 'pop:1:abc');
	$check('a long line in a message read over POP3 is not broken up', str_contains((string)$r['html'], $long) && str_contains((string)$r['html'], 'the end'), strlen((string)$r['html']));

	// ---- names in the header, read back by Python's email package

	$names = ['Suzuki, 花子', 'taro@home 太郎', '(KTEC) 山田', 'Dr. <Müller>; Hans', '佐藤, 太郎 (営業)', 'Sato, Taro', str_repeat('長い名前 ', 20) . '様', ''];
	$to = array_map(static fn (string $n): array => ['name' => $n, 'address' => 'a@example.jp'], $names);
	[$raw] = (new ReflectionMethod(MailService::class, 'buildMail'))->invoke($mail, 'me@example.jp', $to, [], 's', 'body', [], '', '');
	$p = proc_open(['python3', '-I', '-c', <<<'PY'
import sys, json, email
from email.header import decode_header, make_header
from email.utils import getaddresses
m = email.message_from_bytes(sys.stdin.buffer.read())
print(json.dumps([[str(make_header(decode_header(n))), a] for n, a in getaddresses([m["To"]])]))
PY], [['pipe', 'r'], ['pipe', 'w']], $io);
	fwrite($io[0], $raw);
	fclose($io[0]);
	$got = json_decode((string)stream_get_contents($io[1]), true);
	$check('each name in the To header stays with its address', $got === array_map(static fn (string $n): array => [$n, 'a@example.jp'], $names), $got);

	// ---- the certificate, by the days it has left

	$says = static fn (?int $days): array => array_column(array_filter((new ReflectionMethod(MailService::class, 'serverFindings'))->invoke($mail,
		['ok' => true, 'protocol' => 'imap', 'auth' => [], 'tls' => ['protocol' => 'TLSv1.3', 'cipher' => 'x', 'expiresIn' => $days]]),
		static fn (array $f): bool => $f['area'] === 'Certificate'), 'level');
	$got = array_map($says, [90, 20, 5, 0, -1, null]);
	$check('one that runs out today is reported like one that runs out tomorrow', $got === [[], ['warn'], ['bad'], ['bad'], ['bad'], []], $got);

	echo $fail === 0 ? "\nall good\n" : "\n$fail failed\n";
	exit($fail === 0 ? 0 : 1);
}
