<?php

declare(strict_types=1);

namespace OCA\NetBase\Service;

/**
 * Tells a script's own variables from the browser's.
 *
 * A device's script says "location" and means the address of the page — or a
 * variable it has just declared under that name: the place a printer stands
 * in, a field of a form. ProxyService has to change the first and must not
 * touch the second. "var location = args.location" turned into
 * "var __nbLoc.href = …" is a syntax error, and the whole file is lost with
 * it: seen on a Yamaha router, a Canon printer and a Check Point appliance
 * (2026-12-23), each of which stayed blank or lost its menu.
 *
 * This is not a JavaScript parser. It follows what decides where a name
 * belongs — strings, comments, brackets, declarations, parameters — and says
 * so when it has lost the thread, rather than guess.
 */
final class ScriptNames {
	/** The name is the browser's: the window's own property. */
	public const BROWSER = 0;
	/** The script declared a variable, a parameter or a field of that name. */
	public const OWN = 1;
	/** "var location = …" outside any function, which is the browser's all the same. */
	public const GLOBAL_VAR = 2;
	/** Part of a text, not of the program. */
	public const TEXT = 3;

	/** Words after which a "/" begins a regular expression. */
	private const BEFORE_REGEX = ['return' => 1, 'typeof' => 1, 'case' => 1, 'in' => 1, 'of' => 1, 'delete' => 1, 'void' => 1, 'do' => 1, 'else' => 1, 'throw' => 1, 'new' => 1, 'instanceof' => 1, 'yield' => 1, 'await' => 1];
	/** Words whose brackets hold a condition, not parameters. */
	private const CONTROL = ['if' => 1, 'for' => 1, 'while' => 1, 'switch' => 1, 'with' => 1, 'await' => 1];

	private const STRINGS = '"(?:[^"\\\\\r\n]|\\\\(?:\r\n|.))*+"|\'(?:[^\'\\\\\r\n]|\\\\(?:\r\n|.))*+\'';
	/** The same where a character is two bytes and the second may be a backslash. */
	private const STRINGS_SJIS = '"(?:[\x81-\x9f\xe0-\xfc].|[^"\\\\\r\n]|\\\\(?:\r\n|.))*+"|\'(?:[\x81-\x9f\xe0-\xfc].|[^\'\\\\\r\n]|\\\\(?:\r\n|.))*+\'';

