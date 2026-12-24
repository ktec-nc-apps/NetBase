<?php
/**
 * Regression test: a file transfer whose answer breaks off (a time limit, a
 * fatal error, a proxy in between) is a failure, not a finished transfer. The
 * stream simply ends then, without the closing "done" line.
 *
 * runJob() is taken out of js/netbase.js and run under node with a made-up fetch.
 *
 * Run: php tests/transfer_cut_test.php
 */
$src = file_get_contents(__DIR__ . '/../js/netbase.js');
$from = strpos($src, "\n      async runJob(job) {") + 1;
$job = substr($src, $from, strpos($src, "\n      },", $from) + 9 - $from);
$script = <<<JS
const BASE = '', TOKEN = '', T = (s) => s;
let lines = '';
globalThis.fetch = async () => new Response(lines);
const app = { settings: {}, filesTarget: 'X', fileTarget: (b) => b, $job };
const START = '{"stage":"start","total":1000,"name":"a"}\\n{"stage":"progress","done":400,"total":1000}\\n';
for (const [name, more, want] of [
	['cut off', '', 'refused'],
	['cut off in the closing line', '{"stage":"done","byt', 'refused'],
	['finished', '{"stage":"done","bytes":1000}\\n', 'done 1000'],
	['skipped', '{"stage":"done","bytes":0,"skipped":true}\\n', 'done 400'],
	['the name is taken', '{"stage":"exists","name":"a"}\\n', 'asks'],
	['an error', '{"stage":"error","message":"disk full"}\\n', 'disk full'],
]) {
	lines = START + more;
	const job = { direction: 'up' };
	let got;
	try { await app.runJob(job); got = job.exists ? 'asks' : 'done ' + job.done; } catch (e) { got = e.message === 'The server did not answer.' ? 'refused' : e.message; }
	console.log((got === want ? 'ok   ' : 'FAIL ') + name + (got === want ? '' : ': ' + got));
}
JS;
$p = proc_open(['node', '--input-type=module', '-'], [['pipe', 'r'], ['pipe', 'w'], ['file', 'php://stderr', 'w']], $pipes);
fwrite($pipes[0], $script);
fclose($pipes[0]);
$out = stream_get_contents($pipes[1]);
$code = proc_close($p);
echo $out;
$bad = $code !== 0 || substr_count($out, "ok   ") !== 6;
echo $bad ? "FAILED\n" : "ALL OK\n";
exit($bad ? 1 : 0);
