(function () {
	// Acts only in a sandboxed device page: one with no origin of its own.
	if (self.origin !== 'null') { return; }
	var P = __PREFIX__.replace(/\/$/, ''), STORE = __STORE__, KEY = __KEY__, HOME = location.origin;
	// What a page keeps (cookies it writes itself, storage) is kept on the
	// server: the browser gives a sandboxed page neither.
	function keep(kind, key, value) {
		// Synchronous, so it has arrived before the page's next request.
		try {
			var x = new XMLHttpRequest();
			x.open('POST', P + '/__nb/store', false);
			x.setRequestHeader('Content-Type', 'text/plain');
			x.send(JSON.stringify({ kind: kind, key: key, value: value }));
		} catch (e) { /* the page goes on without it */ }
	}
	function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
	function storage(kind) {
		var data = STORE[kind];
		var api = {
			getItem: function (k) { return own(data, k) ? data[k] : null; },
			setItem: function (k, v) { data[k] = String(v); keep(kind, String(k), String(v)); },
			removeItem: function (k) { delete data[k]; keep(kind, String(k), null); },
			clear: function () { Object.keys(data).forEach(function (k) { delete data[k]; }); keep(kind, null, null); },
			key: function (i) { var k = Object.keys(data)[i]; return k === undefined ? null : k; }
		};
		// The methods are inherited, as in a browser: a page that lists what it
		// has stored gets its own keys and nothing else.
		return new Proxy(Object.create(api), {
			get: function (t, k) { if (k === 'length') { return Object.keys(data).length; } return k in t ? t[k] : (own(data, k) ? data[k] : undefined); },
			set: function (t, k, v) { api.setItem(k, v); return true; },
			deleteProperty: function (t, k) { api.removeItem(k); return true; },
			has: function (t, k) { return k in t || own(data, k); },
			ownKeys: function () { return Object.keys(data); },
			getOwnPropertyDescriptor: function (t, k) {
				return own(data, k) ? { value: data[k], writable: true, enumerable: true, configurable: true } : undefined;
			}
		});
	}
	[['localStorage', 'l'], ['sessionStorage', 's']].forEach(function (p) {
		var s = storage(p[1]);
		Object.defineProperty(window, p[0], { configurable: true, get: function () { return s; } });
	});
	// Only the cookies the page writes itself; a device's Set-Cookie never reached the page.
	var jar = STORE.c;
	Object.defineProperty(document, 'cookie', {
		configurable: true,
		get: function () { return Object.keys(jar).map(function (k) { return k ? k + '=' + jar[k] : jar[k]; }).join('; '); },
		set: function (line) {
			var parts = String(line).split(';'), pair = parts.shift(), at = pair.indexOf('=');
			var name = (at < 0 ? '' : pair.slice(0, at)).trim(), value = pair.slice(at + 1).trim(), gone = false;
			parts.forEach(function (a) {
				var kv = a.split('='), k = kv[0].trim().toLowerCase(), v = (kv[1] || '').trim();
				if (k === 'max-age' && Number(v) <= 0) { gone = true; }
				if (k === 'expires' && Date.parse(v) < Date.now()) { gone = true; }
			});
			if (gone) { delete jar[name]; } else { jar[name] = value; }
			keep('c', name, gone ? null : value);
		}
	});
	// A worker cannot be started from an address here; from a blob it can.
	var W = window.Worker;
	if (W) {
		window.Worker = function (url, opt) {
			var abs = new URL(url, location.href).href;
			return new W(URL.createObjectURL(new Blob(['importScripts(' + JSON.stringify(abs) + ')'], { type: 'text/javascript' })), opt);
		};
	}

	// ---- what NetBase around the window cannot do by reaching in
	if (window.parent !== window.top) { return; }
	var outside = window.parent;     // the page is told another, see ProxyService::shim()
	var field = null;
	document.addEventListener('focusin', function (e) { field = e.target; }, true);
	function zoom(z, fit) {
		var root = document.documentElement;
		if (fit) {
			root.style.zoom = '';
			var need = Math.max(root.scrollWidth || 0, document.body ? document.body.scrollWidth : 0);
			z = need && window.innerWidth ? Math.round(Math.min(3, Math.max(0.25, window.innerWidth / need)) * 100) / 100 : 1;
		}
		root.style.zoom = z === 1 ? '' : String(z);
		return z;
	}
	window.addEventListener('message', function (e) {
		var d = e.data;
		if (!d || !d.netbase || e.source !== outside || e.origin !== HOME) { return; }
		var reply = function (m) { e.source.postMessage(m, HOME); };
		if (d.netbase === 'zoom') {
			var apply = function () { reply({ netbase: 'zoomed', zoom: zoom(d.zoom, d.fit) }); };
			if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', apply); } else { apply(); }
		} else if (d.netbase === 'hello') {
			// Asked before the clipboard is handed over: shows this is still a
			// page served by NetBase, not somewhere the window has wandered to.
			reply({ netbase: 'hello', key: KEY });
		} else if (d.netbase === 'copy') {
			reply({ netbase: 'copied', text: String(window.getSelection()).trim() || (document.body ? document.body.innerText : '') });
		} else if (d.netbase === 'paste') {
			var el = field && field.isConnected ? field : document.activeElement;
			var kind = el && el.tagName ? el.tagName.toLowerCase() : '';
			if (kind !== 'input' && kind !== 'textarea' && !(el && el.isContentEditable)) { reply({ netbase: 'pasted', ok: false }); return; }
			if (el.isContentEditable) { el.textContent = d.text; } else { el.value = d.text; }
			['input', 'change'].forEach(function (n) { el.dispatchEvent(new Event(n, { bubbles: true })); });
			el.focus();
			reply({ netbase: 'pasted', ok: true });
		}
	});
	var said = {};
	function say(what) {
		if (said[what]) { return; }
		said[what] = true;
		outside.postMessage({ netbase: what }, HOME);
	}
	// Frames of a sandboxed page are refused by the browser; NetBase says so.
	function framed(root) {
		return [].some.call(root.querySelectorAll('frame, iframe'), function (f) {
			var src = (f.getAttribute('src') || '').trim();
			return src !== '' && !/^(about:|javascript:|data:|blob:)/i.test(src);
		});
	}
	// A form whose answer is to go into a frame of the page: it is sent, and
	// the answer is never seen.
	function intoFrame(form) {
		var aim = form && form.getAttribute && form.getAttribute('target');
		return !!aim && [].some.call(document.querySelectorAll('iframe, frame'), function (f) { return f.name === aim || f.id === aim; });
	}
	function look() {
		if (framed(document)) { say('framed'); return true; }
		if ([].some.call(document.forms, intoFrame)) { say('answerframe'); return true; }
		return false;
	}
	// Frames made later, and those a script reaches into.
	new MutationObserver(function (records) {
		if (records.some(function (r) { return [].some.call(r.addedNodes, function (n) { return n.nodeType === 1 && (/^I?FRAME$/.test(n.tagName) || n.querySelector('iframe, frame')); }); })) {
			setTimeout(look, 0);
		}
	}).observe(document.documentElement, { childList: true, subtree: true });
	// One that was there, empty, and is given its page later (an Epson PX-S382).
	new MutationObserver(function (records) {
		if (records.some(function (r) { return /^I?FRAME$/.test(r.target.tagName); })) { setTimeout(look, 0); }
	}).observe(document.documentElement, { attributes: true, attributeFilter: ['src'], subtree: true });
	document.addEventListener('submit', function (e) { if (intoFrame(e.target)) { say('answerframe'); } }, true);
	var submit = HTMLFormElement.prototype.submit;
	HTMLFormElement.prototype.submit = function () { if (intoFrame(this)) { say('answerframe'); } return submit.apply(this, arguments); };
	var inside = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentDocument');
	if (inside && inside.get) {
		Object.defineProperty(HTMLIFrameElement.prototype, 'contentDocument', {
			configurable: true, enumerable: inside.enumerable,
			get: function () {
				var doc = inside.get.call(this);
				if (!doc && this.isConnected) { say('framed'); }
				return doc;
			}
		});
	}
	window.addEventListener('load', function () {
		if (look()) { return; }
		// The one script is NetBase's own.
		if (document.scripts.length < 2 && !document.querySelector('meta[http-equiv],img,svg,object,embed,canvas,video,form,input')
			&& !(document.body && document.body.textContent.trim())) {
			say('empty');
		}
	});
})();