	/**
	 * Every place one of the names stands as a word of its own — not as a
	 * property ("a.top") and not as the name of one ("{top: 1}").
	 *
	 * @param list<string> $names plain identifiers
	 * @return list<array{0: int, 1: string, 2: int}>|null offset, name and one of
	 *         the constants above, in order; null when the script was not understood
	 */
	public static function find(string $js, array $names): ?array {
		$sjis = !mb_check_encoding($js, 'UTF-8') && !mb_check_encoding($js, 'EUC-JP') && mb_check_encoding($js, 'SJIS-win');
		$strings = $sjis ? self::STRINGS_SJIS : self::STRINGS;
		$words = implode('|', array_map(static fn (string $n): string => preg_quote($n, '~'), $names));
		$next = '~(?<comment>//[^\r\n]*+|/\*.*?\*/|<!--[^\r\n]*+|^[ \t]*+-->[^\r\n]*+)'
			. '|(?<string>' . $strings . ')'
			. '|(?<![\w$#])(?<word>var|let|const|function|class|import|' . $words . ')(?![\w$])'
			. '|(?<mark>=>|[/`{}()\[\],;])~sm';

		// Scopes: [the one around it, whether "var" stops here, the names in it].
		$scopes = [[-1, true, []]];
		$scope = 0;
		// Open brackets. Each: the sign that opened it, the scope to go back to,
		// the declaration going on directly inside it, whether it takes apart a
		// value being declared, and where among the uses it began.
		$open = [['', 0, '', false, 0, '']];
		$uses = [];
		$pending = null;     // the scope the next "{" opens
		$class = false;      // the next "{" is the body of a class
		$control = false;    // the last ")" closed a condition
		$comments = [];      // where each ended => where it began
		$last = 0;           // where the last thing of interest ended
		$lastMark = '';
		$at = 0;
		$size = strlen($js);

		while ($at < $size) {
			$found = preg_match($next, $js, $m, PREG_OFFSET_CAPTURE | PREG_UNMATCHED_AS_NULL, $at);
			if ($found === false) {
				return null;
			}
			if ($found === 0) {
				break;
			}
			$begin = $m[0][1];
			$at = $begin + strlen($m[0][0]);
			if ($m['comment'][0] !== null) {
				$comments[$at - 1] = $begin;
				continue;
			}
			if ($m['string'][0] !== null) {
				foreach (self::inText($m['string'][0], $names) as [$offset, $name]) {
					$uses[] = [$begin + $offset, $name, $scope, false, self::TEXT];
				}
				continue;
			}
			$top = count($open) - 1;

			if ($m['word'][0] !== null) {
				$word = $m['word'][0];
				[$before, $beforeAt] = self::before($js, $begin, $comments);
				$after = self::after($js, $at);
				if ($before === '.' && substr($js, $beforeAt - 2, 3) !== '...') {
					continue;                        // somebody's property
				}
				if ($after === ':' && ($before === '{' || $before === ',') && $open[$top][0] !== '(') {
					continue;                        // {location: …}
				}
				if ($word === 'var' || $word === 'let' || $word === 'const' || $word === 'import') {
					if ($after === '(' || $after === '.' || $after === '=') {
						continue;                    // import(…), or an old script's own "let"
					}
					$open[$top][2] = $word === 'import' ? 'const' : $word;
					$last = $at;
					$lastMark = 'declare';
					continue;
				}
				if ($word === 'class') {
					$class = true;
					continue;
				}
				if ($word === 'function') {
					continue;
				}
				$wordBefore = $before !== '' && ctype_alpha($before) ? self::wordAt($js, $beforeAt) : '';
				if ($wordBefore === 'function' || $wordBefore === 'class' || $after === '(' && $open[$top][5] === 'class') {
					if ($wordBefore !== '') {
						$scopes[self::home($scopes, $scope, $wordBefore === 'function')][2][$word] = true;
					}
					$uses[] = [$begin, $word, $scope, false, self::OWN];
					continue;
				}
				if ($open[$top][5] === 'class' && ($after === '=' || $after === ';' || $after === '}')) {
					$uses[] = [$begin, $word, $scope, false, self::OWN];
					continue;                        // a field of a class
				}
				// The name a declaration gives, directly or taken out of a value.
				$alone = $last === $begin || trim(substr($js, $last, $begin - $last)) === '';
				$kind = $open[$top][2];
				$declares = $kind !== '' && ($open[$top][3]
					? $after !== ':' && in_array($before, ['{', '[', ',', ':', '.'], true)
					: $alone && ($lastMark === 'declare' || $lastMark === ','));
				if ($declares) {
					$home = self::home($scopes, $scope, $kind === 'var');
					if ($home === 0 && $kind === 'var') {
						$uses[] = [$begin, $word, $scope, false, self::GLOBAL_VAR];
						continue;
					}
					$scopes[$home][2][$word] = true;
				}
				if ($after === '=' && self::arrowAt($js, $at)) {
					// location => …: the one parameter of what follows.
					$scopes[] = [$scope, true, [$word => true]];
					$uses[] = [$begin, $word, count($scopes) - 1, false, self::BROWSER];
					$pending = count($scopes) - 1;
					continue;
				}
				// Could this be a parameter, should the bracket turn out to hold some?
				$could = in_array($before, ['(', ',', '{', '[', ':', '.'], true) && in_array($after, [',', ')', '}', ']', '='], true);
				$uses[] = [$begin, $word, $scope, $could, self::BROWSER];
				continue;
			}

			$mark = $m['mark'][0];
			if ($mark === '/') {
				$end = self::regexEnd($js, $begin, $control && $lastMark === ')' && trim(substr($js, $last, $begin - $last)) === '', $comments);
				if ($end !== null) {
					$at = $end;
				}
				continue;
			}
			if ($mark === '`') {
				$at = self::template($js, $at, $inner);
				if ($at < 0) {
					return null;
				}
				if ($inner) {
					$open[] = ['`', $scope, '', false, count($uses), ''];
					$last = $at;
					$lastMark = '`';
				}
				continue;
			}
			// What an arrow gives back without brackets ends here.
			if ($mark !== '=>' && $mark !== '(' && $mark !== '[' && $mark !== '{') {
				while ($open[$top][0] === '=>') {
					$scope = $open[$top][1];
					array_pop($open);
					$top--;
				}
			}
			switch ($mark) {
				case ';':
					$open[$top][2] = $open[$top][3] ? $open[$top][2] : '';
					break;
				case ',':
					break;
				case '=>':
					if ($pending === null) {
						$scopes[] = [$scope, true, []];      // its parameter has another name
						$pending = count($scopes) - 1;
					}
					if (self::after($js, $at) !== '{') {
						$open[] = ['=>', $scope, '', false, count($uses), ''];
						$scope = $pending;
						$pending = null;
					}
					break;
				case '(':
					$open[] = ['(', $scope, '', false, count($uses), self::wordBefore($js, $begin, $comments)];
					break;
				case '[':
				case '{':
					// Taking a value apart: var {location} = …, and deeper inside one.
					$alone = trim(substr($js, $last, $begin - $last)) === '';
					$apart = $open[$top][2] !== '' && ($open[$top][3]
						? in_array(self::before($js, $begin, $comments)[0], ['{', '[', ',', ':', '.'], true)
						: $alone && ($lastMark === 'declare' || $lastMark === ','));
					$kind = $mark === '{' && $class ? 'class' : '';
					$open[] = [$mark, $scope, $apart ? $open[$top][2] : '', $apart, count($uses), $kind];
					if ($mark === '{') {
						if ($pending !== null && !$class) {
							$scope = $pending;
							$pending = null;
						} elseif (!$apart) {
							$scopes[] = [$scope, false, []];
							$scope = count($scopes) - 1;
						}
						$class = false;
					}
					break;
				case '}':
					if ($open[$top][0] === '`') {
						$at = self::template($js, $at, $inner);
						if ($at < 0) {
							return null;
						}
						if (!$inner) {
							array_pop($open);
						}
						break;
					}
					if ($open[$top][0] !== '{') {
						return null;
					}
					$scope = $open[$top][1];
					array_pop($open);
					break;
				case ']':
					if ($open[$top][0] !== '[') {
						return null;
					}
					array_pop($open);
					break;
				case ')':
					if ($open[$top][0] !== '(') {
						return null;
					}
					[, , , , $first, $word] = $open[$top];
					array_pop($open);
					$control = isset(self::CONTROL[$word]);
					$follows = self::after($js, $at);
					$arrow = $follows === '=' && self::arrowAt($js, $at);
					if ($arrow || ($follows === '{' && !$control)) {
						// Those were parameters, and what follows is theirs.
						$scopes[] = [$scope, $word !== 'catch', []];
						$pending = count($scopes) - 1;
						for ($i = $first, $n = count($uses); $i < $n; $i++) {
							if ($uses[$i][2] === $scope) {
								$uses[$i][2] = $pending;
							}
							if ($uses[$i][3]) {
								$scopes[$pending][2][$uses[$i][1]] = true;
								$uses[$i][2] = $pending;
							}
						}
					}
					break;
			}
			$last = $at;
			$lastMark = $mark;
		}
		while (end($open)[0] === '=>') {
			array_pop($open);
		}
		if (count($open) !== 1) {
			return null;
		}

		$out = [];
		foreach ($uses as [$offset, $name, $in, , $what]) {
			if ($what === self::BROWSER) {
				for ($s = $in; $s >= 0; $s = $scopes[$s][0]) {
					if (isset($scopes[$s][2][$name])) {
						$what = self::OWN;
						break;
					}
				}
			}
			$out[] = [$offset, $name, $what];
		}
		return $out;
	}

