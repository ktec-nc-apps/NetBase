/* NetBase — administration settings panel.
 * Plain DOM, no framework: this page is rendered by Nextcloud's own settings
 * app, and it only has to collect a handful of values and POST them. */
(function () {
	'use strict';

	var root = document.getElementById('netbase-admin');
	if (!root) {
		return;
	}

	var BASE = (window.OC && OC.generateUrl) ? OC.generateUrl('/apps/netbase') : '/apps/netbase';
	var status = document.getElementById('nb-status');

	function token() {
		try {
			if (window.OC && OC.requestToken) {
				return OC.requestToken;
			}
		} catch (e) { /* fall through */ }
		var head = document.getElementsByTagName('head')[0];
		return (head && head.getAttribute('data-requesttoken')) || '';
	}

	function t(text) {
		try {
			if (typeof window.t === 'function') {
				return window.t('netbase', text);
			}
		} catch (e) { /* raw */ }
		return text;
	}

	function say(message, kind) {
		status.textContent = message;
		status.className = 'nb-status' + (kind ? ' ' + kind : '');
		if (kind === 'ok') {
			setTimeout(function () {
				if (status.textContent === message) {
					status.textContent = '';
					status.className = 'nb-status';
				}
			}, 4000);
		}
	}

	root.querySelectorAll('.nb-bulk').forEach(function (button) {
		button.addEventListener('click', function () {
			var level = button.dataset.level;
			root.querySelectorAll('.nb-level').forEach(function (select) {
				select.value = level;
			});
		});
	});

	// Only the fields of the chosen way of sending Wake-on-LAN are shown.
	var wolMethod = document.getElementById('nb-wol-method');
	function showWol() {
		root.querySelectorAll('[data-for]').forEach(function (el) {
			el.hidden = el.dataset.for.split(' ').indexOf(wolMethod.value) < 0;
		});
	}
	wolMethod.addEventListener('change', showWol);
	showWol();

	/** Settings sent to the server; a refused value comes back with its reason. */
	function post(path, body) {
		return fetch(BASE + path, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', 'requesttoken': token() },
			credentials: 'same-origin',
			body: JSON.stringify(body),
		}).then(function (response) {
			if (!response.ok) {
				// Say the reason, not just "Bad Request".
				return response.json().catch(function () { return {}; }).then(function (body) {
					throw new Error((body && body.error) || response.statusText);
				});
			}
			return response.json();
		});
	}

	/**
	 * What Wake-on-LAN runs is stored by itself, once the password is
	 * confirmed, and only when it was changed.
	 */
	var wolCommand = document.getElementById('nb-wol-command');
	var wolSaved = wolMethod.value + '\n' + wolCommand.value;
	function saveWake() {
		var now = wolMethod.value + '\n' + wolCommand.value;
		if (now === wolSaved) { return Promise.resolve(); }
		return new Promise(function (done, refused) {
			var box = window.OC && OC.PasswordConfirmation;
			if (!box || !box.requiresPasswordConfirmation()) { done(); return; }
			box.requirePasswordConfirmation(done, {}, function () {
				refused(new Error(t('Confirm your password to change how Wake-on-LAN is sent.')));
			});
		}).then(function () {
			return post('/api/settings/wake', { wake: { wolMethod: wolMethod.value, wolCommand: wolCommand.value } });
		}).then(function () {
			wolSaved = now;
		});
	}

	document.getElementById('nb-save').addEventListener('click', function () {
		var levels = {};
		root.querySelectorAll('.nb-level').forEach(function (select) {
			levels[select.dataset.tool] = select.value;
		});
		var body = {
			settings: {
				admin: {
					levels: levels,
					groups: document.getElementById('nb-groups').value,
					hideEmptyMenu: document.getElementById('nb-hide').checked,
					maxHosts: parseInt(document.getElementById('nb-max').value, 10) || 65536,
					allowSelf: document.getElementById('nb-self').checked,
					proxyMaxConn: parseInt(document.getElementById('nb-pmc').value, 10) || 0,
					proxyRetries: parseInt(document.getElementById('nb-pr').value, 10) || 0,
					proxyRetryMs: parseInt(document.getElementById('nb-prm').value, 10) || 0,
					wolMethod: document.getElementById('nb-wol-method').value,
					wolAddress: document.getElementById('nb-wol-address').value,
					wolPort: parseInt(document.getElementById('nb-wol-port').value, 10) || 9,
					wolCommand: document.getElementById('nb-wol-command').value,
				},
			},
		};
		say(t('Saving…'));
		saveWake().then(function () {
			return post('/api/settings', body);
		}).then(function () {
			say(t('Settings saved'), 'ok');
		}).catch(function (error) {
			say(String(error.message || error), 'err');
		});
	});
	// The environment report: made on the server, shown here to copy into a problem report.
	var diagRun = document.getElementById('nb-diag-run');
	var diagCopy = document.getElementById('nb-diag-copy');
	var diagOut = document.getElementById('nb-diag-out');
	var diagStatus = document.getElementById('nb-diag-status');
	diagRun.addEventListener('click', function () {
		diagRun.disabled = true;
		diagStatus.textContent = t('Making the report…');
		diagStatus.className = 'nb-status';
		fetch(BASE + '/api/diagnose', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', 'requesttoken': token() },
			credentials: 'same-origin',
			body: JSON.stringify({ mask: document.getElementById('nb-diag-mask').checked }),
		}).then(function (response) {
			return response.json().catch(function () { return {}; }).then(function (body) {
				if (!response.ok || typeof body.text !== 'string') {
					throw new Error((body && body.error) || response.statusText);
				}
				return body;
			});
		}).then(function (body) {
			diagOut.value = body.text;
			diagOut.hidden = false;
			diagCopy.hidden = false;
			diagStatus.textContent = '';
		}).catch(function (error) {
			diagStatus.textContent = String(error.message || error);
			diagStatus.className = 'nb-status err';
		}).then(function () {
			diagRun.disabled = false;
		});
	});
	diagCopy.addEventListener('click', function () {
		diagOut.select();
		var done = function () {
			diagStatus.textContent = t('Copied');
			diagStatus.className = 'nb-status ok';
		};
		if (navigator.clipboard && window.isSecureContext) {
			navigator.clipboard.writeText(diagOut.value).then(done, function () {
				document.execCommand('copy');
				done();
			});
		} else {
			document.execCommand('copy');
			done();
		}
	});
}());
