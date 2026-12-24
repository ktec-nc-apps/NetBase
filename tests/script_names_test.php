<?php
/**
 * A device's script may call something of its own "location", "top" or
 * "parent", and rewriting leaves that alone (ScriptNames, ProxyService::rewriteJs()).
 *
 * Run: php tests/script_names_test.php
 */
namespace {
require __DIR__ . '/../lib/Service/ScriptNames.php';
require __DIR__ . '/../lib/Service/ProxyService.php';
$class = new ReflectionClass('OCA\NetBase\Service\ProxyService');
$proxy = $class->newInstanceWithoutConstructor();
$js = $class->getMethod('rewriteJs');
$place = $class->getMethod('shimPlace');
$start = $class->getMethod('baseOf');
$fail = 0;
$is = function (string $what, $got, $want) use (&$fail): void {
	echo ($got === $want ? 'ok   ' : 'FAIL ') . $what . ($got === $want ? '' : "\n     got  " . json_encode($got) . "\n     want " . json_encode($want)) . "\n";
	$fail += $got === $want ? 0 : 1;
};
foreach ([
	// left as they are
	['function f(){var location="";location=g();return location.replace("a","b")}', null],
	['function f(a){var b=1,location=a.location;return location.href}', null],
	['const g=({location})=>location.pathname', null],
	['class A{location=null;m(top){return top.x}}', null],
	['var u="/set?name=a&location="+v', null],
	['$location.replace("/x");$parent.location', null],
	['function f(){var top=5;return top==5}', null],
	// the browser's
	['location="/x"', '__nbLoc.href ="/x"'],
	['location.href="/x"', '__nbLoc.href="/x"'],
	['var location="/x"', 'var __nbGone = __nbLoc.href ="/x"'],
	['this.location=window.location', 'this.__nbLocation =window.location'],
	['this.location.pathname', 'this.__nbPlace.pathname'],
	['top.G_option=1', 'window.__nbTop.G_option=1'],
	['if(top!=self)go()', 'if(window.__nbTop!=self)go()'],
	['var s="</a>",r=/["\'(]/;top.x()', 'var s="</a>",r=/["\'(]/;window.__nbTop.x()'],
] as [$in, $want]) {
	$is($in, $js->invoke($proxy, $in), $want ?? $in);
}
foreach (['<!--<meta charset="x">--><head>|<script>1</script>', '<head><meta charset="x">|<script>1</script>', '<head>|<script>"<meta charset=x>"</script>'] as $page) {
	$is("goes at the bar: $page", $place->invoke(null, str_replace('|', '', $page)), strpos($page, '|'));
}
foreach ([['/login/', '/', '/login/'], ['http://10.0.0.1/a/', '/', '/a/'], ['ui/', '/x/y.html', '/x/ui/'], ['../ui/', '/x/y.html', '/ui/'], ['http://10.0.0.10/', '/', null], ['//other/', '/', null]] as [$href, $path, $want]) {
	$is("<base href=\"$href\"> on $path", $start->invoke($proxy, $href, 'http://10.0.0.1', $path), $want);
}
echo $fail ? "$fail FAILED\n" : "ALL OK\n";
exit($fail ? 1 : 0);
}