	/** Where a declaration made here belongs: "var" to the function around it. */
	private static function home(array $scopes, int $scope, bool $var): int {
		while ($var && !$scopes[$scope][1]) {
			$scope = $scopes[$scope][0];
		}
		return $scope;
	}

	/**
	 * @param array<int, int> $comments
	 * @return array{0: string, 1: int} the last character that is not a space or in a comment, and where it is
	 */
	private static function before(string $js, int $at, array $comments): array {
		$at--;
		while ($at >= 0 && (ctype_space($js[$at]) || isset($comments[$at]))) {
			$at = ($comments[$at] ?? $at) - 1;
		}
		return $at < 0 ? ['', -1] : [$js[$at], $at];
	}

	private static function after(string $js, int $at): string {
		return preg_match('~\G(?:\s++|/\*.*?\*/|//[^\r\n]*+)*+(.)~s', $js, $m, 0, $at) === 1 ? $m[1] : '';
	}

	private static function arrowAt(string $js, int $at): bool {
		return preg_match('~\G(?:\s++|/\*.*?\*/)*+=>~s', $js, $m, 0, $at) === 1;
	}

	private static function wordAt(string $js, int $end): string {
		$at = $end;
		while ($at >= 0 && (ctype_alnum($js[$at]) || $js[$at] === '_' || $js[$at] === '$')) {
			$at--;
		}
		return substr($js, $at + 1, $end - $at);
	}

	private static function wordBefore(string $js, int $at, array $comments): string {
		[$char, $end] = self::before($js, $at, $comments);
		return $char === '' ? '' : self::wordAt($js, $end);
	}

	/** Where the regular expression that begins here ends, or null when the "/" divides. */
	private static function regexEnd(string $js, int $at, bool $afterCondition, array $comments): ?int {
		[$before, $end] = self::before($js, $at, $comments);
		if ($before !== '' && !$afterCondition) {
			if (ctype_alnum($before) || $before === '_' || $before === '$' || ord($before) >= 0x80) {
				$word = self::wordAt($js, $end);
				if (!isset(self::BEFORE_REGEX[$word]) || self::before($js, $end - strlen($word) + 1, $comments)[0] === '.') {
					return null;
				}
			} elseif (str_contains(')]"\'`', $before)) {
				return null;
			} elseif (($before === '+' || $before === '-') && $end > 0 && $js[$end - 1] === $before) {
				return null;                             // i++ / 2
			}
		}
		$tail = $before === '}' ? '(?=\s*+[.;,)])' : '';
		return preg_match('~\G/(?:[^/\\\\\[\r\n]|\\\\.|\[(?:[^\]\\\\\r\n]|\\\\.)*+\])++/[a-z]*+' . $tail . '~', $js, $m, 0, $at) === 1
			? $at + strlen($m[0])
			: null;
	}

	/** Past the text of a `template`: to its end, or to the script inside it ($inner). */
	private static function template(string $js, int $at, ?bool &$inner): int {
		$inner = false;
		if (preg_match('~\G(?:[^`\\\\$]++|\\\\.|\$(?!\{))*+(`|\$\{)~s', $js, $m, 0, $at) !== 1) {
			return -1;
		}
		$inner = $m[1] === '${';
		return $at + strlen($m[0]);
	}

	/**
	 * Names in a quoted text that are data. Pages do keep program text in
	 * strings — "<a onclick=\"location='/x'\">" — and that is left to be put
	 * right like any other; "&location=" + value is a field being sent, and
	 * "toolbar=no,location=no" is how a window is to look.
	 *
	 * @param list<string> $names
	 * @return list<array{0: int, 1: string}>
	 */
	private static function inText(string $string, array $names): array {
		$out = [];
		foreach ($names as $name) {
			if (!str_contains($string, $name)) {
				continue;
			}
			preg_match_all('~(?<![\w$.])' . preg_quote($name, '~') . '(?=\s*+=(?!=))~', $string, $all, PREG_OFFSET_CAPTURE);
			foreach ($all[0] as [, $at]) {
				$before = $string[$at - 1];
				$rest = ltrim(substr($string, $at + strlen($name)));
				$value = ltrim(substr($rest, 1));
				$quoted = preg_match('~^\\\\?["\'][^"\']?~', $value) === 1 && $value !== $string[0];
				$field = $at === 1 || str_contains('?&,', $before) && $string[max(0, $at - 2)] !== '&';
				if ($field && !$quoted) {
					$out[] = [$at, $name];
				}
			}
		}
		return $out;
	}
}
