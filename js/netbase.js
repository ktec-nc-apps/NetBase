/* NetBase — Nextcloud native SPA (buildless Vue 3).
 * A device list built from a privilege-free LAN sweep, with the everyday
 * lookup tools (DNS, whois, TLS, subnet maths) beside it.
 * No eval / no new Function — the template is precompiled at build time. */
(function () {
  'use strict';
  // vue-private.js moved the runtime off window.Vue (see the note there).
  const Vue = window.__NetBaseVue || window.__RegiBaseVue || window.__FormulaBaseVue || window.Vue;
  const { createApp } = Vue;

  const BASE = ((window.OC && OC.generateUrl) ? OC.generateUrl('/apps/netbase') : '/apps/netbase') + '/';
  let TOKEN = (window.OC && OC.requestToken) ? OC.requestToken : '';
  // AI-Hub's own pages for a remembered conversation: read back, saved, summed up (the owner, 2026-10-06).
  const HUB = ((window.OC && OC.generateUrl) ? OC.generateUrl('/apps/ai_hub') : '/apps/ai_hub') + '/conversation';
  // the assistant's tools that change the device list: after one of them the list reloads
  const AI_WRITE_TOOLS = ['update_devices', 'add_device', 'delete_devices'];
  /** Where this tab keeps the token of its conversation with the AI (sessionStorage). */
  const AI_CONV_KEY = 'netbase.ai.conversation';
  let rootProxy = null;
  // The events that start a task inside the app; onRootAction listens for them.
  const ROOT_ACTIONS = ['click', 'dblclick', 'keydown', 'change', 'drop'];
  // The archive formats file transfer knows (ArchiveFormats on the server):
  // what a name ending says it is, and how each is called and spelt.
  const ARCHIVE_ENDINGS = [['.tar.gz', 'tgz'], ['.tgz', 'tgz'], ['.tar.bz2', 'tbz2'], ['.tbz2', 'tbz2'], ['.tbz', 'tbz2'],
    ['.tar.xz', 'txz'], ['.txz', 'txz'], ['.tar.zst', 'tzst'], ['.tzst', 'tzst'], ['.tar', 'tar'], ['.zip', 'zip'],
    ['.7z', '7z'], ['.rar', 'rar'], ['.gz', 'gz'], ['.bz2', 'bz2'], ['.xz', 'xz'], ['.zst', 'zst']];
  const ARCHIVE_FORMATS = [
    ['zip', 'ZIP', '.zip'], ['tgz', 'tar.gz', '.tar.gz'], ['tbz2', 'tar.bz2', '.tar.bz2'], ['txz', 'tar.xz', '.tar.xz'],
    ['tzst', 'tar.zst', '.tar.zst'], ['tar', 'tar', '.tar'], ['7z', '7z', '.7z'],
    ['gz', 'gzip (.gz)', '.gz'], ['bz2', 'bzip2 (.bz2)', '.bz2'], ['xz', 'xz (.xz)', '.xz'], ['zst', 'zstd (.zst)', '.zst'],
  ];
  const ARCHIVE_SINGLE = ['gz', 'bz2', 'xz', 'zst'];
  // The encodings a text file can be converted between (TextConvert on the server).
  const TEXT_ENCODINGS = ['UTF-8', 'UTF-16LE', 'UTF-16BE', 'Shift_JIS', 'EUC-JP', 'ISO-2022-JP', 'GB18030', 'Big5', 'EUC-KR',
    'Windows-1252', 'ISO-8859-1', 'Windows-1251', 'KOI8-R'];

  function i18nSubst(s, vars) {
    return vars ? String(s).replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? vars[k] : m)) : s;
  }
  // Set when the user picks a language inside NetBase rather than following
  // Nextcloud's; it takes precedence over the bundle NC loaded for the page.
  let i18nOverride = null;
  function T(text, vars) {
    if (i18nOverride) {
      return i18nSubst(i18nOverride[text] != null ? i18nOverride[text] : text, vars);
    }
    try { if (typeof window.t === 'function') { return i18nSubst(window.t('netbase', text), vars); } } catch (e) { /* raw */ }
    return i18nSubst(text, vars);
  }

  function freshToken() {
    try { if (window.OC && OC.requestToken) return OC.requestToken; } catch (e) { /* */ }
    try { const h = document.getElementsByTagName('head')[0]; const t = h && h.getAttribute('data-requesttoken'); if (t) return t; } catch (e) { /* */ }
    try { if (window.oc_requesttoken) return window.oc_requesttoken; } catch (e) { /* */ }
    return TOKEN;
  }

  /**
   * Terminal emulators, kept out of Vue's reach.
   *
   * Making one reactive would wrap it in a proxy, and xterm.js reads its own
   * private fields — which a proxy is not allowed to do. The window keeps only
   * its id; everything with machinery inside lives here, by that id.
   */
  const SCREENS = new Map();

  /**
   * A new request token from Nextcloud, when the one this page was loaded with has gone
   * stale — the session behind it ended (a restarted Redis, a restarted container, a
   * timeout) and Nextcloud started a new one. Null when there is no session to renew.
   */
  async function renewToken() {
    try {
      const r = await fetch((window.OC && OC.generateUrl ? OC.generateUrl('/csrftoken') : '/index.php/csrftoken'), { credentials: 'same-origin' });
      if (!r.ok) return null;
      const j = await r.json();
      if (!j || !j.token) return null;
      TOKEN = j.token;
      try { if (window.OC) OC.requestToken = j.token; } catch (e) { /* read-only in some versions */ }
      return j.token;
    } catch (e) { return null; }
  }

  /** A request to AI-Hub's conversation pages: GET without a body, POST with one. */
  async function hub(path, body) {
    const res = await fetch(HUB + path, {
      method: body ? 'POST' : 'GET', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', requesttoken: (window.OC && OC.requestToken) || TOKEN },
      body: body ? JSON.stringify(body) : undefined,
    });
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('json') ? await res.json() : null;
    if (!res.ok) throw new Error((data && data.error) || ('HTTP ' + res.status));
    return data;
  }

  async function api(path, opts = {}) {
    const doFetch = (tok) => fetch(BASE + 'api/' + path, {
      headers: { 'Content-Type': 'application/json', 'requesttoken': tok },
      credentials: 'same-origin',
      ...opts,
    });
    let res = await doFetch(TOKEN);
    // Only a failed CSRF check (412) is asked again, with a token fetched afresh. A 403
    // is a real refusal, and sending it twice ran the failed operation twice (review
    // C2, A3); a GET that met a stale token used to fail outright (NCC #34).
    if (res.status === 412) {
      const fresh = (await renewToken()) || freshToken();
      if (fresh) { TOKEN = fresh; res = await doFetch(TOKEN); }
    }
    if (res.status === 401 || res.status === 412) {
      if (res.status === 401 && rootProxy) rootProxy.authenticated = false;
      // Offered with a Reload button: a page that lost its session is put right by one
      // reload (the browser reopening with two NetBase tabs leaves one of them so).
      const lost = new Error(T('Your Nextcloud session has ended. Reload the page to sign in again.'));
      lost.sessionLost = true;
      throw lost;
    }
    const ct = res.headers.get('content-type') || '';
    const body = ct.includes('json') ? await res.json() : await res.text();
    if (!res.ok) {
      // Nextcloud's own refusals say "message", NetBase's say "error"; and over HTTP/2
      // there is no status text at all, which left the banner reading just "Error".
      const reason = (body && (body.error || body.message)) || res.statusText
        || T('The server answered with status {status}.', { status: res.status });
      const failure = new Error(reason);
      failure.status = res.status;
      // Carried on the error itself, so whoever catches it can tell a question
      // (the master key) from a fault.
      if (body && body.needsKey) failure.needsKey = true;
      throw failure;
    }
    return body;
  }
  const qs = (params) => Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => encodeURIComponent(k) + '[]=' + encodeURIComponent(x)) : [encodeURIComponent(k) + '=' + encodeURIComponent(v)]))
    .join('&');

  /* ---------- presentation helpers ---------- */
  // Device-type icons as inline SVG (Tabler Icons, MIT, plus a few drawn to match).
  // Rendered with v-html; sized and coloured by CSS (.dv-ico). The maker's name is
  // shown as text beside the icon, so no vendor logos are bundled.
  const TYPE_ICON = {
    router: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"3\" y=\"13\" width=\"18\" height=\"6\" rx=\"1.5\"/><circle cx=\"6.5\" cy=\"16\" r=\".6\" fill=\"currentColor\" stroke=\"none\"/><path d=\"M8.5 9.5h8M16.5 9.5l-2-2M16.5 9.5l-2 2M15.5 6H7.5M7.5 6l2-2M7.5 6l2 2\"/></svg>",
    router_wifi: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M3 15a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v4a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2l0 -4\" /> <path d=\"M17 17l0 .01\" /> <path d=\"M13 17l0 .01\" /> <path d=\"M15 13l0 -2\" /> <path d=\"M11.75 8.75a4 4 0 0 1 6.5 0\" /> <path d=\"M8.5 6.5a8 8 0 0 1 13 0\" /></svg>",
    hub: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"2.5\" y=\"4.5\" width=\"19\" height=\"11.5\" rx=\"1.5\"/><path d=\"M5.5 16v3M8.5 16v3M11.5 16v3M14.5 16v3M17.5 16v3\"/><text x=\"12\" y=\"12.7\" text-anchor=\"middle\" font-size=\"8.6\" font-weight=\"700\" font-family=\"Arial\" fill=\"currentColor\" stroke=\"none\">L1</text></svg>",
    switch: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"2.5\" y=\"4.5\" width=\"19\" height=\"11.5\" rx=\"1.5\"/><path d=\"M5.5 16v3M8.5 16v3M11.5 16v3M14.5 16v3M17.5 16v3\"/><text x=\"12\" y=\"12.7\" text-anchor=\"middle\" font-size=\"8.6\" font-weight=\"700\" font-family=\"Arial\" fill=\"currentColor\" stroke=\"none\">L2</text></svg>",
    switch3: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"2.5\" y=\"4.5\" width=\"19\" height=\"11.5\" rx=\"1.5\"/><path d=\"M5.5 16v3M8.5 16v3M11.5 16v3M14.5 16v3M17.5 16v3\"/><text x=\"12\" y=\"12.7\" text-anchor=\"middle\" font-size=\"8.6\" font-weight=\"700\" font-family=\"Arial\" fill=\"currentColor\" stroke=\"none\">L3</text></svg>",
    ap: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M12 12l0 .01\" /> <path d=\"M14.828 9.172a4 4 0 0 1 0 5.656\" /> <path d=\"M17.657 6.343a8 8 0 0 1 0 11.314\" /> <path d=\"M9.168 14.828a4 4 0 0 1 0 -5.656\" /> <path d=\"M6.337 17.657a8 8 0 0 1 0 -11.314\" /></svg>",
    repeater: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M6 21v-9\"/><circle cx=\"6\" cy=\"10\" r=\"1.5\"/><path d=\"M3.4 9a4 4 0 0 1 5.2 0\"/><path d=\"M2 6.8a7.2 7.2 0 0 1 8 0\"/><text x=\"16.5\" y=\"16.3\" text-anchor=\"middle\" font-size=\"7.2\" font-weight=\"700\" font-family=\"Arial\" fill=\"currentColor\" stroke=\"none\">RPT</text></svg>",
    onu: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"3\" y=\"11.5\" width=\"18\" height=\"8\" rx=\"1.5\"/><circle cx=\"7\" cy=\"15.5\" r=\"1\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"10.5\" cy=\"15.5\" r=\"1\" fill=\"currentColor\" stroke=\"none\"/><path d=\"M12 11.5V3.5M12 3.5l-2.5 2.5M12 3.5l2.5 2.5\"/><path d=\"M16 15.5h3\"/></svg>",
    firewall: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M12 2c2.2 2.2 3.8 4 3.8 6a3.8 3.8 0 0 1 -7.6 0c0 -1.4 .8 -2.6 1.8 -3.5c.2 1.2 .8 2 1.6 2.3c-.3 -1.9 .1 -3.4 .4 -4.8z\"/><rect x=\"2.5\" y=\"12.8\" width=\"19\" height=\"8.2\" rx=\".8\"/><path d=\"M2.5 16.9h19M8.8 12.8v4.1M15.2 12.8v4.1M5.6 16.9v4.1M12 16.9v4.1M18.4 16.9v4.1\"/></svg>",
    vpn: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M1.5 21h21\"/><path d=\"M3 21v-9.5a9 9 0 0 1 18 0v9.5\"/><path d=\"M7.6 21v-7.8a4.4 4.4 0 0 1 8.8 0v7.8\"/><circle cx=\"12\" cy=\"14.6\" r=\"1.75\" fill=\"currentColor\" stroke=\"none\"/><path d=\"M10.9 15.6h2.2l.7 3.6h-3.6z\" fill=\"currentColor\" stroke=\"none\"/></svg>",
    lb: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M12 3v3\"/><path d=\"M10.5 4.5l1.5 1.5l1.5 -1.5\"/><path d=\"M12 6v14.5\"/><path d=\"M5 8.5h14\"/><path d=\"M9 20.5h6\"/><path d=\"M5 8.5l-2 3.8a2.3 2.3 0 0 0 4 0z\"/><path d=\"M19 8.5l-2 3.8a2.3 2.3 0 0 0 4 0z\"/></svg>",
    gateway: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"2\" y=\"4.5\" width=\"2.4\" height=\"16.5\" rx=\".5\"/><rect x=\"19.6\" y=\"4.5\" width=\"2.4\" height=\"16.5\" rx=\".5\"/><path d=\"M4.4 7.2l4 1.5v9.6l-4 1.5z\"/><path d=\"M19.6 7.2l-4 1.5v9.6l4 1.5z\"/><path d=\"M12 6.2v11.6M10.2 8l1.8 -1.8l1.8 1.8M10.2 16l1.8 1.8l1.8 -1.8\"/></svg>",
    pc: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M3 5a1 1 0 0 1 1 -1h16a1 1 0 0 1 1 1v10a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1v-10\" /> <path d=\"M7 20h10\" /> <path d=\"M9 16v4\" /> <path d=\"M15 16v4\" /></svg>",
    laptop: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M3 19l18 0\" /> <path d=\"M5 7a1 1 0 0 1 1 -1h12a1 1 0 0 1 1 1v8a1 1 0 0 1 -1 1h-12a1 1 0 0 1 -1 -1l0 -8\" /></svg>",
    server: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"7\" y=\"3\" width=\"10\" height=\"18\" rx=\"2\"/><rect x=\"9\" y=\"6\" width=\"6\" height=\"3.2\" rx=\"1\"/><rect x=\"9\" y=\"10.4\" width=\"6\" height=\"3.2\" rx=\"1\"/><circle cx=\"10.6\" cy=\"17.8\" r=\".7\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"13.4\" cy=\"17.8\" r=\".7\" fill=\"currentColor\" stroke=\"none\"/></svg>",
    hypervisor: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M12 4l-8 4l8 4l8 -4l-8 -4\" /> <path d=\"M4 12l8 4l8 -4\" /> <path d=\"M4 16l8 4l8 -4\" /></svg>",
    sbc: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M5 6a1 1 0 0 1 1 -1h12a1 1 0 0 1 1 1v12a1 1 0 0 1 -1 1h-12a1 1 0 0 1 -1 -1l0 -12\" /> <path d=\"M9 9h6v6h-6l0 -6\" /> <path d=\"M3 10h2\" /> <path d=\"M3 14h2\" /> <path d=\"M10 3v2\" /> <path d=\"M14 3v2\" /> <path d=\"M21 10h-2\" /> <path d=\"M21 14h-2\" /> <path d=\"M14 21v-2\" /> <path d=\"M10 21v-2\" /></svg>",
    nas: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"3.5\" y=\"3\" width=\"17\" height=\"18\" rx=\"2\"/><rect x=\"6.2\" y=\"5.6\" width=\"4.6\" height=\"10.6\" rx=\".8\"/><rect x=\"13.2\" y=\"5.6\" width=\"4.6\" height=\"10.6\" rx=\".8\"/><circle cx=\"8.5\" cy=\"18.6\" r=\".8\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"15.5\" cy=\"18.6\" r=\".8\" fill=\"currentColor\" stroke=\"none\"/></svg>",
    phone: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"6\" y=\"2.5\" width=\"12\" height=\"19\" rx=\"2.2\"/><circle cx=\"9.3\" cy=\"6.6\" r=\"0.95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"12\" cy=\"6.6\" r=\"0.95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"14.7\" cy=\"6.6\" r=\"0.95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"9.3\" cy=\"9.8\" r=\"0.95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"12\" cy=\"9.8\" r=\"0.95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"14.7\" cy=\"9.8\" r=\"0.95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"9.3\" cy=\"13\" r=\"0.95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"12\" cy=\"13\" r=\"0.95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"14.7\" cy=\"13\" r=\"0.95\" fill=\"currentColor\" stroke=\"none\"/><path d=\"M10.5 18.5h3\"/></svg>",
    tablet: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"1.8\" y=\"5\" width=\"20.4\" height=\"14.5\" rx=\"2\"/><circle cx=\"7.6\" cy=\"8.7\" r=\".95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"11\" cy=\"8.7\" r=\".95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"14.4\" cy=\"8.7\" r=\".95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"17.8\" cy=\"8.7\" r=\".95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"7.6\" cy=\"12.25\" r=\".95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"11\" cy=\"12.25\" r=\".95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"14.4\" cy=\"12.25\" r=\".95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"17.8\" cy=\"12.25\" r=\".95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"7.6\" cy=\"15.8\" r=\".95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"11\" cy=\"15.8\" r=\".95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"14.4\" cy=\"15.8\" r=\".95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"17.8\" cy=\"15.8\" r=\".95\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"4.2\" cy=\"12.25\" r=\".6\" fill=\"currentColor\" stroke=\"none\"/></svg>",
    watch: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M9 6V3h6v3M9 18v3h6v-3\"/><rect x=\"5.5\" y=\"6\" width=\"13\" height=\"12\" rx=\"3\"/><path d=\"M12 8.6V12l2.4 1.6\"/><circle cx=\"12\" cy=\"12\" r=\".7\" fill=\"currentColor\" stroke=\"none\"/></svg>",
    printer: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M17 17h2a2 2 0 0 0 2 -2v-4a2 2 0 0 0 -2 -2h-14a2 2 0 0 0 -2 2v4a2 2 0 0 0 2 2h2\" /> <path d=\"M17 9v-4a2 2 0 0 0 -2 -2h-6a2 2 0 0 0 -2 2v4\" /> <path d=\"M7 15a2 2 0 0 1 2 -2h6a2 2 0 0 1 2 2v4a2 2 0 0 1 -2 2h-6a2 2 0 0 1 -2 -2l0 -4\" /></svg>",
    mfp: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"4.5\" y=\"3\" width=\"15\" height=\"3\" rx=\"1\"/><rect x=\"3\" y=\"6.5\" width=\"18\" height=\"8.5\" rx=\"1.5\"/><circle cx=\"7\" cy=\"10.7\" r=\"1.2\"/><path d=\"M10.5 9.5h7M10.5 12h4\"/><path d=\"M7 15v3.5a1.5 1.5 0 0 0 1.5 1.5h7a1.5 1.5 0 0 0 1.5 -1.5v-3.5\"/><path d=\"M9.5 21h5\"/></svg>",
    scanner: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"2.5\" y=\"5\" width=\"19\" height=\"3.2\" rx=\"1\"/><rect x=\"2.5\" y=\"9\" width=\"19\" height=\"10.5\" rx=\"1.5\"/><text x=\"12\" y=\"16.4\" text-anchor=\"middle\" font-size=\"5.6\" font-weight=\"700\" font-family=\"Arial\" textLength=\"13.5\" lengthAdjust=\"spacingAndGlyphs\" fill=\"currentColor\" stroke=\"none\">SCAN</text></svg>",
    projector: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M8 9a5 5 0 1 0 10 0a5 5 0 0 0 -10 0\" /> <path d=\"M9 6h-4a2 2 0 0 0 -2 2v8a2 2 0 0 0 2 2h14a2 2 0 0 0 2 -2v-8a2 2 0 0 0 -2 -2h-2\" /> <path d=\"M6 15h1\" /> <path d=\"M7 18l-1 2\" /> <path d=\"M18 18l1 2\" /></svg>",
    pos: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M21 15h-2.5c-.398 0 -.779 .158 -1.061 .439c-.281 .281 -.439 .663 -.439 1.061c0 .398 .158 .779 .439 1.061c.281 .281 .663 .439 1.061 .439h1c.398 0 .779 .158 1.061 .439c.281 .281 .439 .663 .439 1.061c0 .398 -.158 .779 -.439 1.061c-.281 .281 -.663 .439 -1.061 .439h-2.5\" /> <path d=\"M19 21v1m0 -8v1\" /> <path d=\"M13 21h-7c-.53 0 -1.039 -.211 -1.414 -.586c-.375 -.375 -.586 -.884 -.586 -1.414v-10c0 -.53 .211 -1.039 .586 -1.414c.375 -.375 .884 -.586 1.414 -.586h2m12 3.12v-1.12c0 -.53 -.211 -1.039 -.586 -1.414c-.375 -.375 -.884 -.586 -1.414 -.586h-2\" /> <path d=\"M16 10v-6c0 -.53 -.211 -1.039 -.586 -1.414c-.375 -.375 -.884 -.586 -1.414 -.586h-4c-.53 0 -1.039 .211 -1.414 .586c-.375 .375 -.586 .884 -.586 1.414v6m8 0h-8m8 0h1m-9 0h-1\" /> <path d=\"M8 14v.01\" /> <path d=\"M8 17v.01\" /> <path d=\"M12 13.99v.01\" /> <path d=\"M12 17v.01\" /></svg>",
    barcode: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"2.5\" y=\"4.5\" width=\"19\" height=\"15\" rx=\"1.5\"/><path d=\"M5.5 8v8M7.5 8v8M9 8v8M11.5 8v8M14 8v8M15.5 8v8M18.5 8v8\"/></svg>",
    cardreader: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"2.5\" y=\"5\" width=\"19\" height=\"14\" rx=\"2\"/><rect x=\"5\" y=\"8.4\" width=\"5.6\" height=\"4.6\" rx=\".8\"/><path d=\"M5 10.7h5.6\"/><text x=\"16\" y=\"14.4\" text-anchor=\"middle\" font-size=\"7.5\" font-weight=\"700\" font-family=\"Arial\" fill=\"currentColor\" stroke=\"none\">IC</text></svg>",
    timeclock: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0\" /> <path d=\"M12 12h-3.5\" /> <path d=\"M12 7v5\" /></svg>",
    signage: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M15 6l.01 0\" /> <path d=\"M3 6a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v8a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3l0 -8\" /> <path d=\"M3 13l4 -4a3 5 0 0 1 3 0l4 4\" /> <path d=\"M13 12l2 -2a3 5 0 0 1 3 0l3 3\" /> <path d=\"M8 21l.01 0\" /> <path d=\"M12 21l.01 0\" /> <path d=\"M16 21l.01 0\" /></svg>",
    camera: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M3 4a1 1 0 0 1 1 -1h16a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-16a1 1 0 0 1 -1 -1l0 -2\" /> <path d=\"M8 14a4 4 0 1 0 8 0a4 4 0 1 0 -8 0\" /> <path d=\"M19 7v7a7 7 0 0 1 -14 0v-7\" /> <path d=\"M12 14l.01 0\" /></svg>",
    digicam: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M7.5 7.5l1.6 -2.8h5.8l1.6 2.8\"/><rect x=\"2.5\" y=\"7.5\" width=\"19\" height=\"12.5\" rx=\"2\"/><circle cx=\"12\" cy=\"13.6\" r=\"3.9\"/><circle cx=\"18.2\" cy=\"10.2\" r=\".85\" fill=\"currentColor\" stroke=\"none\"/></svg>",
    webcam: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><circle cx=\"12\" cy=\"10\" r=\"6.8\"/><circle cx=\"12\" cy=\"10\" r=\"2.6\"/><path d=\"M12 16.8V20M8 21h8\"/></svg>",
    nvr: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"2.5\" y=\"4.5\" width=\"19\" height=\"13\" rx=\"1.5\"/><text x=\"12\" y=\"12\" text-anchor=\"middle\" font-size=\"7.8\" font-weight=\"700\" font-family=\"Arial\" fill=\"currentColor\" stroke=\"none\">NVR</text><path d=\"M5.5 14.9h3M10 14.9h3\"/><circle cx=\"17.6\" cy=\"14.9\" r=\".85\" fill=\"currentColor\" stroke=\"none\"/></svg>",
    dvr: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"2.5\" y=\"4.5\" width=\"19\" height=\"13\" rx=\"1.5\"/><text x=\"12\" y=\"12\" text-anchor=\"middle\" font-size=\"7.8\" font-weight=\"700\" font-family=\"Arial\" fill=\"currentColor\" stroke=\"none\">DVR</text><path d=\"M5.5 14.9h3M10 14.9h3\"/><circle cx=\"17.6\" cy=\"14.9\" r=\".85\" fill=\"currentColor\" stroke=\"none\"/></svg>",
    intercom: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"3\" y=\"3\" width=\"10\" height=\"18\" rx=\"2\"/><rect x=\"5\" y=\"5.5\" width=\"6\" height=\"4.5\" rx=\"1\"/><circle cx=\"8\" cy=\"14.5\" r=\"1.3\"/><path d=\"M6.5 18h3\"/><path d=\"M15.5 9a5 5 0 0 1 0 6\"/><path d=\"M18 6.5a9 9 0 0 1 0 11\"/></svg>",
    access: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"2\" y=\"2\" width=\"20\" height=\"20\" rx=\"3\"/><path d=\"M5.2 16v-4.5a6.8 6.8 0 0 1 13.6 0v2.5\"/><path d=\"M8.2 18.5v-7a3.8 3.8 0 0 1 7.6 0v5.5\"/><path d=\"M12 11v8\"/></svg>",
    alarm: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M5 13a7 7 0 1 0 14 0a7 7 0 1 0 -14 0\" /> <path d=\"M12 10l0 3l2 0\" /> <path d=\"M7 4l-2.75 2\" /> <path d=\"M17 4l2.75 2\" /></svg>",
    tv: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M3 9a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v9a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2l0 -9\" /> <path d=\"M16 3l-4 4l-4 -4\" /></svg>",
    av: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"1.5\" y=\"5.5\" width=\"21\" height=\"13\" rx=\"1\"/><rect x=\"3.5\" y=\"8\" width=\"11.3\" height=\"3.8\" rx=\".3\"/><circle cx=\"4.3\" cy=\"15.4\" r=\".78\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"6.8\" cy=\"15.4\" r=\".78\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"9.3\" cy=\"15.4\" r=\".78\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"11.8\" cy=\"15.4\" r=\".78\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"14.3\" cy=\"15.4\" r=\".78\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"18.7\" cy=\"13\" r=\"2.6\"/></svg>",
    speaker: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M5 5a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2l0 -14\" /> <path d=\"M9 14a3 3 0 1 0 6 0a3 3 0 1 0 -6 0\" /> <path d=\"M12 7l0 .01\" /></svg>",
    mediaplayer: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"3\" y=\"4.5\" width=\"18\" height=\"12\" rx=\"2\"/><path d=\"M10 8.7l5 2.8l-5 2.8z\" fill=\"currentColor\" stroke=\"none\"/><path d=\"M12 16.5v3.5\"/><path d=\"M8 20h8\"/></svg>",
    settop: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M3 9a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v9a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2l0 -9\" /> <path d=\"M16 3l-4 4l-4 -4\" /> <path d=\"M15 7v13\" /> <path d=\"M18 15v.01\" /> <path d=\"M18 12v.01\" /></svg>",
    game: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M12 5h3.5a5 5 0 0 1 0 10h-5.5l-4.015 4.227a2.3 2.3 0 0 1 -3.923 -2.035l1.634 -8.173a5 5 0 0 1 4.904 -4.019h3.4\" /> <path d=\"M14 15l4.07 4.284a2.3 2.3 0 0 0 3.925 -2.023l-1.6 -8.232\" /> <path d=\"M8 9v2\" /> <path d=\"M7 10h2\" /> <path d=\"M14 10h2\" /></svg>",
    ereader: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M3 19a9 9 0 0 1 9 0a9 9 0 0 1 9 0\" /> <path d=\"M3 6a9 9 0 0 1 9 0a9 9 0 0 1 9 0\" /> <path d=\"M3 6l0 13\" /> <path d=\"M12 6l0 13\" /> <path d=\"M21 6l0 13\" /></svg>",
    aircon: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M8 16a3 3 0 0 1 -3 3\" /> <path d=\"M16 16a3 3 0 0 0 3 3\" /> <path d=\"M12 16v4\" /> <path d=\"M3 7a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v4a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2l0 -4\" /> <path d=\"M7 13v-3a1 1 0 0 1 1 -1h8a1 1 0 0 1 1 1v3\" /></svg>",
    airpurifier: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M5 8h8.5a2.5 2.5 0 1 0 -2.34 -3.24\" /> <path d=\"M3 12h15.5a2.5 2.5 0 1 1 -2.34 3.24\" /> <path d=\"M4 16h5.5a2.5 2.5 0 1 1 -2.34 3.24\" /></svg>",
    solar: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M8 2a4 4 0 1 0 8 0\" /> <path d=\"M4 3h1\" /> <path d=\"M19 3h1\" /> <path d=\"M12 9v1\" /> <path d=\"M17.2 7.2l.707 .707\" /> <path d=\"M6.8 7.2l-.7 .7\" /> <path d=\"M4.28 21h15.44a1 1 0 0 0 .97 -1.243l-1.5 -6a1 1 0 0 0 -.97 -.757h-12.44a1 1 0 0 0 -.97 .757l-1.5 6a1 1 0 0 0 .97 1.243\" /> <path d=\"M4 17h16\" /> <path d=\"M10 13l-1 8\" /> <path d=\"M14 13l1 8\" /></svg>",
    pcs: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M8 12a4 4 0 0 0 4 4m0 -8a4 4 0 0 0 -4 4\" /> <path d=\"M3 12h1\" /> <path d=\"M12 3v1\" /> <path d=\"M12 20v1\" /> <path d=\"M5.6 5.6l.7 .7\" /> <path d=\"M6.3 17.7l-.7 .7\" /> <path d=\"M20 7l-3 5h4l-3 5\" /></svg>",
    battery: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M3 7a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2l0 -10\" /> <path d=\"M6 5v-2\" /> <path d=\"M18 3v2\" /> <path d=\"M6.5 12h3\" /> <path d=\"M14.5 12h3\" /> <path d=\"M16 10.5v3\" /></svg>",
    chargectrl: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M19 10l-7 -7l-9 9h2v7a2 2 0 0 0 2 2h7.5\" /> <path d=\"M9 21v-6a2 2 0 0 1 2 -2h2c.661 0 1.248 .32 1.612 .815\" /> <path d=\"M19 14l-2 4h4l-2 4\" /></svg>",
    evcharger: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M18 7l-1 1\" /> <path d=\"M14 11h1a2 2 0 0 1 2 2v3a1.5 1.5 0 0 0 3 0v-7l-3 -3\" /> <path d=\"M4 20v-14a2 2 0 0 1 2 -2h6a2 2 0 0 1 2 2v14\" /> <path d=\"M9 11.5l-1.5 2.5h3l-1.5 2.5\" /> <path d=\"M3 20l12 0\" /> <path d=\"M4 8l10 0\" /></svg>",
    smartmeter: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"3\" y=\"5\" width=\"18\" height=\"14\" rx=\"1.5\"/><rect x=\"5.5\" y=\"8\" width=\"13\" height=\"4\" rx=\".6\"/><path d=\"M7 15.5h3M12 15.5h1.5\"/><path d=\"M16.5 14.5l1.4-2h-1.3l1.1-1.7\"/></svg>",
    hems: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M20 11l-8 -8l-9 9h2v7a2 2 0 0 0 2 2h5\" /> <path d=\"M9 21v-6a2 2 0 0 1 2 -2h2c.325 0 .631 .077 .902 .215\" /> <path d=\"M16 22s0 -2 3 -4\" /> <path d=\"M19 21a3 3 0 0 1 0 -6h3v3a3 3 0 0 1 -3 3\" /></svg>",
    generator: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M3 10v6\" /> <path d=\"M12 5v3\" /> <path d=\"M10 5h4\" /> <path d=\"M5 13h-2\" /> <path d=\"M6 10h2l2 -2h3.382a1 1 0 0 1 .894 .553l1.448 2.894a1 1 0 0 0 .894 .553h1.382v-2h2a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-2v-2h-3v2a1 1 0 0 1 -1 1h-3.465a1 1 0 0 1 -.832 -.445l-1.703 -2.555h-2v-6\" /></svg>",
    ups: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"4\" y=\"3.5\" width=\"16\" height=\"17\" rx=\"2\"/><path d=\"M9 3.5V2h6v1.5\"/><rect x=\"7.5\" y=\"7.5\" width=\"9\" height=\"8.5\" rx=\"1\"/><path d=\"M12.6 8.8l-2.2 3.4h2.2l-2.2 3.4\"/></svg>",
    pdu: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"4\" y=\"3\" width=\"16\" height=\"18\" rx=\"1.5\"/><path d=\"M8 6.5h.01M8 10h.01M8 13.5h.01M8 17h.01M12 6.5h4M12 10h4M12 13.5h4M12 17h4\"/></svg>",
    iot: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"3.5\" y=\"8\" width=\"9\" height=\"9\" rx=\"1.5\"/><path d=\"M6 8V5.5M10 8V5.5M6 17v1.5M10 17v1.5M3.5 10.5H2M3.5 14.5H2\"/><path d=\"M15.5 8.5a6 6 0 0 1 0 8M18 6a9.5 9.5 0 0 1 0 13\"/></svg>",
    smarthub: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M19 8.71l-5.333 -4.148a2.666 2.666 0 0 0 -3.274 0l-5.334 4.148a2.665 2.665 0 0 0 -1.029 2.105v7.2a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-7.2c0 -.823 -.38 -1.6 -1.03 -2.105\" /> <path d=\"M16 15c-2.21 1.333 -5.792 1.333 -8 0\" /></svg>",
    plug: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M9.785 6l8.215 8.215l-2.054 2.054a5.81 5.81 0 1 1 -8.215 -8.215l2.054 -2.054\" /> <path d=\"M4 20l3.5 -3.5\" /> <path d=\"M15 4l-3.5 3.5\" /> <path d=\"M20 9l-3.5 3.5\" /></svg>",
    light: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M3 12h1m8 -9v1m8 8h1m-15.4 -6.4l.7 .7m12.1 -.7l-.7 .7\" /> <path d=\"M9 16a5 5 0 1 1 6 0a3.5 3.5 0 0 0 -1 3a2 2 0 0 1 -4 0a3.5 3.5 0 0 0 -1 -3\" /> <path d=\"M9.7 17l4.6 0\" /></svg>",
    thermostat: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M6.2 8.2l1.2 .8M12 3.8v1.4M17.8 8.2l-1.2 .8\"/><text x=\"12\" y=\"16.6\" text-anchor=\"middle\" font-size=\"8.4\" font-weight=\"700\" font-family=\"Arial\" fill=\"currentColor\" stroke=\"none\">℃</text></svg>",
    thsensor: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M4 13.5a4 4 0 1 0 4 0v-8.5a2 2 0 1 0 -4 0v8.5\" /> <path d=\"M4 9h4\" /> <path d=\"M13 16a4 4 0 1 0 0 -8a4.07 4.07 0 0 0 -1 .124\" /> <path d=\"M13 3v1\" /> <path d=\"M21 12h1\" /> <path d=\"M13 20v1\" /> <path d=\"M19.4 5.6l-.7 .7\" /> <path d=\"M18.7 17.7l.7 .7\" /></svg>",
    motion: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><circle cx=\"7.5\" cy=\"4.6\" r=\"1.9\"/><path d=\"M7.5 7.5v6.5M7.5 14l-2.8 6M7.5 14l2.8 6M4 10.3h7\"/><path d=\"M14.5 9a4.5 4.5 0 0 1 0 6\"/><path d=\"M17.5 6.5a8.5 8.5 0 0 1 0 11\"/></svg>",
    contact: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M13 12v.01\" /> <path d=\"M3 21h18\" /> <path d=\"M5 21v-16a2 2 0 0 1 2 -2h6m4 10.5v7.5\" /> <path d=\"M21 7h-7m3 -3l-3 3l3 3\" /></svg>",
    leak: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M7.502 19.423c2.602 2.105 6.395 2.105 8.996 0c2.602 -2.105 3.262 -5.708 1.566 -8.546l-4.89 -7.26c-.42 -.625 -1.287 -.803 -1.936 -.397a1.376 1.376 0 0 0 -.41 .397l-4.893 7.26c-1.695 2.838 -1.035 6.441 1.567 8.546\" /></svg>",
    sensor: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0\" /> <path d=\"M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\" /> <path d=\"M13.41 10.59l2.59 -2.59\" /> <path d=\"M7 12a5 5 0 0 1 5 -5\" /></svg>",
    lock: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"2.5\" y=\"11\" width=\"10\" height=\"9\" rx=\"1.5\"/><path d=\"M5 11v-2.5a2.5 2.5 0 0 1 5 0v2.5\"/><circle cx=\"7.5\" cy=\"15.5\" r=\".9\" fill=\"currentColor\" stroke=\"none\"/><rect x=\"14\" y=\"4\" width=\"7.5\" height=\"12\" rx=\"1.2\"/><rect x=\"15.8\" y=\"6.3\" width=\"3.2\" height=\"2.6\" rx=\".5\"/><path d=\"M15.8 12h3.9M15.8 14h2.4\"/></svg>",
    vacuum: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M6.3 8.2a7.2 7.2 0 0 1 11.4 0\"/><circle cx=\"12\" cy=\"13\" r=\"2.2\"/><path d=\"M6.8 16.8l-1.6 1.2M8.2 18.2l-.9 1.7M5.6 15.2l-1.8 .5\"/></svg>",
    robot: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M6 6a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v4a2 2 0 0 1 -2 2h-8a2 2 0 0 1 -2 -2l0 -4\" /> <path d=\"M12 2v2\" /> <path d=\"M9 12v9\" /> <path d=\"M15 12v9\" /> <path d=\"M5 16l4 -2\" /> <path d=\"M15 14l4 2\" /> <path d=\"M9 18h6\" /> <path d=\"M10 8v.01\" /> <path d=\"M14 8v.01\" /></svg>",
    remote: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M10 10a2 2 0 1 0 4 0a2 2 0 1 0 -4 0\" /> <path d=\"M7 5a2 2 0 0 1 2 -2h6a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-6a2 2 0 0 1 -2 -2l0 -14\" /> <path d=\"M12 3v2\" /> <path d=\"M10 15v.01\" /> <path d=\"M10 18v.01\" /> <path d=\"M14 18v.01\" /> <path d=\"M14 15v.01\" /></svg>",
    scale: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"4\"/><rect x=\"8.5\" y=\"5.8\" width=\"7\" height=\"3.4\" rx=\".8\"/><ellipse cx=\"9\" cy=\"15.2\" rx=\"1.8\" ry=\"3\"/><ellipse cx=\"15\" cy=\"15.2\" rx=\"1.8\" ry=\"3\"/></svg>",
    pet: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M14.7 13.5c-1.1 -2 -1.441 -2.5 -2.7 -2.5c-1.259 0 -1.736 .755 -2.836 2.747c-.942 1.703 -2.846 1.845 -3.321 3.291c-.097 .265 -.145 .677 -.143 .962c0 1.176 .787 2 1.8 2c1.259 0 3 -1 4.5 -1s3.241 1 4.5 1c1.013 0 1.8 -.823 1.8 -2c0 -.285 -.049 -.697 -.146 -.962c-.475 -1.451 -2.512 -1.835 -3.454 -3.538\" /> <path d=\"M20.188 8.082a1.039 1.039 0 0 0 -.406 -.082h-.015c-.735 .012 -1.56 .75 -1.993 1.866c-.519 1.335 -.28 2.7 .538 3.052c.129 .055 .267 .082 .406 .082c.739 0 1.575 -.742 2.011 -1.866c.516 -1.335 .273 -2.7 -.54 -3.052l-.001 0\" /> <path d=\"M9.474 9c.055 0 .109 0 .163 -.011c.944 -.128 1.533 -1.346 1.32 -2.722c-.203 -1.297 -1.047 -2.267 -1.932 -2.267c-.055 0 -.109 0 -.163 .011c-.944 .128 -1.533 1.346 -1.32 2.722c.204 1.293 1.048 2.267 1.933 2.267\" /> <path d=\"M16.456 6.733c.214 -1.376 -.375 -2.594 -1.32 -2.722a1.164 1.164 0 0 0 -.162 -.011c-.885 0 -1.728 .97 -1.93 2.267c-.214 1.376 .375 2.594 1.32 2.722c.054 .007 .108 .011 .162 .011c.885 0 1.73 -.974 1.93 -2.267\" /> <path d=\"M5.69 12.918c.816 -.352 1.054 -1.719 .536 -3.052c-.436 -1.124 -1.271 -1.866 -2.009 -1.866c-.14 0 -.277 .027 -.407 .082c-.816 .352 -1.054 1.719 -.536 3.052c.436 1.124 1.271 1.866 2.009 1.866c.14 0 .277 -.027 .407 -.082\" /></svg>",
    voip: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><g transform=\"translate(4.8 -0.4) scale(.6)\" stroke-width=\"3.3\"><path d=\"M5 4h4l2 5l-2.5 1.5a11 11 0 0 0 5 5l1.5 -2.5l5 2v4a2 2 0 0 1 -2 2a16 16 0 0 1 -15 -15a2 2 0 0 1 2 -2\"/></g><text x=\"12\" y=\"21\" text-anchor=\"middle\" font-size=\"7.6\" font-weight=\"700\" font-family=\"Arial\" fill=\"currentColor\" stroke=\"none\">IP</text></svg>",
    pbx: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><g transform=\"translate(4.8 -0.4) scale(.6)\" stroke-width=\"3.3\"><path d=\"M5 4h4l2 5l-2.5 1.5a11 11 0 0 0 5 5l1.5 -2.5l5 2v4a2 2 0 0 1 -2 2a16 16 0 0 1 -15 -15a2 2 0 0 1 2 -2\"/></g><text x=\"12\" y=\"21\" text-anchor=\"middle\" font-size=\"6.8\" font-weight=\"700\" font-family=\"Arial\" fill=\"currentColor\" stroke=\"none\">PBX</text></svg>",
    conference: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"2.5\" y=\"3.5\" width=\"19\" height=\"13\" rx=\"1.5\"/><circle cx=\"8.6\" cy=\"8.4\" r=\"1.9\"/><circle cx=\"15.4\" cy=\"8.4\" r=\"1.9\"/><path d=\"M5.6 14.4a3 3 0 0 1 6 0M12.4 14.4a3 3 0 0 1 6 0\"/><path d=\"M12 16.5v3M8.5 20.5h7\"/></svg>",
    plc: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"3\"/><path d=\"M9.5 6.3v4.2M14.5 6.3v4.2\"/><text x=\"12\" y=\"18.4\" text-anchor=\"middle\" font-size=\"6.6\" font-weight=\"700\" font-family=\"Arial\" fill=\"currentColor\" stroke=\"none\">PLC</text></svg>",
    industrial: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M3 21h18\" /> <path d=\"M5 21v-12l5 4v-4l5 4h4\" /> <path d=\"M19 21v-8l-1.436 -9.574a.5 .5 0 0 0 -.495 -.426h-1.145a.5 .5 0 0 0 -.494 .418l-1.43 8.582\" /> <path d=\"M9 17h1\" /> <path d=\"M14 17h1\" /></svg>",
    host: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M6 9a6 6 0 1 0 12 0a6 6 0 0 0 -12 0\" /> <path d=\"M12 3c1.333 .333 2 2.333 2 6s-.667 5.667 -2 6\" /> <path d=\"M12 3c-1.333 .333 -2 2.333 -2 6s.667 5.667 2 6\" /> <path d=\"M6 9h12\" /> <path d=\"M3 20h7\" /> <path d=\"M14 20h7\" /> <path d=\"M10 20a2 2 0 1 0 4 0a2 2 0 0 0 -4 0\" /> <path d=\"M12 15v3\" /></svg>",
    container: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M12 3l8 4.5l0 9l-8 4.5l-8 -4.5l0 -9l8 -4.5\" /> <path d=\"M12 12l8 -4.5\" /> <path d=\"M12 12l0 9\" /> <path d=\"M12 12l-8 -4.5\" /></svg>",
    unknown: "<svg viewBox=\"0 0 24 24\" class=\"dv-ico\"><path d=\"M5 5a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2l0 -14\" /> <path d=\"M12 16v.01\" /> <path d=\"M12 13a2 2 0 0 0 .914 -3.782a1.98 1.98 0 0 0 -2.414 .483\" /></svg>",
  };
  // A type the user typed in their own words has no drawing; this tag stands in.
  const CUSTOM_TYPE_SVG = '<svg viewBox="0 0 24 24" class="dv-ico"><path d="M7 4h6.5a2 2 0 0 1 1.4 .6l5 5a2 2 0 0 1 0 2.8l-6.5 6.5a2 2 0 0 1 -2.8 0l-5 -5a2 2 0 0 1 -.6 -1.4V6a2 2 0 0 1 2 -2z"/><circle cx="9.5" cy="8.5" r="1.1" fill="currentColor" stroke="none"/></svg>';
  // What a device is filed under: its type as such, and the three parts of where it is. The same
  // drawing stands on the button that groups by it, on the heading and on the tag of a device.
  const CLASS_ICON = {
    type: '<svg viewBox="0 0 24 24" class="dv-ico"><path d="M4 4h6v6h-6z"/><path d="M14 4h6v6h-6z"/><path d="M4 14h6v6h-6z"/><path d="M14 17a3 3 0 1 0 6 0a3 3 0 1 0 -6 0"/></svg>',
    location: '<svg viewBox="0 0 24 24" class="dv-ico"><path d="M3 21h18"/><path d="M5 21v-16a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v16"/><path d="M9 8h1M9 12h1M9 16h1M14 8h1M14 12h1M14 16h1"/></svg>',
    room: '<svg viewBox="0 0 24 24" class="dv-ico"><path d="M3 21h18"/><path d="M6 21v-16a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v16"/><path d="M14 12v.01"/></svg>',
    mount: '<svg viewBox="0 0 24 24" class="dv-ico"><path d="M9 11a3 3 0 1 0 6 0a3 3 0 0 0 -6 0"/><path d="M17.657 16.657l-4.243 4.243a2 2 0 0 1 -2.827 0l-4.244 -4.243a8 8 0 1 1 11.314 0z"/></svg>',
  };
  // Every template but "container" is one a scan can guess; "container" is
  // only ever chosen by hand, so scans leave it alone (ScanService::AUTO_TYPES).
  const TYPE_LABEL = {
    router: "Router (wired)",
    router_wifi: "Router (Wi-Fi)",
    hub: "Hub (L1)",
    switch: "Switch (L2)",
    switch3: "Switch (L3)",
    ap: "Access point",
    repeater: "Wi-Fi repeater",
    onu: "ONU / modem",
    firewall: "Firewall",
    vpn: "VPN gateway",
    lb: "Load balancer",
    gateway: "Gateway",
    pc: "PC",
    laptop: "Laptop",
    server: "Server machine",
    hypervisor: "Hypervisor",
    sbc: "Single-board",
    nas: "NAS",
    phone: "Phone",
    tablet: "Tablet",
    watch: "Smartwatch",
    printer: "Printer",
    mfp: "Multifunction printer",
    scanner: "Scanner",
    projector: "Projector",
    pos: "POS / register",
    barcode: "Barcode",
    cardreader: "Card reader",
    timeclock: "Time clock",
    signage: "Digital signage",
    camera: "Security camera",
    digicam: "Digital camera",
    webcam: "Web camera",
    nvr: "Recorder (NVR)",
    dvr: "Recorder (DVR)",
    intercom: "Intercom",
    access: "Access control",
    alarm: "Alarm panel",
    tv: "TV",
    av: "AV device",
    speaker: "Speaker",
    mediaplayer: "Media player",
    settop: "Set-top box",
    game: "Game console",
    ereader: "E-reader",
    aircon: "Air conditioner",
    airpurifier: "Air purifier",
    solar: "Solar panel",
    pcs: "Power conditioner",
    battery: "Storage battery",
    chargectrl: "Charge controller",
    evcharger: "EV charger",
    smartmeter: "Smart meter",
    hems: "HEMS",
    generator: "Generator",
    ups: "UPS",
    pdu: "PDU",
    iot: "IoT",
    smarthub: "Smart hub",
    plug: "Smart plug",
    light: "Smart light",
    thermostat: "Thermostat",
    thsensor: "Temp/humidity sensor",
    motion: "Motion sensor",
    contact: "Contact sensor",
    leak: "Leak sensor",
    sensor: "Sensor",
    lock: "Smart lock",
    vacuum: "Robot vacuum",
    robot: "Robot",
    remote: "Smart remote",
    scale: "Smart scale",
    pet: "Pet device",
    voip: "VoIP phone",
    pbx: "PBX",
    conference: "Conferencing",
    plc: "PLC",
    industrial: "Industrial",
    host: "Host",
    container: "Container",
    unknown: "Unknown",
  };
  // Types gathered into the categories shown in the picker (as option groups) and
  // in the all-types reference. A PLC is a networked controller, and a host or a
  // container is a computer/server, so they sit with those (owner, 2026-09-27).
  const TYPE_CATEGORY = [
    { label: 'Networking', types: ['router', 'router_wifi', 'hub', 'switch', 'switch3', 'ap', 'repeater', 'onu', 'firewall', 'vpn', 'lb', 'gateway', 'plc'] },
    { label: 'Computers', types: ['pc', 'laptop', 'server', 'hypervisor', 'sbc', 'nas', 'host', 'container'] },
    { label: 'Mobile devices', types: ['phone', 'tablet', 'watch'] },
    { label: 'Office equipment', types: ['printer', 'mfp', 'scanner', 'projector', 'pos', 'barcode', 'cardreader', 'timeclock', 'signage'] },
    { label: 'Cameras & security', types: ['camera', 'digicam', 'webcam', 'nvr', 'dvr', 'intercom', 'access', 'alarm'] },
    { label: 'AV & appliances', types: ['tv', 'av', 'speaker', 'mediaplayer', 'settop', 'game', 'ereader', 'aircon', 'airpurifier'] },
    { label: 'Energy & power', types: ['solar', 'pcs', 'battery', 'chargectrl', 'evcharger', 'smartmeter', 'hems', 'generator', 'ups', 'pdu'] },
    { label: 'Smart & IoT', types: ['iot', 'smarthub', 'plug', 'light', 'thermostat', 'thsensor', 'motion', 'contact', 'leak', 'sensor', 'lock', 'vacuum', 'robot', 'remote', 'scale', 'pet'] },
    { label: 'Voice & control', types: ['voip', 'pbx', 'conference', 'industrial'] },
    { label: 'Other devices', types: ['unknown'] },
  ];
  // Where a device is, in three parts, each chosen from presets or typed: the floor
  // or place ("1F"), the room ("Guest room") and where in it ("Wall"). Keys carry a
  // 'loc:' prefix so a word like "Office" never borrows another screen's translation;
  // floors ("2F") are written as they are. The list is the owner's pick (2026-09-27).
  const WHERE_FIELDS = [
    { key: 'location', label: 'Place', hint: 'e.g. 1F', groups: [
      { label: 'loc:Buildings and sites', items: ['loc:Home', 'loc:Parents\' home', 'loc:Second home', 'loc:Annex', 'loc:Apartment', 'loc:Condominium', 'loc:Office', 'loc:Head office', 'loc:Branch', 'loc:Sales office', 'loc:Store', 'loc:Factory', 'loc:Warehouse', 'loc:Workshop', 'loc:School', 'loc:Hospital', 'loc:Data center', 'loc:Rental space'] },
      { label: 'loc:Floors', items: ['B3', 'B2', 'B1', '1F', '2F', '3F', '4F', '5F', '6F', '7F', '8F', '9F', '10F', 'loc:Basement', 'loc:Rooftop', 'loc:Attic', 'loc:Loft'] },
      { label: 'loc:Outdoors and grounds', items: ['loc:Garage', 'loc:Carport', 'loc:Car shed', 'loc:Parking lot', 'loc:Shed', 'loc:Garden', 'loc:Veranda', 'loc:Balcony', 'loc:Terrace', 'loc:Outdoors', 'loc:Gate', 'loc:Site entrance', 'loc:Passage', 'loc:Roof', 'loc:Utility pole', 'loc:Cubicle substation'] },
    ] },
    { key: 'room', label: 'Room', hint: 'e.g. Guest room', groups: [
      { label: 'loc:Rooms at home', items: ['loc:Entrance', 'loc:Hallway', 'loc:Stairs', 'loc:Living room', 'loc:Dining room', 'loc:Kitchen', 'loc:Japanese-style room', 'loc:Western-style room', 'loc:Bedroom', 'loc:Children\'s room', 'loc:Study room', 'loc:Den', 'loc:Guest room', 'loc:Parlor', 'loc:Closet', 'loc:Oshiire closet', 'loc:Pantry', 'loc:Bathroom', 'loc:Changing room', 'loc:Washroom', 'loc:Toilet', 'loc:Laundry room', 'loc:Home theater', 'loc:Game room', 'loc:Pet room'] },
      { label: 'loc:Rooms at work', items: ['loc:Office room', 'loc:President\'s office', 'loc:Executive room', 'loc:Meeting room', 'loc:Reception room', 'loc:Reception', 'loc:Lobby', 'loc:Waiting room', 'loc:Break room', 'loc:Locker room', 'loc:Kitchenette', 'loc:Cafeteria', 'loc:Commercial kitchen', 'loc:Sales floor', 'loc:Checkout', 'loc:Back room', 'loc:Stockroom', 'loc:Work room', 'loc:Classroom', 'loc:Staff room', 'loc:Consultation room', 'loc:Treatment room', 'loc:Patient room', 'loc:Nurses\' station', 'loc:Server room', 'loc:Machine room', 'loc:Security office', 'loc:Guard room', 'loc:Manager\'s office', 'loc:Night duty room', 'loc:Archive', 'loc:Records room', 'loc:Print room', 'loc:Studio'] },
    ] },
    { key: 'mount', label: 'Installed at', hint: 'e.g. Wall', groups: [
      { label: 'loc:Where it is mounted', items: ['loc:Ceiling', 'loc:Above the ceiling', 'loc:Wall', 'loc:Under the floor', 'loc:Shelf', 'loc:Rack', 'loc:Server rack', 'loc:Distribution board', 'loc:Multimedia box', 'loc:TV stand', 'loc:Behind the TV', 'loc:By the window', 'loc:Pillar', 'loc:Cabinet'] },
    ] },
  ];
  /**
   * The name of a type with the places where a narrow card may break it (U+200B): between the words
   * of a Japanese or Chinese compound (スマート|スピーカー), which a browser by itself breaks after
   * any letter.
   */
  const WORDS = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ja', { granularity: 'word' }) : null;
  function breakable(text) {
    if (!WORDS || !/[\u3040-\u30ff\u4e00-\u9fff]/.test(text)) return text;
    const words = [];
    for (const { segment: s } of WORDS.segment(text.replace(/(スマート|タイム)(?=[ァ-ヶ]{2})/g, '$1\u200b'))) {
      const last = words[words.length - 1] || '';
      // One letter alone, or what may not begin a line, stays with the word before it.
      if (last && (last.length < 2 || s.length < 2 || /[（(・/]$/.test(last) || /^[ーァィゥェォッャュョ）)・/]/.test(s))) words[words.length - 1] += s;
      else words.push(s);
    }
    return words.reduce((r, w) => r + (/^[ァ-ヶー]{1,2}$/.test(w) ? '' : '\u200b') + w);
  }
  /** Words in the reader's alphabet, their numbers by value; places by floor first (B3 … 10F). */
  const ABC = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const floorOf = (w) => { const m = /^(?:B(\d{1,2})F?|(\d{1,3})F)$/i.exec(w); return m ? (m[1] ? -m[1] : +m[2]) : null; };
  function compareWhere(field, a, b) {
    if (!a !== !b) return a ? -1 : 1;   // without one: last
    const x = field === 'location' ? floorOf(a) : null; const y = field === 'location' ? floorOf(b) : null;
    return x !== null && y !== null ? x - y : ((y !== null) - (x !== null) || ABC.compare(a, b));
  }
  /**
   * The bytes behind the terminal's key buttons.
   *
   * They live here, in plain JavaScript, and never in the template: the
   * template is compiled to a render function when the app is built, and a
   * backslash escape written there does not survive that step — it reaches
   * the shell as the literal text "\x1b" instead of an Escape.
   */
  const KEY_CODES = {
    esc: '\x1b', tab: '\t', intr: '\x03', eof: '\x04',
    susp: '\x1a', clear: '\x0c', search: '\x12',
  };

  /**
   * The faces a terminal can be set to.
   *
   * Each is a stack, not one font: the first that the machine actually has is
   * used, and every stack ends at a generic monospace so a terminal is never
   * drawn in a proportional face.
   */
  const TERM_FONTS = [
    { id: 'system', label: 'System default', css: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' },
    { id: 'menlo', label: 'Menlo / Consolas', css: 'Menlo, Consolas, "Liberation Mono", monospace' },
    { id: 'dejavu', label: 'DejaVu Sans Mono', css: '"DejaVu Sans Mono", monospace' },
    { id: 'noto', label: 'Noto Sans Mono', css: '"Noto Sans Mono", "Noto Sans Mono CJK JP", monospace' },
    { id: 'gothic', label: 'Japanese-friendly', css: '"MS Gothic", Osaka-Mono, "Noto Sans Mono CJK JP", monospace' },
    { id: 'plain', label: 'Browser default', css: 'monospace' },
  ];
  /**
   * A locale to suggest for each language NetBase speaks.
   *
   * Only a starting point for the instructions: the country half is a guess,
   * and the recipe puts it on a line of its own so it can be changed.
   */
  const LOCALE_HINTS = {
    ja: 'ja_JP', en: 'en_US', zh: 'zh_CN', ko: 'ko_KR', es: 'es_ES', de: 'de_DE',
    it: 'it_IT', fr: 'fr_FR', pt: 'pt_PT', ru: 'ru_RU', ar: 'ar_SA', tr: 'tr_TR',
    id: 'id_ID', vi: 'vi_VN', th: 'th_TH', fa: 'fa_IR', pl: 'pl_PL', uk: 'uk_UA',
    hi: 'hi_IN', cs: 'cs_CZ',
  };
  /** Fonts fetched from the server are given a name of their own here. */
  const SERVER_FONT_PREFIX = 'netbase-server-';
  const SERVER_FONTS_ADDED = new Set();
  const TERM_SIZE_MIN = 9;
  const TERM_SIZE_MAX = 24;
  const TERM_SIZE_DEFAULT = 13;

  // The picker's "Other" entry; the type saved is the text typed beside it.
  const CUSTOM_TYPE = '__custom__';
  const CUSTOM_TYPE_ICON = '🏷️';

  function ipSortKey(ip) {
    if (!ip) return 0;
    const parts = String(ip).split('.');
    if (parts.length !== 4) return 0;
    return ((+parts[0] * 256 + +parts[1]) * 256 + +parts[2]) * 256 + +parts[3];
  }
  function ago(ts) {
    if (!ts) return '';
    const s = Math.max(0, Math.floor(Date.now() / 1000) - ts);
    if (s < 60) return T('just now');
    if (s < 3600) return T('{n} min ago', { n: Math.floor(s / 60) });
    if (s < 86400) return T('{n} h ago', { n: Math.floor(s / 3600) });
    return T('{n} d ago', { n: Math.floor(s / 86400) });
  }
  function stamp(ts) {
    if (!ts) return '—';
    const d = new Date(ts * 1000);
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  /** The moment, in a shape a file name can carry. */
  function stampFile(when) {
    const d = when || new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate())
      + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
  }

  /* NETBASE-STORE-REMOVED — the markup of the tools taken out for the app store.
   * Restore a block into the TEMPLATE literal (and its methods, data fields, route,
   * controller and service) to bring the tool back.
   *
   * ==== the device window's own buttons ====
            <button class="btn sm" v-if="allowed('ping')" @click="toolFor('ping')">📡 {{ t('Ping') }}</button>
            <button class="btn sm" v-if="allowed('ports')" @click="toolFor('ports')">🔌 {{ t('Ports') }}</button>
            <button class="btn sm" v-if="allowed('nmap') && status.nmap && status.nmap.available" @click="toolFor('nmap')">🗺️ nmap</button>
   *
   * ==== ping / traceroute / path quality ====
        <!-- ============ ping / traceroute ============ -->
        <section v-if="tab==='ping'">
          <div class="card tool-card">
            <div class="tool-row">
              <select class="pick" :title="t('Pick one NetBase already knows')" @change="pickInto('pingHost', $event)">
                <option value="">{{ t('Choose…') }}</option>
                <optgroup v-for="g in hostChoices" :key="g.label" :label="t(g.label)">
                  <option v-for="o in g.items" :key="o.value" :value="o.value">{{ o.text }}</option>
                </optgroup>
              </select>
              <input v-model="pingHost" :placeholder="t('Host name or IP address')" @keyup.enter="runPing">
              <button class="btn primary" :disabled="busy.ping" :class="{working: busy.ping}" @click="runPing">{{ t('Ping') }}</button>
              <button class="btn" :disabled="busy.trace" :class="{working: busy.trace}" @click="runTrace">{{ t('Traceroute') }}</button>
              <button class="btn" :disabled="busy.path" :class="{working: busy.path}" @click="runPath">{{ t('Path quality') }}</button>
            </div>
            <div class="tool-row">
              <input v-model.number="tcpPingPort" type="number" class="tiny" min="1" max="65535">
              <button class="btn" :disabled="busy.tcpping" :class="{working: busy.tcpping}" @click="runTcpPing">{{ t('TCP ping (works without ICMP)') }}</button>
              <button class="btn" :disabled="busy.mtu" :class="{working: busy.mtu}" @click="runMtu">{{ t('Find the path MTU') }}</button>
            </div>
          </div>
          <div class="card" v-if="tcpPingResult">
            <h3>{{ t('TCP ping') }}</h3>
            <div class="kv">
              <div><span>{{ t('Target') }}</span><code>{{ tcpPingResult.host }}:{{ tcpPingResult.port }} <span class="dim">{{ tcpPingResult.service }}</span></code></div>
              <div><span>{{ t('Answered') }}</span><code>{{ tcpPingResult.received }} / {{ tcpPingResult.sent }} ({{ tcpPingResult.loss }}% {{ t('lost') }})</code></div>
              <div v-if="tcpPingResult.stats.avg"><span>{{ t('Round trip') }}</span><code>{{ t('min') }} {{ tcpPingResult.stats.min }} · {{ t('avg') }} {{ tcpPingResult.stats.avg }} · {{ t('max') }} {{ tcpPingResult.stats.max }} ms</code></div>
            </div>
          </div>
          <div class="card" v-if="mtuResult">
            <h3>{{ t('Path MTU') }}</h3>
            <div v-for="(f,i) in (mtuResult.findings || [])" :key="i" class="finding" :class="f.level">
              <span class="pill" :class="f.level">{{ t(levelLabel(f.level)) }}</span><div><strong>{{ f.area }}</strong> · {{ f.text }}</div>
            </div>
            <div class="kv" v-if="mtuResult.mtu">
              <div><span>MTU</span><code>{{ mtuResult.mtu }} {{ t('bytes') }}</code></div>
              <div><span>{{ t('Largest payload') }}</span><code>{{ mtuResult.payload }} {{ t('bytes') }}</code></div>
            </div>
          </div>
          <div class="card" v-if="pingResult">
            <div v-for="(f,i) in (pingResult.findings || [])" :key="i" class="finding" :class="f.level">
              <span class="area">{{ f.area }}</span><span>{{ f.text }}</span>
            </div>
            <div class="kv" v-if="pingResult.stats && pingResult.stats.sent">
              <div><span>{{ t('Sent') }}</span><code>{{ pingResult.stats.sent }}</code></div>
              <div><span>{{ t('Received') }}</span><code>{{ pingResult.stats.received }}</code></div>
              <div><span>{{ t('Loss') }}</span><code>{{ pingResult.stats.loss }}%</code></div>
              <div v-if="pingResult.stats.avg"><span>{{ t('Average') }}</span><code>{{ pingResult.stats.avg }} ms</code></div>
            </div>
            <pre class="raw">{{ pingResult.output }}</pre>
          </div>
          <div class="card" v-if="traceResult">
            <p v-if="!traceResult.available" class="empty-hint">{{ t('traceroute is not installed on this server.') }}</p>
            <pre v-else class="raw">{{ traceResult.output }}</pre>
          </div>
          <div class="card" v-if="pathResult">
            <div v-if="!pathResult.available" class="missing">
              <p>{{ t('Per-hop loss and latency needs mtr.') }}</p>
              <pre class="raw">{{ installFor('mtr') }}</pre>
            </div>
            <table v-else class="grid compact">
              <thead><tr><th>#</th><th>{{ t('Host') }}</th><th>{{ t('Loss') }}</th><th>{{ t('Average') }}</th><th>{{ t('Best') }}</th><th>{{ t('Worst') }}</th><th>{{ t('Jitter') }}</th></tr></thead>
              <tbody>
                <tr v-for="h in pathResult.hops" :key="h.hop">
                  <td class="mono dim">{{ h.hop }}</td>
                  <td class="mono">{{ h.host }}</td>
                  <td><span class="pill" :class="h.loss > 0 ? 'no' : 'ok'">{{ h.loss }}%</span></td>
                  <td class="mono">{{ h.avg }} ms</td>
                  <td class="mono dim">{{ h.best }}</td>
                  <td class="mono dim">{{ h.worst }}</td>
                  <td class="mono dim">{{ h.jitter }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
   *
   * ==== ports ====
        <!-- ============ ports ============ -->
        <section v-if="tab==='ports'">
          <div class="card tool-card">
            <div class="tool-row">
              <select class="pick" :title="t('Pick one NetBase already knows')" @change="pickInto('portHost', $event)">
                <option value="">{{ t('Choose…') }}</option>
                <optgroup v-for="g in hostChoices" :key="g.label" :label="t(g.label)">
                  <option v-for="o in g.items" :key="o.value" :value="o.value">{{ o.text }}</option>
                </optgroup>
              </select>
              <input v-model="portHost" :placeholder="t('Host name or IP address')" @keyup.enter="runPorts">
              <input v-model="portList" class="narrow" :placeholder="t('22,80,443,8000-8100 (blank = common ports)')">
              <button class="btn primary" :disabled="busy.ports" :class="{working: busy.ports}" @click="runPorts">{{ t('Check') }}</button>
            </div>
            <div class="chips">
              <button class="btn xs" v-for="p in portPresets" :key="p.label" @click="portList = p.ports; runPorts()">{{ t(p.label) }}</button>
            </div>
          </div>
          <div class="card" v-if="portResult">
            <table class="grid compact">
              <thead><tr><th>{{ t('Port') }}</th><th>{{ t('State') }}</th><th>{{ t('Service') }}</th><th>{{ t('Response') }}</th><th>{{ t('Banner') }}</th></tr></thead>
              <tbody>
                <tr v-for="r in portResult.results" :key="r.port">
                  <td class="mono">{{ r.port }}</td>
                  <td><span class="pill" :class="r.open ? 'ok' : 'no'">{{ r.open ? t('open') : t('closed') }}</span></td>
                  <td>{{ r.service }}</td>
                  <td class="dim mono">{{ r.ms }} ms</td>
                  <td class="mono wrap dim">{{ r.banner }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
   *
   * ==== nmap ====
        <!-- ============ nmap ============ -->
        <section v-if="tab==='nmap'">
          <div class="card" v-if="!status.nmap || !status.nmap.available">
            <p class="empty-hint">{{ t('nmap is not installed on this server. An administrator can install it, then reload this page.') }}</p>
            <pre class="raw">sudo apt install nmap        # Debian / Ubuntu
sudo dnf install nmap        # Fedora / RHEL</pre>
          </div>
          <template v-else>
            <div class="card tool-card">
              <div class="tool-row">
                <select class="pick" :title="t('Pick one NetBase already knows')" @change="pickInto('nmapTargets', $event)">
                <option value="">{{ t('Choose…') }}</option>
                <optgroup v-for="g in targetChoices" :key="g.label" :label="t(g.label)">
                  <option v-for="o in g.items" :key="o.value" :value="o.value">{{ o.text }}</option>
                </optgroup>
              </select>
              <input v-model="nmapTargets" :placeholder="t('Host, address or 192.168.1.0/24')" @keyup.enter="runNmap">
                <select v-model="nmapPreset">
                  <option v-for="(p,k) in status.nmap.presets" :key="k" :value="k">{{ t(p.label) }}</option>
                </select>
                <button class="btn primary" :disabled="busy.nmap" :class="{working: busy.nmap}" @click="runNmap">{{ busy.nmap ? t('Scanning…') : t('Run') }}</button>
              </div>
              <div class="tool-row">
                <input v-model="nmapExtra" :placeholder="t('Extra options (allow-listed), e.g. -Pn --top-ports 200')">
              </div>
              <p class="hint">
                {{ t('nmap {version} · running as {user}', { version: status.nmap.version, user: status.nmap.user }) }}
                <span v-if="!status.nmap.privileged">— {{ t('no raw-socket privileges, so SYN/OS/UDP presets are unavailable') }}</span>
              </p>
            </div>
            <div class="card" v-if="nmapResult">
              <p v-if="nmapResult.error" class="empty-hint">⚠ {{ nmapResult.error }}</p>
              <div class="kv"><div><span>{{ t('Command') }}</span><code class="wrap">{{ nmapResult.command }}</code></div><div><span>{{ t('Duration') }}</span><code>{{ nmapResult.seconds }} s</code></div></div>
              <div v-for="(h,i) in nmapResult.hosts" :key="i" class="nmap-host">
                <div class="nh-head"><strong class="mono">{{ h.addresses.join(', ') }}</strong>
                  <span v-if="h.hostnames.length" class="dim">{{ h.hostnames.join(', ') }}</span>
                  <span v-if="h.vendor" class="badge">{{ h.vendor }}</span>
                  <span class="pill" :class="h.state==='up' ? 'ok' : 'no'">{{ h.state }}</span>
                </div>
                <table v-if="h.ports.length" class="grid compact">
                  <thead><tr><th>{{ t('Port') }}</th><th>{{ t('State') }}</th><th>{{ t('Service') }}</th><th>{{ t('Product') }}</th></tr></thead>
                  <tbody><tr v-for="p in h.ports" :key="p.port"><td class="mono">{{ p.port }}/{{ p.protocol }}</td><td>{{ p.state }}</td><td>{{ p.service }}</td><td class="dim">{{ p.product }}</td></tr></tbody>
                </table>
                <div v-if="h.os.length" class="dim">OS: {{ h.os.map(o => o.name + ' (' + o.accuracy + '%)').join(', ') }}</div>
              </div>
              <details v-if="nmapResult.output"><summary>{{ t('Raw output') }}</summary><pre class="raw">{{ nmapResult.output }}</pre></details>
            </div>
          </template>
        </section>
   *
   */

  const TEMPLATE = `
  <div class="layout" :class="{'menu-open': menu, 'has-ai': ai.show}">
    <div class="nav-backdrop" v-if="menu" @click="menu=false"></div>
    <aside class="sidebar" :class="{open: menu}">
      <div class="brand"><span class="logo"><svg viewBox="333 400 1335 1030"><path d="M1040.38,1352.06c-3.65-4.48-4.91-9.8-3.78-15.97l115.97-542.87c1.12-6.16,4.33-11.48,9.66-15.97,5.32-4.48,11.06-6.72,17.23-6.72h262.19c37.53,0,69.33,7.14,95.38,21.43,26.05,14.29,45.51,33.06,58.4,56.3,12.88,23.25,19.33,47.77,19.33,73.53,0,12.33-1.13,22.98-3.36,31.93-5.61,28.02-15.27,50.57-28.99,67.65-13.73,17.1-27.31,30.12-40.76,39.08,25.21,20.73,37.82,47.62,37.82,80.67,0,12.89-1.68,27.46-5.04,43.7-7.85,35.29-19.05,65.42-33.61,90.34-14.57,24.93-37.12,45.1-67.65,60.5-30.54,15.42-71.01,23.11-121.43,23.11h-296.64c-6.17,0-11.07-2.23-14.71-6.72ZM1353.41,1228.53c19.04,0,35.15-6.16,48.32-18.49,13.16-12.32,19.75-27.17,19.75-44.54,0-11.76-4.2-21.28-12.6-28.57-8.4-7.27-19.62-10.92-33.61-10.92h-138.66l-21.85,102.52h138.66ZM1284.5,900.79l-20.17,95.8h130.25c16.81,0,30.53-4.2,41.18-12.61,10.64-8.4,17.36-20.17,20.17-35.29,1.12-6.72,1.68-11.2,1.68-13.45,0-11.2-3.65-19.75-10.92-25.63-7.29-5.88-17.94-8.82-31.93-8.82h-130.25Z" fill="none" stroke="#fff" stroke-width="100" stroke-linejoin="round" stroke-linecap="round"/><path d="M1040.38,1352.06c-3.65-4.48-4.91-9.8-3.78-15.97l115.97-542.87c1.12-6.16,4.33-11.48,9.66-15.97,5.32-4.48,11.06-6.72,17.23-6.72h262.19c37.53,0,69.33,7.14,95.38,21.43,26.05,14.29,45.51,33.06,58.4,56.3,12.88,23.25,19.33,47.77,19.33,73.53,0,12.33-1.13,22.98-3.36,31.93-5.61,28.02-15.27,50.57-28.99,67.65-13.73,17.1-27.31,30.12-40.76,39.08,25.21,20.73,37.82,47.62,37.82,80.67,0,12.89-1.68,27.46-5.04,43.7-7.85,35.29-19.05,65.42-33.61,90.34-14.57,24.93-37.12,45.1-67.65,60.5-30.54,15.42-71.01,23.11-121.43,23.11h-296.64c-6.17,0-11.07-2.23-14.71-6.72ZM1353.41,1228.53c19.04,0,35.15-6.16,48.32-18.49,13.16-12.32,19.75-27.17,19.75-44.54,0-11.76-4.2-21.28-12.6-28.57-8.4-7.27-19.62-10.92-33.61-10.92h-138.66l-21.85,102.52h138.66ZM1284.5,900.79l-20.17,95.8h130.25c16.81,0,30.53-4.2,41.18-12.61,10.64-8.4,17.36-20.17,20.17-35.29,1.12-6.72,1.68-11.2,1.68-13.45,0-11.2-3.65-19.75-10.92-25.63-7.29-5.88-17.94-8.82-31.93-8.82h-130.25Z" fill="#2e3192"/><path d="M902.67,1351.87c-6.55-6.05-12.12-13.83-16.73-23.34l-201.98-440.64-83.09,438.06c-1.55,9.5-5.97,17.72-13.28,24.62s-15.19,10.36-23.66,10.36h-151.2c-8.47,0-15.19-3.45-20.19-10.36s-6.73-15.12-5.2-24.62l159.28-837.22c1.53-9.5,5.95-17.72,13.27-24.62s15.2-10.38,23.67-10.38h96.95c19.22,0,33.08,9.94,41.55,29.81l204.28,443.23,83.11-438.05c1.53-9.5,5.95-17.72,13.27-24.62s15.19-10.38,23.66-10.38h151.2c8.45,0,15.19,3.47,20.19,10.38s6.73,15.12,5.2,24.62l-159.28,837.22c-1.55,9.5-5.97,17.72-13.28,24.62s-15.19,10.36-23.66,10.36h-96.94c-11.55,0-20.59-3.02-27.12-9.06Z" fill="none" stroke="#fff" stroke-width="100" stroke-linejoin="round" stroke-linecap="round"/><path d="M902.67,1351.87c-6.55-6.05-12.12-13.83-16.73-23.34l-201.98-440.64-83.09,438.06c-1.55,9.5-5.97,17.72-13.28,24.62s-15.19,10.36-23.66,10.36h-151.2c-8.47,0-15.19-3.45-20.19-10.36s-6.73-15.12-5.2-24.62l159.28-837.22c1.53-9.5,5.95-17.72,13.27-24.62s15.2-10.38,23.67-10.38h96.95c19.22,0,33.08,9.94,41.55,29.81l204.28,443.23,83.11-438.05c1.53-9.5,5.95-17.72,13.27-24.62s15.19-10.38,23.66-10.38h151.2c8.45,0,15.19,3.47,20.19,10.38s6.73,15.12,5.2,24.62l-159.28,837.22c-1.55,9.5-5.97,17.72-13.28,24.62s-15.19,10.36-23.66,10.36h-96.94c-11.55,0-20.59-3.02-27.12-9.06Z" fill="#2970e2"/></svg></span><span>NetBase</span><span class="tag" v-if="version">v{{ version }}</span></div>
      <nav class="nav-list" @dragover.prevent @drop.prevent="dropTab(null)">
        <!-- One element per item, keyed on the element itself.
             This was a <template v-for> holding the button *and* a conditional
             <hr>, with the key on the template. One turn of the loop then
             produced two nodes or one, and reordering left Vue unable to match
             them up: it threw "insertBefore: parameter 1 is not of type Node"
             inside its own patch, abandoned the update, and from then on
             nothing in the sidebar redrew — the buttons below the list stopped
             responding because the screen had stopped being updated at all.
             The error never reached window.onerror, so it passed my checks.
             The rule is unchanged for the reader: it is drawn by the item it
             belongs to, in its own border, not as a node of its own. -->
        <button v-for="item in visibleTabs" :key="item.id"
                class="nav-item"
                :class="{active: tab===item.id, dragged: dragTab===item.id, over: overTab===item.id, 'ends-group': item.id==='devices'}"
                draggable="true"
                :title="t('Drag to put the tools in the order you want')"
                @click="tab=item.id; menu=false"
                @keydown="moveTabByKey(item, $event)"
                @dragstart="startTabDrag(item, $event)"
                @dragend="endTabDrag"
                @dragover.prevent="overTab = item.id"
                @dragleave="overTab === item.id && (overTab = '')"
                @drop.prevent.stop="dropTab(item)">
          <span class="ic" v-html="tabIcon(item.id)"></span><span class="nm">{{ t(item.label) }}</span>
          <span class="ct" v-if="item.id==='devices' && devices.length">{{ onlineCount }}</span>
          <span class="grip" aria-hidden="true">⠿</span>
        </button>
      </nav>
      <div class="sidebar-foot">
        <!-- The device list carries its own Start button, so this one would only
             repeat it. It stays for the rare account that may sweep the network
             without being allowed to see the result, which would otherwise have
             no way to begin. -->
        <button class="btn primary block" v-if="status.canScan && !allowed('devices')" :disabled="scanning" @click="menu=false; startScan()">{{ scanning ? t('Scanning…') : t('🛰️ Scan the network') }}</button>
        <button class="btn sm block" v-if="status.isAdmin" :disabled="shellBusy || (status.localShell && !status.localShell.available)" :class="{working: shellBusy}" :title="status.localShell && !status.localShell.available ? t('A local shell needs proc_open and python3 on this server, and they are not both available here.') : t('A terminal on this server, running with the same privileges as Nextcloud (the {user} account) — no more. For administrators only.', { user: 'www-data' })" @click="menu=false; beginShell()">🖳 {{ t('Open a shell') }}</button>
        <button class="btn sm block" v-if="status.isAdmin" @click="menu=false; openSysInfo()">{{ t('🖥 System information') }}</button>
        <button class="btn sm block" @click="menu=false; settingTab = 'look'; themeBox = true">{{ t('⚙ Settings') }}</button>
      </div>
    </aside>

    <main class="main">
      <div class="topbar">
        <!-- On a phone the tool list is a drawer, and this is its handle. -->
        <button class="btn sm menu-btn" :title="t('The list of tools')" :aria-label="t('The list of tools')" @click="menu = !menu">☰</button>
        <div class="title"><span class="ic" v-html="tabIcon(currentTab.id)"></span><span class="nm">{{ t(currentTab.label) }}</span><span class="desc">{{ t(currentTab.hint) }}</span></div>
        <div class="spacer"></div>
        <!-- On a phone only: the buttons below are icons there, two of them the same, and
             there is no pointer to ask what they are. One menu names them all. -->
        <button class="btn sm ib result-btn" aria-haspopup="menu" :aria-label="resultActions().filter((a) => a.label).map((a) => a.label).join(', ')" @click="openResultMenu($event)">⋯</button>
        <div class="topbar-actions">
          <!-- What belongs to this tab alone. On a phone it takes a line of its
               own, so the buttons every tab has keep their place beside the title. -->
          <div class="tab-actions" v-if="tab==='devices'">
            <input class="filter" v-model="filter" :placeholder="t('Filter by name, IP, MAC, vendor or type')">
            <label class="switch" :title="t('On: only devices seen in the last scan. Off: every device on record.')">
              <input type="checkbox" v-model="onlyOnline">
              <span class="track"><span class="thumb"></span></span>
              <span class="switch-label">{{ t('Online only') }}</span>
            </label>
            <button class="btn sm keep" v-if="allowed('scan')" :title="t('Edit the devices you have named, all in one place')" @click="openRegEditor"><span class="ic"><svg viewBox="0 0 24 24"><path d="M4 20h16"/><path d="M14.5 4.5l3 3L8 17l-3.5.5L5 14z"/></svg></span><span class="lb">{{ t('Edit named') }}</span></button>
            <button class="btn sm keep" :title="t('Download what this tool found')" @click="exportCsv" :disabled="!shownDevices.length"><span class="ic"><svg viewBox="0 0 24 24"><path d="M12 3.5v11.5"/><path d="M7.5 10.5L12 15l4.5-4.5"/><path d="M4 17.5V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1.5"/></svg></span><span class="lb">CSV</span></button>
          </div>
          <!-- Whatever this tool has found: onto the clipboard, into a file, or
               into the person's own Nextcloud folder. -->
          <button class="btn sm keep" :title="t('Copy what this tool found')" :disabled="!hasResult" @click="copyResult">
            <span class="ic"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></span><span class="lb">{{ t('Copy') }}</span>
          </button>
          <button class="btn sm keep" :title="t('Download what this tool found')" :disabled="!hasResult" @click="downloadResult">
            <span class="ic"><svg viewBox="0 0 24 24"><path d="M12 3.5v11.5"/><path d="M7.5 10.5L12 15l4.5-4.5"/><path d="M4 17.5V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-1.5"/></svg></span><span class="lb">{{ t('Download as a file') }}</span>
          </button>
          <button class="btn sm keep" :title="t('Save it to your Nextcloud files')" :disabled="!hasResult" @click="saveResultToFiles">
            <!-- "Save" on its own sat in the same screen as the Save inside a
                 text window, and somebody pressed this one meaning that one and
                 got a report written into their files. It says what it saves. -->
            <span class="ic"><svg viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10.5v5"/><path d="M9.8 13.3l2.2 2.2 2.2-2.2"/></svg></span><span class="lb">{{ t('Save the result') }}</span>
          </button>
        </div>
      </div>

      <div class="content">
        <!-- One "working" bar for every tool: a stripe slides across the top of
             the panel whenever any request is in flight, so an operation with no
             count of its own (whois, TLS, DNS, mail, SSH…) still shows it is running. -->
        <div class="global-busy" :class="{on: anyBusy}" role="progressbar" :aria-label="t('Working…')"><span></span></div>
        <div v-if="banner" class="banner" :class="banner.kind">
          <span>{{ banner.text }}</span>
          <button v-if="banner.reload" class="btn sm reload" @click="reloadPage">{{ t('Reload the page') }}</button>
          <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click="banner=null"><svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
        </div>

        <!-- ============ devices ============ -->
        <section v-if="tab==='devices'">
          <div class="card scan-card" :class="{open: scanOpen}" v-if="allowed('scan')">
            <!-- On a phone only: the settings are folded away, so that the list is on
                 the screen and not one page below it. -->
            <button class="btn sm scan-more" :aria-expanded="scanOpen ? 'true' : 'false'" @click="scanOpen = !scanOpen">{{ t('⚙ Settings') }} <span aria-hidden="true">{{ scanOpen ? '▴' : '▾' }}</span></button>
            <!-- Two boxes, one per button, each holding the settings that button
                 uses (owner, 2026-11-09: which setting belongs to the ARP side and
                 which to the port scan was not clear). "Refresh devices" finds the
                 devices — from the ARP table or by walking the network — and asks
                 their names; "Port scan" reads the open ports of those already
                 found and uses none of the other box's settings. -->
            <div class="scan-groups">
              <div class="scan-group">
                <div class="scan-actions">
                  <button class="btn primary" :disabled="scanning" :class="{working: scanning && scanKind === 'refresh'}" @click="startScan({ ports: false })" :title="t('Finds devices and rechecks which are online. Does not scan ports, so it is fast.')">{{ t('Refresh devices') }}</button>
                  <!-- Clearing the neighbour (ARP) table needs privileges NetBase does
                       not have; the button only works once an administrator installs a
                       small helper, and the ? explains how. -->
                  <span class="arp-clear">
                    <button class="btn" :disabled="scanning || !(status.arpFlush && status.arpFlush.available) || busy.arpflush" :class="{working: busy.arpflush}" @click="clearArp" :title="t('Forget every remembered address so a refresh shows only what answers now. Stale entries (a device switched off) disappear. Needs a helper an administrator installs.')">{{ t('Clear the ARP table') }}</button>
                    <button v-if="!(status.arpFlush && status.arpFlush.available)" class="btn xs ib arp-help-btn" :title="t('How to switch this on')" :aria-label="t('How to switch this on')" @click="arpHelp = true">?</button>
                  </span>
                </div>
                <div class="scan-what">
                  <span class="fl-label">{{ t('What to scan') }}</span>
                  <label :title="t('Starts from the ARP table and what announces itself, instead of walking every address. Seconds rather than minutes, and everything found is still asked for its name and its open ports — but a device that has never spoken to this server and does not announce itself will not be found.')">
                    <input type="radio" value="arp" v-model="scanWhat"> {{ t('The ARP table only') }}
                  </label>
                  <label :title="t('Walks every address in the networks below. Thorough, and the slow one.')">
                    <input type="radio" value="network" v-model="scanWhat"> {{ t('The whole network') }}
                  </label>
                </div>
                <div class="scan-row" v-if="scanWhat === 'network'">
                  <label class="fl" v-if="scanWhat === 'network'" :title="t('Which networks to look at. Left blank, it uses the ones this server is on. Several can be given, separated by commas.')">
                    <span class="fl-label">{{ t('Networks to scan') }}</span>
                    <input v-model="scanTargets" :placeholder="suggestedPlaceholder">
                  </label>
                  <label class="fl narrow pace" v-if="scanWhat === 'network'" :title="t('How quickly the addresses are walked through. A slower speed finds more Wi-Fi devices, because a wireless network carries broadcasts slowly: on a /16 with ten devices, 15,000 a second found six of them and 1,500 found all ten.')">
                    <span class="fl-label">{{ t('Scan speed') }}</span>
                    <select v-model="pace">
                      <option v-for="r in paceRates" :key="r" :value="String(r)">{{ paceLabel(r) }}</option>
                    </select>
                  </label>
                </div>
                <div class="scan-opts">
                  <label :title="t('Asks each address for its own name, over NetBIOS and mDNS.')"><input type="checkbox" v-model="opts.names"> {{ t('Ask devices for their names') }}</label>
                  <label :title="t('Listens for the devices that announce themselves — mDNS, WS-Discovery and SSDP. It finds devices the sweep missed.')"><input type="checkbox" v-model="opts.multicast"> {{ t('Multicast discovery') }}</label>
                  <label :title="t('Asks the DNS server what name it has on record for each address.')"><input type="checkbox" v-model="opts.rdns"> {{ t('Reverse DNS') }}</label>
                </div>
              </div>
              <div class="scan-group">
                <div class="scan-actions">
                  <button class="btn primary" :disabled="scanning" :class="{working: scanning && scanKind === 'ports'}" @click="startScan({ ports: true, names: false, multicast: false, rdns: false, arpOnly: true })" :title="t('Checks the open ports of the devices already found, without repeating the name and multicast discovery a refresh does.')">{{ t('Port scan') }}</button>
                </div>
                <div class="scan-sub">
                  <label :title="t('How many ports to try on each device.')">
                    <span class="opt-label">{{ t('Ports to try') }}</span>
                    <select v-model="opts.portScan">
                      <option value="common">{{ t('Common ports') }} ({{ portCount('common') }})</option>
                      <option value="detailed">{{ t('Detailed search') }} ({{ portCount('detailed') }})</option>
                      <option value="wellKnown">{{ t('Well-known ports') }} ({{ portCount('wellKnown') }})</option>
                      <option value="high">{{ t('High ports') }} ({{ portCount('high') }})</option>
                      <option value="all">{{ t('Every port') }} ({{ portCount('all') }})</option>
                    </select>
                  </label>
                  <!-- The number that actually decides how long this takes. -->
                  <label :title="t('How long to wait for a port to answer. A port that refuses is instant whatever this is; the wait only applies to one that says nothing at all, which is what a firewall and a sleeping device both look like. Waiting less is quicker and misses more.')">
                    <span class="opt-label">{{ t('Wait for an answer') }}</span>
                    <select v-model.number="opts.portWait">
                      <option v-for="w in portWaits" :key="w" :value="w">{{ waitLabel(w) }}</option>
                    </select>
                  </label>
                </div>
              </div>
            </div>
            <!-- What belongs to neither box: stopping a scan, the record of a
                 scan, a device added by hand, and how the list is shown. -->
            <div class="scan-foot">
              <button class="btn scan-stop" v-if="scanning" @click="cancelScan">{{ t('Stop') }}</button>
              <label class="scan-diag" :title="t('Records what the next scan does, step by step, and shows it when the scan ends, to copy into a report. Device names are replaced by labels (name-1, name-2 …) and MAC addresses lose their last three bytes.')"><input type="checkbox" v-model="scanDiag"> {{ t('Diagnose the scan') }}</label>
              <!-- The record of the last scan, kept until the page is loaded again. -->
              <button class="btn sm scan-last" v-if="diagLast" @click="diagView = { ...diagLast, open: true }">🩺 {{ t('What the scan did') }}</button>
              <!-- For a device the scan cannot see: no port to probe, or NetBase in a
                   container whose bridge hides the LAN (Nextcloud AIO, Docker). -->
              <button class="btn scan-add" :disabled="scanning" @click="openAddDevice" :title="t('Add a device the scan does not find, by its IP address.')">{{ t('Add by address') }}</button>
              <!-- 一覧とカードの切り替え（上の solo と同じもの）。行の右端に寄せる。 -->
              <div class="view-toggle dev-vt" role="group" :aria-label="t('View')">
                <button class="vt" :class="{on: deviceView==='list'}" @click="setDeviceView('list')" :title="t('List view')"><svg viewBox="0 0 24 24"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg><span class="vt-lb">{{ t('List view') }}</span></button>
                <button class="vt" :class="{on: deviceView==='card'}" @click="setDeviceView('card')" :title="t('Card view')"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg><span class="vt-lb">{{ t('Card view') }}</span></button>
              </div>
            </div>
            <div class="progress" v-if="scanning && scan">
              <div class="phase-line"><span class="phase-step">{{ phaseLabel(scan) }}</span></div>
              <div class="bar" :class="{ waiting: phaseWaiting(scan) }"><div class="fill" v-if="!phaseWaiting(scan)" :style="{width: scan.percent + '%'}"></div></div>
              <div class="progress-text"><span>{{ progressText(scan) }}</span><span class="spacer"></span><span v-if="!phaseWaiting(scan)">{{ scan.percent }}%</span></div>
            </div>
            <p class="hint" v-if="advice && advice.slow && scanWhat === 'network' && !scanning">
              ⏱ {{ t("This range has {hosts} addresses and the kernel's ARP table holds {gc3} entries. To leave no device out, a sweep keeps to the pace at which the table drains: about {time}. A larger table makes it quicker; an administrator can run:", { hosts: advice.hosts, gc3: advice.gc3, time: sweepTime(advice.seconds) }) }}
              <code>{{ advice.advice }}</code>
            </p>
          </div>

          <!-- 分類（種別・場所・部屋・設置場所）ごとに分けて見せる（オーナー 2026-12-28）。一覧とカードで共通。
               分けないとき、一覧は「なし」、カードは今までどおりネットワークごと。
               右端は、一覧とカードの切り替え。枠（スキャンする対象）がある人には、枠の中の右端に出す（上の
               scan-foot）。枠が無い人（スキャンの権限が無い）には、ここに出す（オーナー 2026-09-27・28）。
               この切り替えは二か所にある。変える時は両方を同じに変える。 -->
          <div class="dev-bar">
            <div v-if="devices.length" class="dev-grp" role="group" :aria-label="t('Group by')">
              <span class="dev-grp-lb">{{ t('Group by') }}</span>
              <div class="view-toggle grp-vt">
                <button v-for="c in groupChoices" :key="c.id" class="vt" :class="{on: deviceGroupBy===c.id}" :aria-pressed="deviceGroupBy===c.id ? 'true' : 'false'" @click="setGroupBy(c.id)"><span class="cls-ic" v-if="c.icon" v-html="c.icon"></span><span class="vt-lb">{{ c.label }}</span></button>
              </div>
            </div>
            <div v-if="!allowed('scan')" class="view-toggle dev-vt solo" role="group" :aria-label="t('View')">
                <button class="vt" :class="{on: deviceView==='list'}" @click="setDeviceView('list')" :title="t('List view')"><svg viewBox="0 0 24 24"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg><span class="vt-lb">{{ t('List view') }}</span></button>
                <button class="vt" :class="{on: deviceView==='card'}" @click="setDeviceView('card')" :title="t('Card view')"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg><span class="vt-lb">{{ t('Card view') }}</span></button>
            </div>
          </div>

          <div v-if="!shownDevices.length" class="empty-hint">{{ allowed('scan') ? t('No devices recorded yet. Start a scan to build the list.') : t('No devices have been recorded yet. An administrator has to run a scan first.') }}</div>
          <template v-else>
          <!-- The list keeps every column; when the work area is narrower than the
               table (a 1280px window, the AI assistant open), the table slides
               sideways inside its own frame — the page itself never does. -->
          <div v-if="deviceView==='list'" class="grid-scroll">
          <table class="grid">
            <thead>
              <tr>
                <th class="c-dot"></th>
                <!-- The header mirrors a row: the name on top, then the address
                     line's fields (IPv4, MAC, vendor) beneath, each one its own
                     sort with an arrow showing the direction. -->
                <th class="c-name">
                  <span class="th-top">
                    <span class="th-line head" @click="sortBy('name')" :class="sortClass('name')" :title="t('The name a device reports over NetBIOS, mDNS or reverse DNS. A name you type yourself is shown instead when set.')">{{ t('Name') }}</span>
                    <span class="th-sub th-cls">
                      <span class="th-line" @click="sortBy('type')" :class="sortClass('type')">{{ t('Type') }}</span>
                      <template v-for="f in whereFields" :key="f.key"><span class="th-sep">·</span><span class="th-line" @click="sortBy(f.key)" :class="sortClass(f.key)">{{ t(f.label) }}</span></template>
                    </span>
                  </span>
                  <span class="th-sub">
                    <span class="th-line" @click="sortBy('ip')" :class="sortClass('ip')">{{ t('IPv4') }}</span>
                    <span class="th-sep">·</span>
                    <span class="th-line" @click="sortBy('mac')" :class="sortClass('mac')">{{ t('MAC address') }}</span>
                    <span class="th-sep">·</span>
                    <span class="th-line" @click="sortBy('vendor')" :class="sortClass('vendor')">{{ t('Vendor') }}</span>
                    <span class="th-sep">·</span>
                    <span class="th-line plain">{{ t('Open ports') }}</span>
                  </span>
                </th>
                <th class="c-pair"></th>
                <th class="c-extra"><span class="th-line head" @click="sortBy('lastSeen')" :class="sortClass('lastSeen')">{{ t('Last seen') }}</span></th>
              </tr>
            </thead>
            <tbody v-for="sec in deviceListSections" :key="sec.key">
              <tr v-if="sec.label" class="grp-row"><td colspan="4"><div class="grp-head" :class="{unset: sec.unset}"><span class="cls-ic" v-html="sec.icon"></span><span class="grp-path" v-for="(w,i) in sec.path" :key="i">{{ w }}<span class="grp-gt" aria-hidden="true">›</span></span><span class="grp-name">{{ sec.label }}</span><span class="grp-n">{{ sec.groups.length }}</span></div></td></tr>
              <tr v-for="g in sec.groups" :key="g.key" @click="openDevice(g.rep)" @contextmenu.prevent="nbCtxDevice(g.rep, $event)" :class="{offline: !g.online}">
                <td class="c-dot"><span class="dot" :class="{on: g.online}" :title="g.online ? t('Online') : t('Not seen in the last sweep')"></span><span class="dv-slot" v-html="icon(g.rep)"></span></td>
                <td class="c-name">
                  <div class="pair-a">
                    <div class="nm-box"><span class="nm" :class="{unnamed: !listName(g.rep).named}">{{ listName(g.rep).text }}</span><span class="badge self" v-if="g.isSelf">{{ t('this server') }}</span><span class="badge" v-if="g.rep.label">{{ t('named') }}</span></div>
                    <!-- What it is and where it is, each with its own icon, beside the name. -->
                    <div class="cls-line"><span class="cls kind" :class="{none: !knownKind(g.rep)}" :title="t('Type')"><span class="cls-ic" v-html="icon(g.rep)"></span><span class="cls-tx">{{ typeText(g.rep.type) }}</span></span><span class="cls" v-for="w in whereParts(g.rep)" :key="w.key" :title="w.label"><span class="cls-ic" v-html="w.icon"></span><span class="cls-tx">{{ w.text }}</span></span></div>
                  </div>
                  <!-- Ports belong to the address they are open on, so they sit
                       on each address line and open a window on THAT IP — a
                       device with several addresses shows each one's ports. -->
                  <template v-for="(m, mi) in g.members" :key="m.id">
                    <div class="addr-line mono" :class="{'addr-off': !m.online, 'addr-sep': mi > 0}">
                      <span class="addr-net"><span class="badge" v-if="netBadge(m)" :class="netRank(m) >= 1 ? 'secondary' : 'away'" :title="netTitle(m)">{{ netBadge(m) }}</span></span>
                      <span class="addr-ip">{{ m.ip }}<template v-if="cidrBitsFor(m)">/{{ cidrBitsFor(m) }}</template></span>
                      <span class="addr-mac dim">{{ m.mac || '—' }}</span>
                      <span class="addr-vendor dim" :title="macVendor(m)">{{ macVendor(m) ? '(' + macVendor(m) + ')' : '' }}</span>
                      <span class="addr-ports dim" v-if="m.ports && m.ports.length" @click.stop>
                        <span class="addr-ports-label">{{ t('ports') }}</span>
                        <!-- Each port holds its comma, so a list that wraps in a
                             narrow slot breaks after "53," — never before ", 80". -->
                        <span class="port-one" v-for="(p,i) in m.ports" :key="p"><a v-if="portLink(m, p)" href="#" :title="portLink(m, p).title" @click.prevent="openDeviceWindow(m, p)">{{ p }}</a><a v-else-if="portTool(m, p)" href="#" :title="portTool(m, p).title" @click.prevent="openPortTool(m, p)">{{ p }}</a><span v-else>{{ p }}</span><template v-if="i < m.ports.length - 1">,</template></span>
                      </span>
                      <!-- An address with no open ports keeps the slot, so its vendor
                           gives up the same width as the lines that have them. -->
                      <span class="addr-ports" v-else></span>
                    </div>
                  </template>
                  <div class="pair-note" v-if="g.rep.notes" :title="g.rep.notes">📝 {{ g.rep.notes }}</div>
                </td>
                <td class="c-pair">
                  <!-- On a phone and a tablet only: an iPhone tells a page nothing of a long press, and ping is in this menu alone. --><button class="btn xs ib row-more" aria-haspopup="menu" :aria-label="listName(g.rep).text" @click.stop="nbCtxDevice(g.rep, $event)">⋯</button>
                </td>
                <td class="dim c-extra">{{ ago(g.lastSeen) }}</td>
              </tr>
            </tbody>
          </table>
          </div>
          <!-- カード表示：分類を選んでいなければ、ネットワークが一つならそのまま、複数あればネットワークごとに見出しを
               付けて分ける（オーナー 2026-09-28）。分類を選べば、その分類ごとに分ける。 -->
          <div v-else class="dev-card-sections">
            <div v-for="sec in deviceCardSections" :key="sec.key" class="dev-card-section">
              <div v-if="deviceGroupBy" class="grp-head" :class="{unset: sec.unset}"><span class="cls-ic" v-html="sec.icon"></span><span class="grp-path" v-for="(w,i) in sec.path" :key="i">{{ w }}<span class="grp-gt" aria-hidden="true">›</span></span><span class="grp-name">{{ sec.label }}</span><span class="grp-n">{{ sec.groups.length }}</span></div>
              <div class="dcs-head mono" v-else-if="deviceCardSections.length > 1">{{ sec.label }}</div>
              <div class="dev-cards">
                <div v-for="g in sec.groups" :key="g.key" class="dev-card" :class="{offline: !g.online}" @mouseenter="showCardTip(g, $event)" @mouseleave="hideCardTip" @click="hideCardTip(); openDevice(g.rep)" @contextmenu.prevent="nbCtxDevice(g.rep, $event)">
                  <div class="dc-top" :class="{none: !knownKind(g.rep)}"><span class="dv-slot big" v-html="icon(g.rep)"></span><span class="dc-kind">{{ kindWords(g.rep.type) }}</span><span class="dot" :class="{on: g.online}" :title="g.online ? t('Online') : t('Not seen in the last sweep')"></span><button class="btn xs ib row-more" aria-haspopup="menu" :aria-label="listName(g.rep).text" @click.stop="nbCtxDevice(g.rep, $event)">⋯</button></div>
                  <div class="dc-maker" v-if="vendorShort(g.rep)">{{ vendorShort(g.rep) }}</div>
                  <div class="dc-name" :class="{unnamed: !listName(g.rep).named}">{{ listName(g.rep).text }}</div>
                  <div class="cls-line" v-if="whereText(g.rep)"><span class="cls" v-for="w in whereParts(g.rep)" :key="w.key"><span class="cls-ic" v-html="w.icon"></span><span class="cls-tx">{{ w.text }}</span></span></div>
                  <div class="dc-note" v-if="g.rep.notes">📝 {{ g.rep.notes }}</div>
                  <div class="dc-ip mono">{{ g.rep.ip }}</div>
                </div>
              </div>
            </div>
          </div>
          <div v-if="cardTip && deviceView==='card'" class="card-tip" :style="{ left: cardTip.x + 'px', top: cardTip.y + 'px' }">
            <div class="ct-maker" v-if="vendorShort(cardTip.g.rep)">{{ vendorShort(cardTip.g.rep) }}</div>
            <div class="ct-name">{{ listName(cardTip.g.rep).text }}</div>
            <div class="cls-line"><span class="cls kind" :class="{none: !knownKind(cardTip.g.rep)}"><span class="cls-ic" v-html="icon(cardTip.g.rep)"></span><span class="cls-tx">{{ typeText(cardTip.g.rep.type) }}</span></span><span class="cls" v-for="w in whereParts(cardTip.g.rep)" :key="w.key"><span class="cls-ic" v-html="w.icon"></span><span class="cls-tx">{{ w.text }}</span></span></div>
            <div class="ct-row ct-note" v-if="cardTip.g.rep.notes">📝 {{ cardTip.g.rep.notes }}</div>
            <div class="ct-row mono" v-for="m in cardTip.g.members" :key="m.id">{{ m.ip }}<span class="dim" v-if="m.mac"> · {{ m.mac }}</span></div>
          </div>
          </template>
        </section>

        <!-- ============ dns ============ -->
        <section v-if="tab==='dns'">
          <div class="card tool-card">
            <div class="seg">
              <button v-for="v in dnsViews" :key="v.id" class="seg-btn" :class="{active: dnsView===v.id}" @click="dnsView=v.id">{{ t(v.label) }}</button>
            </div>
          </div>

          <template v-if="dnsView==='records'">
            <div class="card tool-card">
              <div class="tool-row">
                <input v-model="dnsHost" :placeholder="t('example.com')" @keyup.enter="runDns">
                <button class="btn primary" :disabled="busy.dns" :class="{working: busy.dns}" @click="runDns">{{ t('Look up') }}</button>
              </div>
              <div class="chips">
                <label v-for="ty in dnsTypes" :key="ty"><input type="checkbox" :value="ty" v-model="dnsWanted"> {{ ty }}</label>
              </div>
            </div>
            <div class="card" v-if="dnsResult">
              <table class="grid compact">
                <thead><tr><th>{{ t('Type') }}</th><th>{{ t('TTL') }}</th><th>{{ t('Value') }}</th></tr></thead>
                <tbody><tr v-for="(r,i) in dnsResult.records" :key="i"><td class="mono">{{ r.type }}</td><td class="dim mono">{{ r.ttl }}</td><td class="mono wrap">{{ r.value }}</td></tr></tbody>
              </table>
              <p v-if="!dnsResult.records.length" class="empty-hint">{{ t('No records returned.') }}</p>
              <div class="kv" v-if="dnsResult.analysis && (dnsResult.analysis.spf || dnsResult.analysis.dmarc)">
                <div v-if="dnsResult.analysis.spf"><span>SPF</span><code>{{ dnsResult.analysis.spf }}</code></div>
                <div v-if="dnsResult.analysis.dmarc"><span>DMARC</span><code>{{ dnsResult.analysis.dmarc }}</code></div>
              </div>
            </div>
          </template>

          <template v-if="dnsView==='advanced'">
            <div class="card tool-card">
              <div class="tool-row">
                <input v-model="dnsHost" :placeholder="t('example.com')" @keyup.enter="runDnsQuery">
                <select v-model="dnsType" class="tiny"><option v-for="ty in dnsAllTypes" :key="ty" :value="ty">{{ ty }}</option></select>
                <select v-model="dnsServer" class="short">
                  <option v-for="r in knownResolvers" :key="r.host || 'self'" :value="r.host">{{ r.host ? r.host + ' — ' + r.label : t('This server') }}</option>
                </select>
                <input v-model="dnsServer" class="short" :placeholder="t('Resolver (blank = this server)')">
                <button class="btn primary" :disabled="busy.dnsq" :class="{working: busy.dnsq}" @click="runDnsQuery">{{ t('Ask') }}</button>
              </div>
              <label class="opt"><input type="checkbox" v-model="dnsDnssec"> {{ t('Ask the resolver to validate DNSSEC') }}</label>
              <p class="dim">{{ t('Any record type, from any resolver — NetBase speaks DNS itself instead of going through PHP.') }}</p>
            </div>
            <div class="card" v-if="dnsQueryResult">
              <div class="kv">
                <div><span>{{ t('Status') }}</span><code :class="dnsQueryResult.status === 'NOERROR' ? 'good' : 'bad'">{{ dnsQueryResult.status }}</code></div>
                <div><span>{{ t('Answered by') }}</span><code>{{ dnsQueryResult.server }} · {{ dnsQueryResult.ms }} ms</code></div>
                <div><span>{{ t('Flags') }}</span><code>{{ dnsFlags(dnsQueryResult) }}</code></div>
                <div v-if="dnsQueryResult.error"><span>{{ t('Error') }}</span><code class="bad">{{ dnsQueryResult.error }}</code></div>
              </div>
              <table class="grid compact" v-if="dnsQueryResult.answers.length">
                <thead><tr><th>{{ t('Name') }}</th><th>{{ t('Type') }}</th><th>{{ t('TTL') }}</th><th>{{ t('Value') }}</th></tr></thead>
                <tbody><tr v-for="(r,i) in dnsQueryResult.answers" :key="i"><td class="mono tiny">{{ r.name }}</td><td class="mono">{{ r.type }}</td><td class="dim mono">{{ r.ttl }}</td><td class="mono wrap tiny">{{ r.value }}</td></tr></tbody>
              </table>
              <p v-else class="empty-hint">{{ t('No records returned.') }}</p>
              <details v-if="dnsQueryResult.authority.length"><summary>{{ t('Authority section') }}</summary>
                <table class="grid compact"><tbody><tr v-for="(r,i) in dnsQueryResult.authority" :key="i"><td class="mono tiny">{{ r.name }}</td><td class="mono">{{ r.type }}</td><td class="mono wrap tiny">{{ r.value }}</td></tr></tbody></table>
              </details>
            </div>
          </template>

          <template v-if="dnsView==='compare'">
            <div class="card tool-card">
              <div class="tool-row">
                <input v-model="dnsHost" :placeholder="t('example.com')" @keyup.enter="runDnsCompare">
                <select v-model="dnsType" class="tiny"><option v-for="ty in dnsAllTypes" :key="ty" :value="ty">{{ ty }}</option></select>
                <button class="btn primary" :disabled="busy.dnsc" :class="{working: busy.dnsc}" @click="runDnsCompare">{{ t('Compare resolvers') }}</button>
              </div>
              <p class="dim">{{ t('Asks this server and the large public resolvers the same question, so you can see whether a change has spread yet.') }}</p>
            </div>
            <div class="card" v-if="dnsCompareResult">
              <div v-for="(f,i) in dnsCompareResult.findings" :key="i" class="finding" :class="f.level">
                <span class="pill" :class="f.level">{{ t(levelLabel(f.level)) }}</span><div><strong>{{ f.area }}</strong> · {{ f.text }}</div>
              </div>
              <table class="grid compact">
                <thead><tr><th>{{ t('Resolver') }}</th><th>{{ t('Time') }}</th><th>{{ t('Status') }}</th><th>{{ t('Answer') }}</th></tr></thead>
                <tbody>
                  <tr v-for="(r,i) in dnsCompareResult.rows" :key="i">
                    <td>{{ r.label }} <span class="dim mono tiny">{{ r.server }}</span></td>
                    <td class="mono">{{ r.ms }} ms</td>
                    <td class="mono">{{ r.status }}</td>
                    <td class="mono wrap tiny">{{ r.values.join(', ') || '—' }} <span class="pill" v-if="r.agrees !== null" :class="r.agrees ? 'ok' : 'warn'">{{ r.agrees ? t('same') : t('differs') }}</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </template>

          <template v-if="dnsView==='trace'">
            <div class="card tool-card">
              <div class="tool-row">
                <input v-model="dnsHost" :placeholder="t('example.com')" @keyup.enter="runDnsTrace">
                <select v-model="dnsType" class="tiny"><option v-for="ty in dnsAllTypes" :key="ty" :value="ty">{{ ty }}</option></select>
                <button class="btn primary" :disabled="busy.dnst" :class="{working: busy.dnst}" @click="runDnsTrace">{{ t('Trace from the root') }}</button>
              </div>
              <p class="dim">{{ t('Follows the delegation the way a resolver does, so a broken hand-off between zones is visible.') }}</p>
            </div>
            <div class="card" v-if="dnsTraceResult">
              <div v-for="(s,i) in dnsTraceResult.steps" :key="i" class="trace-step">
                <div class="ts-head"><span class="pill">{{ i + 1 }}</span> <strong class="mono">{{ s.serverName }}</strong> <span class="dim mono">{{ s.server }}</span> <span class="dim">{{ s.ms }} ms · {{ s.status }}</span></div>
                <div class="mono tiny wrap" v-if="s.answers.length">→ {{ s.answers.map(a => a.type + ' ' + a.value).join(', ') }}</div>
                <div class="dim mono tiny wrap" v-else>{{ t('delegates to') }} {{ s.authority.filter(a => a.type === 'NS').map(a => a.value).join(', ') || '—' }}</div>
              </div>
            </div>
          </template>

          <template v-if="dnsView==='axfr'">
            <div class="card tool-card">
              <div class="tool-row">
                <input v-model="axfrZone" :placeholder="t('example.com')" @keyup.enter="runAxfr">
                <input v-model="axfrServer" class="short" :placeholder="t('Name server (blank = all of them)')">
                <button class="btn primary" :disabled="busy.axfr" :class="{working: busy.axfr}" @click="runAxfr">{{ t('Test zone transfer') }}</button>
              </div>
              <p class="dim">{{ t('A name server that hands its whole zone to a stranger gives away every host name it knows. This checks whether yours refuses.') }}</p>
            </div>
            <div class="card" v-if="axfrResult">
              <div v-for="(f,i) in axfrResult.findings" :key="i" class="finding" :class="f.level">
                <span class="pill" :class="f.level">{{ t(levelLabel(f.level)) }}</span><div><strong>{{ f.area }}</strong> · {{ f.text }}</div>
              </div>
              <table class="grid compact">
                <thead><tr><th>{{ t('Name server') }}</th><th>{{ t('Result') }}</th><th>{{ t('Records') }}</th></tr></thead>
                <tbody>
                  <tr v-for="(r,i) in axfrResult.results" :key="i">
                    <td class="mono">{{ r.server }} <span class="dim tiny">{{ r.address }}</span></td>
                    <td><span class="pill" v-if="r.allowed !== null" :class="r.allowed ? 'bad' : 'ok'">{{ r.allowed ? t('transfer allowed') : t('refused') }}</span> <span class="dim tiny">{{ r.error || '' }}</span></td>
                    <td class="mono">{{ r.records || '' }}</td>
                  </tr>
                </tbody>
              </table>
              <template v-for="(r,i) in axfrResult.results" :key="'s'+i">
                <details v-if="r.sample && r.sample.length"><summary>{{ r.server }}</summary><pre class="raw">{{ r.sample.join('\n') }}</pre></details>
              </template>
            </div>
          </template>
        </section>

        <!-- ============ whois ============ -->
        <section v-if="tab==='whois'">
          <!-- Whois lookup first: a single domain or IP, with its registration
               shown just below. -->
          <div class="card tool-card">
            <div class="tool-row">
              <input v-model="whoisQuery" :placeholder="t('Domain name or IP address')" @keyup.enter="runWhois">
              <button class="btn primary" :disabled="busy.whois" :class="{working: busy.whois}" @click="runWhois">{{ t('Look up') }}</button>
            </div>
          </div>
          <div class="card" v-if="whoisResult">
            <div class="kv" v-if="Object.keys(whoisResult.fields).length">
              <div v-for="(v,k) in whoisResult.fields" :key="k"><span>{{ t(fieldLabel(k)) }}</span><code>{{ v }}</code></div>
            </div>
            <details v-for="(hop,i) in whoisResult.chain" :key="i" :open="i===whoisResult.chain.length-1">
              <summary>{{ hop.server }}</summary>
              <pre class="raw">{{ hop.response }}</pre>
            </details>
          </div>
          <!-- Free-domain search below: type the name before the dot and every
               common ending is checked at once. A free one gets an OK mark; a taken
               one gets a Whois button that opens its registration above. -->
          <div class="card tool-card">
            <div class="tool-row">
              <input v-model="availDomains" :placeholder="t('A name, without the ending — e.g. example')" @keyup.enter="runAvailability">
              <button class="btn primary" :disabled="busy.avail || !availBase" :class="{working: busy.avail}" @click="runAvailability">{{ busy.avail ? t('Checking…') : t('Find a free domain') }}</button>
            </div>
            <div class="avail-scope">
              <span class="fl-label">{{ t('Range to check') }}</span>
              <label v-for="ti in availTierList" :key="ti.key" class="avail-scope-opt" :class="{on: availTier===ti.key}">
                <input type="radio" :value="ti.key" v-model="availTier"> {{ t(ti.label) }} <span class="dim">({{ ti.count }})</span>
              </label>
              <span class="dim tiny avail-warn" v-if="availTier!=='core'">{{ t('A large range can take 30–60 seconds.') }}</span>
            </div>
            <div v-if="busy.avail || (availProgress.total && availProgress.done < availProgress.total)" class="progress avail-progress">
              <div class="bar"><div class="fill" :style="{width: (availProgress.total ? Math.round(availProgress.done / availProgress.total * 100) : 0) + '%'}"></div></div>
              <div class="progress-text"><span>{{ t('Checking “{name}”…', {name: availBase}) }}</span><span class="spacer"></span><span>{{ availProgress.done }} / {{ availProgress.total }}</span></div>
            </div>
            <div v-if="availResults.length" class="avail-list">
              <div class="avail-filters">
                <label class="switch" :title="t('On: shown. Off: hidden.')">
                  <input type="checkbox" v-model="availShowTaken">
                  <span class="track"><span class="thumb"></span></span>
                  <span class="switch-label">{{ t('Show taken (×)') }}</span>
                </label>
                <label class="switch" :title="t('On: shown. Off: hidden.')">
                  <input type="checkbox" v-model="availShowUnknown">
                  <span class="track"><span class="thumb"></span></span>
                  <span class="switch-label">{{ t('Show undetermined (?)') }}</span>
                </label>
              </div>
              <div class="avail-legend dim tiny">○ {{ t('free') }} · × {{ t('taken') }} · △ {{ t('likely free (registry unreachable)') }} · ? {{ t('undetermined') }}</div>
              <div class="avail-rows">
                <div v-for="r in availShown" :key="r.domain" class="avail-row" :class="'avail-'+r.cls">
                  <span class="avail-mark" :class="'m-'+r.cls" :title="availTitle(r)">{{ r.mark }}</span>
                  <span class="avail-domain mono" :title="availTitle(r)">{{ r.domain }}</span>
                  <button v-if="r.mark==='×'" class="btn xs avail-taken" :title="t('Taken — show the Whois registration')" @click="showWhoisFor(r)"><span class="ic">📇</span> Whois</button>
                </div>
              </div>
              <div v-if="!availShown.length" class="avail-empty dim">
                {{ t('All {n} results are hidden by the switches above.', {n: availResults.length}) }}
                <a href="#" @click.prevent="availShowTaken=true; availShowUnknown=true">{{ t('Show all') }}</a>
              </div>
            </div>
          </div>
        </section>

        <!-- ============ tls / http ============ -->
        <section v-if="tab==='tls'">
          <div class="card tool-card">
            <div class="tool-row">
              <input v-model="tlsHost" :placeholder="t('example.com')" @keyup.enter="runTls">
              <input v-model.number="tlsPort" class="tiny" type="number">
              <button class="btn primary" :disabled="busy.tls" :class="{working: busy.tls}" @click="runTls">{{ t('Inspect certificate') }}</button>
              <button class="btn" :disabled="busy.http" :class="{working: busy.http}" @click="runHttp">{{ t('HTTP headers') }}</button>
              <button class="btn" :disabled="busy.tlsver" :class="{working: busy.tlsver}" @click="runTlsVersions">{{ t('Which TLS versions?') }}</button>
            </div>
          </div>
          <div class="card" v-if="tlsVersionsResult">
            <div v-for="(f,i) in tlsVersionsResult.findings" :key="i" class="finding" :class="f.level">
              <span class="pill" :class="f.level">{{ t(levelLabel(f.level)) }}</span><div><strong>{{ f.area }}</strong> · {{ f.text }}</div>
            </div>
            <table class="grid compact">
              <thead><tr><th>{{ t('Version') }}</th><th>{{ t('Accepted') }}</th><th>{{ t('Cipher') }}</th></tr></thead>
              <tbody>
                <tr v-for="(v,name) in tlsVersionsResult.versions" :key="name">
                  <td class="mono">{{ name }}</td>
                  <td><span class="pill" :class="v.supported ? (name === 'TLSv1.0' || name === 'TLSv1.1' ? 'warn' : 'ok') : 'no'">{{ v.supported ? t('yes') : t('no') }}</span></td>
                  <td class="mono dim tiny">{{ v.cipher || '' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="card" v-if="tlsResult">
            <p v-if="!tlsResult.ok" class="empty-hint">⚠ {{ tlsResult.error }}</p>
            <template v-else>
              <div class="kv">
                <div><span>{{ t('Subject') }}</span><code>{{ tlsResult.subject }}</code></div>
                <div><span>{{ t('Issuer') }}</span><code>{{ tlsResult.issuer }}</code></div>
                <div><span>{{ t('Valid until') }}</span><code :class="{danger: tlsResult.daysLeft < 14}">{{ stamp(tlsResult.validTo) }} ({{ t('{n} days left', {n: tlsResult.daysLeft}) }})</code></div>
                <div><span>{{ t('Protocol') }}</span><code>{{ tlsResult.protocol }} / {{ tlsResult.cipher }}</code></div>
                <div v-if="tlsResult.sans.length"><span>{{ t('Names') }}</span><code class="wrap">{{ tlsResult.sans.join(', ') }}</code></div>
              </div>
            </template>
          </div>
          <div class="card" v-if="httpResult">
            <table class="grid compact">
              <thead><tr><th>{{ t('URL') }}</th><th>{{ t('Status') }}</th><th>{{ t('Time') }}</th><th>{{ t('Server') }}</th></tr></thead>
              <tbody><tr v-for="(h,i) in httpResult.chain" :key="i"><td class="mono wrap">{{ h.url }}</td><td class="mono">{{ h.status }}</td><td class="dim mono">{{ h.ms }} ms</td><td class="dim">{{ h.server }}</td></tr></tbody>
            </table>
            <div v-for="(f,i) in (httpResult.findings || [])" :key="i" class="finding" :class="f.level">
              <span class="pill" :class="f.level">{{ t(levelLabel(f.level)) }}</span><div><strong>{{ f.area }}</strong> · {{ f.text }}</div>
            </div>
            <div class="kv">
              <div v-for="(v,k) in httpResult.security" :key="k"><span>{{ k }}</span><code :class="{dim: !v}">{{ v || t('not set') }}</code></div>
            </div>
          </div>
        </section>

        <!-- ============ benchmarks ============ -->
        <section v-if="tab==='bench'">
          <div class="card">
            <div class="bench-head">
              <h3>{{ t('Live throughput') }}</h3>
              <select v-model="liveIface" class="narrow">
                <option v-for="i in liveIfaces" :key="i" :value="i">{{ i }}</option>
              </select>
              <span class="spacer"></span>
              <button class="btn sm" :class="{active: liveOn}" @click="toggleLive">{{ liveOn ? t('Stop') : t('Start') }}</button>
            </div>
            <div class="bench-live" v-if="liveIface">
              <div class="rate rx"><span class="lbl">↓ {{ t('Receive') }}</span><span class="val">{{ fmtRate(liveNow.rx) }}</span></div>
              <div class="rate tx"><span class="lbl">↑ {{ t('Send') }}</span><span class="val">{{ fmtRate(liveNow.tx) }}</span></div>
              <svg class="spark" viewBox="0 0 300 60" preserveAspectRatio="none">
                <polyline class="sp-rx" :points="spark(liveRx)"></polyline>
                <polyline class="sp-tx" :points="spark(liveTx)"></polyline>
              </svg>
            </div>
            <p class="hint">{{ t('Read straight from the kernel counters, so it costs nothing and needs no extra software.') }}
              <span v-if="liveErrors"> ⚠ {{ t('{n} interface errors / drops recorded since boot', {n: liveErrors}) }}</span></p>
          </div>

          <div class="card">
            <div class="bench-head">
              <h3>{{ t('Internet speed test') }}</h3>
              <select v-model.number="speedSize" class="narrow">
                <option :value="5">5 MB</option><option :value="25">25 MB</option>
                <option :value="50">50 MB</option><option :value="100">100 MB</option>
              </select>
              <select v-model="speedVia" class="narrow" :title="t('Where to measure against')">
                <option value="auto">{{ t('Nearest (automatic)') }}</option>
                <option value="mlab">M-Lab</option>
                <option value="cloudflare">Cloudflare</option>
              </select>
              <label class="inline-check"><input type="checkbox" v-model="speedUpload"> {{ t('Also test upload') }}</label>
              <span class="spacer"></span>
              <button class="btn primary" :disabled="busy.speed" :class="{working: busy.speed}" @click="runSpeed">{{ busy.speed ? t('Measuring…') : t('Run') }}</button>
            </div>
            <p class="hint" v-if="speedEndpoint">
              {{ t('Measured against {host}{where}. Nothing but the test payload is sent.', {host: speedEndpoint, where: speedWhere ? ' (' + speedWhere + ')' : ''}) }}
              {{ t('Treat the figure as a guide: it moves with the server that was chosen and with the time of day.') }}
            </p>
            <p class="hint" v-else>
              {{ speedVia === 'cloudflare' ? t('Cloudflare will be measured against. Nothing but the test payload is sent.') : speedVia === 'mlab' ? t('The nearest M-Lab server will be measured against. Nothing but the test payload is sent.') : t('The nearest measurement server is chosen when the test runs. Nothing but the test payload is sent.') }}
              {{ t('Treat the figure as a guide: it moves with the server that was chosen and with the time of day.') }}
            </p>
            <div class="bench-results" v-if="speedResult">
              <div class="big"><span class="lbl">↓ {{ t('Download') }}</span><span class="num">{{ speedResult.download ? speedResult.download.mbps : '—' }}</span><span class="unit">Mbps</span></div>
              <div class="big"><span class="lbl">↑ {{ t('Upload') }}</span><span class="num">{{ speedResult.upload ? speedResult.upload.mbps : '—' }}</span><span class="unit">Mbps</span></div>
              <div class="big"><span class="lbl">{{ t('Latency') }}</span><span class="num">{{ speedResult.latency ? speedResult.latency.avg : '—' }}</span><span class="unit">ms</span></div>
              <div class="big"><span class="lbl">{{ t('Jitter') }}</span><span class="num">{{ speedResult.latency && speedResult.latency.jitter != null ? speedResult.latency.jitter : '—' }}</span><span class="unit">ms</span></div>
            </div>
            <!-- The line as it is drawn: an average at the end hides the
                 ramp-up, a stall, or a line that fades under load. -->
            <div class="speed-graph" v-if="speedLive.running || speedLive.down.length || speedLive.up.length">
              <div class="speed-graph-head">
                <strong>{{ t('Speed over time') }}</strong>
                <span class="dim tiny" v-if="speedLive.running && !speedLive.down.length && !speedLive.up.length">{{ t('Starting…') }}</span>
                <span class="spacer"></span>
                <span class="dim tiny mono" v-if="speedLive.down.length">↓ {{ speedLive.down[speedLive.down.length - 1].mbps }} Mbps</span>
                <span class="dim tiny mono" v-if="speedLive.up.length">↑ {{ speedLive.up[speedLive.up.length - 1].mbps }} Mbps</span>
              </div>
              <canvas ref="speedCanvas" class="speed-canvas"></canvas>
            </div>
            <p class="hint danger" v-if="speedResult && (speedResult.downloadError || speedResult.uploadError)">⚠ {{ speedResult.downloadError || speedResult.uploadError }}</p>
          </div>

          <div class="card">
            <div class="bench-head"><h3>{{ t('LAN throughput (iperf3)') }}</h3></div>
            <template v-if="hasTool('iperf3')">
              <div class="tool-row">
                <input v-model="iperfHost" :placeholder="t('Address of a machine running: iperf3 -s')" @keyup.enter="runIperf">
                <input v-model.number="iperfPort" class="tiny" type="number">
                <select v-model.number="iperfSeconds" class="tiny">
                  <option :value="5">5s</option><option :value="10">10s</option><option :value="30">30s</option>
                </select>
                <label class="inline-check"><input type="checkbox" v-model="iperfReverse"> {{ t('Reverse') }}</label>
                <button class="btn primary" :disabled="busy.iperf" :class="{working: busy.iperf}" @click="runIperf">{{ busy.iperf ? t('Measuring…') : t('Run') }}</button>
              </div>
              <div class="bench-results" v-if="iperfResult && !iperfResult.error">
                <div class="big"><span class="lbl">{{ t('Sent') }}</span><span class="num">{{ iperfResult.sentMbps }}</span><span class="unit">Mbps</span></div>
                <div class="big"><span class="lbl">{{ t('Received') }}</span><span class="num">{{ iperfResult.receivedMbps }}</span><span class="unit">Mbps</span></div>
                <div class="big" v-if="iperfResult.retransmits != null"><span class="lbl">{{ t('Retransmits') }}</span><span class="num">{{ iperfResult.retransmits }}</span><span class="unit"></span></div>
              </div>
              <svg class="spark tall" v-if="iperfResult && iperfResult.intervals && iperfResult.intervals.length" viewBox="0 0 300 60" preserveAspectRatio="none">
                <polyline class="sp-rx" :points="spark(iperfResult.intervals.map(i => i.mbps))"></polyline>
              </svg>
              <p class="hint danger" v-if="iperfResult && iperfResult.error">⚠ {{ iperfResult.error }}</p>
            </template>
            <div v-else class="missing">
              <p>{{ t('An internet speed test measures the internet. To measure the local link you need iperf3 on this server and on one other machine.') }}</p>
              <pre class="raw">{{ installFor('iperf3') }}</pre>
            </div>
          </div>

          <!-- The line as far as a server saved under File transfer: a test file
               of random data goes there and comes back, so the figure is what
               a transfer in NetBase would actually see, sign-in included. -->
          <div class="card" v-if="allowed('files')">
            <div class="bench-head"><h3>{{ t('Transfer speed to a saved connection') }}</h3></div>
            <p class="dim tiny">{{ t('Sends a test file of random data to a server saved under File transfer, fetches it back, checks that it came back intact, and removes it.') }}</p>
            <template v-if="connLocked">
              <p class="note-line">{{ t('Please enter the RegiBase master key.') }}</p>
              <div class="fl-row">
                <input v-model="connMaster" type="password" class="grow mono" autocomplete="new-password" :placeholder="t('RegiBase master key')" @keyup.enter="unlockConns()">
                <button class="btn sm" :disabled="!connMaster || busy.connsetup" @click="unlockConns()">{{ t('Unlock') }}</button>
              </div>
            </template>
            <p class="dim" v-else-if="!xferConns.length">{{ t('No saved connections yet. Save one under File transfer first.') }}</p>
            <div class="tool-row" v-else>
              <select v-model.number="xferId" class="grow">
                <option :value="0">{{ t('Not chosen yet') }}</option>
                <option v-for="c in xferConns" :key="c.id" :value="c.id">{{ c.name }} — {{ c.kind.toUpperCase() }} {{ c.host }}</option>
              </select>
              <select v-model.number="xferMb" class="tiny">
                <option :value="1">1 MB</option><option :value="10">10 MB</option><option :value="100">100 MB</option>
                <option :value="1024">1 GB</option><option :value="10240">10 GB</option><option :value="102400">100 GB</option><option :value="1048576">1 TB</option>
              </select>
              <input v-model="xferFolder" class="short mono" :placeholder="t('Folder (empty: /tmp)')" :title="t('Where the test file is written for a moment. Empty means /tmp, or the home folder over FTP.')">
              <button class="btn primary" v-if="!busy.xfer" :disabled="!xferId" @click="runXferSpeed">{{ t('Run') }}</button>
              <button class="btn danger" v-else @click="stopXferSpeed">⏹ {{ t('Force stop') }}</button>
            </div>
            <p class="dim tiny" v-if="xferConns.length && !connLocked && xferMb >= 1024">{{ t('The server needs {size} free in that folder while the test runs, and nothing is kept on this server.', {size: fmtBytes(xferMb * 1048576)}) }}</p>
            <p class="dim tiny" v-if="busy.xfer">⏳ {{ xferLive || t('Measuring…') }}</p>
            <p class="dim tiny" v-if="xferResult && xferResult.stopped">{{ t('Stopped. NetBase removes the test file from the server.') }}</p>
            <div class="bench-results" v-if="xferResult && !xferResult.error && !xferResult.stopped">
              <div class="big"><span class="lbl">{{ t('Sent') }}</span><span class="num">{{ xferResult.up.mbps }}</span><span class="unit">Mbps</span></div>
              <div class="big"><span class="lbl">{{ t('Received') }}</span><span class="num">{{ xferResult.down.mbps }}</span><span class="unit">Mbps</span></div>
              <div class="big"><span class="lbl">{{ t('Sign-in') }}</span><span class="num">{{ xferResult.signInMs }}</span><span class="unit">ms</span></div>
            </div>
            <p class="dim tiny" v-if="xferResult && !xferResult.error && !xferResult.stopped">
              {{ t('{size} over {protocol}: sent in {up} s, received in {down} s.', {size: fmtBytes(xferResult.bytes), protocol: String(xferResult.protocol || '').toUpperCase(), up: xferResult.up.seconds, down: xferResult.down.seconds}) }}
              {{ xferResult.intact ? t('The file came back intact.') : t('The file that came back is not the same as the one sent.') }}
            </p>
            <p class="hint danger" v-if="xferResult && xferResult.error">⚠ {{ xferResult.error }}</p>
          </div>

          <div class="card">
            <div class="bench-head">
              <h3>{{ t('DNS resolver comparison') }}</h3>
              <span class="spacer"></span>
              <button class="btn primary" :disabled="busy.dnsbench" :class="{working: busy.dnsbench}" @click="runDnsBench">{{ busy.dnsbench ? t('Measuring…') : t('Compare') }}</button>
            </div>
            <p class="hint">{{ t('Each resolver is asked for the same names, and the times are compared. The resolver this server uses is included.') }}</p>
            <table class="grid compact" v-if="dnsBench">
              <thead><tr><th>{{ t('Resolver') }}</th><th>{{ t('Median') }}</th><th>{{ t('Average') }}</th><th>{{ t('Jitter') }}</th><th>{{ t('Answered') }}</th></tr></thead>
              <tbody>
                <tr v-for="r in dnsBench.resolvers" :key="r.resolver" :class="{winner: r.resolver===dnsBench.fastest}">
                  <td class="mono">{{ r.resolver }} <span class="dim">{{ t(r.name) }}</span> <span v-if="r.resolver===dnsBench.fastest" class="badge">{{ t('fastest') }}</span></td>
                  <td class="mono">{{ r.median != null ? r.median + ' ms' : '—' }}</td>
                  <td class="mono dim">{{ r.avg != null ? r.avg + ' ms' : '—' }}</td>
                  <td class="mono dim">{{ r.jitter != null ? r.jitter : '—' }}</td>
                  <td class="mono dim">{{ r.answered }} / {{ r.queries }}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <div class="card">
            <div class="bench-head"><h3>{{ t('Where the time goes') }}</h3></div>
            <div class="tool-row">
              <input v-model="timingUrl" placeholder="https://example.com" @keyup.enter="runTiming">
              <button class="btn primary" :disabled="busy.timing" :class="{working: busy.timing}" @click="runTiming">{{ t('Measure') }}</button>
            </div>
            <template v-if="timingResult">
              <div class="kv">
                <div><span>{{ t('Status') }}</span><code>{{ timingResult.status }}<span v-if="timingResult.location" class="dim"> → {{ timingResult.location }}</span></code></div>
                <div><span>{{ t('Server address') }}</span><code>{{ timingResult.ip }}:{{ timingResult.port }}</code></div>
                <div><span>{{ t('Total') }}</span><code>{{ timingResult.total }} ms</code></div>
              </div>
              <div class="waterfall">
                <div v-for="p in timingResult.phases" :key="p.name" class="wf-row">
                  <span class="wf-name">{{ t(p.name) }}</span>
                  <span class="wf-bar"><span :style="{width: barWidth(p.ms, timingResult.total)}"></span></span>
                  <span class="wf-ms mono">{{ p.ms }} ms</span>
                </div>
              </div>
            </template>
          </div>
        </section>

        <!-- ============ subnet ============ -->
        <section v-if="tab==='subnet'">
          <div class="card tool-card">
            <h3>{{ t('What does this network cover?') }}</h3>
            <p class="dim">{{ t('An address and a prefix in, and out come the network and broadcast addresses, the usable range, and how many hosts fit.') }}</p>
            <div class="tool-row">
              <select class="pick" :title="t('Pick one NetBase already knows')" @change="pickIntoAddress('calcAddress', $event)">
                <option value="">{{ t('Choose…') }}</option>
                <optgroup v-for="g in networkChoices" :key="g.label" :label="t(g.label)">
                  <option v-for="o in g.items" :key="o.value" :value="o.value">{{ o.text }}</option>
                </optgroup>
              </select>
              <span class="ip-boxes" v-if="!subnetFreeText">
                <template v-for="(part, i) in calcAddress.octets" :key="i">
                  <input class="ip-box" :value="part" maxlength="3" inputmode="numeric" spellcheck="false"
                         autocomplete="off" data-group="calc" :data-col="i" :aria-label="t('Address') + ' ' + (i + 1)"
                         @input="typeOctet(calcAddress, i, $event)" @keydown="octetKey(calcAddress, 'calc', i, $event, runSubnet)"
                         @paste="pasteAddress(calcAddress, $event)" @focus="$event.target.select()">
                  <span v-if="i < 3" class="ip-dot">.</span>
                </template>
                <span class="ip-slash">/</span>
                <select v-model.number="calcAddress.prefix" class="ip-prefix" :aria-label="t('Prefix')">
                  <option v-for="p in prefixes" :key="p" :value="p">{{ p }}</option>
                </select>
              </span>
              <input v-else v-model="subnetInput" placeholder="2001:db8::1/64" @keyup.enter="runSubnet">
              <button class="btn primary" @click="runSubnet">{{ t('Calculate') }}</button>
            </div>
            <label class="fl-check"><input type="checkbox" v-model="subnetFreeText">
              <span>{{ t('Type it myself (IPv6, or a mask like 255.255.255.0)') }}</span></label>
          </div>
          <div class="card" v-if="subnetResult">
            <div class="kv">
              <div v-for="(v,k) in subnetResult" :key="k"><span>{{ t(fieldLabel(k)) }}</span><code>{{ v }}</code></div>
            </div>
          </div>
          <div class="card tool-card">
            <h3>{{ t('Split into smaller networks') }}</h3>
            <p class="dim">{{ t('One network in, and the equal parts it divides into — with the range and host count of each.') }}</p>
            <div class="tool-row">
              <span class="ip-boxes">
                <template v-for="(part, i) in splitAddress.octets" :key="i">
                  <input class="ip-box" :value="part" maxlength="3" inputmode="numeric" spellcheck="false"
                         autocomplete="off" data-group="split" :data-col="i" :aria-label="t('Network') + ' ' + (i + 1)"
                         @input="typeOctet(splitAddress, i, $event)" @keydown="octetKey(splitAddress, 'split', i, $event, runSplit)"
                         @paste="pasteAddress(splitAddress, $event)" @focus="$event.target.select()">
                  <span v-if="i < 3" class="ip-dot">.</span>
                </template>
                <span class="ip-slash">/</span>
                <select v-model.number="splitAddress.prefix" class="ip-prefix" :aria-label="t('Prefix')">
                  <option v-for="p in prefixes" :key="p" :value="p">{{ p }}</option>
                </select>
              </span>
              <span class="dim">{{ t('into') }}</span>
              <span class="ip-slash">/</span>
              <select v-model.number="splitPrefix" class="ip-prefix" :aria-label="t('Into networks of')">
                <option v-for="p in splitPrefixes" :key="p" :value="p">{{ p }}</option>
              </select>
              <button class="btn" :disabled="busy.split" :class="{working: busy.split}" @click="runSplit">{{ t('Split') }}</button>
            </div>
            <table class="grid compact" v-if="splitResult">
              <thead><tr><th>{{ t('Network') }}</th><th>{{ t('First host') }}</th><th>{{ t('Last host') }}</th><th>{{ t('Broadcast') }}</th><th>{{ t('Hosts') }}</th></tr></thead>
              <tbody><tr v-for="(n,i) in splitResult.subnets" :key="i"><td class="mono">{{ n.cidr }}</td><td class="mono dim">{{ n.firstHost }}</td><td class="mono dim">{{ n.lastHost }}</td><td class="mono dim">{{ n.broadcast }}</td><td class="mono">{{ n.hosts }}</td></tr></tbody>
            </table>
          </div>

          <div class="card tool-card">
            <h3>{{ t('Combine addresses into the fewest networks') }}</h3>
            <p class="dim">{{ t('Add a row for each network you have. NetBase works out the smallest set of blocks that covers them all — the shortest firewall rule that still means the same thing.') }}</p>
            <template v-if="!aggregateFreeText">
              <div class="ip-row" v-for="(row, r) in ipRows" :key="r">
                <span class="ip-boxes">
                  <template v-for="(part, i) in row.octets" :key="i">
                    <input class="ip-box" :value="part" maxlength="3" inputmode="numeric" spellcheck="false"
                           autocomplete="off" :data-group="'agg' + r" :data-col="i"
                           :aria-label="t('Network') + ' ' + (r + 1) + ' — ' + (i + 1)"
                           @input="typeOctet(row, i, $event)" @keydown="octetKey(row, 'agg' + r, i, $event, runAggregate)"
                           @paste="pasteAddress(row, $event)" @focus="$event.target.select()">
                    <span v-if="i < 3" class="ip-dot">.</span>
                  </template>
                  <span class="ip-slash">/</span>
                  <select v-model.number="row.prefix" class="ip-prefix" :aria-label="t('Prefix')">
                    <option v-for="p in prefixes" :key="p" :value="p">{{ p }}</option>
                  </select>
                </span>
                <button class="btn xs" :title="t('Add a row below')" @click="addIpRow(r)">＋</button>
                <button class="btn xs" :disabled="ipRows.length < 2" :title="t('Remove this row')" @click="removeIpRow(r)">−</button>
              </div>
            </template>
            <textarea v-else v-model="aggregateInput" rows="3" class="mono tiny" :placeholder="t('192.168.1.0/24, 10.0.0.5, 10.0.0.8-10.0.0.20, 2001:db8::/48')"></textarea>
            <div class="tool-row">
              <button class="btn" :disabled="busy.aggregate" :class="{working: busy.aggregate}" @click="runAggregate">{{ t('Combine') }}</button>
              <label class="fl-check"><input type="checkbox" v-model="aggregateFreeText">
                <span>{{ t('Type them myself (ranges, IPv6)') }}</span></label>
            </div>
            <div class="kv" v-if="aggregateResult">
              <div><span>{{ t('Blocks') }}</span><code class="wrap">{{ aggregateResult.blocks.join(', ') }}</code></div>
              <div><span>{{ t('Ranges') }}</span><code class="wrap">{{ aggregateResult.ranges.join(', ') }}</code></div>
              <div><span>{{ t('Addresses covered') }}</span><code>{{ aggregateResult.addresses }}</code></div>
            </div>
          </div>

          <div class="card tool-card">
            <h3>{{ t('Whose equipment is this?') }}</h3>
            <p class="dim">{{ t('The first half of a MAC address says who made the device. NetBase looks it up in the bundled IEEE registry, so nothing leaves this server.') }}</p>
            <p class="dim">{{ t('Colons and hyphens are optional; six hex digits are enough.') }}</p>
            <div class="tool-row">
              <!-- One box, taken as it comes: written with colons, with hyphens,
                   in fours, or as bare hex. Six hex digits name the vendor, so
                   the lookup happens as soon as that many have been typed. -->
              <input v-model="macInput" class="mac-input" placeholder="84:af:ec:85:7a:e0"
                     inputmode="text" spellcheck="false" autocomplete="off"
                     :aria-label="t('MAC address')" @keyup.enter="runMac">
              <button class="btn" :disabled="!macReady" @click="runMac">{{ t('Identify vendor') }}</button>
            </div>
            <div class="kv" v-if="macResult">
              <div><span>{{ t('Vendor') }}</span><code>{{ macResult.vendor || (macResult.local ? t('Randomised (privacy) address') : t('Not registered')) }}</code></div>
              <div><span>{{ t('Prefix') }}</span><code>{{ macResult.prefix }}</code></div>
            </div>
          </div>
        </section>

        <!-- ============ server ============ -->

        <!-- ============ mail ============ -->
        <section v-if="tab==='mail'">
          <div class="card tool-card">
            <div class="seg">
              <button v-for="v in mailViews" :key="v.id" class="seg-btn" :class="{active: mailView===v.id}" @click="mailView=v.id">{{ t(v.label) }}</button>
            </div>
          </div>

          <template v-if="mailView==='domain'">
            <div class="card tool-card">
              <div class="tool-row">
                <input v-model="mailDomain" :placeholder="t('example.com')" @keyup.enter="runMailAudit">
                <input v-model="mailSelectors" class="short" :placeholder="t('DKIM selectors, comma separated')">
                <button class="btn primary" :disabled="busy.mailAudit" :class="{working: busy.mailAudit}" @click="runMailAudit">{{ busy.mailAudit ? t('Checking…') : t('Check this domain') }}</button>
              </div>
              <label class="opt"><input type="checkbox" v-model="mailBlocklists"> {{ t('Also ask the public blocklists about each MX address') }}</label>
              <p class="dim">{{ t('Reads only public DNS and, for MTA-STS, one HTTPS file. Nothing is sent to your servers.') }}</p>
            </div>

            <div class="card" v-if="mailAudit">
              <h3>{{ t('What this domain looks like to a receiving mail server') }}</h3>
              <div class="score">
                <span class="pill bad" v-if="mailAudit.score.bad">{{ mailAudit.score.bad }} {{ t('to fix') }}</span>
                <span class="pill warn" v-if="mailAudit.score.warn">{{ mailAudit.score.warn }} {{ t('to look at') }}</span>
                <span class="pill ok" v-if="mailAudit.score.ok">{{ mailAudit.score.ok }} {{ t('fine') }}</span>
              </div>
              <div v-for="(f,i) in mailAudit.findings" :key="i" class="finding" :class="f.level">
                <span class="pill" :class="f.level">{{ t(levelLabel(f.level)) }}</span>
                <div><strong>{{ f.area }}</strong> · {{ f.text }}</div>
              </div>
            </div>

            <div class="card" v-if="mailAudit && mailAudit.mx.length">
              <h3>{{ t('Mail exchangers') }}</h3>
              <table class="grid compact">
                <thead><tr><th>{{ t('Priority') }}</th><th>{{ t('Host') }}</th><th>{{ t('Address') }}</th><th>{{ t('Reverse name') }}</th><th>DANE</th></tr></thead>
                <tbody>
                  <template v-for="m in mailAudit.mx" :key="m.host">
                    <tr v-for="(a,j) in (m.addresses.length ? m.addresses : [{}])" :key="m.host + j">
                      <td class="mono">{{ j === 0 ? m.priority : '' }}</td>
                      <td class="mono">{{ j === 0 ? m.host : '' }}</td>
                      <td class="mono">{{ a.ip || '—' }}</td>
                      <td class="mono wrap">{{ a.ptr || '—' }} <span v-if="a.ptr" class="pill" :class="a.fcrdns ? 'ok' : 'no'">{{ a.fcrdns ? t('confirmed') : t('not confirmed') }}</span></td>
                      <td><span v-if="j === 0" class="pill" :class="(mailAudit.dane[m.host]||[]).length ? 'ok' : 'no'">{{ (mailAudit.dane[m.host]||[]).length ? t('TLSA published') : t('none') }}</span></td>
                    </tr>
                  </template>
                </tbody>
              </table>
            </div>

            <div class="card" v-if="mailAudit">
              <h3>{{ t('Published policies') }}</h3>
              <div class="kv">
                <div><span>SPF</span><code class="wrap">{{ mailAudit.spf ? mailAudit.spf.record : t('not published') }}</code></div>
                <div v-if="mailAudit.spf"><span>{{ t('SPF lookups') }}</span><code>{{ mailAudit.spf.lookups }} / 10</code></div>
                <div><span>DMARC</span><code class="wrap">{{ mailAudit.dmarc ? mailAudit.dmarc.record : t('not published') }}</code></div>
                <div><span>MTA-STS</span><code class="wrap">{{ mailAudit.mtaSts ? mailAudit.mtaSts.record : t('not published') }}</code></div>
                <div><span>TLS-RPT</span><code class="wrap">{{ mailAudit.tlsRpt || t('not published') }}</code></div>
                <div><span>BIMI</span><code class="wrap">{{ mailAudit.bimi || t('not published') }}</code></div>
              </div>
              <details v-if="mailAudit.mtaSts && mailAudit.mtaSts.policy"><summary>{{ t('MTA-STS policy file') }}</summary><pre class="raw">{{ mailAudit.mtaSts.policy }}</pre></details>
              <h3 v-if="mailAudit.dkim.length">{{ t('DKIM keys') }}</h3>
              <table class="grid compact" v-if="mailAudit.dkim.length">
                <thead><tr><th>{{ t('Selector') }}</th><th>{{ t('Key size') }}</th><th>{{ t('Record') }}</th></tr></thead>
                <tbody><tr v-for="k in mailAudit.dkim" :key="k.selector"><td class="mono">{{ k.selector }}</td><td class="mono">{{ k.bits ? k.bits + ' bit' : '—' }}</td><td class="mono wrap tiny">{{ k.record }}</td></tr></tbody>
              </table>
              <h3 v-if="mailAudit.srv.length">{{ t('Client autoconfiguration records') }}</h3>
              <table class="grid compact" v-if="mailAudit.srv.length">
                <thead><tr><th>{{ t('Record') }}</th><th>{{ t('Target') }}</th><th>{{ t('Port') }}</th></tr></thead>
                <tbody><tr v-for="(s,i) in mailAudit.srv" :key="i"><td class="mono">{{ s.name }}</td><td class="mono">{{ s.target }}</td><td class="mono">{{ s.port }}</td></tr></tbody>
              </table>
            </div>

            <div class="card" v-if="mailAudit && Object.keys(mailAudit.blocklists).length">
              <h3>{{ t('Blocklists') }}</h3>
              <div v-for="(rows, ip) in mailAudit.blocklists" :key="ip" class="bl-group">
                <strong class="mono">{{ ip }}</strong>
                <div class="chips result">
                  <span v-for="r in rows" :key="r.zone" class="pill" :class="r.listed ? 'bad' : (r.blocked ? 'no' : 'ok')" :title="r.reason || r.zone">{{ r.name }}</span>
                </div>
              </div>
              <p class="dim">{{ t('Grey means the list refused the query — that usually means this server asks a public resolver, not that the address is clean.') }}</p>
            </div>
          </template>

          <template v-if="mailView==='server'">
            <div class="card tool-card">
              <div class="tool-row">
                <input v-model="mailHost" :placeholder="t('mail.example.com')" @keyup.enter="runMailProbe">
                <select v-model="mailProtocol" class="short">
                  <option value="smtp">SMTP</option><option value="imap">IMAP</option><option value="pop3">POP3</option>
                </select>
                <select v-model="mailMode" class="short">
                  <option value="auto">{{ t('Pick automatically') }}</option>
                  <option value="starttls">STARTTLS</option>
                  <option value="tls">SSL/TLS</option>
                  <option value="none">{{ t('No encryption') }}</option>
                </select>
                <input v-model.number="mailPort" type="number" min="0" max="65535" class="tiny" :placeholder="t('Port')">
                <button class="btn primary" :disabled="busy.mailProbe" :class="{working: busy.mailProbe}" @click="runMailProbe">{{ t('Test the server') }}</button>
              </div>
              <div class="chips">
                <button class="btn xs" v-for="p in mailPresets" :key="p.label" @click="applyMailPreset(p)">{{ p.label }}</button>
              </div>
            </div>

            <div class="card" v-if="mailProbeResult">
              <p v-if="mailProbeResult.error" class="empty-hint">⚠ {{ mailProbeResult.error }}</p>
              <div v-for="(f,i) in mailProbeResult.findings" :key="i" class="finding" :class="f.level">
                <span class="pill" :class="f.level">{{ t(levelLabel(f.level)) }}</span>
                <div><strong>{{ f.area }}</strong> · {{ f.text }}</div>
              </div>
              <div class="kv">
                <div><span>{{ t('Greeting') }}</span><code class="wrap">{{ mailProbeResult.greeting }}</code></div>
                <div v-if="mailProbeResult.tls"><span>{{ t('Encryption') }}</span><code>{{ mailProbeResult.tls.protocol }} · {{ mailProbeResult.tls.cipher }}</code></div>
                <div v-if="mailProbeResult.tls && mailProbeResult.tls.subject"><span>{{ t('Certificate') }}</span><code class="wrap">{{ mailProbeResult.tls.subject }} · {{ t('issued by') }} {{ mailProbeResult.tls.issuer }} · {{ t('{n} days left', {n: mailProbeResult.tls.expiresIn}) }}</code></div>
                <div v-if="(mailProbeResult.auth||[]).length"><span>{{ t('Sign-in methods') }}</span><code>{{ (mailProbeResult.auth||[]).join(', ') }}</code></div>
                <div><span>{{ t('Time taken') }}</span><code>{{ mailProbeResult.seconds }} s</code></div>
              </div>
              <details><summary>{{ t('Capabilities') }}</summary><pre class="raw">{{ capabilityText(mailProbeResult.capabilities) }}</pre></details>
              <details><summary>{{ t('Conversation') }}</summary><pre class="raw">{{ (mailProbeResult.transcript||[]).join('\n') }}</pre></details>
            </div>

            <div class="card tool-card">
              <h3>{{ t('Open relay test') }}</h3>
              <p class="dim">{{ t('Offers the server a foreign sender and a foreign recipient and stops before anything is sent. Run it against your own server.') }}</p>
              <div class="tool-row">
                <input v-model="relayHost" :placeholder="t('mail.example.com')">
                <input v-model.number="relayPort" type="number" class="tiny" min="1" max="65535">
                <button class="btn" :disabled="busy.relay" :class="{working: busy.relay}" @click="runRelay">{{ t('Test for open relay') }}</button>
              </div>
              <div v-if="relayResult">
                <div v-for="(f,i) in relayResult.findings" :key="i" class="finding" :class="f.level">
                  <span class="pill" :class="f.level">{{ t(levelLabel(f.level)) }}</span><div><strong>{{ f.area }}</strong> · {{ f.text }}</div>
                </div>
                <p v-if="relayResult.error" class="empty-hint">⚠ {{ relayResult.error }}</p>
                <details v-if="relayResult.transcript"><summary>{{ t('Conversation') }}</summary><pre class="raw">{{ relayResult.transcript.join('\n') }}</pre></details>
              </div>
            </div>

            <div class="card tool-card">
              <h3>{{ t('Blocklist lookup') }}</h3>
              <div class="tool-row">
                <input v-model="blIp" :placeholder="t('IPv4 address of a sending server')" @keyup.enter="runBlocklist">
                <button class="btn" :disabled="busy.bl" :class="{working: busy.bl}" @click="runBlocklist">{{ t('Check') }}</button>
              </div>
              <div class="chips result" v-if="blResult">
                <span v-for="r in blResult.results" :key="r.zone" class="pill" :class="r.listed ? 'bad' : (r.blocked ? 'no' : 'ok')" :title="r.reason || r.zone">{{ r.name }}</span>
              </div>
            </div>
          </template>

          <template v-if="mailView==='send'">
            <!-- One address is one account: it is read with IMAP or POP3 and
                 sent through SMTP, but it is the same person with the same
                 password. So it is chosen once, on one card, and both halves
                 are tested from there. -->
            <div class="card tool-card">
              <h3>{{ t('Send and receive') }}</h3>
              <p class="dim">{{ t('One mail account, both directions: sign in to the mailbox, and send a real message through the same account.') }}</p>
              <div class="tool-row">
                <div class="seg">
                  <button class="seg-btn" :class="{active: acctMode === 'type'}" @click="setAcctMode('type')">{{ t('Enter it by hand') }}</button>
                  <button class="seg-btn" :class="{active: acctMode === 'saved'}" @click="setAcctMode('saved')">{{ t('Pick from the list') }}</button>
                </div>
                <span class="spacer"></span>
                <button class="btn sm" @click="openConn(null, mailAdhoc.kind)">{{ t('+ Add connection') }}</button>
                <button class="btn sm" v-if="mailAccountSaved" @click="openConn(mailAccountSaved)">{{ t('Edit') }}</button>
              </div>
              <template v-if="acctMode === 'saved' && connLocked">
                <p class="note-line">{{ t('Please enter the RegiBase master key.') }}</p>
                <div class="fl-row">
                  <input v-model="connMaster" type="password" class="grow mono" autocomplete="new-password" :placeholder="t('RegiBase master key')" @keyup.enter="unlockConns()">
                  <button class="btn sm" :disabled="!connMaster || busy.connsetup" @click="unlockConns()">{{ t('Unlock') }}</button>
                </div>
                <p class="dim tiny">{{ t('This key lasts until you close the browser — this session only.') }}</p>
              </template>
              <div class="tool-row" v-else-if="acctMode === 'saved'">
                <select v-model.number="mailAccountId" class="grow" @change="leaveMailbox()">
                  <option :value="0">{{ t('Not chosen yet') }}</option>
                  <optgroup v-if="mailAccounts.length" :label="t('Saved connections')">
                    <option v-for="c in mailAccounts" :key="c.id" :value="c.id">{{ c.name }} — {{ c.kind.toUpperCase() }} {{ c.host }}</option>
                  </optgroup>
                </select>
              </div>
              <p class="dim tiny" v-if="acctMode === 'saved' && !connLocked && !mailAccounts.length">{{ t('No saved connections yet — enter the address by hand instead.') }}</p>

              <template v-if="acctMode === 'type'">
                <p class="dim tiny">{{ t('Where this address is read') }}</p>
                <div class="tool-row sign-line">
                  <span class="grp grp-addr">
                    <select v-model="mailAdhoc.kind" class="tiny wide" @change="mailKindChanged">
                      <option value="imap">IMAP</option>
                      <option value="pop3">POP3</option>
                      <option value="smtp">{{ t('SMTP only (no mailbox)') }}</option>
                    </select>
                    <input v-model="mailAdhoc.host" class="host" placeholder="imap.example.com">
                    <input v-model.number="mailAdhoc.port" type="number" class="tiny" min="1" max="65535">
                    <select v-model="mailAdhoc.mode" class="tiny wide">
                      <option value="tls">SSL/TLS</option>
                      <option value="starttls">STARTTLS</option>
                      <option value="none">{{ t('No encryption') }}</option>
                    </select>
                  </span>
                  <span class="grp grp-cred">
                    <input v-model="mailAdhoc.username" class="short" :placeholder="t('User name')" autocomplete="off">
                    <input v-model="mailAdhoc.secret" type="password" class="short" :placeholder="t('Password')" autocomplete="new-password">
                  </span>
                </div>
                <p class="dim tiny" v-if="mailAdhoc.kind !== 'smtp'">{{ t('Where it sends from — the same user name and password') }}</p>
                <div class="tool-row sign-line" v-if="mailAdhoc.kind !== 'smtp'">
                  <span class="grp grp-addr">
                    <input v-model="mailAdhoc.sendHost" class="host" placeholder="smtp.example.com">
                    <input v-model.number="mailAdhoc.sendPort" type="number" class="tiny" min="1" max="65535">
                    <select v-model="mailAdhoc.sendMode" class="tiny wide">
                      <option value="starttls">STARTTLS</option>
                      <option value="tls">SSL/TLS</option>
                      <option value="none">{{ t('No encryption') }}</option>
                    </select>
                  </span>
                  <span class="grp grp-cred">
                    <input v-model="mailAdhoc.from" class="short" :placeholder="t('Sender address')">
                  </span>
                  <button class="btn sm" @click="saveMailAdhoc()">{{ t('Save to the list') }}</button>
                </div>
                <div class="tool-row" v-else>
                  <input v-model="mailAdhoc.from" class="short" :placeholder="t('Sender address')">
                  <button class="btn sm" @click="saveMailAdhoc()">{{ t('Save to the list') }}</button>
                </div>
              </template>

              <h3>{{ t('Receive') }}</h3>
              <div class="tool-row">
                <button class="btn" :disabled="busy.mailbox || !mailCanReceive || (acctMode === 'saved' ? !mailAccountId : !mailAdhoc.host)" :class="{working: busy.mailbox}" @click="runMailbox">{{ t('Sign in to the mailbox') }}</button>
                <button class="btn primary" :disabled="busy.mailread || !mailCanReceive || (acctMode === 'saved' ? !mailAccountId : !mailAdhoc.host)" :class="{working: busy.mailread}" @click="enterMailbox()">📬 {{ t('Read the mail') }}</button>
                <span class="dim tiny" v-if="!mailCanReceive">{{ t('An SMTP-only connection has no mailbox to read.') }}</span>
              </div>
              <div v-if="mailboxResult" class="kv">
                <div><span>{{ t('Result') }}</span><code :class="mailboxResult.ok ? 'good' : 'bad'">{{ mailboxResult.ok ? t('Signed in') : (mailboxResult.error || t('Failed')) }}</code></div>
                <div v-if="mailboxResult.details && mailboxResult.details.inbox"><span>{{ t('Inbox') }}</span><code>{{ t('{n} messages', {n: mailboxResult.details.inbox.messages}) }} · {{ t('{n} unread', {n: mailboxResult.details.inbox.unseen}) }}</code></div>
                <div v-if="mailboxResult.details && mailboxResult.details.mailbox"><span>{{ t('Mailbox') }}</span><code>{{ t('{n} messages', {n: mailboxResult.details.mailbox.messages}) }}</code></div>
                <div v-if="mailboxResult.details && mailboxResult.details.folders"><span>{{ t('Folders') }}</span><code class="wrap">{{ mailboxResult.details.folders.join(', ') }}</code></div>
              </div>

              <!-- The mailbox as a mail program shows it: folders, the newest
                   messages, and one opened beside them. Reading changes nothing
                   on the server — no message is marked as read or deleted. -->
              <div class="mail-reader" v-if="mailList">
                <div class="tool-row">
                  <select v-if="mailList.kind === 'imap' && mailList.folders.length" v-model="mailFolder" class="short" @change="mailSearch = ''; loadMail(0)">
                    <option v-for="f in mailList.folders" :key="f.name" :value="f.name">{{ f.label }}</option>
                  </select>
                  <span class="dim tiny">{{ mailList.search ? t('Found: {n}', {n: mailList.total}) : t('{n} messages', {n: mailList.total}) }}</span>
                  <input v-if="mailList.kind === 'imap'" v-model="mailSearch" class="mail-search" type="search" :placeholder="t('Search subject, sender or recipient')" @keyup.enter="loadMail(0)" @search="loadMail(0)">
                  <span class="spacer"></span>
                  <button class="btn sm primary" @click="openCompose('new')">✉️ {{ t('New message') }}</button>
                  <button class="btn sm" :disabled="busy.mailread" @click="loadMail(0)">⟳ {{ t('Refresh') }}</button>
                  <button class="btn sm" @click="leaveMailbox()">{{ t('Close') }}</button>
                </div>
                <div class="tool-row">
                  <label class="inline-check" v-if="mailList.kind === 'imap'"><input type="checkbox" v-model="mailMarkSeen" @change="saveMailMarkSeen"> {{ t('Mark a message as read when it is opened') }}</label>
                  <span class="dim tiny" v-if="mailList.kind === 'imap' && !mailMarkSeen">{{ t('Reading here does not mark anything as read.') }}</span>
                  <span class="dim tiny" v-if="mailList.kind !== 'imap'">{{ t('Reading here does not delete anything from the server.') }}</span>
                </div>
                <div class="mail-panes">
                  <div class="mail-list">
                    <div v-for="m in mailList.messages" :key="m.ref" class="mail-row"
                         :class="{unread: m.seen === false, open: mailOpen && mailOpen.ref === m.ref}" @click="openMail(m)">
                      <div class="mail-top"><span class="mail-from">{{ mailName(m.from) }}</span><span class="dim tiny">{{ mailWhen(m.date || m.arrived) }}</span></div>
                      <div class="mail-subj"><span v-if="m.flagged" class="mail-mark" :title="t('Flagged')">★</span><span v-if="m.answered" class="mail-mark" :title="t('Replied')">↩</span><span v-if="m.forwarded" class="mail-mark" :title="t('Forwarded')">➡</span>{{ m.attachment ? '📎 ' : '' }}{{ m.subject || t('(no subject)') }}</div>
                    </div>
                    <p class="empty-hint" v-if="!mailList.messages.length">{{ t('This folder is empty.') }}</p>
                    <button class="btn sm" v-if="mailList.offset + mailList.messages.length < mailList.total" :disabled="busy.mailread" @click="loadMail(mailList.offset + mailList.messages.length, true)">{{ t('Older messages') }}</button>
                  </div>
                  <div class="mail-view">
                    <p class="dim tiny" v-if="busy.mailopen">⏳ {{ t('Opening…') }}</p>
                    <template v-else-if="mailOpen">
                      <div class="mail-actions">
                        <button class="btn sm" @click="openCompose('reply')">↩ {{ t('Reply to sender') }}</button>
                        <button class="btn sm" @click="openCompose('all')">↩↩ {{ t('Reply to all') }}</button>
                        <button class="btn sm" @click="openCompose('forward')">➡ {{ t('Forward') }}</button>
                        <button class="btn sm danger" :disabled="busy.mailact" @click="mailAct('delete')">🗑 {{ t('Delete') }}</button>
                        <template v-if="mailList.kind === 'imap'">
                          <button class="btn sm" :disabled="busy.mailact" @click="mailAct(mailRow && mailRow.seen ? 'unseen' : 'seen')">{{ mailRow && mailRow.seen ? t('Mark as unread') : t('Mark as read') }}</button>
                          <button class="btn sm" :disabled="busy.mailact" @click="mailAct(mailRow && mailRow.flagged ? 'unflag' : 'flag')">{{ mailRow && mailRow.flagged ? '☆ ' + t('Remove the flag') : '★ ' + t('Flag') }}</button>
                          <select v-model="mailMoveTo" class="short" :aria-label="t('Move to…')">
                            <option value="">{{ t('Move to…') }}</option>
                            <option v-for="f in mailList.folders" :key="f.name" :value="f.name" :disabled="f.name === mailList.folder">{{ f.label }}</option>
                          </select>
                          <button class="btn sm" :disabled="busy.mailact || !mailMoveTo" @click="mailAct('move', mailMoveTo)">{{ t('Move') }}</button>
                        </template>
                      </div>
                      <h4 class="mail-subject">{{ mailOpen.subject || t('(no subject)') }}</h4>
                      <div class="kv">
                        <div><span>{{ t('From') }}</span><code class="wrap">{{ mailOpen.from }}</code></div>
                        <div><span>{{ t('To') }}</span><code class="wrap">{{ mailOpen.to }}</code></div>
                        <div v-if="mailOpen.cc"><span>Cc</span><code class="wrap">{{ mailOpen.cc }}</code></div>
                        <div v-if="mailOpen.replyTo"><span>{{ t('Reply to') }}</span><code class="wrap">{{ mailOpen.replyTo }}</code></div>
                        <div><span>{{ t('Date') }}</span><code>{{ mailOpen.date ? new Date(mailOpen.date * 1000).toLocaleString() : mailOpen.dateText }}</code></div>
                      </div>
                      <div class="mail-atts" v-if="mailOpen.attachments.length">
                        <span v-for="a in mailOpen.attachments" :key="a.index" class="mail-att">
                          📎 {{ a.name }} <span class="dim tiny">{{ fmtBytes(a.size) }}</span>
                          <button class="btn xs" :disabled="busy.mailatt" @click="saveMailAttachment(a)">{{ t('Save to Nextcloud') }}</button>
                        </span>
                      </div>
                      <div class="seg">
                        <button class="seg-btn" v-if="mailOpen.html" :class="{active: mailShow === 'html'}" @click="mailShow = 'html'">HTML</button>
                        <button class="seg-btn" :class="{active: mailShow === 'text'}" @click="mailShow = 'text'">{{ t('Text') }}</button>
                        <button class="seg-btn" :class="{active: mailShow === 'headers'}" @click="mailShow = 'headers'">{{ t('All headers') }}</button>
                      </div>
                      <p class="dim tiny" v-if="mailShow === 'html' && mailOpen.remoteImages">{{ t('Pictures on the internet are not loaded, so the sender cannot tell that the message was opened.') }}</p>
                      <iframe v-if="mailShow === 'html' && mailOpen.html" class="mail-html" sandbox="allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer" :srcdoc="mailFrame(mailOpen.html)" :title="mailOpen.subject"></iframe>
                      <pre v-else-if="mailShow === 'text'" class="mail-text">{{ mailOpen.text }}</pre>
                      <table v-else class="grid compact mail-headers"><tbody><tr v-for="(h, i) in mailOpen.headers" :key="i"><td class="mono">{{ h[0] }}</td><td class="wrap">{{ h[1] }}</td></tr></tbody></table>
                    </template>
                    <p v-else class="empty-hint">{{ t('Choose a message to read it.') }}</p>
                  </div>
                </div>
              </div>

              <h3>{{ t('Send') }}</h3>
              <div class="tool-row">
                <input v-model="sendTo" :placeholder="t('Recipient address')">
                <input v-model="sendSubject" :placeholder="t('Subject (optional)')">
              </div>
              <textarea v-model="sendBody" rows="3" :placeholder="t('Message (optional)')"></textarea>
              <div class="tool-row">
                <button class="btn primary" :disabled="busy.send || !sendTo || (acctMode === 'saved' ? !mailAccountId : !mailAdhoc.host)" :class="{working: busy.send}" @click="runSend">{{ busy.send ? t('Sending…') : t('Send the test message') }}</button>
              </div>
              <div v-if="sendResult" class="kv">
                <div><span>{{ t('Result') }}</span><code :class="sendResult.ok ? 'good' : 'bad'">{{ sendResult.ok ? t('Accepted by the server') : (sendResult.error || t('Failed')) }}</code></div>
                <div v-if="sendResult.reply"><span>{{ t('Reply') }}</span><code class="wrap">{{ sendResult.reply }}</code></div>
              </div>
              <details v-if="sendResult && sendResult.transcript"><summary>{{ t('Conversation') }}</summary><pre class="raw">{{ sendResult.transcript.join('\n') }}</pre></details>
            </div>
          </template>
        </section>

        <!-- ============ clock check ============ -->
        <section v-if="tab==='ntp'">
          <div class="card tool-card">
            <h3>{{ t('Clock check (NTP)') }}</h3>
            <p class="dim">{{ t('A clock that has drifted is behind more certificate and sign-in failures than anything else.') }}</p>
            <div class="tool-row">
              <select v-model="ntpHost" class="short">
                <option v-for="s in ntpServers" :key="s.host" :value="s.host">{{ s.host }} — {{ s.label }}</option>
              </select>
              <input v-model="ntpHost" :placeholder="t('pool.ntp.org')" @keyup.enter="runNtp">
              <button class="btn" :disabled="busy.ntp" :class="{working: busy.ntp}" @click="runNtp">{{ t('Compare clocks') }}</button>
            </div>
            <p class="dim tiny">{{ t('Pick a well-known time server, or type any other.') }}</p>
            <div v-if="ntpResult">
              <div v-for="(f,i) in (ntpResult.findings||[])" :key="i" class="finding" :class="f.level">
                <span class="pill" :class="f.level">{{ t(levelLabel(f.level)) }}</span><div><strong>{{ f.area }}</strong> · {{ f.text }}</div>
              </div>
              <div class="kv" v-if="ntpResult.ok">
                <div><span>{{ t('Offset') }}</span><code>{{ ntpResult.offsetSeconds }} s</code></div>
                <div><span>{{ t('Round trip') }}</span><code>{{ ntpResult.roundTripMs }} ms</code></div>
                <div><span>{{ t('Stratum') }}</span><code>{{ ntpResult.stratum }}</code></div>
              </div>
              <p v-else class="empty-hint">⚠ {{ ntpResult.error }}</p>
            </div>
          </div>
        </section>

        <!-- ============ FTP / SFTP / SCP ============ -->
        <section v-if="tab==='files'">
          <!-- The same shape as the SSH screen, in the same order: the choice
               first, then the server, then what you do with it, all in one
               card. Two screens doing the same job asked for it two different
               ways, which is a thing to fix rather than to explain. -->
          <div class="card tool-card">
            <div class="tool-row">
              <div class="seg">
                <button class="seg-btn" :class="{active: filesMode === 'type'}" @click="setFilesMode('type')">{{ t('Enter it by hand') }}</button>
                <button class="seg-btn" :class="{active: filesMode === 'saved'}" @click="setFilesMode('saved')">{{ t('Pick from the list') }}</button>
              </div>
              <span class="spacer"></span>
              <button class="btn sm" @click="openConn(null, filesKind)">{{ t('+ Add connection') }}</button>
              <button class="btn sm" v-if="filesSaved" @click="openConn(filesSaved)">{{ t('Edit') }}</button>
              <button class="btn sm" v-if="filesSaved" :disabled="busy.conntest" :class="{working: busy.conntest}" @click="testConn(filesSaved)">{{ t('Test') }}</button>
            </div>

            <template v-if="filesMode === 'saved' && connLocked">
              <p class="note-line">{{ t('Please enter the RegiBase master key.') }}</p>
              <div class="fl-row">
                <input v-model="connMaster" type="password" class="grow mono" autocomplete="new-password" :placeholder="t('RegiBase master key')" @keyup.enter="unlockConns()">
                <button class="btn sm" :disabled="!connMaster || busy.connsetup" @click="unlockConns()">{{ t('Unlock') }}</button>
              </div>
              <p class="dim tiny">{{ t('This key lasts until you close the browser — this session only.') }}</p>
            </template>
            <div class="tool-row" v-else-if="filesMode === 'saved'">
              <select v-model="filesKind" class="tiny" @change="filesKindPicked">
                <option value="sftp">SFTP</option>
                <option value="scp" v-if="connCaps.scp">SCP</option>
                <option value="ftp">FTP</option>
              </select>
              <select v-model="filesPick" class="grow" @change="filesPicked">
                <option value="">{{ t('Not chosen yet') }}</option>
                <optgroup v-if="fileConnections.length" :label="t('Saved connections')">
                  <option v-for="c in fileConnections" :key="'c' + c.id" :value="'c' + c.id">{{ c.name }} — {{ c.kind.toUpperCase() }} {{ c.host }}</option>
                </optgroup>
                <optgroup v-for="g in hostChoices" :key="g.label" :label="t(g.label)">
                  <option v-for="o in g.items" :key="o.value" :value="o.value">{{ o.text }}</option>
                </optgroup>
              </select>
              <button class="btn primary" :disabled="busy.browse || !filesHostNow" :class="{working: busy.browse}" @click="filesConnect">{{ t('Connect') }}</button>
            </div>
            <p class="dim tiny" v-if="filesMode === 'saved' && !connLocked && !fileConnections.length && !hostChoices.length">{{ t('No saved connections yet — enter the address by hand instead.') }}</p>

            <!-- The address and the sign-in on one line, Connect at its end; the
                 start folder and saving on the line under it. The same order as
                 the SSH page, so the two read alike. -->
            <div class="tool-row sign-line" v-if="filesMode === 'type'">
              <span class="grp grp-addr">
                <select v-model="filesKind" class="tiny" @change="filesKindPicked">
                  <option value="sftp">SFTP</option>
                  <option value="scp" v-if="connCaps.scp">SCP</option>
                  <option value="ftp">FTP</option>
                </select>
                <input v-model="adhoc.host" class="host" placeholder="server.example.com" @keyup.enter="quickConnect">
                <input v-model.number="adhoc.port" type="number" class="tiny" min="1" max="65535">
              </span>
              <span class="grp grp-cred">
                <input v-model="adhoc.username" class="short" :placeholder="t('User name')" autocomplete="off">
                <select v-model="adhoc.authType" class="tiny" v-if="adhoc.kind!=='ftp'">
                  <option value="password">{{ t('Password') }}</option>
                  <option value="key">{{ t('Private key') }}</option>
                </select>
                <select v-model="adhoc.mode" class="tiny" v-if="adhoc.kind==='ftp'">
                  <option value="none">{{ t('No encryption') }}</option>
                  <option value="tls">SSL/TLS</option>
                </select>
                <template v-if="adhoc.authType==='key' && adhoc.kind!=='ftp'">
                  <input v-model="adhoc.privateKeyPath" class="short mono" :placeholder="t('Key file in your Nextcloud files')">
                  <button class="btn sm" @click="pickFile(t('Choose a key file'), (p) => { adhoc.privateKeyPath = p; }, false, settings.keyFolder)">📂 {{ t('Browse…') }}</button>
                </template>
                <input v-else v-model="adhoc.secret" type="password" class="short" :placeholder="t('Password')" autocomplete="new-password" @keyup.enter="quickConnect">
              </span>
              <button class="btn primary" :disabled="busy.browse || !filesHostNow" :class="{working: busy.browse}" @click="filesConnect">{{ t('Connect') }}</button>
            </div>
            <div class="tool-row" v-else-if="filesSaved">
              <strong class="mono">{{ filesSaved.kind.toUpperCase() }} {{ filesSaved.username || t('anonymous') }}@{{ filesSaved.host }}:{{ filesSaved.port }}</strong>
              <span class="dim tiny">{{ t('Signs in with the password or key kept for it.') }}</span>
            </div>

            <div class="tool-row" v-if="filesMode === 'type'">
              <input v-model="adhoc.path" class="short mono" :placeholder="t('Start folder (optional)')">
              <button class="btn sm" :disabled="!adhoc.host" @click="saveAdhoc">{{ t('Save to the list') }}</button>
            </div>
            <p class="dim tiny" v-if="filesMode === 'type' && adhoc.kind==='ftp' && !adhoc.username">{{ t('Leave the user name blank to sign in anonymously.') }}</p>

            <p class="dim" v-if="!connCaps.sftp && !connCaps.ftp && !connCaps.scp">{{ t('Neither FTP, SFTP nor SCP is available on this server.') }}</p>
          </div>

          <!-- Only once something was actually opened. Choosing a saved
               connection no longer connects on its own, so "a connection is
               chosen" and "a folder is open" are different things now. -->
          <!-- Two panes: what you have on the left, what the server has on the
               right, and the queue underneath. A file manager that shows only
               the far end leaves you guessing what you are sending; showing
               both is what every FTP client does, and it is what makes
               dragging from one side to the other mean anything. -->
          <div class="card panes" v-if="filesData">
            <div class="pane">
              <div class="pane-head">
                <strong>{{ t('Your Nextcloud files') }}</strong>
                <span class="spacer"></span>
                <button class="btn xs" :disabled="!localData || localData.parent === null" @click="browseLocal(localData ? localData.parent : '')">↑ {{ t('Up') }}</button>
                <button class="btn xs" @click="browseLocal(localPath)">⟳ {{ t('Refresh') }}</button>
                <button class="btn xs" @click="localNewFolder()">{{ t('New folder') }}</button>
              </div>
              <div class="path-bar">
                <input v-model="localPath" class="mono" :placeholder="t('Your Nextcloud files')" @keyup.enter="browseLocal(localPath)">
                <button class="btn xs" @click="browseLocal(localPath)">{{ t('Go') }}</button>
                <input v-model="localFilter" class="pane-filter" :placeholder="t('Filter')" :title="t('Shows only names that contain this; * and ? work as wildcards.')">
              </div>
              <div class="pane-body" tabindex="0" @keydown="paneKey('local', $event)"
                   @dragover.prevent="$event.dataTransfer.dropEffect = 'copy'"
                   @drop.prevent="dropOnLocal">
                <table class="grid compact files-grid">
                  <thead>
                    <tr>
                      <th><span class="th-line head" @click="sortLocal('name')" :class="localSortClass('name')">{{ t('Name') }}</span></th>
                      <th><span class="th-line head" @click="sortLocal('size')" :class="localSortClass('size')">{{ t('Size') }}</span></th>
                      <th><span class="th-line head" @click="sortLocal('modified')" :class="localSortClass('modified')">{{ t('Changed') }}</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-if="localData && localData.parent !== null" class="dir up-row" @click="browseLocal(localData.parent)">
                      <td colspan="3"><span class="nm">📁 ..</span></td>
                    </tr>
                    <tr v-for="e in sortedLocal" :key="e.name"
                        :class="{dir: e.directory, picked: !!localPicked[e.name]}"
                        draggable="true"
                        @dragstart="startFileDrag('local', e, $event)"
                        @click="pickRow('local', e, $event)"
                        @dblclick="e.directory ? browseLocal(e.path) : null"
                        @contextmenu.prevent="openLocalMenu(e, $event)">
                      <td><span class="nm">{{ e.directory ? '📁' : '📄' }} {{ e.name }}</span><span class="cmp-tag" v-if="compareTag('local', e)">{{ compareTag('local', e) }}</span><button class="btn xs ib row-more" aria-haspopup="menu" :aria-label="e.name" @click.stop="openLocalMenu(e, $event)" @dblclick.stop>⋯</button></td>
                      <td class="mono dim">{{ e.directory ? '' : fmtBytes(e.size) }}</td>
                      <td class="dim">{{ e.modified ? ago(e.modified) : '' }}</td>
                    </tr>
                  </tbody>
                </table>
                <p v-if="localData && !sortedLocal.length" class="empty-hint">{{ t('This folder is empty.') }}</p>
              </div>
              <div class="pane-foot">
                <button class="btn xs" @click="pickAll('local')">{{ t('Select all') }}</button>
                <span class="dim tiny" v-if="localCount">{{ t('{n} chosen', {n: localCount}) }}</span>
                <span class="spacer"></span>
                <button class="btn sm primary" :disabled="!localCount" @click="enqueue('local')">⤒ {{ t('Send') }}</button>
              </div>
            </div>

            <div class="pane">
              <div class="pane-head">
                <strong class="mono">{{ filesSaved ? filesSaved.host : adhoc.host }}</strong>
                <span class="dim tiny">{{ (filesSaved ? filesSaved.kind : adhoc.kind).toUpperCase() }}</span>
                <span class="spacer"></span>
                <label class="inline-check" v-if="canElevate" :title="t('Runs the listing and the file actions through sudo on the far end, as the user you choose. The password is used for each request and kept nowhere.')">
                  <input type="checkbox" v-model="asRoot" @change="rootToggled()"> {{ t('Change user') }}
                </label>
                <button class="btn xs" :disabled="!filesData || !filesData.parent" @click="browse(filesData ? filesData.parent : '')">↑ {{ t('Up') }}</button>
                <button class="btn xs" @click="browse(filesData ? filesData.path : filesPath)">⟳ {{ t('Refresh') }}</button>
                <button class="btn xs" @click="fileAction('mkdir')">{{ t('New folder') }}</button>
                <button class="btn xs" @click="newRemoteFile()">{{ t('New file') }}</button>
                <button class="btn xs" @click="openSearch()">🔍 {{ t('Search') }}</button>
                <button class="btn xs" @click="openBookmarks($event)">★ {{ t('Bookmarks') }}</button>
                <button class="btn xs" @click="disconnect">{{ t('Disconnect') }}</button>
              </div>
              <div class="path-bar">
                <input v-model="filesPath" class="mono" @keyup.enter="browse(filesPath)">
                <button class="btn xs" @click="browse(filesPath)">{{ t('Go') }}</button>
                <input v-model="remoteFilter" class="pane-filter" :placeholder="t('Filter')" :title="t('Shows only names that contain this; * and ? work as wildcards.')">
              </div>
              <!-- Acting as another user is sudo -u: root, or the account a web
                   site runs as (www-data and its kin), or any other. The password
                   asked for is the one sudo asks, that of the account signed in;
                   where sudo asks for none it is left empty. -->
              <p class="note-line" v-if="asRoot && !sudoOn">
                {{ t('Choose the user to act as, and enter the sudo password of the account you signed in with. Leave it empty where sudo asks for none. It is never stored.') }}
              </p>
              <div class="fl-row sudo-row" v-if="asRoot && !sudoOn">
                <input v-model="sudoUser" class="short mono" list="nb-sudo-users" autocomplete="off" :placeholder="t('User')" :aria-label="t('User')">
                <datalist id="nb-sudo-users"><option v-for="u in sudoUserChoices" :key="u" :value="u"></option></datalist>
                <input v-model="sudoDraft" type="password" class="grow mono" autocomplete="new-password"
                       :placeholder="t('sudo password')" @keyup.enter="useSudo()">
                <button class="btn sm" :disabled="!validSudoUser" @click="useSudo()">{{ t('Switch to this user') }}</button>
                <button class="btn sm" @click="asRoot = false; sudoDraft = ''">{{ t('Cancel') }}</button>
              </div>
              <p class="hint root-on" v-if="asRoot && sudoOn">
                🔓 {{ t('Acting as {user}. The password is held only while this page stays open.', {user: sudoUser}) }}
                <span class="dim tiny" v-if="rootLeft">{{ t('Given up in {n} min with nothing touched.', {n: rootLeft}) }}</span>
                <button class="btn sm danger" @click="forgetSudo()">{{ t('Stop acting as {user}', {user: sudoUser}) }}</button>
              </p>
              <div class="pane-body" tabindex="0" @keydown="paneKey('remote', $event)"
                   @dragover.prevent="$event.dataTransfer.dropEffect = 'copy'"
                   @drop.prevent="dropOnRemote">
                <table class="grid compact files-grid">
                  <thead>
                    <tr>
                      <th><span class="th-line head" @click="sortFiles('name')" :class="fileSortClass('name')">{{ t('Name') }}</span></th>
                      <th><span class="th-line head" @click="sortFiles('size')" :class="fileSortClass('size')">{{ t('Size') }}</span></th>
                      <th><span class="th-line head" @click="sortFiles('modified')" :class="fileSortClass('modified')">{{ t('Changed') }}</span></th>
                      <th>{{ t('Rights') }}</th>
                      <th class="c-owner">{{ t('Owner') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-if="filesData.parent" class="dir up-row" @click="browse(filesData.parent)">
                      <td colspan="5"><span class="nm">📁 ..</span></td>
                    </tr>
                    <tr v-for="e in sortedFiles" :key="e.name"
                        :class="{dir: e.directory, picked: !!remotePicked[e.name]}"
                        draggable="true"
                        @dragstart="startFileDrag('remote', e, $event)"
                        @click="pickRow('remote', e, $event)"
                        @dblclick="openEntry(e)"
                        @contextmenu.prevent="openFileMenu(e, $event)">
                      <td><span class="nm" :title="e.link && e.target ? e.name + ' → ' + e.target : null">{{ e.directory ? '📁' : '📄' }}{{ e.link ? '🔗' : '' }} {{ e.name }}</span><span class="cmp-tag" v-if="compareTag('remote', e)">{{ compareTag('remote', e) }}</span><button class="btn xs ib row-more" aria-haspopup="menu" :aria-label="e.name" @click.stop="openFileMenu(e, $event)" @dblclick.stop>⋯</button></td>
                      <td class="mono dim">{{ e.directory ? '' : fmtBytes(e.size) }}</td>
                      <td class="dim">{{ e.modified ? ago(e.modified) : '' }}</td>
                      <td class="mono dim tiny">{{ e.permissions }}</td>
                      <td class="dim tiny c-owner">{{ e.owner || '' }}</td>
                    </tr>
                  </tbody>
                </table>
                <p v-if="filesData && !sortedFiles.length" class="empty-hint">{{ t('This folder is empty.') }}</p>
              </div>
              <div class="pane-foot">
                <button class="btn xs" @click="pickAll('remote')">{{ t('Select all') }}</button>
                <span class="dim tiny" v-if="remoteCount">{{ t('{n} chosen', {n: remoteCount}) }}</span>
                <span class="spacer"></span>
                <button class="btn sm primary" :disabled="!remoteCount" @click="enqueue('remote')">⤓ {{ t('Receive') }}</button>
              </div>
            </div>
          </div>

          <div class="card" v-if="filesData">
            <div class="tool-row">
              <input v-model="filesTarget" class="short mono" :placeholder="t('Nextcloud folder for downloads')">
              <button class="btn sm" @click="pickFile('Choose a folder for downloads', (p) => { filesTarget = p; browseLocal(p); }, true)">📂 {{ t('Browse…') }}</button>
              <label class="inline-check"><input type="checkbox" v-model="showHidden"> {{ t('Show hidden files') }}</label>
              <label class="inline-check" :title="t('Marks what is only on one side, newer, or a different size.')"><input type="checkbox" v-model="compare"> {{ t('Compare the two sides') }}</label>
              <label class="inline-check" :title="t('Opening a folder on one side opens the folder of the same name on the other.')"><input type="checkbox" v-model="syncBrowse" @change="syncToggled"> {{ t('Synchronized browsing') }}</label>
              <label class="inline-check" :title="t('Give each copy the date and time of its original, instead of the time it was copied.')"><input type="checkbox" v-model="settings.filesKeepTime" @change="saveFilesOptions"> {{ t('Keep file times') }}</label>
            </div>
            <!-- A line of its own: beside four check boxes it was squeezed into a
                 column a few words wide (English, 245 px at 1600). -->
            <div class="tool-row">
              <span class="dim tiny">{{ t('Double-click a folder to open it. Right-click a row for what can be done with it. Drag between the panes to transfer.') }}</span>
            </div>
            <div class="tool-row">
              <span class="dim">{{ t('Speed limit') }}</span>
              <label class="inline-check">⤓ <input type="number" min="0" class="tiny" v-model.number="settings.filesLimitDown" @change="saveFilesOptions"> KB/s</label>
              <label class="inline-check">⤒ <input type="number" min="0" class="tiny" v-model.number="settings.filesLimitUp" @change="saveFilesOptions"> KB/s</label>
              <span class="dim tiny">{{ t('0 means no limit.') }}</span>
            </div>
          </div>

          <!-- What is being moved, and what has been. A transfer that says
               nothing for a minute is indistinguishable from one that has
               hung, so this says how far along it is, how fast, and how much
               longer — and can be stopped. -->
          <div class="card queue-card" v-if="queue.length || queueDone.length">
            <div class="tool-row">
              <strong>{{ t('Transfers') }}</strong>
              <span class="dim tiny" v-if="queueSummary && queueSummary.waiting">{{ t('{n} waiting', {n: queueSummary.waiting}) }}</span>
              <span class="spacer"></span>
              <button class="btn sm danger" v-if="queue.length" @click="stopQueue">{{ t('Stop') }}</button>
              <button class="btn sm" v-if="queueDone.some((j) => j.state === 'failed' || j.state === 'stopped')" @click="retryJobs(queueDone.filter((j) => j.state === 'failed' || j.state === 'stopped'))">↻ {{ t('Retry the failed ones') }}</button>
              <button class="btn sm" v-if="queueDone.length" @click="clearQueueDone">{{ t('Clear finished') }}</button>
            </div>
            <div class="job" v-for="j in queue" :key="j.id">
              <span class="ic">{{ j.direction === 'up' ? '⤒' : '⤓' }}</span>
              <span class="nm mono">{{ j.name }}</span>
              <span class="bar"><span class="fill" :style="{ width: jobPercent(j) + '%' }"></span></span>
              <span class="pc mono">{{ jobPercent(j) }}%</span>
              <span class="dim tiny">{{ j.state === 'running' ? jobRate(j) : t('Waiting') }}</span>
            </div>
            <div class="job done" v-for="j in queueDone" :key="'d' + j.id">
              <span class="ic">{{ j.state === 'failed' ? '⚠' : (j.state === 'stopped' ? '⊘' : (j.direction === 'up' ? '⤒' : '⤓')) }}</span>
              <span class="nm mono">{{ j.name }}</span>
              <span class="dim tiny" v-if="j.state === 'failed'">{{ j.error }}</span>
              <span class="dim tiny" v-else-if="j.state === 'stopped'">{{ t('Stopped') }}</span>
              <span class="dim tiny" v-else-if="j.skipped">{{ t('Skipped') }}</span>
              <span class="dim tiny" v-else>{{ fmtBytes(j.done) }}{{ j.resumedAt ? ' · ' + t('resumed from {size}', {size: fmtBytes(j.resumedAt)}) : '' }}{{ j.note ? ' · ' + j.note : '' }}</span>
              <button class="btn xs" v-if="j.state === 'failed' || j.state === 'stopped'" @click="retryJobs([j])">↻ {{ t('Retry') }}</button>
            </div>
          </div>
        </section>

        <!-- ============ SSH / Telnet / NTP ============ -->
        <section v-if="tab==='ssh'">
          <!-- The page does two different jobs and used to run them together:
               looking at a server, which needs nothing, and working on it,
               which needs an account. Each is now under its own heading, and
               the host typed above is carried down so the two are visibly the
               same machine. -->
          <!-- ============ one server, and what you want to do with it ============
               This was three cards: a probe that needs no account, a box for
               details typed on the spot, and a list of saved connections. Each
               asked for the machine again. Now the machine is named once — from
               the saved list, from the devices NetBase has found, or typed — and
               everything that can be done to it sits underneath. What needs an
               account is still gated on the account: a reader who may probe but
               not sign in sees the top half and nothing more. -->
          <div class="card tool-card">

            <!-- Which way the server is named is a choice, and it is shown as
                 one. It used to be the first entry of the list of saved
                 connections: choosing a saved one made the typing fields
                 vanish, with nothing on screen to say they could come back, so
                 they read as deleted — and Telnet, which is only ever typed in,
                 looked unreachable. -->
            <div class="tool-row">
              <div class="seg">
                <button class="seg-btn" :class="{active: sshMode === 'type'}" @click="setSshMode('type')">{{ t('Enter it by hand') }}</button>
                <button class="seg-btn" :class="{active: sshMode === 'saved'}" @click="setSshMode('saved')">{{ t('Pick from the list') }}</button>
              </div>
              <span class="spacer"></span>
              <button class="btn sm" v-if="allowed('sshexec')" @click="openConn(null,'ssh')">{{ t('+ Add connection') }}</button>
              <button class="btn sm" v-if="allowed('sshexec') && sshSaved" @click="openConn(sshSaved)">{{ t('Edit') }}</button>
            </div>

            <!-- One list, everything in it: the connections saved in RegiBase,
                 the devices NetBase has found, and whatever was asked about
                 last. Splitting it in two — saved here, devices there — was a
                 step backwards; a reader looking for a machine should not have
                 to know which half NetBase filed it under. -->
            <!-- A list you can choose from but cannot connect with is worse
                 than no list: the names are not secret, but the passwords and
                 keys are, so the saved entries were selectable and then failed
                 at the moment of use. The key is asked for here instead. -->
            <template v-if="sshMode === 'saved' && connLocked">
              <p class="note-line">{{ t('Please enter the RegiBase master key.') }}</p>
              <div class="fl-row">
                <input v-model="connMaster" type="password" class="grow mono" autocomplete="new-password" :placeholder="t('RegiBase master key')" @keyup.enter="unlockConns()">
                <button class="btn sm" :disabled="!connMaster || busy.connsetup" @click="unlockConns()">{{ t('Unlock') }}</button>
              </div>
              <p class="dim tiny">{{ t('This key lasts until you close the browser — this session only.') }}</p>
            </template>
            <div class="tool-row" v-else-if="sshMode === 'saved'">
              <select v-model="sshPick" class="grow" @change="sshPicked">
                <option value="">{{ t('Not chosen yet') }}</option>
                <optgroup v-if="sshConnections.length" :label="t('Saved connections')">
                  <option v-for="c in sshConnections" :key="'c' + c.id" :value="'c' + c.id">{{ c.name }} — {{ c.username }}@{{ c.host }}</option>
                </optgroup>
                <optgroup v-for="g in hostChoices" :key="g.label" :label="t(g.label)">
                  <option v-for="o in g.items" :key="o.value" :value="o.value">{{ o.text }}</option>
                </optgroup>
              </select>
              <button class="btn primary" v-if="allowed('sshexec')" :disabled="busy.term || !sshHostNow || !sshReadyToOpen" :class="{working: busy.term}" @click="openConsoleHere">🖳 {{ t('Open a console') }}</button>
            </div>
            <p class="dim tiny" v-if="sshMode === 'saved' && !connLocked && !sshConnections.length && !hostChoices.length">{{ t('No saved connections yet — enter the address by hand instead.') }}</p>

            <!-- The address and the sign-in on one line, with the button that
                 uses them at its end. The groups wrap as wholes on a narrow
                 screen; the address box no longer stretches across the card
                 and pushes the password onto a line of its own. -->
            <div class="tool-row sign-line" v-if="sshMode === 'type'">
              <span class="grp grp-addr">
                <select v-model="sshAdhoc.kind" class="tiny" @change="sshKindChanged()">
                  <option value="ssh">SSH</option>
                  <option value="telnet">Telnet</option>
                </select>
                <input v-model="sshAdhoc.host" class="host" :placeholder="t('Host name or IP address')" @keyup.enter="runSsh">
                <input v-model.number="sshAdhoc.port" type="number" class="tiny" min="1" max="65535">
              </span>
              <span class="grp grp-cred" v-if="allowed('sshexec') && sshAdhoc.kind !== 'telnet'">
                <input v-model="sshAdhoc.username" class="short" :placeholder="t('User name')" autocomplete="off">
                <select v-model="sshAdhoc.authType" class="tiny">
                  <option value="password">{{ t('Password') }}</option>
                  <option value="key">{{ t('Private key') }}</option>
                </select>
                <template v-if="sshAdhoc.authType === 'key'">
                  <input v-model="sshAdhoc.privateKeyPath" class="short mono" :placeholder="t('Key file in your Nextcloud files')">
                  <button class="btn sm" @click="pickFile(t('Choose a key file'), (path) => { sshAdhoc.privateKeyPath = path; }, false, settings.keyFolder)">📂 {{ t('Browse…') }}</button>
                  <input v-model="sshAdhoc.passphrase" type="password" class="short" :placeholder="t('Key passphrase (if any)')" autocomplete="new-password">
                </template>
                <input v-else v-model="sshAdhoc.secret" type="password" class="short" :placeholder="t('Password')" autocomplete="new-password">
              </span>
              <button class="btn primary" v-if="allowed('sshexec')" :disabled="busy.term || !sshHostNow || !sshReadyToOpen" :class="{working: busy.term}" @click="openConsoleHere">🖳 {{ t('Open a console') }}</button>
            </div>
            <div class="tool-row" v-else-if="sshSaved">
              <strong class="mono">{{ sshSaved.kind.toUpperCase() }} {{ sshSaved.username }}@{{ sshSaved.host }}:{{ sshSaved.port || 22 }}</strong>
              <span class="dim tiny">{{ t('Signs in with the password or key kept for it.') }}</span>
            </div>

            <p class="dim tiny" v-if="sshMode === 'type' && sshAdhoc.kind === 'telnet'">{{ t('Telnet asks who you are inside the window, and carries everything in the clear.') }}</p>

            <!-- Looking costs nothing and needs no account; signing in does. -->
            <div class="tool-row">
              <button class="btn" :class="{primary: !allowed('sshexec'), working: busy.ssh}" :disabled="busy.ssh || !sshHostNow" @click="runSsh">{{ t('Inspect SSH') }}</button>
              <button class="btn" :disabled="busy.telnet || !sshHostNow" :class="{working: busy.telnet}" @click="runTelnet">{{ t('Try Telnet') }}</button>
              <button class="btn sm" v-if="sshMode === 'type' && allowed('sshexec')" :disabled="!sshAdhoc.host" @click="saveSshAdhoc">{{ t('Save to the list') }}</button>
            </div>
            <label class="opt"><input type="checkbox" v-model="sshAuthMethods"> {{ t('Also ask which sign-in methods are accepted (leaves one failed attempt in the server log)') }}</label>

            <template v-if="allowed('sshexec') && sshCanRun">
              <div class="tool-row">
                <select v-model="sshPreset" class="grow">
                  <option value="">{{ t('Or type a command below…') }}</option>
                  <option v-for="(preset,id) in sshPresets" :key="id" :value="id">{{ t(preset.label) }}</option>
                </select>
                <button class="btn" :disabled="busy.sshrun || !sshPreset" :class="{working: busy.sshrun}" @click="runSshPreset">{{ t('Run') }}</button>
              </div>
              <div class="tool-row">
                <input v-model="sshCommand" class="mono" :placeholder="t('uptime')" @keyup.enter="runSshCommand">
                <button class="btn" :disabled="busy.sshrun || !sshCommand" :class="{working: busy.sshrun}" @click="runSshCommand">{{ t('Run command') }}</button>
              </div>
            </template>
          </div>

          <div class="card" v-if="sshResult">
            <p v-if="sshResult.error" class="empty-hint">⚠ {{ sshResult.error }}</p>
            <div v-for="(f,i) in sshResult.findings" :key="i" class="finding" :class="f.level">
              <span class="pill" :class="f.level">{{ t(levelLabel(f.level)) }}</span><div><strong>{{ f.area }}</strong> · {{ f.text }}</div>
            </div>
            <div class="kv">
              <div><span>{{ t('Identification') }}</span><code class="wrap">{{ sshResult.banner }}</code></div>
              <div v-if="sshResult.authMethods"><span>{{ t('Sign-in methods') }}</span><code>{{ sshResult.authMethods.join(', ') }}</code></div>
            </div>
            <table class="grid compact" v-if="(sshResult.hostKeys||[]).length">
              <thead><tr><th>{{ t('Host key') }}</th><th>{{ t('Size') }}</th><th>{{ t('Fingerprint') }}</th></tr></thead>
              <tbody><tr v-for="(k,i) in sshResult.hostKeys" :key="i"><td class="mono">{{ k.type }}</td><td class="mono">{{ k.bits ? k.bits + ' bit' : '' }}</td><td class="mono wrap tiny">{{ k.sha256 }}</td></tr></tbody>
            </table>
            <details><summary>{{ t('Algorithms offered') }}</summary>
              <div class="kv">
                <div v-for="(list,name) in sshResult.algorithms" :key="name" v-show="list.length && algoLabel(name)"><span>{{ t(algoLabel(name) || name) }}</span><code class="wrap tiny">{{ list.join(', ') }}</code></div>
              </div>
            </details>
          </div>

          <div class="card" v-if="telnetResult">
            <h3>Telnet</h3>
            <div v-for="(f,i) in telnetResult.findings" :key="i" class="finding" :class="f.level">
              <span class="pill" :class="f.level">{{ t(levelLabel(f.level)) }}</span><div><strong>{{ f.area }}</strong> · {{ f.text }}</div>
            </div>
            <p v-if="telnetResult.error" class="empty-hint">⚠ {{ telnetResult.error }}</p>
            <pre class="raw" v-if="telnetResult.banner">{{ telnetResult.banner }}</pre>
          </div>

          <div class="card" v-if="sshRunResult">
            <div class="kv">
              <div><span>{{ t('Command') }}</span><code class="wrap">{{ sshRunResult.command }}</code></div>
              <div><span>{{ t('Exit status') }}</span><code :class="sshRunResult.exitStatus ? 'bad' : 'good'">{{ sshRunResult.exitStatus === null ? '—' : sshRunResult.exitStatus }}</code></div>
              <div><span>{{ t('Time taken') }}</span><code>{{ sshRunResult.seconds }} s</code></div>
            </div>
            <pre class="raw">{{ sshRunResult.output || t('(no output)') }}</pre>
          </div>


        </section>

      </div>
    </main>

    <!-- ============ the AI assistant ============
         Through AI-Hub, modelled on EditBase's (2026-10-04). Shut until asked
         for: a narrow handle down the right edge, the triangle pointing the way
         it opens. Open, a column as wide as the person keeps it. It runs nothing
         and reads only what the administrator allows: the result on the screen,
         sent from here as the person sees it, and the device list, which the
         server adds itself. -->
    <aside class="ai-col" :class="{ 'is-drop': ai.drop }" v-if="ai.show && ai.open" :style="{ flex: '0 0 ' + aiWidth(), width: aiWidth() }"
      @dragover="aiDragOver" @dragleave="aiDragLeave" @drop="aiDrop">
      <!-- The edge between the work and the assistant (the owner, 2026-10-06): dragged, the
           column takes the width there and then and the work gives up the same; let go, the
           width is kept as Settings keeps it. A double click puts back the 500px it starts at;
           with the keyboard, ← and → move it 10px. -->
      <div class="ai-grip" role="separator" aria-orientation="vertical" tabindex="0"
        :aria-valuenow="parseFloat(aiWidth())" :aria-valuemin="ai.widthU === '%' ? 15 : 240" :aria-valuemax="ai.widthU === '%' ? 60 : 1200" :aria-valuetext="aiWidth()"
        :title="t('Drag to change the width; double-click to reset')" :aria-label="t('Drag to change the width; double-click to reset')"
        @pointerdown="aiGripDown" @pointermove="aiGripMove" @pointerup="aiGripUp" @pointercancel="aiGripUp" @lostpointercapture="aiGripUp"
        @dblclick="aiGripReset" @keydown="aiGripKey"></div>
      <div class="ai-head">
        <span class="ai-title">{{ t('AI assistant') }}</span>
        <span class="ai-sub" v-if="ai.adminTools">{{ t('administrator tools') }}</span>
        <span class="grow"></span>
        <span class="ai-model" v-if="ai.model" :title="ai.model">{{ ai.model }}</span>
        <!-- The conversation saved to Files as Markdown, as it stands or summed up by the AI
             (the owner, 2026-10-06): AI-Hub/NetBase/ in the person's Files. -->
        <button type="button" class="ai-ic" @click="aiSave(false)" :disabled="!ai.msgs.length || ai.busy || !!ai.saving" :title="t('Save the conversation')" :aria-label="t('Save the conversation')"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2.5h8l2 2v8.5a.5.5 0 0 1-.5.5h-9a.5.5 0 0 1-.5-.5v-10a.5.5 0 0 1 .5-.5z"/><path d="M5.5 2.5v3h5v-3M5 13.5v-4h6v4"/></svg></button>
        <button type="button" class="ai-ic" @click="aiSave(true)" :disabled="!ai.msgs.length || ai.busy || !!ai.saving || !ai.ready" :title="t('Sum up the conversation and save it')" :aria-label="t('Sum up the conversation and save it')"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3.5h10M3 6.5h10M3 9.5h6M3 12.5h4"/><path d="M11.5 10v4M9.5 12l2 2 2-2"/></svg></button>
        <button type="button" class="btn xs ai-new" :disabled="ai.busy" :title="t('New conversation')" :aria-label="t('New conversation')" @click="aiClear">＋<span class="lb"> {{ t('New conversation') }}</span></button>
        <button type="button" class="hnd" :title="t('Hide') + ' — ' + t('AI assistant')" :aria-label="t('Hide') + ' — ' + t('AI assistant')" @click="aiToggle">{{ aiTriangle() }}</button>
      </div>
      <div class="ai-msgs" ref="aiMsgs">
        <p class="ai-hint" v-if="!ai.msgs.length">{{ t('Ask what the result on the screen means, or how to do something in NetBase.') }}</p>
        <p class="ai-hint ai-by-key" v-if="!ai.msgs.length && ai.imagesOk">{{ t('You can also paste (Ctrl+V) or drop images here.') }}</p>
        <!-- A command the administrator's tools will not run until the administrator
             approves it arrives as a marker in the answer; the marker is taken out of the
             text and shown as a button, and pressing it sends the approval as the
             person's own message (review 2026-10-04, medium 8). -->
        <!-- Each message can be copied as it stands (the owner, 2026-10-06): the button shows while
             the pointer is on the message; images sent with a question are shown small above its words. -->
        <div class="ai-msg" :class="m.role" v-for="(m, i) in ai.msgs" :key="i"><div class="ai-bubble"><div class="ai-imgs" v-if="m.images && m.images.length"><img v-for="(im, k) in m.images" :key="k" :src="im.url" :alt="im.name" :title="im.name"></div>{{ m.text }}<div class="ai-confirm" v-if="m.confirm && m.confirm.length"><button type="button" class="btn xs primary" v-for="h in m.confirm" :key="h" :disabled="ai.busy" @click="aiApprove(m, h)">▶ {{ t('Run this command') }}</button></div><div class="ai-acts" v-if="m.actions && m.actions.length"><div class="ai-acts-h">{{ t('What was actually done') }}</div><div class="ai-act" v-for="(a, k) in m.actions" :key="k" :class="a.ok ? 'ok' : 'ng'"><span class="mk">{{ a.ok ? '✓' : '✗' }}</span> <span>{{ a.ok ? (a.report || aiToolLabel(a)) : aiToolLabel(a) }}</span><span v-if="!a.ok" class="ng-t"> （{{ t('Failed') }}）</span></div></div></div><button type="button" class="ai-copy" v-if="m.text" :class="{ done: m.copied }" :title="t('Copy')" :aria-label="t('Copy')" @click="aiCopy(m)">{{ m.copied ? '✓' : '📋' }}<span class="ai-copied" v-if="m.copied" role="status">{{ t('Copied') }}</span></button></div>
        <div class="ai-msg assistant" v-if="ai.busy"><div class="ai-bubble busy">{{ t('Thinking…') }}</div></div>
        <p class="ai-err" v-if="ai.error">{{ ai.error }}</p>
        <p class="ai-note" v-if="ai.note" role="status">{{ ai.note }}</p>
        <p class="ai-note" v-if="ai.saving" role="status">{{ ai.saving === 'summary' ? t('Summing up the conversation…') : t('Saving the conversation…') }}</p>
        <p class="ai-saved" v-if="ai.saved" role="status">{{ t('Saved to {path}.', { path: ai.saved.path }) }}
          <a :href="ai.saved.url" target="_blank" rel="noopener">{{ t('Open in Files') }}</a></p>
      </div>
      <div class="ai-foot">
        <!-- Images pasted (Ctrl+V) or dropped go with the next question: shown small here, × takes one off. -->
        <div class="ai-att" v-if="ai.images.length || ai.attNote">
          <span class="ai-thumb" v-for="(im, k) in ai.images" :key="im.id"><img :src="im.url" :alt="im.name" :title="im.name"><button type="button" :title="t('Remove image')" :aria-label="t('Remove image')" @click="aiUnattach(k)">×</button></span>
          <p class="ai-attnote" v-if="ai.attNote" role="alert">{{ ai.attNote }}</p>
        </div>
        <!-- A finger has neither Ctrl+V nor anything to drop: this button asks the phone for its photos. -->
        <button type="button" class="ai-photo" :class="{ wait: ai.adding }" v-if="ai.imagesOk" @click="$refs.aiFile.click()" :disabled="!ai.ready || ai.adding" :title="t('Add images')" :aria-label="t('Add images')"><svg viewBox="0 0 16 16" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><rect x="1.8" y="2.8" width="12.4" height="10.4" rx="1.6"/><circle cx="5.4" cy="6.2" r="1.15"/><path d="M2.2 11.8l3.4-3.1 2.4 2.1 2.9-3 3 3"/></svg></button>
        <input type="file" ref="aiFile" v-if="ai.imagesOk" multiple accept="image/jpeg,image/png,image/gif,image/webp" style="display:none" @change="aiPicked">
        <textarea v-model="ai.input" rows="2" :placeholder="ai.ready ? t('Message to the assistant…') : aiNotReady()" :disabled="!ai.ready"
          @keydown="aiKey($event)" @paste="aiPaste" @compositionstart="ai.composing = true" @compositionend="ai.composing = false"></textarea>
        <button class="btn primary" @click="aiSend" :disabled="ai.busy || ai.adding || !ai.ready || (!ai.input.trim() && !ai.images.length)">{{ t('Send') }}</button>
      </div>
    </aside>
    <div class="ai-bar" v-if="ai.show && !ai.open">
      <button type="button" class="hnd" :title="t('Show') + ' — ' + t('AI assistant')" :aria-label="t('Show') + ' — ' + t('AI assistant')" @click="aiToggle">{{ aiTriangle() }}</button>
      <span class="ai-lb">{{ t('AI assistant') }}</span>
    </div>

    <!-- ============ system information ============ -->
    <!-- Opening a shell: shown only when a code has to be entered, or when
         something is in the way. On a closed network the shell opens with no
         dialog at all. -->
    <div v-if="shellModal" class="drawer-backdrop centred" @click.self="closeShellModal">
      <div class="drawer narrow-drawer shell-modal" @mousedown.stop>
        <div class="drawer-head">
          <div><strong>{{ t('Open a shell') }}</strong><div class="dim">{{ t('A terminal on this server, running with the same privileges as Nextcloud (the {user} account) — no more. For administrators only.', { user: 'www-data' }) }}</div></div>
          <span class="spacer"></span>
          <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click="closeShellModal"><svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
        </div>
        <div class="drawer-body">
          <div v-if="shellStage==='no-email'" class="shell-gate warn">
            <p class="empty-hint">⚠ {{ t('No administrator email address is set.') }}</p>
            <p class="dim tiny">{{ t('This server can reach the internet, so a verification code is required — but your account has no email address for it to be sent to. Set one in your personal settings, then try again.') }}</p>
          </div>
          <div v-else-if="shellStage==='mail-failed'" class="shell-gate warn">
            <p class="empty-hint">⚠ {{ t('The verification code could not be sent. Check this server’s email settings and try again.') }}</p>
          </div>
          <div v-else-if="shellStage==='verify'" class="shell-gate">
            <p>{{ t('A six-digit code was sent to {email}. Enter it to open the shell.', { email: shellEmail }) }}</p>
            <div class="shell-code-row">
              <input v-model="shellCode" inputmode="numeric" maxlength="6" autocomplete="one-time-code" class="shell-code mono" placeholder="––––––" ref="shellCode" @input="shellCode = onlyDigits(shellCode)" @keyup.enter="verifyShell">
              <button class="btn primary" :disabled="shellBusy || shellCode.length !== 6" :class="{working: shellBusy}" @click="verifyShell">{{ t('Open the shell') }}</button>
            </div>
            <p v-if="shellError" class="empty-hint">⚠ {{ shellError }}</p>
            <p class="dim tiny">{{ t('The code is valid for ten minutes.') }} · <a href="#" @click.prevent="beginShell">{{ t('Send a new code') }}</a></p>
          </div>
        </div>
        <div class="drawer-foot">
          <span class="spacer"></span>
          <button class="btn" @click="closeShellModal">{{ shellStage==='verify' ? t('Cancel') : t('Close') }}</button>
        </div>
      </div>
    </div>

    <div v-if="sysInfo" class="drawer-backdrop centred" @click.self="sysInfo=false">
      <div class="modal">
        <div class="drawer-head">
          <span class="ic big">🖥</span>
          <div><strong>{{ t('System information') }}</strong><div class="dim">{{ t('What this server can do, and what it could do') }}</div></div>
          <span class="spacer"></span>
          <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click="sysInfo=false"><svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
        </div>
        <div class="drawer-body">
          <h3>{{ t('Basics') }}</h3>
          <div class="kv">
            <div><span>NetBase</span><code>v{{ version }}</code></div>
            <div v-if="requirements && requirements.distro"><span>{{ t('System') }}</span><code>{{ requirements.distro }}</code></div>
            <div v-if="requirements && requirements.phpVersion"><span>PHP</span><code>{{ requirements.phpVersion }}<span v-if="requirements.phpUser" class="dim"> ({{ requirements.phpUser }})</span></code></div>
            <div><span>{{ t('Vendor database') }}</span><code>{{ t('{n} IEEE prefixes', {n: status.ouiEntries}) }}</code></div>
            <div v-if="status.neighbourLimits"><span>{{ t('ARP table') }}</span><code>{{ status.neighbourCount }} / {{ status.neighbourLimits.gc3 }}</code></div>
            <div v-if="status.defaultRoute && status.defaultRoute.gateway"><span>{{ t('Default gateway') }}</span><code>{{ status.defaultRoute.gateway }} ({{ status.defaultRoute.interface }})</code></div>
            <div v-for="tgt in (status.targets || [])" :key="tgt.cidr"><span>{{ t('Local network') }}</span><code>{{ tgt.cidr }} <span class="dim">{{ tgt.interface }}</span></code></div>
          </div>

          <template v-if="allowed('server')">
            <h3>{{ t('This server') }}</h3>
            <div class="card" v-if="serverResult">
              <div class="kv">
                <div><span>{{ t('Host name') }}</span><code>{{ serverResult.hostname }}</code></div>
                <div><span>{{ t('Default gateway') }}</span><code>{{ serverResult.defaultRoute.gateway }} ({{ serverResult.defaultRoute.interface }})</code></div>
                <div><span>{{ t('Resolvers') }}</span><code>{{ serverResult.resolvers.join(', ') }}</code></div>
                <div><span>{{ t('ARP entries') }}</span><code>{{ serverResult.neighbours }}</code></div>
              </div>
              <table class="grid compact">
                <thead><tr><th>{{ t('Interface') }}</th><th>{{ t('State') }}</th><th>{{ t('MAC address') }}</th><th>{{ t('Addresses') }}</th><th>MTU</th></tr></thead>
                <tbody>
                  <tr v-for="i in serverResult.interfaces" :key="i.name">
                    <td class="mono">{{ i.name }}</td>
                    <td><span class="pill" :class="i.up ? 'ok' : 'no'">{{ i.up ? 'UP' : 'DOWN' }}</span></td>
                    <td class="mono dim">{{ i.mac }}</td>
                    <td class="mono">{{ i.addresses.map(a => a.ip + (a.family==='inet' ? '/'+a.cidr : '')).join(' ') }}</td>
                    <td class="dim mono">{{ i.mtu }}</td>
                  </tr>
                </tbody>
              </table>
              <details v-if="serverResult.listeners.length"><summary>{{ t('Listening sockets') }}</summary><pre class="raw">{{ serverResult.listeners.join('\n') }}</pre></details>
            </div>
          </template>

          <h3>{{ t('Tools you can use now') }}</h3>
          <p v-if="!activeComponents.length" class="dim">{{ t('None of the optional components are installed yet.') }}</p>
          <div v-for="c in activeComponents" :key="c.id" class="sys-row on">
            <span class="pill ok">{{ t('installed') }}</span>
            <div><strong>{{ t(c.name) }}</strong><div class="dim">{{ t(c.enables) }}</div></div>
          </div>

          <h3>{{ t('Install these to unlock more') }}</h3>
          <p v-if="!dormantComponents.length" class="dim">{{ t('Everything NetBase can use is already installed.') }}</p>
          <div v-for="c in dormantComponents" :key="c.id" class="sys-row off">
            <span class="pill no">{{ t('missing') }}</span>
            <div>
              <strong>{{ t(c.name) }}</strong>
              <div>{{ t(c.enables) }}</div>
              <div class="dim">{{ t(c.without) }}</div>
              <pre class="raw" v-if="status.isAdmin && installFor(c.id)">{{ installFor(c.id) }}</pre>
              <div class="dim" v-else>{{ t('Ask an administrator to install it.') }}</div>
            </div>
          </div>

          <!-- Docker/AIO: the per-distro install commands above do not apply in a
               container, so show the recipe that does — verified on the official
               Nextcloud image. Only when running in a container and something is
               actually missing. -->
          <template v-if="requirements && requirements.container && requirements.docker && !requirements.docker.nothingMissing">
            <h3>{{ t('Running in Docker or Nextcloud-AIO') }}</h3>
            <p class="dim">{{ t('An app cannot bundle PHP extensions, but the official Nextcloud image runs any script placed in this folder on every start — so it adds what is missing once and survives image updates, with no rebuild.') }}</p>
            <div class="dim mono">{{ requirements.docker.hooksDir }}</div>
            <template v-if="status.isAdmin">
              <pre class="raw">{{ requirements.docker.script }}</pre>
              <button class="btn sm" @click="copyField(t('Docker recipe'), requirements.docker.script)">{{ t('Copy') }}</button>
            </template>
            <div class="dim" v-else>{{ t('Ask an administrator to set this up.') }}</div>
          </template>
        </div>
        <div class="drawer-foot">
          <a class="btn sm" v-if="status.isAdmin" :href="adminUrl">{{ t('Open administration settings') }}</a>
          <span class="spacer"></span>
          <button class="btn primary" @click="sysInfo=false">{{ t('Close') }}</button>
        </div>
      </div>
    </div>

    <!-- ============ edit the named (registered) devices ============ -->
    <div v-if="editReg" class="drawer-backdrop centred" @click.self="editReg=false">
      <div class="modal wide">
        <div class="drawer-head">
          <span class="ic big">🛠</span>
          <div><strong>{{ t('Edit named devices') }}</strong><div class="dim">{{ t('The devices you have given a name. Change the name, type, where it is or the note, or remove one.') }}</div></div>
          <span class="spacer"></span>
          <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click="editReg=false"><svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
        </div>
        <div class="drawer-body reg-body">
          <p v-if="!editRegRows.length" class="dim">{{ t('No named devices yet. Open a device from the list and give it a name to add it here.') }}</p>
          <table v-else class="reg-table">
            <thead><tr><th>{{ t('Name') }}</th><th>{{ t('Type') }}</th><th v-for="f in whereFields" :key="f.key">{{ t(f.label) }}</th><th>{{ t('Notes') }}</th><th class="reg-id">{{ t('IPv4') }} / {{ t('MAC address') }}</th><th></th></tr></thead>
            <tbody>
              <tr v-for="r in editRegRows" :key="r.id" :class="{'reg-del': r.remove}" :title="r.error">
                <td :data-l="t('Name')"><input v-model="r.label" :placeholder="r.hostname || r.ip" :disabled="r.remove"></td>
                <td :data-l="t('Type')"><div class="type-pick">
                  <select v-if="r.type !== customType" v-model="r.type" :disabled="r.remove" :aria-label="t('Type')" @change="focusOwnType($event)"><optgroup v-for="cg in typeOptions" :key="cg.label" :label="cg.label"><option v-for="o in cg.items" :key="o.v" :value="o.v">{{ o.label }}</option></optgroup><option :value="customType">{{ t('Other (enter your own)') }}</option></select>
                  <span v-else class="type-own">
                    <input v-model="r.typeText" :disabled="r.remove" maxlength="32" :placeholder="t('Enter a type')" :aria-label="t('Enter a type')" @keydown.esc.stop="r.type = typeBack(r.oldType)">
                    <button type="button" class="btn xs ib type-back" :disabled="r.remove" :title="t('Choose from the list')" :aria-label="t('Choose from the list')" @click="r.type = typeBack(r.oldType)"><svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></button>
                  </span>
                </div></td>
                <td v-for="f in whereFields" :key="f.key" :data-l="t(f.label)"><div class="type-pick">
                  <select v-if="!r.own[f.key]" :value="r[f.key]" :class="{unset: !r[f.key]}" :disabled="r.remove" :aria-label="t(f.label)" @change="pickWhereRow(r, f.key, $event)">
                    <option value="">{{ t('Not set') }}</option>
                    <optgroup v-for="g in whereChoices(f, r[f.key])" :key="g.label" :label="g.label"><option v-for="o in g.items" :key="o.v" :value="o.v">{{ o.label }}</option></optgroup>
                    <option :value="customType">{{ t('Other (enter your own)') }}</option>
                  </select>
                  <span v-else class="type-own">
                    <input v-model="r[f.key]" :disabled="r.remove" maxlength="255" :placeholder="t(f.hint)" :aria-label="t(f.label)" @keydown.esc.stop="r.own[f.key] = false">
                    <button type="button" class="btn xs ib type-back" :disabled="r.remove" :title="t('Choose from the list')" :aria-label="t('Choose from the list')" @click="r.own[f.key] = false"><svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></button>
                  </span>
                </div></td>
                <td :data-l="t('Notes')"><input v-model="r.notes" :disabled="r.remove"></td>
                <td class="reg-id mono dim">{{ r.ip }}<br>{{ r.mac || '—' }}</td>
                <td><button class="btn xs ib" :title="r.remove ? t('Keep') : t('Remove')" :aria-label="r.remove ? t('Keep') : t('Remove')" @click="r.remove = !r.remove"><svg v-if="!r.remove" viewBox="0 0 24 24"><path d="M4 7h16"/><path d="M9 7V5h6v2"/><path d="M6 7l1 13h10l1-13"/></svg><svg v-else viewBox="0 0 24 24"><path d="M4 12a8 8 0 1 1 2.3 5.6"/><path d="M4 20v-5h5"/></svg></button></td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="drawer-foot">
          <span class="bad" v-if="regError" role="alert">{{ regError }}</span>
          <span class="dim" v-else-if="editRegRows.some((r) => r.remove)">{{ t('{n} to remove', {n: editRegRows.filter((r) => r.remove).length}) }}</span>
          <span class="spacer"></span>
          <button class="btn sm" @click="editReg=false">{{ t('Cancel') }}</button>
          <button class="btn primary" :disabled="busy.reg" :class="{working: busy.reg}" @click="saveRegEditor">{{ busy.reg ? t('Saving…') : t('Save') }}</button>
        </div>
      </div>
    </div>

    <!-- How to switch the "Clear the ARP table" button on. NetBase runs
         unprivileged and cannot flush the kernel table itself; an administrator
         installs a tiny helper and a one-line sudoers rule, and NetBase then
         detects it and enables the button on its own. -->
    <!-- Typing in it is work, so a click outside does not close it. -->
    <div v-if="addDev.open" class="drawer-backdrop centred">
      <div class="modal">
        <div class="drawer-head">
          <span class="ic big">➕</span>
          <div><strong>{{ t('Add a device by address') }}</strong><div class="dim">{{ t('For a device the scan does not find — for example when NetBase runs in a container (Nextcloud AIO, Docker) and sees the LAN only through its bridge.') }}</div></div>
          <span class="spacer"></span>
          <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click="addDev.open=false"><svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
        </div>
        <div class="drawer-body">
          <label class="fl"><span class="fl-label">{{ t('IP address') }}</span>
            <input ref="addDevIp" v-model="addDev.ip" placeholder="192.168.1.20" inputmode="decimal" @keyup.enter="addDevice"></label>
          <label class="fl"><span class="fl-label">{{ t('Name (optional)') }}</span>
            <input v-model="addDev.label" @keyup.enter="addDevice"></label>
          <!-- A device that is off answers nothing and is never found by a scan;
               with its MAC it can still be woken the moment it is added. -->
          <label class="fl"><span class="fl-label">{{ t('MAC address for Wake-on-LAN (optional)') }}</span>
            <input v-model="addDev.mac" class="mono" placeholder="aa:bb:cc:dd:ee:ff" spellcheck="false" autocapitalize="off" @keyup.enter="addDevice"></label>
          <p class="dim tiny">{{ t('A device that is switched off can be added too. With its MAC address — on its label or in its network settings — you can wake it right away.') }}</p>
          <p v-if="addDev.error" class="empty-hint">⚠ {{ addDev.error }}</p>
        </div>
        <div class="drawer-foot">
          <span class="spacer"></span>
          <button class="btn sm" @click="addDev.open=false">{{ t('Cancel') }}</button>
          <button class="btn sm primary" :disabled="addDev.busy || !addDev.ip.trim()" :class="{working: addDev.busy}" @click="addDevice">{{ t('Add') }}</button>
        </div>
      </div>
    </div>
    <div v-if="arpHelp" class="drawer-backdrop centred" @click.self="arpHelp=false">
      <div class="modal wide">
        <div class="drawer-head">
          <span class="ic big">🧹</span>
          <div><strong>{{ t('Switch on “Clear the ARP table”') }}</strong><div class="dim">{{ t('NetBase runs without special privileges, so clearing the kernel neighbour (ARP) table needs a small helper an administrator installs once.') }}</div></div>
          <span class="spacer"></span>
          <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click="arpHelp=false"><svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
        </div>
        <div class="drawer-body arp-help-body">
          <p class="arp-warn">⚠ {{ t('This is optional. NetBase works fully without it — “Refresh devices” already re-checks what is online. It grants the web user one root command, so if you are not confident about the security trade-off, do not install it.') }}</p>
          <p class="dim">{{ t('When the helper is installed and the check passes, the button turns on by itself (reload this page).') }}</p>

          <h4>{{ t('On the server (bare metal or VM)') }}</h4>
          <p class="dim tiny">{{ t('Run as an administrator. This writes the helper and a sudoers rule that lets only the web user ({user}) run only this one command.', {user: arpUser()}) }}</p>
          <div class="arp-code"><button class="btn xs ib arp-copy" :title="t('Copy')" @click="copyText(arpBareSteps())"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button><pre>{{ arpBareSteps() }}</pre></div>

          <h4>{{ t('Docker / Podman') }}</h4>
          <p class="dim tiny">{{ t('The image is rebuilt as a whole, so install the helper from a start-up hook and give the container the NET_ADMIN capability (and the host network to reach the LAN).') }}</p>
          <div class="arp-code"><button class="btn xs ib arp-copy" :title="t('Copy')" @click="copyText(arpDockerHook())"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button><pre>{{ arpDockerHook() }}</pre></div>

          <p class="dim tiny">{{ t('The helper only ever runs “ip neigh flush all”. You can read it before installing; NetBase probes it with a harmless “--check”.') }}</p>
        </div>
        <div class="drawer-foot">
          <span class="spacer"></span>
          <button class="btn sm" @click="arpHelp=false">{{ t('Close') }}</button>
        </div>
      </div>
    </div>

    <!-- How to give this server a language it does not yet have. The list of
         locales is read from the machine, so this is the only way to add to
         it — and it is done on the server, not from here. -->
    <!-- What a diagnosis found, ready to copy into a report. -->
    <!-- Above the device windows (they stack from 3000 up): it is opened from one of them. -->
    <!-- Not closed by a click outside it: a scan's record is shown once, and one
         stray click (or a selection dragged past the edge of the text) lost it
         for good (GitHub #4). It closes with its buttons. -->
    <div v-if="diagView.open" class="drawer-backdrop centred over-dialog" :style="{ zIndex: windowTop + 1 }">
      <div class="modal wide">
        <div class="drawer-head">
          <span class="ic big">🩺</span>
          <div>
            <strong>{{ diagView.kind === 'scan' ? t('What the scan did') : t('What the page did') }}</strong>
            <div class="dim">{{ diagView.title }}</div>
          </div>
          <span class="spacer"></span>
          <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click="diagView.open=false"><svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
        </div>
        <div class="drawer-body">
          <p v-if="diagView.kind === 'scan'" class="dim">{{ t('This is what the scan did, step by step: which addresses it asked, which answered, and what changed on each device in the range. Device names are shown as labels (name-1, name-2 …) and MAC addresses without their last three bytes. You can paste it into a report.') }}</p>
          <p v-else class="dim">{{ t('This is what the page and this server saw while you used it. It holds no passwords, nothing typed into the page and none of its text — only addresses (with the values after “?” hidden), answers and errors. You can paste it into a report.') }}</p>
          <textarea class="diag-text mono" readonly :value="diagView.text"></textarea>
          <div class="row">
            <button class="btn sm primary" @click="copyText(diagView.text, t('Copied'))">{{ t('Copy') }}</button>
            <button class="btn sm" @click="diagView.open=false">{{ t('Close') }}</button>
          </div>
        </div>
      </div>
    </div>

    <div v-if="termLog.open" class="drawer-backdrop centred over-dialog" @click.self="termLog.open=false">
      <div class="modal">
        <div class="drawer-head">
          <span class="ic big">🗒️</span>
          <div>
            <strong>{{ termLog.session ? t('What was done') : t('Recorded sessions') }}</strong>
            <div class="dim" v-if="termLog.session">{{ termLog.session.target }}</div>
            <div class="dim" v-else>{{ t('Kept for your account only. Nobody else can read these.') }}</div>
          </div>
          <span class="spacer"></span>
          <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click="termLog.open=false"><svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
        </div>
        <div class="drawer-body">
          <p class="dim" v-if="termLog.loading">{{ t('Reading…') }}</p>

          <template v-else-if="!termLog.session">
            <p class="dim" v-if="!termLog.sessions.length">{{ t('Nothing has been kept yet. Set a number of steps above, then open a terminal.') }}</p>
            <table class="grid log-table" v-else>
              <thead><tr><th>{{ t('Where') }}</th><th>{{ t('Steps') }}</th><th>{{ t('Last used') }}</th><th></th></tr></thead>
              <tbody>
                <tr v-for="s in termLog.sessions" :key="s.session">
                  <td><span class="pill">{{ s.kind === 'shell' ? t('Shell') : 'SSH' }}</span> <span class="mono">{{ s.target }}</span></td>
                  <td :data-l="t('Steps')">{{ s.steps }}</td>
                  <td class="dim">{{ ago(s.last) }}</td>
                  <td class="row-actions">
                    <button class="btn xs" @click="readTermLog(s)">{{ t('Open') }}</button>
                    <button class="btn xs danger" @click="forgetTermLog(s.session)">{{ t('Forget') }}</button>
                  </td>
                </tr>
              </tbody>
            </table>
          </template>

          <template v-else>
            <div class="log-step" v-for="st in termLog.steps" :key="st.id">
              <div class="log-typed mono">{{ st.typed.trim() }}</div>
              <pre class="log-said" v-if="st.said.trim()">{{ st.said.trim() }}</pre>
              <div class="dim tiny">{{ stamp(st.created) }}</div>
            </div>
            <p class="dim" v-if="!termLog.steps.length">{{ t('This session has no steps left.') }}</p>
          </template>
        </div>
        <div class="drawer-foot">
          <button class="btn sm" v-if="termLog.session" @click="termLog.session = null; termLog.steps = []">{{ t('Back to the list') }}</button>
          <button class="btn sm danger" v-else-if="termLog.sessions.length" @click="forgetTermLog('')">{{ t('Forget all of them') }}</button>
          <span class="spacer"></span>
          <button class="btn sm" @click="termLog.open=false">{{ t('Close') }}</button>
        </div>
      </div>
    </div>

    <div v-if="localeHelp" class="drawer-backdrop centred over-dialog" @click.self="localeHelp=false">
      <div class="modal narrow">
        <div class="drawer-head">
          <span class="ic big">🌐</span>
          <div><strong>{{ t('Adding a language to this server') }}</strong><div class="dim">{{ t('The shell speaks the language of a locale the machine has installed.') }}</div></div>
          <span class="spacer"></span>
          <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click="localeHelp=false"><svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
        </div>
        <div class="drawer-body">
          <p class="dim">{{ t('NetBase offers only the locales this server already has, so a shell is never started in a language the machine cannot produce. Adding one is done on the server itself.') }}</p>

          <h4>{{ t('On the server (bare metal or VM)') }}</h4>
          <p class="dim tiny">{{ t('Run as an administrator. Change LOCALE on the first line to the language you want.') }}</p>
          <div class="arp-code"><button class="btn xs ib arp-copy" :title="t('Copy')" @click="copyText(localeSteps())"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button><pre>{{ localeSteps() }}</pre></div>

          <h4>{{ t('Docker / Podman') }}</h4>
          <p class="dim tiny">{{ t('The image is rebuilt as a whole, so make the locale from a start-up hook; it then survives every image update.') }}</p>
          <div class="arp-code"><button class="btn xs ib arp-copy" :title="t('Copy')" @click="copyText(localeDockerHook())"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button><pre>{{ localeDockerHook() }}</pre></div>

          <p class="dim tiny">{{ t('Then open these settings again: the new locale is in the list. A shell that is already open keeps the language it started with.') }}</p>
        </div>
        <div class="drawer-foot">
          <span class="spacer"></span>
          <button class="btn sm" @click="localeHelp=false">{{ t('Close') }}</button>
        </div>
      </div>
    </div>

    <!-- ============ settings (per user, NetBase only) ============
         Four subjects, not eleven. The dialog had grown by addition: the
         terminal's font, the shell's language and the shell's log ended up in
         three separate places with the connection list wedged between them,
         and the word "language" appeared twice at the same size meaning two
         different things. Grouping them costs nothing and the reader stops
         having to hold the whole column in their head. -->
    <div v-if="themeBox" class="drawer-backdrop centred">
      <div class="modal">
        <div class="drawer-head">
          <span class="ic big">⚙</span>
          <div><strong>{{ t('Settings') }}</strong><div class="dim">{{ t('Applies to NetBase only, for your account.') }}</div></div>
          <span class="spacer"></span>
          <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click="themeBox=false"><svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
        </div>
        <div class="drawer-body">

          <!-- The same tabs as the connection list. Four groups stacked made a
               dialog longer than the screen, and the one being changed was
               never wholly in view. -->
          <div class="set-tabs" role="tablist">
            <button v-for="s in settingTabsShown" :key="s.id"
                    class="set-tab" :class="{active: settingTab === s.id}"
                    role="tab" :aria-selected="settingTab === s.id" :title="t(s.label)"
                    @click="settingTab = s.id">
              <span class="ic">{{ s.icon }}</span>{{ t(s.label) }}
            </button>
          </div>

          <section class="set-group" v-show="settingTab === 'look'">
            <h3><span class="ic">🎨</span>{{ t('Appearance and language') }}</h3>
            <div class="theme-picks">
              <button v-for="opt in themeOptions" :key="opt.id" class="theme-pick" :class="{active: settings.theme===opt.id}" @click="setTheme(opt.id)">
                <span class="swatch" :class="opt.id"><i class="bar"></i><i class="line"></i><i class="line short"></i></span>
                <strong>{{ t(opt.label) }}</strong>
                <span class="dim">{{ t(opt.hint) }}</span>
                <span class="tick" v-if="settings.theme===opt.id">✓</span>
              </button>
            </div>
            <p class="dim tiny">{{ t('Saved to your account, so it follows you to every browser you sign in from.') }}</p>

            <h4>{{ t('Language') }}</h4>
            <label class="fl">
              <select :value="settings.language || 'auto'" @change="setLanguage($event.target.value)">
                <option value="auto">{{ t('Follow Nextcloud') }}</option>
                <option v-for="l in (settings.languages || [])" :key="l.code" :value="l.code">{{ l.name }}</option>
              </select>
            </label>
            <p class="dim tiny">{{ t('NetBase can speak a different language from the rest of Nextcloud.') }}</p>

            <!-- The AI assistant's width lives here, with the other appearance
                 settings, not in the column's own header -- so NetBase is set
                 the way the other Base apps are (the owner's unification). -->
            <template v-if="ai.show">
              <h4>🤖 {{ t('Width of the AI assistant') }}</h4>
              <div class="fl">
                <span class="ai-widthbox">
                  <input type="number" step="1" :min="ai.widthU === '%' ? 15 : 240" :max="ai.widthU === '%' ? 60 : 1200" v-model.number="ai.widthW" :aria-label="t('Width of the AI assistant')" @change="aiSaveWidth">
                  <select v-model="ai.widthU" :aria-label="t('Width of the AI assistant')" @change="aiSaveWidth"><option value="px">px</option><option value="%">%</option></select>
                </span>
              </div>
              <p class="dim tiny">{{ t('In pixels (240 to 1200), or as a percentage of the width of the window (15 to 60).') }}</p>
            </template>
          </section>

          <section class="set-group" v-show="settingTab === 'term'">
            <h3><span class="ic">🖳</span>{{ t('Terminal (shell and SSH)') }}</h3>

            <h4>{{ t('Terminal font') }}</h4>
            <label class="fl">
              <select v-model="settings.termFont" @change="applyTermFont()">
                <option v-for="f in termFonts" :key="f.id" :value="f.id">{{ t(f.label) }}</option>
                <optgroup v-if="(settings.serverFonts || []).length" :label="t('Fonts on this server')">
                  <option v-for="f in settings.serverFonts" :key="f.id" :value="'server:' + f.id">{{ f.family }} ({{ fontSize(f.bytes) }})</option>
                </optgroup>
              </select>
            </label>
            <p class="dim tiny">{{ t('The face the shell and SSH terminals are drawn in. The size is set in the terminal window itself.') }}</p>
            <p class="dim tiny" v-if="String(settings.termFont || '').startsWith('server:')">{{ t('A font from this server is sent to your browser the first time it is used, and kept afterwards.') }}</p>
            <template v-if="status.isAdmin && settings.admin">
              <label class="fl">
                <span class="fl-label">{{ t('Extra font folder') }}<span class="admin-note">{{ t('For everyone on this server') }}</span></span>
                <input v-model="settings.admin.fontDir" spellcheck="false" autocomplete="off" placeholder="/usr/local/share/fonts" @change="saveFontDir()">
              </label>
              <p class="dim tiny">{{ t('Another folder on this server to look in for fonts. What is found there is offered alongside the rest.') }}</p>
            </template>

            <template v-if="status.isAdmin">
              <h4>{{ t('Shell') }}</h4>
              <div class="fl">
                <span class="fl-label">{{ t('Language') }}<span class="admin-note">{{ t('For everyone on this server') }}</span></span>
                <span class="shell-lang-row">
                  <select v-model="settings.shellLang" @change="saveShell()">
                    <option value="">{{ t('Follow the server') }}</option>
                    <option v-for="l in (settings.shellLocales || [])" :key="l" :value="l">{{ l }}</option>
                  </select>
                  <button class="btn xs ib shell-help-btn" :title="t('How to add a language to this server')" :aria-label="t('How to add a language to this server')" @click="localeHelp = true">?</button>
                </span>
              </div>
              <p class="dim tiny" v-if="(settings.shellLocales || []).length < 2">{{ t('This server has only one locale installed, so the shell speaks that language. An administrator can install more on the server itself.') }}</p>
              <label class="fl">
                <span class="fl-label">{{ t('Environment variables') }}<span class="admin-note">{{ t('For everyone on this server') }}</span></span>
                <textarea v-model="settings.shellEnv" rows="4" spellcheck="false" autocomplete="off" placeholder="EDITOR=vi" @change="saveShell()"></textarea>
              </label>
              <p class="dim tiny">{{ t('One NAME=value to a line. Both apply to shells opened from now on, not to a window that is already open.') }}</p>
              <p class="dim tiny">{{ t('These two are for the shell on this server only. An SSH window takes its language and environment from the machine it reaches.') }}</p>
            </template>

            <!-- After TeraTerm's setup menus: what an SSH window tells the server it
                 is, what it sends with the shell, and in which encoding it speaks. -->
            <h4>{{ t('SSH windows') }}</h4>
            <div class="fl-row">
              <label class="fl">
                <span class="fl-label">{{ t('Terminal type (TERM)') }}</span>
                <input v-model="settings.termType" list="nb-term-types" spellcheck="false" autocomplete="off" class="mono" @change="saveTermSettings()">
                <datalist id="nb-term-types"><option v-for="ty in (settings.termTypes || [])" :key="ty" :value="ty"></option></datalist>
              </label>
              <label class="fl">
                <span class="fl-label">{{ t('Character encoding') }}</span>
                <select v-model="settings.termEncoding" @change="saveTermSettings()">
                  <option v-for="(label, id) in (settings.termEncodings || {})" :key="id" :value="id">{{ label }}</option>
                </select>
              </label>
            </div>
            <p class="dim tiny">{{ t('xterm-256color suits nearly every server. Choose vt100 or another type only for a device that asks for it, and an encoding other than UTF-8 for an older server or device that speaks Shift_JIS, EUC-JP and the like.') }}</p>
            <label class="fl">
              <span class="fl-label">{{ t('Environment variables sent to the server') }}</span>
              <textarea v-model="settings.termEnv" rows="3" spellcheck="false" autocomplete="off" :placeholder="termEnvExample()" @change="saveTermSettings()"></textarea>
            </label>
            <p class="dim tiny">{{ t('One NAME=value to a line, sent when the shell starts, as OpenSSH does with SendEnv. A server takes only the names its AcceptEnv setting allows — usually LANG and LC_* — and ignores the rest.') }}</p>
            <label class="fl short">
              <span class="fl-label">{{ t('Keep the connection alive every (seconds)') }}</span>
              <input v-model.number="settings.termKeepalive" type="number" min="0" max="600" step="10" @change="saveTermSettings()">
            </label>
            <p class="dim tiny">{{ t('0 is off. A small number keeps a router or firewall from dropping a quiet connection.') }}</p>

            <h4>{{ t('Keyboard and screen') }}</h4>
            <div class="fl-row">
              <label class="fl">
                <span class="fl-label">{{ t('Enter sends') }}</span>
                <select v-model="settings.termNewline" @change="saveTermSettings()">
                  <option value="cr">CR</option>
                  <option value="crlf">CR+LF</option>
                </select>
              </label>
              <label class="fl">
                <span class="fl-label">{{ t('Backspace sends') }}</span>
                <select v-model="settings.termBackspace" @change="saveTermSettings()">
                  <option value="del">DEL (^?)</option>
                  <option value="bs">BS (^H)</option>
                </select>
              </label>
            </div>
            <div class="fl-row">
              <label class="fl">
                <span class="fl-label">{{ t('Lines to scroll back') }}</span>
                <input v-model.number="settings.termScrollback" type="number" min="100" max="100000" step="1000" @change="saveTermSettings()">
              </label>
              <label class="fl">
                <span class="fl-label">{{ t('Cursor') }}</span>
                <select v-model="settings.termCursor" @change="saveTermSettings()">
                  <option value="block">{{ t('Block') }}</option>
                  <option value="underline">{{ t('Underline') }}</option>
                  <option value="bar">{{ t('Bar') }}</option>
                </select>
              </label>
              <label class="opt"><input type="checkbox" v-model="settings.termCursorBlink" @change="saveTermSettings()"> {{ t('Blinking') }}</label>
            </div>
            <p class="dim tiny">{{ t('These apply to the shell and to SSH windows opened from now on, not to a window that is already open.') }}</p>

            <h4>{{ t('Shell log') }}</h4>
            <label class="opt">
              <input type="checkbox" v-model="settings.termLogOn" @change="saveTermLog()">
              {{ t('Keep a log of shell and SSH sessions') }}
            </label>
            <p class="dim tiny">{{ t('One step is a line you typed together with what came back.') }}</p>
            <template v-if="settings.termLogOn">
              <div class="fl-row">
                <label class="fl short">
                  <span class="fl-label">{{ t('Steps to keep') }}</span>
                  <input v-model.number="settings.termLogSteps" type="number" min="1" max="10000" step="100" @change="saveTermLog()">
                </label>
                <label class="fl short">
                  <span class="fl-label">{{ t('Days to keep') }}</span>
                  <input v-model.number="settings.termLogDays" type="number" min="1" max="3650" @change="saveTermLog()">
                </label>
              </div>
              <p class="dim tiny">{{ t('Per window, counting from the most recent.') }}</p>
              <p class="dim tiny">{{ t('Counted from the last step of a window, so one still being used is never cut short. When the days run out, that whole session goes.') }}</p>
            </template>
            <div class="fl-row">
              <button class="btn sm" @click="openTermLog()">{{ t('Show what was kept') }}</button>
            </div>
          </section>

          <section class="set-group" v-show="settingTab === 'conn'">
            <h3><span class="ic">🔑</span>{{ t('Connections and keys') }}</h3>

            <h4>{{ t('Connection list for SSH, Telnet, FTP, SFTP and SCP') }}</h4>
            <p class="dim tiny">{{ t('The servers you connect to are kept in RegiBase, so a password is sealed with your own master key and not with a secret held on this server.') }}</p>
            <div class="fl-row">
              <button class="btn sm" @click="openConnSetup()">{{ t('Set up the connection list') }}</button>
            </div>

            <h4>{{ t('Acting as root') }}</h4>
            <p class="dim tiny">{{ t('Over SCP a command can be put through sudo. The password is asked for each time and kept nowhere, but it stays usable while the page is open — so it is let go after this long with nothing touched.') }}</p>
            <label class="fl">
              <span class="fl-label">{{ t('Give up root after') }}</span>
              <select v-model.number="settings.rootIdleMinutes" @change="saveRootIdle">
                <option :value="1">{{ t('1 minute') }}</option>
                <option :value="3">{{ t('{n} minutes', {n: 3}) }}</option>
                <option :value="5">{{ t('{n} minutes', {n: 5}) }}</option>
                <option :value="10">{{ t('{n} minutes', {n: 10}) }}</option>
                <option :value="30">{{ t('{n} minutes', {n: 30}) }}</option>
                <option :value="0">{{ t('Do not give it up on its own') }}</option>
              </select>
            </label>

            <h4>{{ t('Where your SSH keys are kept') }}</h4>
            <p class="dim tiny">{{ t('Name the folder your keys live in, and the file chooser starts there every time.') }}</p>
            <div class="fl-row">
              <input v-model="settings.keyFolder" class="grow mono" :placeholder="t('Anywhere in your Nextcloud files')" @change="saveKeyFolder">
              <button class="btn sm" @click="pickFile(t('Choose a folder'), (p) => { settings.keyFolder = p; saveKeyFolder(); }, true, settings.keyFolder)">📂 {{ t('Browse…') }}</button>
              <button class="btn sm" :disabled="!settings.keyFolder" @click="settings.keyFolder = ''; saveKeyFolder()">{{ t('Clear the folder') }}</button>
            </div>
          </section>

          <section class="set-group" v-show="settingTab === 'scan'">
            <h3><span class="ic">🩺</span>{{ t('Diagnose the scan') }}</h3>
            <label class="opt">
              <input type="checkbox" v-model="settings.scanDiagKeep" @change="saveScanDiagKeep()">
              {{ t('Keep the last scan record while I visit other pages') }}
            </label>
            <p class="dim tiny">{{ t('With “Diagnose the scan” ticked, a scan ends by showing its record (“What the scan did”) for you to copy into a report. That record is normally lost as soon as you leave NetBase for another page of Nextcloud: when you come back, it is gone and the scan has to be run again. With this on, the record is kept in this browser tab (its session storage) until you close the tab, and the “What the scan did” button opens it again after you come back. It is kept only in this browser, never on the server, and a new diagnosed scan replaces it. It holds the addresses of the scanned network, so leave this off on a browser that other people use.') }}</p>
          </section>

          <section class="set-group" v-show="settingTab === 'tools'">
            <h3><span class="ic">☰</span>{{ t('The list of tools') }}</h3>
            <p class="dim tiny">{{ t('Drag the tools in the sidebar into the order you work in, or hold Alt and press the up and down arrows.') }}</p>
            <button class="btn sm" :disabled="!(settings.tabOrder || []).length" @click="resetTabOrder">{{ t('Put them back in the original order') }}</button>
          </section>

        </div>
        <div class="drawer-foot">
          <span class="spacer"></span>
          <button class="btn primary" @click="themeBox=false">{{ t('Close') }}</button>
        </div>
      </div>
    </div>

    <!-- ============ sign in to a server, asked for on the spot ============ -->
    <div v-if="sshAsk.open" class="drawer-backdrop centred">
      <div class="modal narrow">
        <div class="drawer-head">
          <span class="ic big">🖳</span>
          <div><strong>{{ t('Sign in with details typed here') }}</strong><div class="dim">{{ t('Nothing has to be saved first. Fill this in and connect; save it to the list only if you want it again.') }}</div></div>
          <span class="spacer"></span>
          <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click="sshAsk.open=false"><svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
        </div>
        <div class="drawer-body">
          <div class="fl-row">
            <label class="fl grow"><span class="fl-label">{{ t('Host') }}</span><input v-model="sshAsk.host" class="mono"></label>
            <label class="fl short"><span class="fl-label">{{ t('Port') }}</span><input v-model.number="sshAsk.port" type="number" min="1" max="65535"></label>
          </div>
          <div class="fl-row">
            <label class="fl grow"><span class="fl-label">{{ t('User name') }}</span><input v-model="sshAsk.username" autocomplete="off" @keyup.enter="connectAsk"></label>
            <label class="fl short"><span class="fl-label">{{ t('Sign in with') }}</span>
              <select v-model="sshAsk.authType">
                <option value="password">{{ t('Password') }}</option>
                <option value="key">{{ t('Private key') }}</option>
              </select>
            </label>
          </div>
          <template v-if="sshAsk.authType === 'key'">
            <div class="fl-row">
              <label class="fl grow"><span class="fl-label">{{ t('Private key') }}</span><input v-model="sshAsk.privateKeyPath" class="mono" :placeholder="t('Key file in your Nextcloud files')"></label>
              <button class="btn sm" @click="pickFile(t('Choose a key file'), (p) => { sshAsk.privateKeyPath = p; }, false, settings.keyFolder)">📂 {{ t('Browse…') }}</button>
            </div>
            <label class="fl"><span class="fl-label">{{ t('Key passphrase (if any)') }}</span><input v-model="sshAsk.passphrase" type="password" autocomplete="new-password" @keyup.enter="connectAsk"></label>
          </template>
          <label class="fl" v-else><span class="fl-label">{{ t('Password') }}</span><input v-model="sshAsk.secret" type="password" autocomplete="new-password" @keyup.enter="connectAsk"></label>
        </div>
        <div class="drawer-foot">
          <span class="spacer"></span>
          <button class="btn" @click="sshAsk.open=false">{{ t('Cancel') }}</button>
          <button class="btn primary" :disabled="!sshAsk.host || !sshAsk.username" @click="connectAsk">🖳 {{ t('Connect') }}</button>
        </div>
      </div>
    </div>

    <!-- ============ device windows (served through this server) ============ -->
    <div v-for="w in windows" :key="w.id" class="devwin" :class="{ dragging: !!drag }" :style="{ left: w.x + 'px', top: w.y + 'px', width: w.w + 'px', height: w.h + 'px', zIndex: w.z }" @mousedown="focusWindow(w)">
      <div class="devwin-head" @mousedown.prevent="startDrag(w, $event)">
        <span class="ic">🖥</span>
        <strong class="nm">{{ w.title }}</strong>
        <span class="dim mono tiny addr">{{ w.at || w.base }}{{ w.path ? '/' + w.path : '' }}</span>
        <span class="spacer"></span>
        <!-- Drawn, not typed: the arrows and crosses a font happens to carry are
             hairline thin at this size, and no two systems draw them alike. -->
        <button class="btn xs ib" :title="t('Back')" :aria-label="t('Back')" :disabled="w.trailAt < 1" @click.stop="backWindow(w)">
          <svg viewBox="0 0 24 24"><path d="M20 12H5"/><path d="M12 19l-7-7 7-7"/></svg>
        </button>
        <button class="btn xs ib" :title="t('Front page')" :aria-label="t('Front page')" @click.stop="homeWindow(w)">
          <svg viewBox="0 0 24 24"><path d="M3 10.5L12 3l9 7.5V20a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 20z"/><path d="M9.5 21.5v-8h5v8"/></svg>
        </button>
        <button class="btn xs ib" :title="t('Reload')" :aria-label="t('Reload')" @click.stop="reloadWindow(w)">
          <svg viewBox="0 0 24 24"><path d="M20.5 13.5A8.5 8.5 0 1 1 18 6.4L21.5 9.5"/><path d="M21.5 4v5.5H16"/></svg>
        </button>
        <button class="btn xs ib" v-if="!narrow" :title="t('Fill the screen')" :aria-label="t('Fill the screen')" @click.stop="toggleFull(w)">
          <svg viewBox="0 0 24 24"><path d="M14.5 3.5H20.5V9.5"/><path d="M9.5 20.5H3.5V14.5"/><path d="M20.5 3.5L13.5 10.5"/><path d="M3.5 20.5L10.5 13.5"/></svg>
        </button>
        <!-- Finding out why a device's page misbehaves here: what the page did,
             and what the server saw, recorded while the person repeats it. -->
        <button class="btn xs ib devwin-diag-btn" :class="{ rec: w.diag && w.diag.on }" :title="w.diag && w.diag.on ? t('Finish diagnosing') : t('Diagnose: record what this page does, to find out why it misbehaves')" :aria-label="t('Diagnose')" :disabled="w.diag && w.diag.busy" @click.stop="w.diag && w.diag.on ? finishDiag(w) : startDiag(w)">
          <svg viewBox="0 0 24 24"><path d="M3 12h4l2.5-6 4 12 2.5-6H21"/></svg>
        </button>
        <button class="btn xs ib" :title="t('What this window can and cannot do')" :aria-label="t('What this window can and cannot do')" @click.stop="w.help = !w.help">
          <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9.2"/><path d="M9.2 9.3a2.9 2.9 0 0 1 5.7.8c0 1.9-2.9 2.4-2.9 4"/><path d="M12 17.4h.01"/></svg>
        </button>
        <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click.stop="closeWindow(w)">
          <svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg>
        </button>
      </div>
      <div v-if="w.help" class="devwin-help" @mousedown.stop>
        <strong>{{ t('What works here') }}</strong>
        <ul>
          <li>{{ t('Sign in and change settings, exactly as you would in front of the device') }}</li>
          <li>{{ t('Send files to it — new firmware, a saved configuration') }}</li>
          <li>{{ t('Take files from it — a backup, a log — whatever their size') }}</li>
          <li>{{ t('Older interfaces built out of frames') }}</li>
          <li>{{ t('Its password, remembered for you after the first time') }}</li>
        </ul>
        <strong>{{ t('What does not') }}</strong>
        <ul>
          <li>{{ t('A console that stays connected, which some switches offer') }}</li>
          <li>{{ t('Anything needing Java or ActiveX in the browser') }}</li>
          <li v-if="!w.compat">{{ t('Without compatibility mode: pages built from frames, results shown in a hidden frame, print windows, reading back a drawn picture, and a database kept in the browser') }}</li>
        </ul>
        <button class="btn xs" @click.stop="w.help = false">{{ t('Close') }}</button>
      </div>
      <div v-if="w.diag && w.diag.on" class="devwin-diag" @mousedown.stop>
        <span class="dot"></span>
        <span class="msg">{{ t('Recording what this page does. Do whatever does not work, then press Finish.') }}</span>
        <span class="spacer"></span>
        <button class="btn xs primary" :disabled="w.diag.busy" @click.stop="finishDiag(w)">{{ t('Finish') }}</button>
        <button class="btn xs" :disabled="w.diag.busy" @click.stop="finishDiag(w, false)">{{ t('Cancel') }}</button>
      </div>
      <!-- What used to be here was a sentence explaining the window to someone
           who had already opened it. This is the row of things a person
           actually reaches for while signing into a device: its address, what
           is on the page, and the clipboard going the other way, because a
           device password is nearly always pasted. -->
      <div class="devwin-bar" v-if="!w.busy && !w.error" @mousedown.stop>
        <button class="btn xs" :title="t('Copy this device\'s own address')" @click.stop="copyText((w.at || w.base) + (w.path ? '/' + w.path : ''), t('Address copied'))">
          <span class="ic"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></span><span class="lb">{{ t('Address') }}</span>
        </button>
        <button class="btn xs" :title="t('Copy whatever is selected on the page, or the whole page if nothing is')" @click.stop="copyFromWindow(w)">
          <span class="ic"><svg viewBox="0 0 24 24"><path d="M4 6.5h16"/><path d="M4 12h16"/><path d="M4 17.5h10"/></svg></span><span class="lb">{{ t('Page text') }}</span>
        </button>
        <button class="btn xs" :title="t('Paste the clipboard into the field the cursor is in')" @mousedown.prevent @click.stop="pasteIntoWindow(w)">
          <span class="ic"><svg viewBox="0 0 24 24"><path d="M9 4.5H7A1.5 1.5 0 0 0 5.5 6v13A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V6A1.5 1.5 0 0 0 17 4.5h-2"/><rect x="9" y="2.5" width="6" height="3.5" rx="1"/><path d="M8.5 12h7"/><path d="M8.5 15.5h4.5"/></svg></span><span class="lb">{{ t('Paste') }}</span>
        </button>
        <span class="spacer"></span>
        <button v-if="canCompat(w) && !w.compat" class="btn xs" :title="t('For a page that stays blank or does not work in this window')" @mousedown.prevent @click.stop="setCompat(w, true)">
          <span class="ic"><svg viewBox="0 0 24 24"><path d="M12 3.5 19.5 6.5V12c0 4.3-3 7.3-7.5 8.5C7.5 19.3 4.5 16.3 4.5 12V6.5z"/></svg></span><span class="lb">{{ t('Compatibility mode') }}</span>
        </button>
        <!-- Device interfaces are drawn for a screen of their own era. Some
             are unreadably small in a window; some waste half of it. -->
        <button class="btn xs" :title="t('Take a picture of this page')" @mousedown.prevent @click.stop="shootWindow(w)">
          <span class="ic"><svg viewBox="0 0 24 24"><path d="M3.5 8.5A1.5 1.5 0 0 1 5 7h2l1.2-2h7.6L17 7h2a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/><circle cx="12" cy="12.7" r="3.4"/></svg></span><span class="lb">{{ t('Screenshot') }}</span>
        </button>
        <span class="devwin-zoom">
          <button class="btn xs ib" :class="{active: w.fit}" :title="t('Fit the page to the window')" :aria-label="t('Fit the page to the window')" @mousedown.prevent @click.stop="toggleFit(w)"><svg viewBox="0 0 24 24"><path d="M3.5 8.5V4.5H7.5"/><path d="M20.5 8.5V4.5H16.5"/><path d="M3.5 15.5V19.5H7.5"/><path d="M20.5 15.5V19.5H16.5"/></svg></button>
          <button class="btn xs ib" :title="t('Smaller')" :aria-label="t('Smaller')" :disabled="!canZoom(w, -1)" @mousedown.prevent @click.stop="zoomWindow(w, -1)"><svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg></button>
          <button class="btn xs zoom-now" :title="t('Back to 100%')" @mousedown.prevent @click.stop="resetZoom(w)">{{ Math.round(w.zoom * 100) }}%</button>
          <button class="btn xs ib" :title="t('Larger')" :aria-label="t('Larger')" :disabled="!canZoom(w, 1)" @mousedown.prevent @click.stop="zoomWindow(w, 1)"><svg viewBox="0 0 24 24"><path d="M12 5v14"/><path d="M5 12h14"/></svg></button>
        </span>
        <span class="dim mono tiny">{{ (w.at || w.base).replace(/^https?:\/\//, '') }}</span>
      </div>
      <div v-if="w.compat && !w.busy && !w.error" class="devwin-warn">
        <span>⚠ {{ t('Compatibility mode is on: this device’s page can act with your Nextcloud permissions.') }}</span>
        <button v-if="status.isAdmin" class="btn xs" @mousedown.stop @click.stop="setCompat(w, false)">{{ t('Turn off') }}</button>
      </div>
      <div v-else-if="w.framed && !w.busy && !w.error" class="devwin-warn">
        <span v-if="w.framed === 'answer'">{{ t('This page puts the device’s answer into a hidden frame, which works only in compatibility mode. What you send reaches the device, but its answer is not shown.') }}</span>
        <span v-else>{{ t('This page is built from frames, which can only be shown in compatibility mode.') }}</span>
        <button v-if="canCompat(w)" class="btn xs" @mousedown.stop @click.stop="setCompat(w, true)">{{ t('Turn on') }}</button>
        <span v-else>{{ t('Ask an administrator to turn it on.') }}</span>
      </div>
      <div v-if="w.busy" class="devwin-note dim">{{ t('Connecting…') }}</div>
      <div v-else-if="w.error" class="devwin-note error">⚠ {{ w.error }}</div>
      <!-- The page has no origin of its own (this sandbox, and the same in the
           proxy's own header), so it cannot use the Nextcloud session, unless an
           administrator put the device into compatibility mode. It cannot take
           the browser with it either. The name is how its own "replace
           everything" links find this window. -->
      <div v-else class="devwin-body">
        <iframe :key="w.frame" :sandbox="'allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads' + (w.compat ? ' allow-same-origin' : '')"
                :src="w.src" class="devwin-frame" :title="w.title" :data-window="w.id" name="_netbase_window" @load="onWindowLoad(w, $event)"></iframe>
        <!-- A slow line or a sleepy device leaves the frame blank; this sits over
             it until the page loads, so it is clear it is still working. -->
        <div v-if="w.loading" class="devwin-loading">
          <span class="devwin-spinner"></span>
          <span class="devwin-loading-text">{{ t('Loading…') }}<template v-if="w.loadSecs >= 3"> {{ t('({s}s)', {s: w.loadSecs}) }}</template></span>
        </div>
      </div>
      <!-- A message about this window, shown inside it: a device window sits above
           the app's own banner (its z-index is raised on every focus), so a note
           put there would be hidden behind the window it is about. -->
      <div v-if="w.toast" class="devwin-toast" :class="w.toast.kind" @click="w.toast = null">{{ w.toast.text }}</div>
      <div class="devwin-grip" @mousedown.prevent.stop="startResize(w, $event)"></div>
    </div>

    <!-- ============ what can be done to the device under the pointer ============ -->
    <!-- A right-click asks the obvious question — how do I get into this thing —
         and the answer is already known: whichever of its ports are open. -->
    <!-- One line of text, or a yes, asked in the page rather than by the
         browser: a native prompt() freezes an embedded window. -->
    <div v-if="ask.open" class="drawer-backdrop centred topmost" :style="ask.above ? { zIndex: windowTop + 10 } : null">
      <div class="modal narrow short">
        <div class="drawer-head">
          <span class="ic big">{{ ask.icon }}</span>
          <div><strong>{{ ask.title }}</strong><div class="dim">{{ ask.subject }}</div></div>
        </div>
        <div class="drawer-body">
          <p v-if="ask.body" class="dim" style="overflow-wrap: anywhere">{{ ask.body }}</p>
          <template v-if="ask.input">
            <p v-if="ask.label" class="dim">{{ ask.label }}</p>
            <input ref="askBox" v-model="ask.value" type="text" class="grow mono" autocomplete="off" @keyup.enter="askOk()">
          </template>
        </div>
        <div class="drawer-foot">
          <span class="spacer"></span>
          <button class="btn sm" @click="askClose(null)">{{ t('Cancel') }}</button>
          <button class="btn" :class="ask.danger ? 'danger' : 'primary'" :disabled="ask.input && !String(ask.value || '').trim()" @click="askOk()">{{ ask.confirm }}</button>
        </div>
      </div>
    </div>

    <!-- What can be done with the file under the pointer. -->
    <div v-if="fileMenu.open" class="row-menu-veil" @click="fileMenu.open = false" @contextmenu.prevent="fileMenu.open = false"></div>
    <div v-if="fileMenu.open" class="row-menu" :style="{ left: fileMenu.x + 'px', top: fileMenu.y + 'px' }" @click.stop>
      <div class="row-menu-head" v-if="fileMenuMany">🗂️ {{ t('{n} chosen', {n: fileMenu.rows.length}) }}</div>
      <div class="row-menu-head" v-else>{{ fileMenu.entry.directory ? '📁' : '📄' }} {{ fileMenu.entry.name }}</div>
      <template v-if="!fileMenuMany">
        <button class="row-menu-item" v-if="fileMenu.entry.directory" @click="runFileMenu('open')">{{ t('Open') }}</button>
        <!-- A text file opens in a window of its own, beside the listing rather
             than instead of it, so it can be read against what is on the other
             side. Anything larger than a megabyte is refused by the server with
             a reason rather than filling the window with rubbish. -->
        <button class="row-menu-item" v-if="!fileMenu.entry.directory" @click="runFileMenu('view')">📄 {{ t('Open in a window') }}</button>
      </template>
      <button class="row-menu-item" @click="runFileMenu('download')">⤓ {{ fileMenuMany ? t('Download') : (fileMenu.entry.directory ? t('Download as ZIP') : t('Download file')) }}</button>
      <template v-if="!fileMenuMany">
        <button class="row-menu-item" @click="runFileMenu('copyPath')">{{ t('Copy the path') }}</button>
        <button class="row-menu-item" @click="runFileMenu('copyUrl')">{{ t('Copy the URL') }}</button>
      </template>
      <div class="row-menu-rule"></div>
      <button class="row-menu-item" @click="runFileMenu('copyTo')">{{ t('Copy to…') }}</button>
      <button class="row-menu-item" @click="runFileMenu('moveTo')">{{ t('Move to…') }}</button>
      <button class="row-menu-item" @click="runFileMenu('compress')">🗜️ {{ t('Compress…') }}</button>
      <button class="row-menu-item" v-if="!fileMenuMany && !fileMenu.entry.directory && archiveOf(fileMenu.entry.name)" @click="runFileMenu('extract')">📦 {{ t('Extract…') }}</button>
      <button class="row-menu-item" v-if="fileMenu.rows.every((r) => !r.directory)" @click="runFileMenu('textconv')">🔤 {{ t('Encoding and line endings…') }}</button>
      <div class="row-menu-rule"></div>
      <button class="row-menu-item" v-if="!fileMenuMany" @click="runFileMenu('rename')">{{ t('Rename') }}</button>
      <button class="row-menu-item" @click="runFileMenu('chmod')">{{ t('Change permissions') }}</button>
      <!-- The timestamp is yours to set on your own files, so it is always
           offered. The owner and the group are not: every server refuses those
           to an ordinary account, and showing them would be offering something
           that cannot work. -->
      <button class="row-menu-item" v-if="!fileMenuMany" @click="runFileMenu('touch')">{{ t('Set the time to now') }}</button>
      <template v-if="sudoOn">
        <button class="row-menu-item" @click="runFileMenu('chown')">{{ t('Change owner') }}</button>
        <button class="row-menu-item" @click="runFileMenu('chgrp')">{{ t('Change group') }}</button>
      </template>
      <div class="row-menu-rule"></div>
      <button class="row-menu-item" @click="runFileMenu('delete')">{{ t('Delete') }}</button>
    </div>

    <!-- Copy, move, compress and permissions: what is to be done, and where. -->
    <div v-if="fileOp.open" class="drawer-backdrop centred">
      <div class="modal narrow short">
        <div class="drawer-head">
          <span class="ic big">{{ {copy: '📋', move: '➡️', compress: '🗜️', extract: '📦', chmod: '🔒'}[fileOp.kind] }}</span>
          <div><strong>{{ fileOpTitle }}</strong><div class="dim mono">{{ fileOp.rows.length === 1 ? fileOp.rows[0].name : t('{n} chosen', {n: fileOp.rows.length}) }}</div></div>
        </div>
        <div class="drawer-body">
          <template v-if="fileOp.kind === 'copy' || fileOp.kind === 'move'">
            <p class="dim">{{ t('Folder on the server') }}</p>
            <div class="fl-row">
              <input v-model="fileOp.dest" class="grow mono" @keyup.enter="confirmFileOp()">
              <button class="btn sm" @click="pickRemoteFolder(fileOp.dest, (p) => { fileOp.dest = p; })">📂 {{ t('Browse…') }}</button>
            </div>
          </template>
          <template v-if="fileOp.kind === 'compress'">
            <p class="dim">{{ t('Format') }}</p>
            <!-- Every format is listed; the ones this server cannot make are
                 there but greyed, with the reason, so it is clear they exist. -->
            <select v-model="fileOp.format" class="grow">
              <option v-for="f in archiveChoices" :key="f.id" :value="f.id" :disabled="!!f.why">{{ f.label }}{{ f.why ? ' — ' + f.why : '' }}</option>
            </select>
            <p class="dim tiny" v-if="fileOp.archLoading">⏳ {{ t('Looking at what this server can make…') }}</p>
            <p class="dim">{{ t('File name') }}</p>
            <div class="fl-row">
              <input v-model="fileOp.name" class="grow mono">
              <span class="mono dim">{{ archiveExt(fileOp.format) }}</span>
            </div>
            <p class="dim">{{ t('Where to save it') }}</p>
            <label class="inline-check block"><input type="radio" value="server" v-model="fileOp.where"> {{ t('A folder on this server') }}</label>
            <label class="inline-check block"><input type="radio" value="nextcloud" v-model="fileOp.where"> {{ t('A folder in your Nextcloud files') }}</label>
            <div class="fl-row" v-if="fileOp.where === 'server'">
              <input v-model="fileOp.dest" class="grow mono">
              <button class="btn sm" @click="pickRemoteFolder(fileOp.dest, (p) => { fileOp.dest = p; })">📂 {{ t('Browse…') }}</button>
            </div>
            <div class="fl-row" v-else>
              <input v-model="fileOp.ncDest" class="grow mono">
              <button class="btn sm" @click="pickFile('Choose a folder', (p) => { fileOp.ncDest = p; }, true)">📂 {{ t('Browse…') }}</button>
            </div>
          </template>
          <template v-if="fileOp.kind === 'extract'">
            <p class="dim">{{ t('Where to put what is inside') }}</p>
            <div class="fl-row">
              <input v-model="fileOp.dest" class="grow mono" @keyup.enter="confirmFileOp()">
              <button class="btn sm" @click="pickRemoteFolder(fileOp.dest, (p) => { fileOp.dest = p; })">📂 {{ t('Browse…') }}</button>
            </div>
            <template v-if="!archiveSingle(fileOp.rows[0].name)">
              <label class="inline-check block"><input type="radio" value="folder" v-model="fileOp.into"> {{ t('Into a new folder, {name}', {name: archiveStem(fileOp.rows[0].name)}) }}</label>
              <label class="inline-check block"><input type="radio" value="here" v-model="fileOp.into"> {{ t('Straight into that folder') }}</label>
              <div class="seg" v-if="fileOp.into === 'here'">
                <button class="seg-btn" :class="{active: fileOp.onExists === 'skip'}" @click="fileOp.onExists = 'skip'">{{ t('Keep files already there') }}</button>
                <button class="seg-btn" :class="{active: fileOp.onExists === 'overwrite'}" @click="fileOp.onExists = 'overwrite'">{{ t('Overwrite them') }}</button>
              </div>
            </template>
            <p v-else class="dim tiny">{{ t('This holds one file, which comes out as {name}.', {name: archiveStem(fileOp.rows[0].name)}) }}</p>
            <p class="dim tiny" v-if="fileOp.archLoading">⏳ {{ t('Looking at what this server can open…') }}</p>
            <p class="hint warn-text" v-else-if="extractBlocked">{{ extractBlocked }}</p>
          </template>
          <template v-if="fileOp.kind === 'chmod'">
            <table class="grid compact perm-grid">
              <thead><tr><th></th><th>{{ t('Read') }}</th><th>{{ t('Write') }}</th><th>{{ t('Execute') }}</th></tr></thead>
              <tbody>
                <tr v-for="(who, i) in [t('Owner'), t('Group'), t('Others')]" :key="i">
                  <td>{{ who }}</td>
                  <td v-for="bit in [4, 2, 1]" :key="bit"><input type="checkbox" :checked="opBit(i, bit)" @change="setOpBit(i, bit, $event.target.checked)"></td>
                </tr>
              </tbody>
            </table>
            <div class="fl-row">
              <span class="dim" style="white-space: nowrap; flex: none">{{ t('As a number') }}</span>
              <input v-model="fileOp.mode" class="short mono" maxlength="4" @keyup.enter="confirmFileOp()">
            </div>
            <template v-if="fileOp.rows.some((r) => r.directory)">
              <label class="inline-check block"><input type="checkbox" v-model="fileOp.recurse"> {{ t('Apply to everything inside the folders too') }}</label>
              <div class="seg" v-if="fileOp.recurse">
                <button class="seg-btn" :class="{active: fileOp.applyTo === 'all'}" @click="fileOp.applyTo = 'all'">{{ t('Files and folders') }}</button>
                <button class="seg-btn" :class="{active: fileOp.applyTo === 'files'}" @click="fileOp.applyTo = 'files'">{{ t('Files only') }}</button>
                <button class="seg-btn" :class="{active: fileOp.applyTo === 'dirs'}" @click="fileOp.applyTo = 'dirs'">{{ t('Folders only') }}</button>
              </div>
            </template>
          </template>
          <p v-if="fileOp.busy" class="dim tiny">⏳ {{ fileOp.progress || t('Working…') }}</p>
        </div>
        <div class="drawer-foot">
          <span class="spacer"></span>
          <button class="btn sm" :disabled="fileOp.busy" @click="fileOp.open = false">{{ t('Cancel') }}</button>
          <button class="btn primary" :disabled="fileOp.busy" @click="confirmFileOp()">{{ fileOpConfirm }}</button>
        </div>
      </div>
    </div>

    <!-- Writing a message: new, a reply or a forward. It goes out through the
         account's outgoing server; an IMAP account files a copy in Sent. -->
    <div v-if="compose.open" class="drawer-backdrop centred">
      <div class="modal wide compose">
        <div class="drawer-head">
          <span class="ic big">✉️</span>
          <div><strong>{{ {new: t('New message'), reply: t('Reply to sender'), all: t('Reply to all'), forward: t('Forward')}[compose.mode] }}</strong><div class="dim mono">{{ t('From') }}: {{ compose.from }}</div></div>
        </div>
        <div class="drawer-body">
          <div class="compose-grid">
            <label for="nb-compose-to">{{ t('To') }}</label>
            <div class="fl-row"><input id="nb-compose-to" v-model="compose.to" class="grow" :placeholder="t('name@example.com, another@example.com')">
              <button class="btn xs" v-if="!compose.showCc" @click="compose.showCc = true">Cc / Bcc</button></div>
            <template v-if="compose.showCc">
              <label for="nb-compose-cc">Cc</label><input id="nb-compose-cc" v-model="compose.cc">
              <label for="nb-compose-bcc">Bcc</label><input id="nb-compose-bcc" v-model="compose.bcc">
            </template>
            <label for="nb-compose-subject">{{ t('Mail subject') }}</label><input id="nb-compose-subject" v-model="compose.subject">
          </div>
          <textarea v-model="compose.body" class="compose-body" rows="14"></textarea>
          <div class="compose-atts">
            <span v-for="(a, i) in compose.attach" :key="i" class="mail-att">📎 {{ a.name }} <span class="dim tiny" v-if="a.size">{{ fmtBytes(a.size) }}</span>
              <button class="btn xs ib" :title="t('Remove')" :aria-label="t('Remove')" @click="compose.attach.splice(i, 1)">✕</button></span>
            <button class="btn xs" @click="attachFromNextcloud">📎 {{ t('Attach a file from Nextcloud') }}</button>
          </div>
          <label class="inline-check" v-if="compose.imap"><input type="checkbox" v-model="compose.saveSent"> {{ t('Keep a copy in the Sent folder') }}</label>
          <p class="dim tiny" v-if="compose.imap && !compose.saveSent">{{ t('Some servers, Gmail among them, keep sent mail by themselves; there a copy here would be a second one.') }}</p>
        </div>
        <div class="drawer-foot">
          <span class="spacer"></span>
          <button class="btn sm" :disabled="compose.busy" @click="compose.open = false">{{ t('Cancel') }}</button>
          <button class="btn primary" :disabled="compose.busy || !(compose.to.trim() || compose.cc.trim() || compose.bcc.trim())" :class="{working: compose.busy}" @click="sendCompose">{{ compose.busy ? t('Sending…') : t('Send') }}</button>
        </div>
      </div>
    </div>

    <!-- A text file's encoding, line endings and BOM: what they are now, read
         from the file, and what they should be. The first lines are shown as
         read, so a wrong guess is seen before anything is written. -->
    <div v-if="textConv.open" class="drawer-backdrop centred">
      <div class="modal">
        <div class="drawer-head">
          <span class="ic big">🔤</span>
          <div><strong>{{ t('Encoding and line endings') }}</strong><div class="dim mono">{{ textConv.rows.length === 1 ? textConv.rows[0].name : t('{n} chosen', {n: textConv.rows.length}) }}</div></div>
        </div>
        <div class="drawer-body">
          <p v-if="textConv.loading" class="dim">⏳ {{ t('Reading the files…') }}</p>
          <table v-else class="grid compact text-conv-files">
            <thead><tr><th>{{ t('Name') }}</th><th>{{ t('Encoding') }}</th><th>{{ t('Line endings') }}</th><th>BOM</th></tr></thead>
            <tbody>
              <tr v-for="f in textConv.files" :key="f.path">
                <td class="mono wrap">{{ f.name }}</td>
                <td v-if="f.error" colspan="3" class="dim">{{ f.error }}</td>
                <td v-else-if="f.binary" colspan="3" class="dim">{{ t('Not a text file') }}</td>
                <template v-else>
                  <td>{{ encodingLabel(f.encoding) }}<span v-if="f.guessed" class="dim tiny"> ({{ t('guessed') }})</span></td>
                  <td>{{ newlineLabel(f.newline) }}</td>
                  <td>{{ f.bom ? t('yes') : t('no') }}</td>
                </template>
              </tr>
            </tbody>
          </table>
          <template v-if="textConvPreview">
            <pre class="raw text-conv-preview">{{ textConvPreview }}</pre>
            <p class="dim tiny">{{ t('The first lines, read that way. If they look garbled, choose under "Read as" the encoding the file is really in.') }}</p>
          </template>
          <div class="text-conv-grid">
            <label><span class="dim">{{ t('Read as') }}</span>
              <select v-model="textConv.from" @change="inspectTextConv()">
                <option value="auto">{{ t('Work it out') }}</option>
                <option v-for="e in textEncodings" :key="e" :value="e">{{ encodingLabel(e) }}</option>
              </select></label>
            <label><span class="dim">{{ t('Write as') }}</span>
              <select v-model="textConv.to">
                <option value="keep">{{ t('Keep as it is') }}</option>
                <option v-for="e in textEncodings" :key="e" :value="e">{{ encodingLabel(e) }}</option>
              </select></label>
            <label><span class="dim">{{ t('Line endings') }}</span>
              <select v-model="textConv.newline">
                <option value="keep">{{ t('Keep as they are') }}</option>
                <option value="lf">LF (Linux, macOS)</option>
                <option value="crlf">CRLF (Windows)</option>
                <option value="cr">CR</option>
              </select></label>
            <label><span class="dim">BOM</span>
              <select v-model="textConv.bom">
                <option value="keep">{{ t('Keep as it is') }}</option>
                <option value="add">{{ t('Add a BOM') }}</option>
                <option value="remove">{{ t('Remove the BOM') }}</option>
              </select></label>
          </div>
          <p class="dim tiny" v-if="textConv.bom === 'add' && textConv.to !== 'keep' && !/^UTF/.test(textConv.to)">{{ t('Only UTF-8 and UTF-16 have a BOM; for {enc} it is left out.', {enc: textConv.to}) }}</p>
          <label class="inline-check block"><input type="radio" value="copy" v-model="textConv.output"> {{ t('Save as a new file beside it (the original stays as it is)') }}</label>
          <label class="inline-check block"><input type="radio" value="overwrite" v-model="textConv.output"> {{ t('Overwrite the file') }}</label>
          <div v-if="textConv.lost.length" class="text-conv-lost">
            <p>{{ t('These have characters {enc} cannot hold, so they were not changed:', {enc: textConv.to}) }}</p>
            <ul><li v-for="x in textConv.lost" :key="x.path"><span class="mono">{{ x.name }}</span>: <span class="mono">{{ x.chars.join(' ') }}</span></li></ul>
            <button class="btn sm" :disabled="textConv.busy" @click="runTextConv(true)">{{ t('Convert them anyway, writing "?" for those characters') }}</button>
          </div>
          <p v-if="textConv.busy" class="dim tiny">⏳ {{ textConv.progress || t('Working…') }}</p>
        </div>
        <div class="drawer-foot">
          <span class="spacer"></span>
          <button class="btn sm" :disabled="textConv.busy" @click="textConv.open = false">{{ t('Close') }}</button>
          <button class="btn primary" :disabled="textConv.busy || textConv.loading || !textConvChanges" @click="runTextConv(false)">{{ t('Convert') }}</button>
        </div>
      </div>
    </div>

    <!-- A name that is already taken where something is going. Nothing has
         been done yet; the choice is made once for all of them. -->
    <div v-if="clash.open" class="drawer-backdrop centred topmost">
      <div class="modal narrow short">
        <div class="drawer-head">
          <span class="ic big">⚠️</span>
          <div><strong>{{ t('The name is already taken') }}</strong><div class="dim">{{ t('{n} of them have a name that is already there.', {n: clash.items.length}) }}</div></div>
        </div>
        <div class="drawer-body">
          <table class="grid compact">
            <thead><tr><th>{{ t('Name') }}</th><th>{{ t('Already there') }}</th><th>{{ t('This one') }}</th></tr></thead>
            <tbody>
              <tr v-for="c in clash.items.slice(0, 8)" :key="c.path">
                <td class="mono">{{ c.directory ? '📁' : '📄' }} {{ c.name }}</td>
                <td class="dim tiny">{{ clashSide(c.size, c.modified) }}</td>
                <td class="dim tiny">{{ clashSide(c.sourceSize, c.sourceModified) }}</td>
              </tr>
            </tbody>
          </table>
          <p v-if="clash.items.length > 8" class="dim tiny">{{ t('and {n} more', {n: clash.items.length - 8}) }}</p>
          <label v-for="c in clash.choices" :key="c" class="inline-check block"><input type="radio" :value="c" v-model="clash.choice"> {{ clashLabel(c) }}</label>
          <p class="dim tiny" v-if="clash.choice === 'overwrite' && clash.items.some((c) => c.directory)">{{ t('A folder is merged into the one already there.') }}</p>
          <label class="inline-check block" v-if="clash.offerAll"><input type="checkbox" v-model="clash.all"> {{ t('Use this for the rest of the transfers in the queue') }}</label>
          <p class="dim tiny" v-else>{{ t('The choice applies to all of them.') }}</p>
        </div>
        <div class="drawer-foot">
          <span class="spacer"></span>
          <button class="btn sm" @click="clashClose(null)">{{ t('Cancel') }}</button>
          <button class="btn primary" @click="clashClose(clash.choice)">{{ t('Continue') }}</button>
        </div>
      </div>
    </div>

    <!-- The reader's own side: what can be done to a Nextcloud file here. -->
    <div v-if="localMenu.open" class="row-menu-veil" @click="localMenu.open = false" @contextmenu.prevent="localMenu.open = false"></div>
    <div v-if="localMenu.open" class="row-menu" :style="{ left: localMenu.x + 'px', top: localMenu.y + 'px' }" @click.stop>
      <div class="row-menu-head" v-if="localMenu.rows.length > 1">🗂️ {{ t('{n} chosen', {n: localMenu.rows.length}) }}</div>
      <div class="row-menu-head" v-else>{{ localMenu.entry.directory ? '📁' : '📄' }} {{ localMenu.entry.name }}</div>
      <button class="row-menu-item" v-if="localMenu.rows.length <= 1 && localMenu.entry.directory" @click="runLocalMenu('open')">{{ t('Open') }}</button>
      <button class="row-menu-item" @click="runLocalMenu('send')">⤒ {{ t('Send') }}</button>
      <div class="row-menu-rule"></div>
      <button class="row-menu-item" v-if="localMenu.rows.every((r) => !r.directory)" @click="runLocalMenu('textconv')">🔤 {{ t('Encoding and line endings…') }}</button>
      <div class="row-menu-rule"></div>
      <button class="row-menu-item" v-if="localMenu.rows.length <= 1" @click="runLocalMenu('rename')">{{ t('Rename') }}</button>
      <button class="row-menu-item" @click="runLocalMenu('delete')">{{ t('Delete') }}</button>
    </div>

    <!-- Bookmarks: a place on this server, with the Nextcloud folder that goes with it. -->
    <div v-if="bookmarkMenu.open" class="row-menu-veil" @click="bookmarkMenu.open = false"></div>
    <div v-if="bookmarkMenu.open" class="row-menu bookmark-menu" :style="{ left: bookmarkMenu.x + 'px', top: bookmarkMenu.y + 'px' }" @click.stop>
      <div class="row-menu-head">★ {{ t('Bookmarks') }}</div>
      <div v-for="(b, i) in currentBookmarks" :key="i" class="bookmark-row">
        <button class="row-menu-item" @click="goBookmark(b)" :title="b.remote + (b.local ? '  ⇄  ' + b.local : '')">{{ b.name || b.remote }}</button>
        <button class="btn xs ib" :title="t('Remove')" :aria-label="t('Remove')" @click="removeBookmark(i)">✕</button>
      </div>
      <p class="dim tiny" v-if="!currentBookmarks.length" style="padding: 4px 10px">{{ t('No bookmarks yet.') }}</p>
      <div class="row-menu-rule"></div>
      <button class="row-menu-item" @click="addBookmark()">＋ {{ t('Add this folder') }}</button>
    </div>

    <!-- Searching the server, from the folder that is open. -->
    <div v-if="searchBox.open" class="drawer-backdrop centred">
      <div class="modal">
        <div class="drawer-head">
          <span class="ic big">🔍</span>
          <div><strong>{{ t('Search on the server') }}</strong><div class="dim mono">{{ searchBox.path }}</div></div>
          <span class="spacer"></span>
          <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click="closeSearch()"><svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
        </div>
        <div class="drawer-body">
          <div class="fl-row">
            <input ref="searchInput" v-model="searchBox.pattern" class="grow mono" :placeholder="t('Name, or a pattern such as *.conf')" @keyup.enter="runSearch()">
            <button class="btn primary" :disabled="searchBox.busy || !searchBox.pattern.trim()" @click="runSearch()">{{ t('Search') }}</button>
          </div>
          <p class="dim tiny">{{ t('Looks in this folder and every folder under it. Letter case is ignored.') }}</p>
          <p class="dim tiny" v-if="searchBox.busy">⏳ {{ t('Searching…') }} <button class="btn xs" @click="stopSearch()">{{ t('Stop') }}</button></p>
          <table class="grid compact" v-if="searchBox.results.length">
            <tbody>
              <tr v-for="r in searchBox.results" :key="r.path" class="search-hit" @click="goSearchHit(r)">
                <td><span class="nm mono">{{ r.directory ? '📁' : '📄' }} {{ r.path }}</span></td>
              </tr>
            </tbody>
          </table>
          <p class="dim tiny" v-if="searchBox.done && !searchBox.results.length">{{ t('Nothing was found.') }}</p>
          <p class="dim tiny" v-if="searchBox.more">{{ t('Only the first {n} are shown. Narrow the search to see the rest.', {n: searchBox.results.length}) }}</p>
        </div>
        <div class="drawer-foot">
          <span class="dim tiny">{{ t('Click a result to open its folder.') }}</span>
          <span class="spacer"></span>
          <button class="btn sm" @click="closeSearch()">{{ t('Close') }}</button>
        </div>
      </div>
    </div>

    <!-- ============ ping one device from the list ============ -->
    <div v-if="pingBox.open" class="drawer-backdrop centred topmost" @click.self="pingBox.open = false">
      <div class="modal narrow short">
        <div class="drawer-head">
          <span class="ic big">📡</span>
          <div>
            <strong>{{ pingBox.device ? (pingBox.device.name || pingBox.device.ip) : '' }}</strong>
            <div class="dim mono">{{ pingBox.device ? pingBox.device.ip : '' }}</div>
          </div>
        </div>
        <div class="drawer-body">
          <p v-if="pingBox.busy" class="dim">{{ t('Waiting for a reply…') }}</p>
          <p v-else-if="pingBox.error" class="finding warn"><span>{{ pingBox.error }}</span></p>
          <template v-else-if="pingBox.result">
            <div v-for="(f,i) in (pingBox.result.findings || [])" :key="i" class="finding" :class="f.level">
              <span class="area">{{ f.area }}</span><span>{{ f.text }}</span>
            </div>
            <div class="kv" v-if="pingBox.result.stats && pingBox.result.stats.sent">
              <div><span>{{ t('Sent') }}</span><code>{{ pingBox.result.stats.sent }}</code></div>
              <div><span>{{ t('Received') }}</span><code>{{ pingBox.result.stats.received }}</code></div>
              <div><span>{{ t('Loss') }}</span><code>{{ pingBox.result.stats.loss }}%</code></div>
              <div v-if="pingBox.result.stats.avg"><span>{{ t('Average') }}</span><code>{{ pingBox.result.stats.avg }} ms</code></div>
            </div>
            <pre class="raw" v-if="pingBox.result.output">{{ pingBox.result.output }}</pre>
          </template>
        </div>
        <div class="drawer-foot">
          <span class="spacer"></span>
          <button class="btn sm" :disabled="pingBox.busy" @click="pingDevice(pingBox.device)">{{ t('Again') }}</button>
          <button class="btn primary" @click="pingBox.open = false">{{ t('Close') }}</button>
        </div>
      </div>
    </div>

    <!-- ============ one right-button menu for the whole app (as in EditBase) ============
         The native menu is refused everywhere inside NetBase (onRootCtxMenu),
         except inside an xterm terminal, which needs the right button for paste.
         In its place this menu offers only what the spot already offers by other
         means: a device row's own actions, a result's save and copy, and the
         usual cut/copy/paste/select-all in a place to type. -->
    <div v-if="nbctx.open" class="nb-ctx-back" @mousedown="ctxmClose" @contextmenu.prevent="ctxmClose"></div>
    <div v-if="nbctx.open" class="nb-ctxmenu" :style="{ left: nbctx.x + 'px', top: nbctx.y + 'px' }" @contextmenu.prevent>
      <div class="hd" v-if="nbctx.head">{{ nbctx.head }}</div>
      <template v-for="(it, i) in nbctx.items" :key="i">
        <div v-if="it.sep" class="sep"></div>
        <button v-else class="ci" :class="{danger: it.danger}" :disabled="it.disabled" @click="ctxmRun(it)">
          <span class="ic">{{ it.icon || '' }}</span><span class="lbl">{{ it.label }}</span>
        </button>
      </template>
    </div>

    <!-- ============ text windows (a file, open beside the list) ============ -->
    <!-- The same frame as a device or terminal window: moved, resized, several
         at once. A file you are checking against another file has to be
         readable at the same time as the listing, not instead of it. -->
    <div v-for="w in textWins" :key="w.id" class="devwin text-win" :class="{ dragging: !!drag }"
         :style="{ left: w.x + 'px', top: w.y + 'px', width: w.w + 'px', height: w.h + 'px', zIndex: w.z }"
         @mousedown="focusWindow(w)">
      <div class="devwin-head" @mousedown.prevent="startDrag(w, $event)">
        <span class="ic">📄</span>
        <strong class="nm">{{ w.name }}<template v-if="textChanged(w)"> ●</template></strong>
        <span class="dim mono tiny addr">{{ w.where ? w.where + ' · ' : '' }}{{ w.path }}</span>
        <span class="spacer"></span>
        <span class="dim tiny">{{ w.encoding }} · {{ w.newline === 'crlf' ? 'CRLF' : 'LF' }} · {{ fmtBytes(w.bytes) }}</span>
        <button class="btn xs ib" :title="t('Reload')" :aria-label="t('Reload')" @click.stop="reloadText(w)">
          <svg viewBox="0 0 24 24"><path d="M20.5 13.5A8.5 8.5 0 1 1 18 6.4L21.5 9.5"/><path d="M21.5 4v5.5H16"/></svg>
        </button>
        <button class="btn xs ib" v-if="!narrow" :title="t('Fill the screen')" :aria-label="t('Fill the screen')" @click.stop="toggleFull(w)">
          <svg viewBox="0 0 24 24"><path d="M14.5 3.5H20.5V9.5"/><path d="M9.5 20.5H3.5V14.5"/><path d="M20.5 3.5L13.5 10.5"/><path d="M3.5 20.5L10.5 13.5"/></svg>
        </button>
        <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click.stop="closeText(w)">
          <svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg>
        </button>
      </div>
      <textarea v-model="w.text" class="text-body mono" spellcheck="false"></textarea>
      <div class="devwin-foot">
        <span class="dim tiny" v-if="w.note">{{ w.note }}</span>
        <span class="dim tiny" v-else-if="textChanged(w)">{{ t('Changed — not saved yet') }}</span>
        <span class="spacer"></span>
        <button class="btn sm primary" :disabled="w.saving || !textChanged(w)" :class="{working: w.saving}" @click="saveText(w)">{{ t('Save') }}</button>
      </div>
      <div class="devwin-grip" @mousedown.prevent.stop="startResize(w, $event)"></div>
    </div>

    <!-- ============ terminal windows (SSH and Telnet) ============ -->
    <!-- The same frame as a device window: moved, resized, several at once, and
         open beside the list rather than instead of it. -->
    <div v-for="w in terms" :key="w.id" class="devwin term-win" :class="{ dragging: !!drag }"
         :style="{ left: w.x + 'px', top: w.y + 'px', width: w.w + 'px', height: w.h + 'px', zIndex: w.z }"
         @mousedown="focusWindow(w)">
      <div class="devwin-head" @mousedown.prevent="startDrag(w, $event)">
        <span class="ic">🖳</span>
        <strong class="nm">{{ w.kind === 'shell' ? t('Shell') : (w.kind === 'telnet' ? 'Telnet' : 'SSH') }}<template v-if="w.kind !== 'shell'"> · {{ w.host }}</template></strong>
        <span class="dim mono tiny addr">{{ w.kind === 'shell' ? t('This server') : (w.prompt || (w.user ? w.user + '@' + w.host : w.host + ':' + w.port)) }}</span>
        <span class="spacer"></span>
        <button class="btn xs ib" :title="t('Clear')" :aria-label="t('Clear')" @click.stop="clearTerm(w)">
          <svg viewBox="0 0 24 24"><path d="M4 7h16"/><path d="M9.5 7V4.5h5V7"/><path d="M6.5 7l1 13h9l1-13"/></svg>
        </button>
        <button class="btn xs ib" v-if="!narrow" :title="t('Fill the screen')" :aria-label="t('Fill the screen')" @click.stop="toggleFull(w)">
          <svg viewBox="0 0 24 24"><path d="M14.5 3.5H20.5V9.5"/><path d="M9.5 20.5H3.5V14.5"/><path d="M20.5 3.5L13.5 10.5"/><path d="M3.5 20.5L10.5 13.5"/></svg>
        </button>
        <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click.stop="closeTerm(w)">
          <svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg>
        </button>
      </div>
      <!-- A word about what just happened, inside this window. The app's own
           banner sits across the top of everything, which is the wrong place
           for something only this terminal did. -->
      <div v-if="w.toast" class="devwin-toast" :class="w.toast.kind" @click="w.toast = null">{{ w.toast.text }}</div>
      <!-- The same copy-and-paste row a device window has, for the screen
           terminals (SSH and the local shell). The line-at-a-time Telnet
           console has its own input, so it keeps out of this. -->
      <div class="devwin-bar term-bar" v-if="w.kind === 'ssh' || w.kind === 'shell'" @mousedown.stop>
        <button class="btn xs" :title="t('Copy whatever is selected, or the whole screen if nothing is')" @mousedown.prevent @click.stop="copyTerm(w)">
          <span class="ic"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></span><span class="lb">{{ t('Copy') }}</span>
        </button>
        <button class="btn xs" :title="t('Paste the clipboard into the terminal')" @mousedown.prevent @click.stop="pasteTerm(w)">
          <span class="ic"><svg viewBox="0 0 24 24"><path d="M9 4.5H7A1.5 1.5 0 0 0 5.5 6v13A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V6A1.5 1.5 0 0 0 17 4.5h-2"/><rect x="9" y="2.5" width="6" height="3.5" rx="1"/><path d="M8.5 12h7"/><path d="M8.5 15.5h4.5"/></svg></span><span class="lb">{{ t('Paste') }}</span>
        </button>
        <!-- Meta onward lives in this menu, so the row stays a single line.
             An armed Meta or Ctrl still shows on the button itself, which is
             the one thing that must be visible while the menu is shut. -->
        <span class="term-menu-wrap">
          <button class="btn xs" :class="{active: w.meta || w.ctrl || w.keyMenu}" :title="t('Keys, and the terminal font')" @mousedown.prevent @click.stop="toggleKeyMenu(w, $event)">
            <span class="ic"><svg viewBox="0 0 24 24"><rect x="3.5" y="6.5" width="17" height="11" rx="2"/><path d="M7.5 10.5h2"/><path d="M11.5 10.5h5"/><path d="M7.5 14h9"/></svg></span><span class="lb">{{ t('Keys') }}</span>
          </button>
          <div v-if="w.keyMenu" class="term-menu-veil" @click.stop="w.keyMenu = false" @contextmenu.prevent="w.keyMenu = false"></div>
          <div v-if="w.keyMenu" class="term-menu" :style="{ left: w.menuX + 'px', top: w.menuY + 'px' }" @mousedown.stop @click.stop>
            <div class="term-menu-head">{{ t('Send a key') }}</div>
            <div class="term-menu-keys">
              <button class="btn xs key wide" :class="{active: w.meta}" :title="t('Send the next key with Meta (Alt) held down')" @mousedown.prevent @click="toggleMeta(w)">{{ t('Meta') }}</button>
              <button class="btn xs key wide" :class="{active: w.ctrl}" :title="t('Send the next key with Ctrl held down')" @mousedown.prevent @click="toggleCtrl(w)">{{ t('Ctrl') }}</button>
              <button class="btn xs key" :title="t('Send Escape')" @mousedown.prevent @click="sendKey(w, 'esc')">Esc</button>
              <button class="btn xs key" :title="t('Send a Tab, to complete a name')" @mousedown.prevent @click="sendKey(w, 'tab')">Tab</button>
              <button class="btn xs key" :title="t('Interrupt what is running (Ctrl+C)')" @mousedown.prevent @click="sendKey(w, 'intr')">^C</button>
              <button class="btn xs key" :title="t('End of input (Ctrl+D)')" @mousedown.prevent @click="sendKey(w, 'eof')">^D</button>
              <button class="btn xs key" :title="t('Suspend what is running (Ctrl+Z)')" @mousedown.prevent @click="sendKey(w, 'susp')">^Z</button>
              <button class="btn xs key" :title="t('Clear the screen (Ctrl+L)')" @mousedown.prevent @click="sendKey(w, 'clear')">^L</button>
              <button class="btn xs key" :title="t('Search the command history (Ctrl+R)')" @mousedown.prevent @click="sendKey(w, 'search')">^R</button>
            </div>
          </div>
        </span>
        <!-- The size is set here, while looking at the screen it changes. The
             face itself is chosen once, and lives in Settings. -->
        <span class="term-sizer">
          <button class="btn xs ib" :title="t('Smaller')" :aria-label="t('Smaller')" :disabled="settings.termFontSize <= 9" @mousedown.prevent @click.stop="stepTermSize(-1)"><svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg></button>
          <span class="term-size mono">{{ settings.termFontSize }}px</span>
          <button class="btn xs ib" :title="t('Larger')" :aria-label="t('Larger')" :disabled="settings.termFontSize >= 24" @mousedown.prevent @click.stop="stepTermSize(1)"><svg viewBox="0 0 24 24"><path d="M12 5v14"/><path d="M5 12h14"/></svg></button>
        </span>
        <span class="spacer"></span>
        <button class="btn xs" :title="t('Save the screen as a picture')" @mousedown.prevent @click.stop="shootTerm(w)">
          <span class="ic"><svg viewBox="0 0 24 24"><path d="M3.5 8.5A1.5 1.5 0 0 1 5 7h2l1.2-2h7.6L17 7h2a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/><circle cx="12" cy="12.7" r="3.4"/></svg></span><span class="lb">{{ t('Save screen') }}</span>
        </button>
        <button class="btn xs" :title="t('Copy the whole screen, including what has scrolled off')" @mousedown.prevent @click.stop="copyTerm(w, true)">
          <span class="ic"><svg viewBox="0 0 24 24"><path d="M4 6.5h16"/><path d="M4 12h16"/><path d="M4 17.5h10"/></svg></span><span class="lb">{{ t('Copy all') }}</span>
        </button>
      </div>
      <!-- Telnet asks who you are before it will say anything useful, and PHP
           cannot hold the answer between requests, so it is kept here and sent
           with every line. -->
      <div class="term-signin" v-if="w.kind === 'telnet' && !w.signedIn">
        <input v-model="w.user" :placeholder="t('User name')" autocomplete="off" spellcheck="false" @keyup.enter="signInTerm(w)">
        <input v-model="w.password" type="password" :placeholder="t('Password')" autocomplete="off" @keyup.enter="signInTerm(w)">
        <button class="btn sm primary" :disabled="w.busy" @click="signInTerm(w)">{{ w.busy ? t('Connecting…') : t('Connect') }}</button>
        <span class="dim tiny">{{ t('Leave both empty if the device does not ask.') }}</span>
      </div>
      <!-- SSH gets a screen, not a transcript: one connection stays open and
           the far end draws on it, so vi, top and a password prompt all work
           exactly as they do at the machine itself. -->
      <div class="term-screen" v-if="w.kind === 'ssh' || w.kind === 'shell'" :ref="'screen' + w.id"></div>
      <div class="term-body" v-else :ref="'term' + w.id">
        <p class="dim tiny">{{ t('Each line is its own connection: it signs in, sends the line, reads the answer and hangs up. Telnet carries everything in the clear, this window included.') }}</p>
        <div v-for="(l,i) in w.lines" :key="i" :class="'term-line ' + l.kind"><span v-if="l.kind==='cmd'" class="term-prompt">{{ l.prompt }}</span>{{ l.text }}</div>
        <div v-if="w.busy" class="term-line dim">…</div>
      </div>
      <div class="term-input" v-if="w.kind === 'telnet' && w.signedIn">
        <span class="term-prompt mono">{{ termPrompt(w) }}</span>
        <input v-model="w.command" class="mono" autocomplete="off" spellcheck="false" :disabled="w.busy"
               @keydown.enter.prevent="sendTerm(w)" @keydown.up.prevent="termHistory(w, -1)" @keydown.down.prevent="termHistory(w, 1)">
      </div>
      <div class="devwin-grip" @mousedown.prevent.stop="startResize(w, $event)"></div>
    </div>

    <!-- ============ Nextcloud file picker ============ -->
    <div v-if="picker.open" class="drawer-backdrop centred" @click.self="picker.open=false">
      <div class="modal">
        <div class="drawer-head">
          <span class="ic big">📂</span>
          <div><strong>{{ t(picker.title) }}</strong><div class="dim tiny">{{ picker.remote ? t('On the server') : t('Your Nextcloud files') }}</div></div>
          <span class="spacer"></span>
          <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click="picker.open=false"><svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
        </div>
        <div class="drawer-body">
          <div class="path-bar">
            <button class="btn xs" :disabled="picker.remote ? !picker.parent : picker.path===''" @click="pickerOpen(picker.parent || '')">↑ {{ t('Up') }}</button>
            <span class="mono dim">{{ picker.remote ? picker.path : '/' + picker.path }}</span>
          </div>
          <table class="grid compact">
            <tbody>
              <tr v-for="e in picker.entries" :key="e.path" :class="{dir: e.directory}">
                <td>
                  <a v-if="e.directory" href="#" @click.prevent="pickerOpen(e.path)">📁 {{ e.name }}</a>
                  <a v-else href="#" @click.prevent="pickerChoose(e.path)">📄 {{ e.name }}</a>
                </td>
                <td class="mono dim">{{ e.directory ? '' : fmtBytes(e.size) }}</td>
                <td class="dim">{{ e.modified ? ago(e.modified) : '' }}</td>
              </tr>
            </tbody>
          </table>
          <p v-if="!picker.entries.length" class="empty-hint">{{ t('This folder is empty.') }}</p>
        </div>
        <div class="drawer-foot">
          <span class="dim tiny">{{ picker.foldersOnly ? t('Choose the folder you are in, or open another.') : t('Click a file to choose it.') }}</span>
          <span class="spacer"></span>
          <button class="btn sm" @click="picker.open=false">{{ t('Cancel') }}</button>
          <button class="btn primary" v-if="picker.foldersOnly" @click="pickerChoose(picker.path)">{{ t('Use this folder') }}</button>
        </div>
      </div>
    </div>

    <!-- ============ page preview ============ -->
    <div v-if="preview.open" class="drawer-backdrop centred" @click.self="closePreview">
      <div class="modal wide">
        <div class="drawer-head">
          <span class="ic big">🖼</span>
          <div>
            <strong>{{ t('Page preview') }}</strong>
            <div class="dim mono tiny">{{ preview.url }}</div>
          </div>
          <span class="spacer"></span>
          <a class="btn sm ib" :href="preview.url" target="_blank" rel="noopener noreferrer" :title="t('Only works from inside that network')" :aria-label="t('Only works from inside that network')"><svg viewBox="0 0 24 24"><path d="M14 4h6v6"/><path d="M20 4l-8.5 8.5"/><path d="M18 14.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4.5"/></svg></a>
          <button class="btn sm" :disabled="preview.loading" @click="reloadPreview">{{ t('Reload') }}</button>
          <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click="closePreview"><svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
        </div>
        <div class="drawer-body preview-body">
          <p v-if="preview.loading" class="dim centred-text">{{ t('Rendering the page on the server…') }}</p>
          <p v-if="preview.error" class="empty-hint">⚠ {{ preview.error }}</p>
          <img v-show="!preview.loading && !preview.error" :src="preview.src" class="preview-shot" @load="preview.loading=false" @error="previewFailed" :alt="t('Page preview')">
        </div>
        <div class="drawer-foot">
          <label class="opt"><input type="checkbox" v-model="preview.full" @change="reloadPreview"> {{ t('Whole page, not just the first screen') }}</label>
          <span class="spacer"></span>
          <button class="btn primary" @click="closePreview">{{ t('Close') }}</button>
        </div>
      </div>
    </div>

    <!-- ============ saved connection editor ============ -->
    <div v-if="keyAsk" class="drawer-backdrop centred topmost">
      <div class="modal narrow short">
        <div class="drawer-head">
          <span class="ic big">🔑</span>
          <div><strong>{{ t('RegiBase master key') }}</strong><div class="dim">{{ t('Held for this browser session only.') }}</div></div>
        </div>
        <div class="drawer-body">
          <p class="dim">{{ t('Enter the RegiBase master key to use this connection. It is never stored: close the browser and it is gone.') }}</p>
          <input v-model="keyAskValue" type="password" class="grow mono" autocomplete="off" :placeholder="t('RegiBase master key')" @keyup.enter="unlockFromAsk()">
        </div>
        <div class="drawer-foot">
          <span class="spacer"></span>
          <button class="btn sm" @click="keyAsk=false; keyAskValue=''">{{ t('Cancel') }}</button>
          <button class="btn primary" :disabled="!keyAskValue || busy.connsetup" @click="unlockFromAsk()">{{ t('Unlock') }}</button>
        </div>
      </div>
    </div>

    <div v-if="connSetupModal" class="drawer-backdrop centred over-dialog" @click.self="connSetupModal=false">
      <div class="modal">
        <div class="drawer-head">
          <span class="ic big">🗄️</span>
          <div><strong>{{ t('Connection list for SSH, Telnet, FTP, SFTP and SCP') }}</strong><div class="dim">{{ t('Kept in RegiBase, in a collection of your own.') }}</div></div>
          <span class="spacer"></span>
          <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click="connSetupModal=false"><svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
        </div>
        <div class="drawer-body">
          <p class="note-line" v-if="connSetup && !connSetup.ready">
            {{ t('Connections used to be kept by NetBase itself. They are kept in RegiBase now, and any that were saved before this version are gone — please enter them again. A password there is sealed with your own master key, which this server never holds.') }}
          </p>
          <p class="dim" v-if="!connSetup">{{ t('Reading…') }}</p>
          <template v-else-if="!connSetup.available">
            <p class="note-line">{{ t('RegiBase is not installed on this server, so there is nowhere to keep a connection. You can still reach a server by typing its details each time.') }}</p>
          </template>
          <template v-else-if="!connSetup.encrypted">
            <p class="note-line">{{ t('Set a master key in RegiBase first. Without one, a password would be stored as plain text.') }}</p>
          </template>
          <template v-else>
            <h3>{{ t('RegiBase master key') }}</h3>
            <p class="dim">{{ t('Held for this browser session only and never stored — not in these settings, not anywhere on this server.') }}</p>
            <template v-if="!connSetup.unlocked">
              <p class="dim tiny">{{ t('Enter the master key to change these settings') }}</p>
              <div class="fl-row">
                <input v-model="connMaster" type="password" class="grow mono" autocomplete="new-password" :placeholder="t('RegiBase master key')" @keyup.enter="unlockConns()">
                <button class="btn sm" :disabled="!connMaster || busy.connsetup" @click="unlockConns()">{{ t('Unlock') }}</button>
              </div>
            </template>
            <button class="btn sm" v-else @click="lockConns()">{{ t('Forget it now') }}</button>

            <p class="dim tiny">{{ t('Each kind is kept in its own collection. Choosing the same collection for several kinds is perfectly fine — SSH and SCP are usually the same list.') }}</p>
            <p class="note-line" v-if="!connSetup.unlocked">{{ t('Changing where connections are kept needs the master key. You will be asked for it when you save.') }}</p>

            <!-- Four kinds, four tabs, two to a row. Stacked one under another
                 the dialog ran far past the bottom of the screen and the one
                 being worked on was never wholly in view; behind a single
                 selector, three of the four were invisible and there was no
                 telling what was set up. The tabs say both at once: which one
                 is open, and which of the others still need doing. -->
            <div class="set-tabs" role="tablist">
              <button v-for="(g, key) in (connSetup.groups || {})" :key="key"
                      class="set-tab" :class="{active: connGroup === key}"
                      role="tab" :aria-selected="connGroup === key" :title="t(g.label)"
                      @click="connGroup = key">
                {{ t(g.label) }}<span class="dot-todo" :class="{gone: g.gone}" v-if="!g.ready" :title="g.gone ? t('its collection is gone') : t('not set up yet')"></span>
              </button>
            </div>

            <section class="set-group" v-for="(g, key) in (connSetup.groups || {})" :key="key" v-show="connGroup === key">
              <h3>{{ t(g.label) }} <span class="dim tiny" v-if="!g.ready">— {{ g.gone ? t('its collection is gone') : t('not set up yet') }}</span></h3>
              <p class="note-line" v-if="g.gone">{{ t('The RegiBase collection this was kept in has been deleted. Choose another one below, or make a new one — the connections that were in it are gone with it.') }}</p>
              <label class="fl">
                <span class="fl-label">{{ t('RegiBase collection') }}</span>
                <select :value="g.collection || 0" @change="setConnCollection(key, $event.target.value)">
                  <option :value="0">{{ t('Not chosen yet') }}</option>
                  <option v-for="c in (connSetup.collections || [])" :key="c.id" :value="c.id">{{ c.name }} — {{ c.records }}</option>
                </select>
              </label>
              <div class="fl-row">
                <input v-model="connNewName[key]" class="grow" :placeholder="t('Name for a new collection')">
                <button class="btn sm" @click="makeConnCollection(key)">{{ t('Create new') }}</button>
              </div>
              <template v-if="g.collection">
                <h4>{{ t('Field assignment') }}</h4>
                <p class="dim tiny">{{ t('Tell NetBase which field to use for each part of a connection. Only the host is required; anything left unset is not stored.') }}</p>
                <div class="map-grid">
                  <label class="fl" v-for="(meta, slot) in connSetup.slots" :key="slot">
                    <span class="fl-label">{{ t(meta.label) }}<span v-if="meta.secret"> 🔒</span></span>
                    <select :value="connMapValue(key, slot)" @change="setConnMap(key, slot, $event.target.value)">
                      <option value="">{{ t('Not stored') }}</option>
                      <option v-for="f in connFieldsFor(key, meta.secret)" :key="f.key" :value="f.key">{{ f.label || f.key }}</option>
                    </select>
                  </label>
                </div>
                <div class="fl-row">
                  <span class="spacer"></span>
                  <button class="btn primary" :disabled="busy.connsetup" @click="saveConnMapping(key)">{{ t('Save') }}</button>
                </div>
              </template>
            </section>
            <p class="dim tiny">{{ t('The marked ones can only be matched to a field RegiBase treats as secret, so a password is never written in the clear.') }}</p>
          </template>
        </div>
        <div class="drawer-foot">
          <span class="spacer"></span>
          <button class="btn sm" @click="connSetupModal=false">{{ t('Close') }}</button>
        </div>
      </div>
    </div>

    <div v-if="connModal" class="drawer-backdrop centred">
      <div class="modal narrow">
        <div class="drawer-head">
          <span class="ic big">🔗</span>
          <div><strong>{{ connForm.id ? t('Edit connection') : t('New connection') }}</strong><div class="dim">{{ t('Saved for your account only. The password is encrypted on the server and never sent back to the browser.') }}</div></div>
          <span class="spacer"></span>
          <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click="connModal=false"><svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
        </div>
        <div class="drawer-body">
          <p class="note-line" v-if="connSetup && !connSetup.ready">
            {{ t('There is nowhere to keep this yet.') }}
            <button class="btn xs" @click="openConnSetup()">{{ t('Choose where') }}</button>
          </p>
          <p class="note-line" v-else-if="connSetup && !connSetup.unlocked">
            {{ t('The RegiBase master key is needed before a password can be saved.') }}
            <button class="btn xs" @click="keyAsk = true">{{ t('Enter it') }}</button>
          </p>
          <label class="fl"><span class="fl-label">{{ t('Type') }}</span>
            <select v-model="connForm.kind" @change="connKindChanged">
              <option v-for="(k,id) in offeredKinds" :key="id" :value="id">{{ t(k.label) }}</option>
            </select>
          </label>
          <label class="fl"><span class="fl-label">{{ t('Name') }}</span><input v-model="connForm.name" :placeholder="t('Office file server')"></label>
          <div class="fl-row">
            <label class="fl grow"><span class="fl-label">{{ t('Host') }}</span><input v-model="connForm.host" placeholder="server.example.com"></label>
            <label class="fl short"><span class="fl-label">{{ t('Port') }}</span><input v-model.number="connForm.port" type="number" min="1" max="65535"></label>
          </div>
          <!-- A mail account has two of these, one for each direction. Naming
               them both "Encryption" left the reader to guess which was which. -->
          <label class="fl" v-if="connModes.length > 1"><span class="fl-label">{{ connForm.kind==='imap' || connForm.kind==='pop3' ? t('Incoming encryption') : t('Encryption') }}</span>
            <select v-model="connForm.mode">
              <option v-for="m in connModes" :key="m" :value="m">{{ t(modeLabel(m)) }}</option>
            </select>
          </label>
          <label class="fl" v-if="connForm.kind==='sftp' || connForm.kind==='ssh'"><span class="fl-label">{{ t('Sign in with') }}</span>
            <select v-model="connForm.authType">
              <option value="password">{{ t('Password') }}</option>
              <option value="key">{{ t('Private key') }}</option>
            </select>
          </label>
          <div class="fl-row">
            <label class="fl grow"><span class="fl-label">{{ t('User name') }}</span><input v-model="connForm.username" autocomplete="off"></label>
            <label class="fl grow" v-if="connForm.authType !== 'key'"><span class="fl-label">{{ connForm.id && connForm.hasSecret ? t('Password (leave blank to keep)') : t('Password') }}</span><input v-model="connForm.secret" type="password" autocomplete="new-password"></label>
            <label class="fl grow" v-else><span class="fl-label">{{ t('Key passphrase (if any)') }}</span><input v-model="connForm.passphrase" type="password" autocomplete="new-password"></label>
          </div>
          <template v-if="connForm.authType === 'key'">
            <label class="fl"><span class="fl-label">{{ t('Key file in your Nextcloud files') }}</span>
              <span class="with-button">
                <input v-model="connForm.privateKeyPath" class="mono" placeholder="Keys/id_ed25519">
                <button class="btn sm" @click="pickFile(t('Choose a key file'), (p) => { connForm.privateKeyPath = p; }, false, settings.keyFolder)">📂 {{ t('Browse…') }}</button>
              </span>
            </label>
            <p class="dim">{{ t('Give the path of the private key inside your own Nextcloud files — the one without .pub. The server reads it when you save; the key itself never passes through the browser. Or paste it below instead.') }}</p>
            <label class="fl"><span class="fl-label">{{ connForm.id && connForm.hasSecret ? t('Private key (leave blank to keep)') : t('Private key (paste)') }}</span>
              <textarea v-model="connForm.privateKey" rows="4" class="mono tiny" placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"></textarea>
            </label>
          </template>
          <!-- The sending half of a mail account. One address is one record, so
               the fields above are where it is read and these are where it is
               sent from; the user name and password above serve both. -->
          <template v-if="connForm.kind==='imap' || connForm.kind==='pop3'">
            <p class="dim">{{ t('The fields above are where this address is read. Below is where it sends from — the same user name and password.') }}</p>
            <div class="fl-row">
              <label class="fl grow"><span class="fl-label">{{ t('Outgoing server (blank if the same)') }}</span><input v-model="connForm.sendHost" placeholder="smtp.example.com"></label>
              <label class="fl short"><span class="fl-label">{{ t('Outgoing port') }}</span><input v-model.number="connForm.sendPort" type="number" min="1" max="65535"></label>
            </div>
            <label class="fl"><span class="fl-label">{{ t('Outgoing encryption') }}</span>
              <select v-model="connForm.sendMode">
                <option value="starttls">STARTTLS</option>
                <option value="tls">SSL/TLS</option>
                <option value="none">{{ t('No encryption') }}</option>
              </select>
            </label>
          </template>
          <label class="fl" v-if="connForm.kind==='smtp' || connForm.kind==='imap' || connForm.kind==='pop3'"><span class="fl-label">{{ t('Sender address') }}</span><input v-model="connForm.from" placeholder="notify@example.com"></label>
          <label class="fl" v-if="connForm.kind==='ftp' || connForm.kind==='sftp'"><span class="fl-label">{{ t('Start folder') }}</span><input v-model="connForm.path" class="mono" placeholder="/"></label>
          <label class="opt" v-if="connForm.kind==='ftp'"><input type="checkbox" v-model="connForm.passive"> {{ t('Passive mode (usually right)') }}</label>
          <label class="fl"><span class="fl-label">{{ t('Notes') }}</span><textarea v-model="connForm.notes" rows="2"></textarea></label>
          <p v-if="connNote" class="note-line">{{ connNote }}</p>
        </div>
        <div class="drawer-foot">
          <button class="btn danger sm" v-if="connForm.id" @click="deleteConn(connForm)">{{ t('Delete') }}</button>
          <span class="spacer"></span>
          <button class="btn sm" @click="connModal=false">{{ t('Cancel') }}</button>
          <button class="btn primary" :disabled="busy.conn" :class="{working: busy.conn}" @click="saveConn">{{ t('Save') }}</button>
        </div>
      </div>
    </div>

    <!-- ============ device drawer ============ -->
    <div v-if="selected" class="drawer-backdrop" @click.self="selected=null">
      <div class="drawer">
        <div class="drawer-head">
          <span class="dv-slot big" v-html="icon(selected)"></span>
          <div>
            <div class="dev-title" :class="{unnamed: !(selected.label || selected.hostname)}">{{ selected.label || selected.hostname || selected.ip }}</div>
          </div>
          <span class="spacer"></span>
          <!-- The whole record, and below, each row on its own: a device is
               quoted into a ticket or a stock list far more often than it is
               read on the screen. -->
          <button class="btn xs ib" :title="t('Copy everything about this device')" :aria-label="t('Copy all')" @click="copyDevice(selected)"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button>
          <button class="btn xs ib" :title="t('Close')" :aria-label="t('Close')" @click="selected=null"><svg viewBox="0 0 24 24"><path d="M18 6L6 18"/><path d="M6 6l12 12"/></svg></button>
        </div>
        <div class="drawer-body">
          <div class="kv">
            <!-- Name first, and as a bordered field so it is clearly the one
                 thing here you fill in yourself; then the address, MAC and
                 vendor, top to bottom. -->
            <div class="kv-edit"><span>{{ t('Name') }}</span>
              <input v-if="allowed('scan')" class="kv-input" v-model="editLabel" :placeholder="selected.hostname || selected.ip" :title="t('A name you give this device. It is kept against the device (its MAC) and shown in place of the obtained name, so you can tell a device apart even when it reports no name of its own.')">
              <code v-else>{{ selected.label || '—' }}</code>
            </div>
            <div><span>{{ t('IPv4') }} / {{ t('Netmask') }}</span><code>{{ selected.ip }}<span class="dim" v-if="netmaskFor(selected)"> / {{ netmaskFor(selected) }}</span></code><button class="btn xs ib copy-one" :title="t('Copy this')" :aria-label="t('Copy this')" @click="copyField(t('IPv4'), selected.ip)"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button></div>
            <div><span>{{ t('MAC address') }}</span><code>{{ selected.mac || t('no MAC') }}</code><button v-if="selected.mac" class="btn xs ib copy-one" :title="t('Copy this')" :aria-label="t('Copy this')" @click="copyField(t('MAC address'), selected.mac)"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button></div>
            <div v-if="selected.wakeMac && selected.wakeMac !== selected.mac"><span>{{ t('MAC for Wake-on-LAN') }}</span><code>{{ selected.wakeMac }}</code><button class="btn xs ib copy-one" :title="t('Copy this')" :aria-label="t('Copy this')" @click="copyField(t('MAC for Wake-on-LAN'), selected.wakeMac)"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button></div>
            <div><span>{{ t('Vendor') }}</span><code>{{ vendorText(selected) }}</code><button class="btn xs ib copy-one" :title="t('Copy this')" :aria-label="t('Copy this')" @click="copyField(t('Vendor'), vendorText(selected))"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button></div>
            <div><span>{{ t('Reported name') }}</span><code>{{ selected.hostname || '—' }}<span class="dim src-tag" v-if="selected.hostname && nameSource(selected)"> · {{ nameSource(selected) }}</span></code><button class="btn xs ib copy-one" :title="t('Copy this')" :aria-label="t('Copy this')" @click="copyField(t('Reported name'), selected.hostname)"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button></div>
            <div v-if="selected.workgroup"><span>{{ t('Workgroup') }}</span><code>{{ selected.workgroup }}</code><button class="btn xs ib copy-one" :title="t('Copy this')" :aria-label="t('Copy this')" @click="copyField(t('Workgroup'), selected.workgroup)"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button></div>
            <div><span>{{ t('Open ports') }}</span><code>
              <template v-for="(p,i) in selected.ports" :key="p">
                <a v-if="portLink(selected, p)" href="#" :title="portLink(selected, p).title" @click.prevent="openDeviceWindow(selected, p)">{{ p }}</a>
                <a v-else-if="portTool(selected, p)" href="#" :title="portTool(selected, p).title" @click.prevent="openPortTool(selected, p)">{{ p }}</a>
                <span v-else>{{ p }}</span><span v-if="i < selected.ports.length - 1">, </span>
              </template>
              <span v-if="!selected.ports.length">—</span>
            </code><button class="btn xs ib copy-one" :title="t('Copy this')" :aria-label="t('Copy this')" @click="copyField(t('Open ports'), selected.ports.join(', '))"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button></div>
            <div><span>{{ t('Found by') }}</span><code>{{ selected.sources.join(', ') }}</code><button class="btn xs ib copy-one" :title="t('Copy this')" :aria-label="t('Copy this')" @click="copyField(t('Found by'), selected.sources.join(', '))"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button></div>
            <div><span>{{ t('First seen') }}</span><code>{{ stamp(selected.firstSeen) }}</code><button class="btn xs ib copy-one" :title="t('Copy this')" :aria-label="t('Copy this')" @click="copyField(t('First seen'), stamp(selected.firstSeen))"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button></div>
            <div><span>{{ t('Last seen') }}</span><code>{{ stamp(selected.lastSeen) }}</code><button class="btn xs ib copy-one" :title="t('Copy this')" :aria-label="t('Copy this')" @click="copyField(t('Last seen'), stamp(selected.lastSeen))"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button></div>
            <div v-if="selected.extra && selected.extra.mdns"><span>mDNS</span><code>{{ selected.extra.mdns }}</code><button class="btn xs ib copy-one" :title="t('Copy this')" :aria-label="t('Copy this')" @click="copyField('mDNS', selected.extra.mdns)"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button></div>
            <div v-if="selected.extra && selected.extra.rdns"><span>{{ t('Reverse DNS') }}</span><code>{{ selected.extra.rdns }}</code><button class="btn xs ib copy-one" :title="t('Copy this')" :aria-label="t('Copy this')" @click="copyField(t('Reverse DNS'), selected.extra.rdns)"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button></div>
            <div v-if="selected.extra && selected.extra.ssdp"><span>SSDP</span><code class="wrap">{{ selected.extra.ssdp }}</code><button class="btn xs ib copy-one" :title="t('Copy this')" :aria-label="t('Copy this')" @click="copyField('SSDP', selected.extra.ssdp)"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button></div>
          </div>
          <template v-if="allowed('scan')">
            <div class="fl"><span class="fl-label">{{ t('Type') }}</span>
              <div class="type-pick">
                <select v-if="editType !== customType" v-model="editType" :aria-label="t('Type')" @change="focusOwnType($event)"><optgroup v-for="cg in typeOptions" :key="cg.label" :label="cg.label"><option v-for="o in cg.items" :key="o.v" :value="o.v">{{ o.label }}</option></optgroup><option :value="customType">{{ t('Other (enter your own)') }}</option></select>
                <span v-else class="type-own">
                  <input v-model="editTypeText" maxlength="32" :placeholder="t('Enter a type')" :aria-label="t('Enter a type')" @keydown.esc.stop="editType = typeBack(selected.type)">
                  <button type="button" class="btn xs ib type-back" :title="t('Choose from the list')" :aria-label="t('Choose from the list')" @click="editType = typeBack(selected.type)"><svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></button>
                </span>
              </div>
            </div>
            <!-- Chosen like the type: from the list (the owner's presets and whatever has
                 already been written here), or typed under "Other". -->
            <div class="fl" v-for="f in whereFields" :key="f.key"><span class="fl-label">{{ t(f.label) }}</span>
              <div class="type-pick">
                <select v-if="!whereOwn[f.key]" :value="editWhere[f.key]" :class="{unset: !editWhere[f.key]}" :aria-label="t(f.label)" @change="pickWhere(f.key, $event)">
                  <option value="">{{ t('Not set') }}</option>
                  <optgroup v-for="g in whereChoices(f, editWhere[f.key])" :key="g.label" :label="g.label"><option v-for="o in g.items" :key="o.v" :value="o.v">{{ o.label }}</option></optgroup>
                  <option :value="customType">{{ t('Other (enter your own)') }}</option>
                </select>
                <span v-else class="type-own">
                  <input v-model="editWhere[f.key]" maxlength="255" :placeholder="t(f.hint)" :aria-label="t(f.label)" @keydown.esc.stop="whereOwn[f.key] = false">
                  <button type="button" class="btn xs ib type-back" :title="t('Choose from the list')" :aria-label="t('Choose from the list')" @click="whereOwn[f.key] = false"><svg viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></button>
                </span>
              </div>
            </div>
            <label class="fl"><span class="fl-label">{{ t('Notes') }}</span><textarea v-model="editNotes" rows="2"></textarea></label>
            <label class="fl"><span class="fl-label">{{ t('MAC for Wake-on-LAN') }}</span>
              <input v-model="editWakeMac" class="mono" :placeholder="selected.mac || 'aa:bb:cc:dd:ee:ff'" spellcheck="false" autocapitalize="off"></label>
            <p class="dim tiny" v-if="!selected.mac">{{ t('This device\'s own MAC address cannot be seen from here (across a router, or from inside a container). Enter it to wake the device when it is off.') }}</p>
          </template>
          <div class="kv" v-else-if="selected.notes || whereText(selected)">
            <template v-for="f in whereFields" :key="f.key"><div v-if="selected[f.key]"><span>{{ t(f.label) }}</span><code class="wrap">{{ selected[f.key] }}</code></div></template>
            <div v-if="selected.notes"><span>{{ t('Notes') }}</span><code class="wrap">{{ selected.notes }}</code></div>
          </div>
          <div class="drawer-tools">
            <div class="tool-line" v-for="l in webLinks(selected)" :key="l.href">
              <button class="btn sm" v-if="allowed('preview')" @click="openDeviceWindow(selected, l.port)">🖥 {{ l.label }}</button>
              <button class="btn sm ib" v-if="allowed('preview') && status.preview" :title="t('Show the page')" :aria-label="t('Show the page')" @click="showPage(l.href)">🖼</button>
              <a class="btn sm ib" :href="l.href" target="_blank" rel="noopener noreferrer" :title="t('Only works from inside that network')" :aria-label="t('Only works from inside that network')"><svg viewBox="0 0 24 24"><path d="M14 4h6v6"/><path d="M20 4l-8.5 8.5"/><path d="M18 14.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4.5"/></svg></a>
            </div>
          </div>
          <!-- A device on another network answers nothing, so the two
               searches below would report "nothing found" when the truth is
               "never asked". Say which it is, and say what would fix it. -->
          <div class="away-note" v-if="offNetwork(selected)">
            <p><strong>{{ t('This device is not on the same network as the Nextcloud server.') }}</strong>
              {{ t('To connect to its address or scan its ports, the Nextcloud server needs an address on the same network as this device.') }}</p>
            <p>{{ t('Open a console over SSH or similar and run the following command with administrator privileges.') }}</p>
            <div class="away-cmd">
              <code class="mono">{{ joinCommand(selected) }}</code>
              <button class="btn xs ib" :title="t('Copy this')" :aria-label="t('Copy this')" @click="copyField(t('Command'), joinCommand(selected))"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2.2"/><path d="M6 15.5H5.5A2.5 2.5 0 0 1 3 13V5.5A2.5 2.5 0 0 1 5.5 3H13a2.5 2.5 0 0 1 2.5 2.5V6"/></svg></button>
            </div>
            <p class="away-act" v-if="serverAddress && allowed('sshexec')">
              <button class="btn sm" @click="askSsh(serverAddress, 22)">🖳 {{ t('Open an SSH window') }}</button>
            </p>
            <p class="hint">{{ t('Note that the setting is erased when the server restarts.') }}</p>
          </div>
          <div class="drawer-tools device">
            <!-- Asking this one device what a sweep has no time to ask: every
                 port it has, and which of those are really web pages. -->
            <button class="btn sm" v-if="allowed('scan')" :disabled="!!deep.busy || offNetwork(selected)" @click="scanAllPorts(selected)">
              🔎 {{ deep.busy === 'ports' && deep.id === selected.id ? t('Scanning… {done}%', { done: deep.percent }) : t('Scan every port') }}
            </button>
            <button class="btn sm" v-if="allowed('scan')" :disabled="!!deep.busy || !selected.ports.length || offNetwork(selected)" @click="findWebPages(selected)">
              🌐 {{ deep.busy === 'web' && deep.id === selected.id ? t('Looking…') : t('Find web pages') }}
            </button>
            <!-- A device's page is not always on a port the scan noticed, and
                 a maker is free to put it anywhere, so the number can simply
                 be typed. -->
            <span class="port-open" v-if="allowed('preview')" :title="t('Opens a page on this device at a port of your choosing, through this server.')">
              <input v-model="openPort" class="tiny" inputmode="numeric" :placeholder="t('Port')" :aria-label="t('Port')" @keyup.enter="openTypedPort">
              <select v-model="openScheme" :aria-label="t('Protocol')">
                <option value="http">HTTP</option>
                <option value="https">HTTPS</option>
              </select>
              <button class="btn sm" :disabled="!openPortReady" @click="openTypedPort">🖥 {{ t('Open this port') }}</button>
            </span>
            <!-- Through a machine that is always on: whose, is the reader's own
                 saved SSH connection, asked for here and remembered. -->
            <span class="port-open" v-if="(selected.mac || selected.wakeMac) && allowed('wol') && wolMethod === 'ssh'">
              <template v-if="connLocked">
                <input v-model="connMaster" type="password" class="mono" autocomplete="new-password" :placeholder="t('RegiBase master key')" :aria-label="t('RegiBase master key')" @keyup.enter="unlockConns()">
                <button class="btn sm" :disabled="!connMaster || busy.connsetup" @click="unlockConns()">{{ t('Unlock') }}</button>
              </template>
              <select v-else v-model="wolConn" :aria-label="t('Send through')" :title="t('The machine that sends the wake-up: a saved SSH connection to something that is always on, on the same network.')">
                <option value="">{{ t('Send through…') }}</option>
                <option v-for="c in sshConnections" :key="c.id" :value="String(c.id)">{{ c.name }} — {{ c.username }}@{{ c.host }}</option>
              </select>
            </span>
            <button class="btn sm" v-if="(selected.mac || selected.wakeMac) && allowed('wol')" :disabled="wolBusy || (wolMethod === 'ssh' && !wolConn)" :class="{working: wolBusy}" @click="wake(selected)">⏻ {{ t('Wake on LAN') }}</button>
          </div>
          <!-- What the two searches came back with, for this device. -->
          <div class="deep-result" ref="deepResult" v-if="deep.id === selected.id && (deep.note || deep.pages.length)">
            <p class="hint" v-if="deep.note">{{ deep.note }}</p>
            <div class="kv" v-if="deep.pages.length">
              <div v-for="page in deep.pages" :key="page.port">
                <span class="mono">{{ page.scheme }} · {{ page.port }}</span>
                <code>{{ page.title || page.server || t('a page') }}<button class="btn xs" v-if="allowed('preview')" @click="openDeviceWindow(selected, page.port, page.scheme)">{{ t('Open') }}</button></code>
              </div>
            </div>
          </div>
        </div>
        <div class="drawer-foot">
          <button class="btn danger sm" v-if="allowed('scan')" @click="removeDevice(selected)">{{ t('Forget this device') }}</button>
          <span class="spacer"></span>
          <button class="btn sm" @click="selected=null">{{ allowed('scan') ? t('Cancel') : t('Close') }}</button>
          <button class="btn primary" v-if="allowed('scan')" @click="saveDevice">{{ t('Save') }}</button>
        </div>
      </div>
    </div>
  </div>`;

  const TABS = [
    { id: 'devices', icon: '🛰️', label: 'Devices', hint: 'Everything answering on the local network' },
    { id: 'dns', icon: '🌐', label: 'DNS', hint: 'Records of any type, resolver comparison, delegation and zone transfer' },
    { id: 'whois', icon: '📇', label: 'Whois', hint: 'Domain and address registration' },
    // NETBASE-STORE-REMOVED: the ping and ports tabs
    // { id: 'ping', icon: '📡', label: 'Ping & traceroute', hint: 'Reachability and the path there' },
    // { id: 'ports', icon: '🔌', label: 'Ports', hint: 'TCP connect check with banners' },
    { id: 'tls', icon: '🔒', label: 'TLS & HTTP', hint: 'Certificates, redirects and headers' },
    { id: 'subnet', icon: '🧮', label: 'Subnet & MAC', hint: 'Address maths and vendor lookup' },
    { id: 'bench', icon: '⏱️', label: 'Benchmarks', hint: 'Throughput, latency and where the time goes' },
    { id: 'mail', icon: '📧', label: 'Mail', hint: 'Domain policy, server tests, and reading and sending mail' },
    { id: 'files', icon: '📁', label: 'File transfer', hint: 'Browse a remote server and move files' },
    { id: 'ssh', icon: '🔐', label: 'SSH & Telnet', hint: 'What a service offers, and commands on the servers you keep' },
    { id: 'ntp', icon: '🕒', label: 'Clock check', hint: 'How far the clock has drifted from a time server' },
    // NETBASE-STORE-REMOVED: the nmap tab
    // { id: 'nmap', icon: '🗺️', label: 'nmap', hint: 'Presets over the nmap scanner' },
  ];

  const DNS_VIEWS = [
    { id: 'records', label: 'Records' },
    { id: 'advanced', label: 'Any type, any resolver' },
    { id: 'compare', label: 'Resolver comparison' },
    { id: 'trace', label: 'Delegation trace' },
    { id: 'axfr', label: 'Zone transfer' },
  ];
  const DNS_ALL_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'TXT', 'SOA', 'SRV', 'CAA', 'PTR', 'TLSA', 'DS', 'DNSKEY', 'SSHFP', 'NAPTR', 'HTTPS', 'SVCB', 'ANY'];
  /**
   * Every prefix a network can be cut into, not just the handful around a /24.
   * The server refuses a split that would make more than a thousand networks,
   * and says so plainly, so there is nothing to be gained by hiding the rest.
   */
  const SPLIT_PREFIXES = Array.from({ length: 25 }, (unused, i) => i + 8);
  // NETBASE-STORE-REMOVED: the port-check presets
//   const PORT_PRESETS = [
//     { label: 'Common', ports: '21,22,23,25,53,80,110,139,143,443,445,587,993,995,3389,8080' },
//     { label: 'Web', ports: '80,443,8000,8008,8080,8443,8888' },
//     { label: 'Mail', ports: '25,110,143,465,587,993,995' },
//     { label: 'Databases', ports: '1433,1521,3306,5432,6379,9200,27017' },
//     { label: 'Remote access', ports: '22,23,3389,5900,5901' },
//     { label: 'Printers and NAS', ports: '139,445,515,631,5000,5001,9100' },
//   ];
//
  // Ports a browser can open directly, and what scheme to use.
  // Ports that answer something other than a web page: opening a window on one
  // would only ever show an error, so the number stays a number.
  const NOT_WEB_PORTS = new Set([
    21, 22, 23, 25, 53, 67, 68, 69, 110, 111, 119, 123, 135, 137, 138, 139, 143, 161, 162,
    179, 389, 427, 445, 465, 514, 515, 543, 544, 548, 554, 587, 593, 623, 636, 873, 993,
    995, 1080, 1194, 1433, 1521, 1723, 1812, 1813, 1900, 2049, 3260, 3306, 3389, 5060,
    5061, 5432, 5900, 5901, 5902, 6379, 9100, 11211, 27017,
  ]);

  // Time servers worth offering: the pools, the big anycast ones, and the
  // national services people in each region actually use.
  const NTP_SERVERS = [
    { host: 'pool.ntp.org', label: 'NTP Pool (worldwide)' },
    { host: 'time.cloudflare.com', label: 'Cloudflare' },
    { host: 'time.google.com', label: 'Google' },
    { host: 'time.windows.com', label: 'Microsoft' },
    { host: 'time.apple.com', label: 'Apple' },
    { host: 'time.nist.gov', label: 'NIST (United States)' },
    { host: 'ntp.nict.jp', label: 'NICT (Japan)' },
    { host: 'ntp.jst.mfeed.ad.jp', label: 'INTERNET MULTIFEED (Japan)' },
    { host: 'ptbtime1.ptb.de', label: 'PTB (Germany)' },
    { host: 'ntp1.npl.co.uk', label: 'NPL (United Kingdom)' },
    { host: 'europe.pool.ntp.org', label: 'NTP Pool (Europe)' },
    { host: 'asia.pool.ntp.org', label: 'NTP Pool (Asia)' },
    { host: 'north-america.pool.ntp.org', label: 'NTP Pool (North America)' },
    { host: 'oceania.pool.ntp.org', label: 'NTP Pool (Oceania)' },
    { host: 'south-america.pool.ntp.org', label: 'NTP Pool (South America)' },
    { host: 'africa.pool.ntp.org', label: 'NTP Pool (Africa)' },
  ];

  // Resolvers to ask by name rather than by remembering an address.
  const KNOWN_RESOLVERS = [
    { host: '', label: 'This server' },
    { host: '1.1.1.1', label: 'Cloudflare' },
    { host: '1.0.0.1', label: 'Cloudflare (secondary)' },
    { host: '8.8.8.8', label: 'Google' },
    { host: '8.8.4.4', label: 'Google (secondary)' },
    { host: '9.9.9.9', label: 'Quad9' },
    { host: '149.112.112.112', label: 'Quad9 (secondary)' },
    { host: '208.67.222.222', label: 'OpenDNS' },
    { host: '208.67.220.220', label: 'OpenDNS (secondary)' },
    { host: '94.140.14.14', label: 'AdGuard' },
    { host: '76.76.2.0', label: 'Control D' },
    { host: '185.228.168.9', label: 'CleanBrowsing' },
  ];

  // The steps a device window zooms through, either side of its own size.
  const ZOOM_STEPS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

  const WEB_PORTS = {
    80: 'http', 81: 'http', 591: 'http', 631: 'http', 2082: 'http', 3000: 'http', 5000: 'http',
    7080: 'http', 8000: 'http', 8008: 'http', 8080: 'http', 8081: 'http', 8888: 'http', 9000: 'http', 9090: 'http',
    443: 'https', 2083: 'https', 2087: 'https', 4443: 'https', 5001: 'https', 8006: 'https', 8443: 'https',
    9443: 'https', 10000: 'https',
  };
  // Ports NetBase itself can act on, so the number opens the right tool.
  const TOOL_PORTS = {
    21: { tab: 'files', kind: 'ftp', label: 'Open in FTP' },
    22: { tab: 'ssh', kind: 'sftp', label: 'Inspect SSH' },
    23: { tab: 'ssh', kind: null, label: 'Try Telnet' },
    25: { tab: 'mail', protocol: 'smtp', label: 'Test this mail server' },
    143: { tab: 'mail', protocol: 'imap', label: 'Test this mail server' },
    465: { tab: 'mail', protocol: 'smtp', label: 'Test this mail server' },
    587: { tab: 'mail', protocol: 'smtp', label: 'Test this mail server' },
    993: { tab: 'mail', protocol: 'imap', label: 'Test this mail server' },
    995: { tab: 'mail', protocol: 'pop3', label: 'Test this mail server' },
  };

  const MAIL_VIEWS = [
    { id: 'domain', label: 'Domain policy' },
    { id: 'server', label: 'Server test' },
    { id: 'send', label: 'Send and receive' },
  ];
  // One click for the ports people actually mean.
  const MAIL_PRESETS = [
    { label: 'SMTP 25', protocol: 'smtp', port: 25, mode: 'starttls' },
    { label: 'Submission 587', protocol: 'smtp', port: 587, mode: 'starttls' },
    { label: 'SMTPS 465', protocol: 'smtp', port: 465, mode: 'tls' },
    { label: 'IMAPS 993', protocol: 'imap', port: 993, mode: 'tls' },
    { label: 'IMAP 143', protocol: 'imap', port: 143, mode: 'starttls' },
    { label: 'POP3S 995', protocol: 'pop3', port: 995, mode: 'tls' },
  ];
  // The two language lists are always empty in practice, so they have no label
  // and the table skips them.
  const ALGO_LABELS = {
    kex: 'Key exchange', hostKey: 'Host key', encryptionClientToServer: 'Ciphers (to server)',
    encryptionServerToClient: 'Ciphers (from server)', macClientToServer: 'Integrity (to server)',
    macServerToClient: 'Integrity (from server)', compressionClientToServer: 'Compression (to server)',
    compressionServerToClient: 'Compression (from server)',
  };

  // Appearance is a personal preference: it themes NetBase for one account and
  // never touches Nextcloud itself. 'auto' reads the colour Nextcloud is using.
  const THEME_OPTIONS = [
    { id: 'auto', label: 'Default (match Nextcloud)', hint: 'Follows whatever theme Nextcloud is using' },
    { id: 'light', label: 'Light', hint: 'Always light, whatever Nextcloud does' },
    { id: 'dark', label: 'Dark', hint: 'Always dark, whatever Nextcloud does' },
  ];

  // A phone held sideways: low, and worked with a finger. Some are more than 900px
  // wide that way, and would otherwise be given the layout of a desktop.
  // Keep in step with the media queries in netbase.css.
  const LOW_TOUCH = window.matchMedia('(max-height: 480px) and (pointer: coarse)');
  const TOUCH = window.matchMedia('(pointer: coarse)');
  const isNarrow = () => window.innerWidth <= 900 || LOW_TOUCH.matches;
  // On a tablet a window is opened, and stays, where all of it can be seen: its × was off the right edge.
  const keepWhole = (w) => {
    if (TOUCH.matches && !isNarrow()) {
      w.x = Math.max(0, Math.min(w.x, window.innerWidth - w.w));
      w.y = Math.max(0, Math.min(w.y, window.innerHeight - w.h));
    }
    return w;
  };
  const isSideways = () => window.innerWidth >= 560 && LOW_TOUCH.matches;

  const app = createApp({
    template: TEMPLATE,
    data() {
      return {
        version: '', tab: 'devices', banner: null, noteTimer: null, authenticated: true,
        // On a narrow screen the tool list is a drawer rather than a column,
        // and a device's page fills the screen instead of floating over it.
        menu: false, narrow: isNarrow(), sideways: isSideways(),
        // The AI assistant: shown only when AI-Hub is there and the administrator
        // allows this person; always shut when the page opens. Its width is set
        // in Settings → AI assistant, not in the column's own header.
        ai: { show: false, ready: false, reason: '', model: '', read: [], search: false, adminTools: false, open: false,
          // The column's width, kept on the server per person ("500px" or "30%");
          // widthW / widthU are the number and the unit in Settings → AI assistant.
          width: '500px', widthW: 500, widthU: 'px', msgs: [], input: '', busy: false, error: '', composing: false, ask: 0,
          // One token per conversation, kept in this tab's sessionStorage: sent with each
          // question so AI-Hub remembers the exchange across reloads of this tab, for this
          // login; remade (and the old one forgotten) on a new conversation. Made lazily
          // when the first question is asked (the owner, 2026-10-06).
          conversationId: '',
          // saving to Files and what was saved; a word when AI-Hub had let the conversation go
          saving: '', saved: null, note: '',
          // images waiting to go with the next question; whether this AI connection takes images
          images: [], attNote: '', adding: false, drop: false, imagesOk: false },
        status: { canScan: false, canLookup: false, isAdmin: false, binaries: {}, nmap: { available: false }, ouiEntries: 0, targets: [] },
        settings: { language: 'auto', theme: 'auto', languages: [], tabOrder: [], keyFolder: '', rootIdleMinutes: 10, termFont: 'system', termFontSize: TERM_SIZE_DEFAULT, shellLang: '', shellEnv: '', shellLocales: [], termLogOn: false, termLogSteps: 5000, termLogDays: 30, termType: 'xterm-256color', termTypes: [], termEnv: '', termEncoding: 'utf-8', termEncodings: {}, termKeepalive: 0, termNewline: 'cr', termBackspace: 'del', termScrollback: 5000, termCursor: 'block', termCursorBlink: true, scanDiagKeep: false },
        termFonts: TERM_FONTS,
        dragTab: '', overTab: '',
        devices: [], scan: null, scanning: false, advice: null,
        scanTargets: '', pace: '1500',
        // The ARP table to begin with: it answers in seconds, and walking a
        // whole network is a deliberate thing to ask for.
        scanWhat: 'arp',
        // Reading the neighbour table is on to begin with: it answers at once,
        // out of what this server has already spoken to, and a sweep is a
        // deliberate thing to ask for rather than the first thing that happens.
        opts: { names: true, multicast: true, ports: true, portScan: 'common', portWait: 0.9, rdns: true },
        scanDiag: false,
        // Whether the scan settings are unfolded (phones only; elsewhere they are always shown).
        scanOpen: false,
        // The record of the last scan that was diagnosed, to show again.
        diagLast: null,
        // Which button started the running scan, so that button shows it is working.
        scanKind: 'refresh',
        openPort: '', openScheme: 'http',
        // One device asked about itself: which search is running, how far it
        // has got, and what it came back with.
        deep: { id: 0, busy: '', percent: 0, note: '', pages: [] },
        filter: '', onlyOnline: true, sortKey: 'ip', sortDir: 1,
        cardTip: null, cardTipTimer: null,
        deviceView: (function(){try{return localStorage.getItem('netbase.deviceView')==='card'?'card':'list';}catch(e){return 'list';}})(),
        deviceGroupBy: (function(){try{const v=localStorage.getItem('netbase.deviceGroup');return Object.keys(CLASS_ICON).includes(v)?v:'';}catch(e){return '';}})(),
        selected: null, editLabel: '', editNotes: '', editWakeMac: '', wolConn: '', wolBusy: false, editWhere: { location: '', room: '', mount: '' }, whereOwn: { location: false, room: false, mount: false }, whereFields: WHERE_FIELDS, editType: 'unknown', editTypeText: '', customType: CUSTOM_TYPE,
        shellModal: false, shellStage: 'idle', shellCode: '', shellEmail: '', shellError: '', shellBusy: false,
        busy: {},
        dnsHost: '', dnsWanted: ['A', 'AAAA', 'MX', 'NS', 'TXT'], dnsResult: null,
        dnsView: 'records', dnsViews: DNS_VIEWS, dnsAllTypes: DNS_ALL_TYPES,
        dnsType: 'A', dnsServer: '', dnsDnssec: false, dnsQueryResult: null,
        dnsCompareResult: null, dnsTraceResult: null,
        axfrZone: '', axfrServer: '', axfrResult: null,
        tlsVersionsResult: null,
        // NETBASE-STORE-REMOVED: tcpPingPort: 443, tcpPingResult: null, mtuResult: null,
        splitCidr: '', splitPrefix: 26, splitPrefixes: SPLIT_PREFIXES, splitResult: null,
        aggregateInput: '', aggregateResult: null,
        // NETBASE-STORE-REMOVED: portPresets: PORT_PRESETS,
        sshPreset: '', sshCommand: '', sshRunResult: null,
        sshAdhoc: { kind: 'ssh', host: '', port: 22, username: '', secret: '', authType: 'password', privateKeyPath: '', passphrase: '', mode: 'ssh' },
        // A sign-in asked for on the spot, from wherever a console is needed —
        // the notice about a device on another network, for one, where the
        // command has to be run on this server and nowhere else.
        sshAsk: { open: false, host: '', port: 22, username: '', authType: 'password', secret: '', privateKeyPath: '', passphrase: '' },
        dnsTypes: ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'TXT', 'SOA', 'SRV', 'CAA'],
        whoisQuery: '', whoisResult: null,
        availDomains: '', availResults: [],
        availTier: 'core', availTiers: {}, availProgress: { done: 0, total: 0 },
        // Two slide switches over the results: taken (×) shown by default,
        // undetermined (?) hidden by default so the list leads with what is free
        // or clearly taken, not the ones that could not be checked.
        availShowTaken: true, availShowUnknown: false,
        editReg: false, editRegRows: [], regError: '',
        arpHelp: false,
        addDev: { open: false, ip: '', label: '', mac: '', busy: false, error: '' },
        // NETBASE-STORE-REMOVED: pingHost: '', pingResult: null, traceResult: null,
        // NETBASE-STORE-REMOVED: portHost: '', portList: '', portResult: null,
        tlsHost: '', tlsPort: 443, tlsResult: null, httpResult: null,
        subnetInput: '', subnetResult: null, macInput: '', macResult: null, macTimer: null,
        // An address is four numbers and a prefix; typing it that way beats
        // typing punctuation. The free-text boxes stay for IPv6 and ranges.
        calcAddress: { octets: ['', '', '', ''], prefix: 24 },
        subnetFreeText: false, aggregateFreeText: false,
        ipRows: [{ octets: ['', '', '', ''], prefix: 24 }],
        splitAddress: { octets: ['', '', '', ''], prefix: 16 },
        prefixes: Array.from({ length: 33 }, (unused, i) => i),
        recentHosts: (() => { try { return JSON.parse(localStorage.getItem('netbase-recent-hosts') || '[]'); } catch (e) { return []; } })(),
        // saved connections (FTP / SFTP / mail accounts)
        connections: [], connKinds: {}, connGroups: {}, connCaps: {}, connModal: false, connNote: '',
        // Which type the file transfer screen is set to. It picks the list as
        // well as the protocol, because the two are stored apart.
        filesKind: 'sftp',
        // Where connections are kept: the RegiBase collection, the mapping of
        // its fields, and the master key — held for this session, never stored.
        // Which of the four kinds the dialog is showing. The tabs make the
        // other three reachable in one press, so nothing is hidden by it.
        connGroup: 'ssh',
        connSetup: null, connSetupModal: false, connMaster: '', connMapDraft: {}, connNewName: {},
        // Asked for at the moment a connection needs it, never kept.
        keyAsk: false, keyAskValue: '',
        // What to do once the key has been given. Asking for it and then doing
        // nothing looked, from the outside, exactly like the key being refused.
        keyAskRetry: null,
        // sendHost / sendPort / sendMode are the outgoing half of a mail
        // account. They are here rather than only on mail forms because a
        // v-model with nothing behind it writes to an object nobody reads.
        connForm: { id: 0, kind: 'ftp', name: '', host: '', port: 22, mode: 'ssh', username: '', secret: '', authType: 'password', privateKey: '', privateKeyPath: '', passphrase: '', from: '', path: '', passive: true, sendHost: '', sendPort: 0, sendMode: 'starttls', notes: '', hasSecret: false },
        // mail
        mailView: 'domain', mailViews: MAIL_VIEWS, mailPresets: MAIL_PRESETS,
        mailDomain: '', mailSelectors: '', mailBlocklists: true, mailAudit: null,
        mailHost: '', mailPort: 0, mailProtocol: 'smtp', mailMode: 'auto', mailProbeResult: null,
        relayHost: '', relayPort: 25, relayResult: null, blIp: '', blResult: null,
        // One address, one choice. Sending and receiving are two halves of the
        // same account, so they are chosen once — typed in or picked from the
        // list, the same way the SSH and file transfer screens ask it.
        acctMode: 'type',
        mailAccountId: 0,
        // The receiving side first, because that is the account; the sending
        // side after it, sharing the user name and the password.
        mailAdhoc: {
          kind: 'imap', host: '', port: 993, mode: 'tls',
          username: '', secret: '',
          sendHost: '', sendPort: 587, sendMode: 'starttls', from: '',
        },
        sendTo: '', sendSubject: '', sendBody: '', sendResult: null,
        mailboxResult: null,
        mailList: null, mailFolder: '', mailOpen: null, mailShow: 'text', mailSearch: '', mailMoveTo: '',
        mailMarkSeen: (() => { try { return localStorage.getItem('netbase.mailMarkSeen') !== '0'; } catch (e) { return true; } })(),
        compose: { open: false, mode: 'new', to: '', cc: '', bcc: '', showCc: false, subject: '', body: '', attach: [], saveSent: true, inReplyTo: '', references: '', answered: null, forwarded: null, busy: false },
        // file transfer
        // Typed in, or chosen from the list — the same choice the SSH screen
        // offers, in the same order and with the same default.
        filesMode: 'type', filesPick: '',
        // The row under the pointer, and what the list is sorted by.
        filePicked: '', fileSort: { by: 'name', desc: false },
        fileMenu: { open: false, x: 0, y: 0, entry: {}, rows: [] },
        fileOp: { open: false, kind: '', rows: [], paths: [], dest: '', ncDest: '', where: 'server', format: 'zip', name: '', mode: '644', recurse: false, applyTo: 'all', busy: false, progress: '', into: 'folder', onExists: 'skip', archLoading: false },
        archInfo: null,
        textConv: { open: false, side: 'remote', rows: [], paths: [], files: [], loading: false, from: 'auto', to: 'UTF-8', newline: 'keep', bom: 'keep', output: 'copy', busy: false, progress: '', lost: [] },
        clash: { open: false, items: [], choices: [], choice: '', offerAll: false, all: false },
        queuePolicy: '',
        clashSettle: null,
        localFilter: '', remoteFilter: '', compare: false, syncBrowse: false, syncBase: null, syncing: false,
        localMenu: { open: false, x: 0, y: 0, entry: {}, rows: [] },
        bookmarkMenu: { open: false, x: 0, y: 0 },
        searchBox: { open: false, path: '', pattern: '', busy: false, done: false, results: [], more: false, stop: null },
        // Asking for a name, a number or a plain yes. The browser's own
        // prompt() and confirm() stop the page dead in an embedded window and
        // cannot be driven by a test, so the question is asked in the page.
        ask: { open: false, icon: '', title: '', subject: '', body: '', label: '', value: '', confirm: '', danger: false, input: true },
        askSettle: null,
        filesConn: 0, filesPath: '', filesData: null, filesTarget: 'NetBase', transferNote: '',
        // ---- the two panes ----
        // The left one is the reader's own Nextcloud files, the right one the
        // server. A file manager that shows only the far end makes you guess
        // what you have; showing both is what every FTP client does, and what
        // makes dragging from one to the other mean anything.
        localPath: '', localData: null, localSort: { by: 'name', desc: false },
        // What is selected on each side. A Set would be tidier, but Vue 3 tracks
        // a plain object's keys without a deep watcher, and this is read on
        // every row of every redraw.
        localPicked: {}, remotePicked: {},
        // The row a Shift-click measures from, per pane.
        localAnchor: '', remoteAnchor: '',
        // Files whose names begin with a dot. Off by default, as in every file
        // manager; on, because sometimes those are exactly the ones you want.
        showHidden: false,
        // Which pane a drag started from. Dropping on the side it came from
        // does nothing, so this is what tells the two apart.
        dragFrom: '',
        // What is waiting to be transferred, what is going now, and what has
        // been. One at a time: several at once over one SSH connection is
        // slower than one after another, and far harder to report honestly.
        queue: [], queueBusy: false, queueStop: null, queueDone: [],
        // Text files open in their own windows — the same frame as the device
        // and terminal windows, so several can stand open beside the list.
        textWins: [],
        // Acting as root on the far end. The password lives in this object for
        // as long as the page is open and goes nowhere else: not to
        // localStorage, not to the settings, not to RegiBase. Reloading the
        // page asks again, which is the whole point of it.
        asRoot: false, sudoDraft: '', sudoPassword: '', sudoUser: 'root', sudoOn: false, sudoFrom: '', sudoAt: null,
        sudoUserChoices: ['root', 'www-data', 'nginx', 'apache', 'http', 'nobody'],
        // When the page was last touched while acting as root, and how many
        // minutes are left before it is given up.
        rootTouched: 0, rootLeft: 0, rootTimer: null,
        adhocActive: false,
        adhoc: { kind: 'sftp', host: '', port: 22, username: '', secret: '', authType: 'password', privateKeyPath: '', passphrase: '', mode: 'ssh', passive: true, path: '' },
        // service probes
        // Typed in, or chosen from the saved list. Shown on screen as a
        // choice rather than hidden in the list itself.
        sshMode: 'type',
        sshPick: '', sshAuthMethods: false, sshResult: null, telnetResult: null,
        ntpHost: 'pool.ntp.org', ntpResult: null, ntpServers: NTP_SERVERS, knownResolvers: KNOWN_RESOLVERS,
        locale: 0,
        picker: { open: false, title: '', path: '', parent: null, entries: [], foldersOnly: false, onPick: null },
        windows: [], terms: [], windowSeq: 0, windowTop: 3000, drag: null,
        // One right-button menu for the whole app (as in EditBase). Its items are
        // built when it opens: {icon, label, run, disabled, danger} or {sep:true}.
        nbctx: { open: false, x: 0, y: 0, head: '', items: [] },
        // The answer to "is that row really gone?", kept on screen until it is
        // closed: the numbers and the caveat are worth reading twice, which a
        // notice that fades after six seconds does not allow.
        pingBox: { open: false, device: null, busy: false, result: null, error: '' },
        preview: { open: false, url: '', src: '', loading: false, error: null, full: false },
        serverResult: null, requirements: null, sysInfo: false, themeBox: false, localeHelp: false,
        // Which part of the settings is on screen. Named rather than numbered,
        // so adding a group later cannot silently shift the others.
        settingTab: 'look',
        settingTabs: [
          { id: 'look', icon: '🎨', label: 'Appearance and language' },
          { id: 'term', icon: '🖳', label: 'Terminal (shell and SSH)' },
          { id: 'conn', icon: '🔑', label: 'Connections and keys' },
          { id: 'scan', icon: '🩺', label: 'Diagnose the scan' },
          { id: 'tools', icon: '☰', label: 'The list of tools' },
        ],
        // What was kept of past terminals: the list of them, and the one being read.
        termLog: { open: false, loading: false, sessions: [], session: null, steps: [] },
        diagView: { open: false, kind: '', title: '', text: '' },
        themeOptions: THEME_OPTIONS,
        adminUrl: (window.OC && OC.generateUrl) ? OC.generateUrl('/settings/admin/netbase') : '/settings/admin/netbase',
        liveOn: false, liveIface: '', liveIfaces: [], liveNow: { rx: 0, tx: 0 }, liveRx: [], liveTx: [],
        liveErrors: 0, lastCounters: null, liveTimer: null,
        speedSize: 25, speedUpload: true, speedVia: 'auto', speedResult: null,
        // What the measurement has said so far, as it says it.
        speedLive: { running: false, phase: '', down: [], up: [] },
        xferId: 0, xferMb: 10, xferFolder: '', xferResult: null, xferLive: '', xferStop: null,
        iperfHost: '', iperfPort: 5201, iperfSeconds: 10, iperfReverse: false, iperfResult: null,
        dnsBench: null, timingUrl: '', timingResult: null,
        // NETBASE-STORE-REMOVED: pathResult: null,
        // NETBASE-STORE-REMOVED: nmapTargets: '', nmapPreset: 'quick', nmapExtra: '', nmapResult: null,
        typeLabels: TYPE_LABEL,
        typeGroups: TYPE_CATEGORY,
      };
    },
    computed: {
      /** The parts of Settings on offer: the AI assistant's only while it is there for this person. */
      settingTabsShown() { return this.settingTabs.filter((s) => s.id !== 'ai' || this.ai.show); },
      /**
       * This server's own address, as somewhere to open a console.
       *
       * The command that puts the server on another network has to be run on
       * the server itself, so the SSH window offered beside it goes here and
       * nowhere else. A container bridge is skipped: it is this machine too,
       * but not the address anyone logs in on.
       */
      serverAddress() {
        const mine = (this.devices || []).filter((d) => this.isSelf(d) && d.ip);
        const real = mine.find((d) => !/^10\.88\./.test(d.ip));
        return (real || mine[0] || {}).ip || '';
      },
      visibleTabs() {
        // 'ping' covers traceroute too. Anyone allowed nothing at all never
        // reaches this page — the server answers 403 before it loads.
        const can = this.status.can || {};
        const allowed = TABS.filter((x) => can[x.id]);
        const order = this.settings.tabOrder || [];
        if (!order.length) return allowed;
        // Anything the saved order does not mention — a tool added since, or
        // one just granted — keeps its place at the end rather than vanishing.
        const placed = order.map((id) => allowed.find((x) => x.id === id)).filter(Boolean);
        return placed.concat(allowed.filter((x) => !order.includes(x.id)));
      },
      currentTab() { return TABS.find((x) => x.id === this.tab) || TABS[0]; },
      macQuery() {
        // However it was written — colons, hyphens, dots, spaces or nothing at
        // all — what matters is the hex underneath.
        return String(this.macInput || '').replace(/[^0-9a-fA-F]/g, '').toLowerCase().slice(0, 12);
      },
      /** Six hex digits are the vendor prefix, and enough to answer with. */
      macReady() { return this.macQuery.length >= 6; },

      /**
       * Addresses NetBase already knows, so they need not be typed again:
       * the devices it found, this server's own networks, and whatever was
       * last asked about in this browser.
       */
      hostChoices() {
        const groups = [];
        const devices = (this.devices || []).filter((d) => d.ip);
        if (devices.length) {
          groups.push({
            label: 'Devices',
            items: devices.slice(0, 60).map((d) => ({
              value: d.ip,
              text: d.name && d.name !== d.ip ? d.name + ' — ' + d.ip : d.ip,
            })),
          });
        }
        const recent = this.recentHosts;
        if (recent.length) {
          groups.push({ label: 'Recent', items: recent.map((h) => ({ value: h, text: h })) });
        }
        return groups;
      },
      networkChoices() {
        const targets = (this.status.targets || []).map((t2) => ({
          value: t2.cidr,
          text: t2.interface ? t2.cidr + ' — ' + t2.interface : t2.cidr,
        }));
        const groups = targets.length ? [{ label: 'This server', items: targets }] : [];
        const recent = this.recentHosts.filter((h) => h.includes('/'));
        if (recent.length) groups.push({ label: 'Recent', items: recent.map((h) => ({ value: h, text: h })) });
        return groups;
      },
      targetChoices() { return this.networkChoices.concat(this.hostChoices); },
      hasResult() {
        // Reading the results makes the buttons wake up the moment one arrives.
        void [this.dnsResult, this.dnsQueryResult, this.dnsCompareResult, this.dnsTraceResult, this.axfrResult,
          this.whoisResult, this.tlsResult, this.tlsVersionsResult, this.httpResult, this.subnetResult,
          this.splitResult, this.aggregateResult, this.macResult, this.speedResult, this.iperfResult,
          this.dnsBench, this.timingResult, this.mailAudit, this.mailProbeResult,
          this.relayResult, this.blResult, this.sendResult, this.mailboxResult, this.filesData,
          this.sshResult, this.telnetResult, this.sshRunResult, this.ntpResult,
          this.devices.length, this.terms.reduce((n, w) => n + w.lines.length, 0)];
        return !!this.resultBundle();
      },
      onlineCount() { return this.devices.filter((d) => d.online).length; },
      // True while any tool is waiting on the server, so a single "working" bar can
      // show across the top for every operation — most are one request of unknown
      // length (whois, TLS, DNS, mail, SSH…) with no count to fill.
      anyBusy() { return Object.values(this.busy).some(Boolean); },
      // The name before the dot, cleaned to what a domain label may contain.
      availBase() { return (String(this.availDomains).split('.')[0] || '').trim().toLowerCase().replace(/[^a-z0-9-]/g, ''); },
      // Results after the two show/hide switches: taken (×) and undetermined (?)
      // can each be dropped from view; free (○) and likely-free (△) always show.
      availShown() {
        return this.availResults.filter((r) => {
          if (r.cls === 'taken') { return this.availShowTaken; }
          if (r.cls === 'unknown') { return this.availShowUnknown; }
          return true;
        });
      },
      // The tier radios, with their sizes from the server (labels localised).
      availTierList() {
        const labels = { core: 'Major', gtld: 'gTLD', cctld: 'ccTLD', all: 'All' };
        const order = ['core', 'gtld', 'cctld', 'all'];
        return order.filter((k) => this.availTiers[k]).map((k) => ({ key: k, label: labels[k] || k, count: this.availTiers[k] }));
      },
      // Which server the figure came from. It is not known until a test has
      // run: the nearest one is chosen at the time, so naming a fixed host
      // before that would be a guess dressed up as a fact.
      speedEndpoint() { return (this.speedResult && this.speedResult.endpoint) || ''; },
      speedWhere() { return (this.speedResult && this.speedResult.where) || ''; },
      /**
       * A saved SSH connection is the same machine, account and key an SFTP one
       * would use, so it belongs in this list too: somebody with sixteen
       * servers saved should not have to type all sixteen again to look at a
       * file. The server opens it over SFTP, or SCP where there is no SFTP.
       */
      /**
       * Which types belong together.
       *
       * The same grouping the server keeps them under: SCP reuses the SSH
       * credentials, FTP is a different account on a different machine, and
       * SFTP travels with FTP. Mixing them in one list was wrong twice over —
       * it offered a server that cannot answer the protocol being asked for,
       * and it hid the fact that the two are stored in different places.
       */
      connGroupKinds() {
        const groups = this.connGroups || {};
        const out = {};
        for (const [key, g] of Object.entries(groups)) out[key] = g.kinds || [];
        return out;
      },
      /** The group a type belongs to, as the server defines it. */
      groupOfKind() {
        const map = {};
        for (const [key, kinds] of Object.entries(this.connGroupKinds)) {
          for (const k of kinds) map[k] = key;
        }
        return map;
      },
      /**
       * The saved connections of the type file transfer is set to right now.
       *
       * SCP is the one that reaches past its own group: it signs in over SSH
       * with the same account and the same key, so a connection saved as SSH
       * is a connection SCP can open. Where it is *stored* is not widened by
       * this — that stays one collection per type — only what is offered.
       */
      fileConnections() {
        const group = this.groupOfKind[this.filesKind] || this.filesKind;
        const kinds = (this.connGroupKinds[group] || [this.filesKind]).slice();
        if (this.filesKind === 'scp' && !kinds.includes('ssh')) kinds.push('ssh');
        return this.connections.filter((c) => kinds.includes(c.kind));
      },
      /** Every saved connection that can carry a file, for the transfer speed test. */
      xferConns() { return this.connections.filter((c) => ['ftp', 'sftp', 'ssh', 'scp'].includes(c.kind)); },
      /** SSH's own list. SFTP belongs with FTP, not here. */
      sshConnections() { return this.connections.filter((c) => c.kind === 'ssh'); },
      wolMethod() { return (this.settings.wol && this.settings.wol.method) || 'broadcast'; },
      /**
       * Whether the saved list is there but unusable.
       *
       * The names and addresses in RegiBase are not secret and read back
       * without the key; the passwords and the private keys are, and do not.
       * So a locked list looks complete and fails on use — which is why the
       * screens ask for the key instead of offering it.
       */
      connLocked() {
        const s = this.connSetup;
        return !!(s && s.available && s.encrypted && !s.unlocked);
      },
      /**
       * The listing in the order the reader asked for.
       *
       * Folders stay above files whichever column is sorted: a file manager
       * that scatters the folders through the names is harder to walk, and
       * every one of them keeps this rule.
       */
      /** The reader's own files, sorted and filtered the same way as the server's. */
      sortedLocal() {
        const match = this.nameMatcher(this.localFilter);
        const rows = ((this.localData && this.localData.entries) || [])
          .filter((e) => (this.showHidden || !String(e.name).startsWith('.')) && match(e.name));
        return this.sortRows(rows.slice(), this.localSort);
      },
      /** Each side's rows by name, for comparing the two. */
      localByName() { return Object.fromEntries(((this.localData && this.localData.entries) || []).map((e) => [e.name, e])); },
      remoteByName() { return Object.fromEntries(((this.filesData && this.filesData.entries) || []).map((e) => [e.name, e])); },
      /** This connection's bookmarks. */
      currentBookmarks() { return ((this.settings.fileBookmarks || {})[this.bookmarkKey]) || []; },
      bookmarkKey() {
        if (this.filesConn) return 'c' + this.filesConn;
        const a = this.adhoc;
        return (this.filesKind || a.kind) + ':' + (a.username || '') + '@' + a.host + ':' + (a.port || '');
      },
      /** How many rows are picked on each side, for the buttons to read. */
      localCount() { return Object.keys(this.localPicked).length; },
      remoteCount() { return Object.keys(this.remotePicked).length; },
      /** What the queue is doing, in one line. */
      queueSummary() {
        const now = this.queue.find((j) => j.state === 'running');
        const waiting = this.queue.filter((j) => j.state === 'waiting').length;
        if (!now && !waiting) return null;
        return { now, waiting, done: this.queueDone.length };
      },
      sortedFiles() {
        const match = this.nameMatcher(this.remoteFilter);
        const rows = ((this.filesData && this.filesData.entries) || [])
          .filter((e) => (this.showHidden || !String(e.name).startsWith('.')) && match(e.name));
        const by = this.fileSort.by;
        const dir = this.fileSort.desc ? -1 : 1;
        rows.sort((a, b) => {
          if (!!a.directory !== !!b.directory) return a.directory ? -1 : 1;
          let v = 0;
          if (by === 'size') v = (a.size || 0) - (b.size || 0);
          else if (by === 'modified') v = (a.modified || 0) - (b.modified || 0);
          else v = String(a.name).localeCompare(String(b.name), undefined, { numeric: true, sensitivity: 'base' });
          return v * dir;
        });
        return rows;
      },
      /** The saved connection chosen for file transfer, if the choice was one. */
      filesSaved() { return this.filesConn ? this.connById(this.filesConn) : null; },
      /** The server file transfer is pointed at, saved or typed. */
      filesHostNow() { return this.filesSaved ? this.filesSaved.host : this.adhoc.host; },
      /** The saved connection chosen, if the choice was a saved one. */
      sshSaved() {
        if (this.sshMode !== 'saved') return null;
        if (!String(this.sshPick).startsWith('c')) return null;
        return this.connById(Number(String(this.sshPick).slice(1)));
      },
      /** The machine, whichever way it was named. */
      sshHostNow() { return this.sshSaved ? this.sshSaved.host : this.sshAdhoc.host; },
      sshPortNow() {
        if (this.sshSaved) return this.sshSaved.port || 22;
        return this.sshAdhoc.port || (this.sshAdhoc.kind === 'telnet' ? 23 : 22);
      },
      /** Telnet has no command channel of its own, so there is nothing to run. */
      /**
       * Whether the console can be opened at all.
       *
       * A saved connection carries its own user name; Telnet asks for one
       * inside the window. Only SSH typed in here has to be told who to be,
       * and without that the server refuses with nobody named in the message.
       */
      sshReadyToOpen() {
        if (this.sshSaved) return true;
        if (this.sshAdhoc.kind === 'telnet') return !!this.sshAdhoc.host;
        return !!this.sshAdhoc.host && !!this.sshAdhoc.username;
      },
      sshCanRun() { return !!this.sshSaved || (!!this.sshAdhoc.host && this.sshAdhoc.kind !== 'telnet'); },
      sshPresets() { return this.status.sshPresets || {}; },
      /**
       * One address, one entry. A mailbox account carries the server it sends
       * through, so the same choice serves both halves of the test; an
       * SMTP-only relay has no mailbox and can only be sent through.
       */
      mailAccounts() { return this.connections.filter((c) => ['imap', 'pop3', 'smtp'].includes(c.kind)); },
      smtpConnections() { return this.connections.filter((c) => c.kind === 'smtp'); },
      mailboxConnections() { return this.connections.filter((c) => c.kind === 'imap' || c.kind === 'pop3'); },
      /** The saved mail account chosen, if the choice was one. */
      mailAccountSaved() { return this.acctMode === 'saved' && this.mailAccountId ? this.connById(this.mailAccountId) : null; },
      /**
       * Whether the account on screen can be read as well as sent through.
       *
       * mailAccountSaved is a computed, not a method: calling it threw, and the
       * whole mail screen stopped drawing.
       */
      mailCanReceive() {
        const chosen = this.mailAccountSaved;
        return this.acctMode === 'saved' ? !!chosen && chosen.kind !== 'smtp' : this.mailAdhoc.kind !== 'smtp';
      },
      connModes() { return (this.connKinds[this.connForm.kind] || {}).modes || []; },
      /**
       * Whether "act as root" can be offered at all.
       *
       * Only over SCP: it works by putting the command through sudo, and FTP
       * has no commands while SFTP is a subsystem with no shell behind it.
       */
      canElevate() {
        if (!this.connCaps.elevate) return false;
        const kind = this.filesConn ? (this.connById(this.filesConn) || {}).kind : this.adhoc.kind;
        // SFTP too: the server opens it over SCP, the same account and key, for this.
        return kind === 'scp' || kind === 'ssh' || kind === 'sftp';
      },
      /** An account name sudo can be handed, checked again on the server. */
      validSudoUser() { return /^[A-Za-z0-9_][A-Za-z0-9._-]{0,63}$/.test(String(this.sudoUser || '').trim()); },
      fileMenuMany() { return (this.fileMenu.rows || []).length > 1; },
      /** The formats for the compress dialog: all of them, the unusable ones with why. */
      archiveChoices() {
        const formats = this.archInfo && this.archInfo.formats;
        const rows = this.fileOp.rows || [];
        const oneFile = rows.length === 1 && !rows[0].directory;
        return ARCHIVE_FORMATS.map(([id, label]) => {
          let why = '';
          if (ARCHIVE_SINGLE.includes(id) && !oneFile) why = T('one file only');
          else if (formats && formats[id] && !formats[id].make) why = T('not on this server');
          return { id, label, why };
        });
      },
      /** Why the chosen archive cannot be opened on this server, or ''. */
      extractBlocked() {
        if (this.fileOp.kind !== 'extract' || !this.fileOp.rows.length) return '';
        const id = this.archiveOf(this.fileOp.rows[0].name);
        const formats = this.archInfo && this.archInfo.formats;
        if (!id || !formats || !formats[id] || formats[id].open) return '';
        return T('This server has no tool that opens {ext} files, and NetBase cannot open them itself.', { ext: (formats[id] && formats[id].ext) || id });
      },
      textEncodings() { return TEXT_ENCODINGS; },
      /** The open message's row in the list, which carries its marks. */
      mailRow() { return this.mailOpen && this.mailList ? this.mailList.messages.find((m) => m.ref === this.mailOpen.ref) || null : null; },
      composeFrom() { return (this.mailOpen && this.mailOpen.me) || this.mailMe || ''; },
      mailMe() {
        if (this.acctMode === 'saved') { const c = (this.connections || []).find((x) => x.id === this.mailAccountId); return c ? (c.from || c.username || '') : ''; }
        return this.mailAdhoc.from || this.mailAdhoc.username || '';
      },
      /** Whether the conversion dialog has anything to do. */
      textConvChanges() { const c = this.textConv; return c.to !== 'keep' || c.newline !== 'keep' || c.bom !== 'keep'; },
      /** The first lines of the first file that has some, as read. */
      textConvPreview() {
        const f = (this.textConv.files || []).find((x) => x.preview);
        return f ? f.preview : '';
      },
      fileOpTitle() {
        return { copy: T('Copy'), move: T('Move'), compress: T('Compress'), extract: T('Extract'), chmod: T('Change permissions') }[this.fileOp.kind] || '';
      },
      fileOpConfirm() {
        return { copy: T('Copy'), move: T('Move'), compress: T('Compress'), extract: T('Extract'), chmod: T('Change') }[this.fileOp.kind] || T('OK');
      },
      /**
       * The types offered when making a connection.
       *
       * SFTP is not among them. It is not a kind of FTP but a subsystem of
       * SSH, and since an SSH connection is opened for files over SFTP
       * already, offering it separately only asked people to decide something
       * that makes no difference. FTP keeps its encryption choice, which is
       * the question they were really being asked. A connection saved as SFTP
       * before this still works, and still shows its own type here.
       */
      offeredKinds() {
        const out = {};
        for (const [id, meta] of Object.entries(this.connKinds || {})) {
          if (id === 'sftp' && this.connForm.kind !== 'sftp') continue;
          out[id] = meta;
        }
        return out;
      },
      activeComponents() { return this.requirements ? this.requirements.components.filter((c) => c.present) : []; },
      dormantComponents() { return this.requirements ? this.requirements.components.filter((c) => !c.present) : []; },
      suggestedPlaceholder() { return (this.status.targets || []).map((t2) => t2.cidr).join(', ') || '192.168.1.0/24'; },
      portWaits() { return this.status.portWaits || [0.3, 0.9, 2.0]; },
      paceRates() { return this.status.pacing ? Object.keys(this.status.pacing).map(Number).sort((a, b) => a - b) : [1500]; },
      openPortReady() {
        const n = Number(this.openPort);
        return Number.isInteger(n) && n > 0 && n < 65536;
      },
      // Every place already written on a device, offered back while typing.
      typeOptions() {
        return TYPE_CATEGORY.map((cg) => ({
          label: this.t(cg.label),
          items: this.byEnglish(cg.types.map((k) => ({ ...this.optionFor(TYPE_LABEL[k], this.t(TYPE_LABEL[k])), v: k }))),
        }));
      },
      usedWhere() {
        const out = {};
        for (const f of WHERE_FIELDS) {
          out[f.key] = [...new Set(this.devices.map((d) => (d[f.key] || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
        }
        return out;
      },
      shownDevices() {
        const needle = this.filter.trim().toLowerCase();
        let list = this.devices.filter((d) => (!this.onlyOnline || d.online));
        if (needle) {
          // The type is searched by its code ("printer") and by what the page shows
          // for it in this language ("Drucker"), a custom type by its own text.
          list = list.filter((d) => [d.name, d.ip, d.mac, d.vendor, d.hostname, d.notes, d.location, d.room, d.mount, d.type, this.typeText(d.type)]
            .filter(Boolean).some((v) => String(v).toLowerCase().includes(needle)));
        }
        const key = this.sortKey;
        const where = WHERE_FIELDS.some((f) => f.key === key);
        return list.slice().sort((a, b) => {
          let x = a[key]; let y = b[key];
          if (key === 'ip') { x = ipSortKey(a.ip); y = ipSortKey(b.ip); }
          if (key === 'lastSeen') { x = a.lastSeen || 0; y = b.lastSeen || 0; }
          // Where a device is: those without it come last, whichever way it is sorted.
          if (where) { x = String(x || '').trim(); y = String(y || '').trim(); return compareWhere(key, x, y) * (x && y ? this.sortDir : 1); }
          if (typeof x === 'string' || typeof y === 'string') { x = String(x || ''); y = String(y || ''); return this.sortDir * x.localeCompare(y); }
          return this.sortDir * ((x || 0) - (y || 0));
        });
      },
      /** What the devices can be put into groups by. Without any, the cards are in their networks. */
      groupChoices() {
        return [{ id: '', label: this.t(this.deviceView === 'card' ? 'Networks' : 'None'), icon: '' },
          { id: 'type', label: this.t('Type'), icon: CLASS_ICON.type },
          ...WHERE_FIELDS.map((f) => ({ id: f.key, label: this.t(f.label), icon: CLASS_ICON[f.key] }))];
      },
      /**
       * The devices by type, or by where they are: a heading and its devices for each.
       *
       * A room goes by its place as well, and a mounting by its room, so the "Office" of two
       * buildings is two groups. The types are in the order of the picker (networking first),
       * the floors among the places in theirs (B3 … 10F), the rest in the reader's alphabet; what
       * has not been filled in comes last. Null when nothing is chosen.
       */
      classSections() {
        const by = this.deviceGroupBy;
        if (!by) return null;
        const at = WHERE_FIELDS.findIndex((f) => f.key === by);
        const types = TYPE_CATEGORY.flatMap((c) => c.types).filter((k) => k !== 'unknown');
        const secs = {};
        for (const g of this.deviceGroups) {
          let s;
          if (by === 'type') {
            const type = this.knownKind(g.rep) ? g.rep.type : 'unknown';
            const n = types.indexOf(type);
            s = { key: 'type:' + type, unset: type === 'unknown', order: n < 0 ? types.length : n, words: [this.typeText(type)], path: [], label: this.typeText(type), icon: this.icon({ type }) };
          } else {
            const words = WHERE_FIELDS.slice(0, at + 1).map((f) => String(g.rep[f.key] || '').trim());
            const unset = !words[at];
            s = { key: by + ':' + (unset ? '' : words.join('\n')), unset, order: 0, words, path: unset ? [] : words.slice(0, at).filter(Boolean), label: words[at] || this.t('Not set'), icon: CLASS_ICON[by] };
          }
          (secs[s.key] || (secs[s.key] = Object.assign(s, { groups: [] }))).groups.push(g);
        }
        return Object.values(secs).sort((a, b) => (a.unset - b.unset) || (a.order - b.order)
          || a.words.reduce((r, w, i) => r || compareWhere(by === 'type' ? by : WHERE_FIELDS[i].key, w, b.words[i]), 0));
      },
      /** The list: one run of rows, or a heading and its rows for each group. */
      deviceListSections() {
        return this.classSections || [{ key: 'all', label: '', path: [], groups: this.deviceGroups }];
      },
      // One entry per physical device: rows that share a MAC (the server's two
      // addresses, say) are folded together and their addresses listed under
      // the one name. Devices without a MAC stand alone.
      /**
       * The cards, by network: a device goes under the network its address is in
       * (the networks scanned and this server's own). One network, one run of
       * cards with no heading; several, a heading and a run for each.
       */
      deviceCardSections() {
        const ipn = (ip) => String(ip || '').split('.').reduce((n, o) => (n * 256) + Number(o), 0);
        if (this.classSections) return this.classSections.map((s) => ({ ...s, groups: s.groups.slice().sort((a, b) => ipn(a.rep.ip) - ipn(b.rep.ip)) }));
        const nets = [];
        const add = (cidr) => {
          const m = String(cidr || '').match(/^(\d+\.\d+\.\d+\.\d+)\/(\d+)$/);
          if (!m) return;
          const bits = Number(m[2]);
          const mask = bits === 0 ? 0 : (-1 << (32 - bits)) >>> 0;
          const base = (ipn(m[1]) & mask) >>> 0;
          const label = [base >>> 24, (base >>> 16) & 255, (base >>> 8) & 255, base & 255].join('.') + '/' + bits;
          if (!nets.some((n) => n.label === label)) nets.push({ label, base, mask, bits });
        };
        for (const t2 of (this.status.targets || [])) add(t2.cidr);
        for (const [net, bits] of this.localSubnets()) add(net + '/' + bits);
        // The narrowest network that holds the address wins.
        nets.sort((a, b) => b.bits - a.bits);
        // An address on no network this server knows is shown under its own /24,
        // the way it would be written, rather than as "other".
        const netOf = (ip) => {
          const here = ipn(ip);
          if (!ip || !Number.isFinite(here) || !/^\d+\.\d+\.\d+\.\d+$/.test(String(ip))) return null;
          const known = nets.find((n) => ((here & n.mask) >>> 0) === n.base);
          if (known) return known;
          const base = (here & 0xFFFFFF00) >>> 0;
          return { label: [base >>> 24, (base >>> 16) & 255, (base >>> 8) & 255, 0].join('.') + '/24', base };
        };
        const secs = {};
        const order = [];
        const put = (net, card) => {
          const key = net ? net.label : 'other';
          if (!secs[key]) { secs[key] = { key, label: net ? net.label : this.t('Other networks'), base: net ? net.base : Infinity, groups: [] }; order.push(key); }
          secs[key].groups.push(card);
        };
        for (const g of this.deviceGroups) {
          // A machine on several networks (this server: the LAN and its container
          // bridges) is on each of them: one card under each, with the address it
          // has there (owner, 2026-09-28).
          const byNet = {};
          const nOrder = [];
          for (const m of g.members) {
            const net = netOf(m.ip);
            const k = net ? net.label : 'other';
            if (!byNet[k]) { byNet[k] = { net, members: [] }; nOrder.push(k); }
            byNet[k].members.push(m);
          }
          if (nOrder.length <= 1) { put(byNet[nOrder[0]] ? byNet[nOrder[0]].net : null, g); continue; }
          for (const k of nOrder) {
            const part = byNet[k];
            const inRep = part.members.indexOf(g.rep) >= 0;
            const rep = inRep ? g.rep : Object.assign({}, g.rep, { ip: part.members[0].ip });
            put(part.net, Object.assign({}, g, { key: g.key + '@' + k, members: part.members, rep, online: part.members.some((m) => m.online) }));
          }
        }
        for (const k of order) secs[k].groups.sort((a, b) => ipn(a.rep.ip) - ipn(b.rep.ip));
        return order.map((k) => secs[k]).sort((a, b) => a.base - b.base);
      },
      deviceGroups() {
        const groups = [];
        const byKey = {};
        const rank = (z) => (z.label ? 2 : (z.hostname ? 1 : 0));
        for (const d of this.shownDevices) {
          // This server's own addresses are one machine even across its several
          // interfaces (eth0 and the container bridge have different MACs), so
          // they group as "this server". Everything else groups by MAC.
          const self = this.isSelf(d) || this.onHostBridge(d.ip);
          const key = self ? 'self' : (d.mac ? ('mac:' + d.mac) : ('id:' + d.id));
          let g = byKey[key];
          if (!g) { g = byKey[key] = { key, members: [], rep: d, online: false, lastSeen: 0, isSelf: self }; groups.push(g); }
          g.members.push(d);
          if (d.online) g.online = true;
          if ((d.lastSeen || 0) > g.lastSeen) g.lastSeen = d.lastSeen || 0;
          if (rank(d) > rank(g.rep)) g.rep = d;
        }
        const ipn = (ip) => String(ip || '').split('.').reduce((n, o) => (n * 256) + Number(o), 0);
        for (const g of groups) g.members.sort((a, b) => ipn(a.ip) - ipn(b.ip));
        return groups;
      },
    },
    methods: {
      // Reading this.locale makes every t() call re-evaluate when the language
      // changes, so switching redraws the whole interface.
      t(text, vars) { return this.locale, T(text, vars); },

      // ---- the AI assistant (through AI-Hub; modelled on EditBase, 2026-10-04) ----
      // It answers in words only. It runs nothing: it is shown the result on the
      // screen, as the person sees it, and explains it. The device list, when the
      // administrator allows it, is added by the server, never sent from here.
      async aiLoad() {
        try {
          const st = await api('ai/status');
          Object.assign(this.ai, { show: !!st.show, ready: !!st.ready, reason: st.reason || '', model: st.model || '',
            read: Array.isArray(st.read) ? st.read : [], search: !!st.search, adminTools: !!st.adminTools, imagesOk: !!st.images });
          if (st.width && this.aiValidWidth(String(st.width))) { this.ai.width = this.aiValidWidth(String(st.width)); this.aiSplitWidth(); }
        } catch (e) { this.ai.show = false; }
        if (this.ai.show) { await this.aiRestore(); }
      },
      // ---- the conversation lasts while this tab is open and the person stays logged in
      // (the owner, 2026-10-06). Its token is kept in this tab's sessionStorage, so a reload
      // goes on with it and a new tab starts afresh; AI-Hub keeps what was said, for the
      // login it was said in, so after logging out and in again it starts afresh too.
      aiConvToken(make) {
        let id = this.ai.conversationId;
        if (!id) { try { id = sessionStorage.getItem(AI_CONV_KEY) || ''; } catch (e) { id = ''; } }
        if (!id && make) {
          id = this.aiNewConvId();
          try { sessionStorage.setItem(AI_CONV_KEY, id); } catch (e) { /* kept for this page only */ }
        }
        this.ai.conversationId = id;
        return id;
      },
      /** An answer as the page shows it: the approval markers become buttons, the words lose them. */
      /** A tool's name on the screen, in the person's language. */
      aiToolLabel(a) {
        const names = { list_devices: 'Look at the device list', update_devices: 'Change devices', add_device: 'Add a device', delete_devices: 'Remove devices',
          regibase_read: 'Read RegiBase', ssh: 'Run a command over SSH', shell: 'Run a shell command on this server' };
        return names[a.tool] ? this.t(names[a.tool]) : (a.label || a.tool);
      },
      aiAnswer(answer) {
        const confirm = [];
        const text = String(answer || '').replace(/\[\[nb-confirm:([0-9a-f]{8,64})\]\]/gi, (all, h) => {
          const hash = h.toLowerCase();
          if (!confirm.includes(hash)) { confirm.push(hash); }
          return '';
        }).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
        return { role: 'assistant', text, confirm };
      },
      /** What AI-Hub still keeps of this tab's conversation, back on the screen. */
      async aiRestore() {
        const id = this.aiConvToken(false);
        if (!id || this.ai.msgs.length) { return; }
        try {
          const r = await hub('?app=netbase&conversation=' + encodeURIComponent(id));
          const turns = (Array.isArray(r && r.turns) ? r.turns : []).filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string');
          if (this.ai.msgs.length || this.ai.conversationId !== id) { return; }
          // a command already approved further on is not offered again
          const approved = new Set(turns.filter((m) => m.role === 'user').map((m) => (/^approve ([0-9a-f]{8,64})$/i.exec(m.text.trim()) || [])[1]).filter(Boolean).map((h) => h.toLowerCase()));
          this.ai.msgs = turns.map((m) => {
            if (m.role === 'user') { return { role: 'user', text: m.text }; }
            const a = this.aiAnswer(m.text);
            a.confirm = a.confirm.filter((h) => !approved.has(h));
            return a;
          });
          this.aiScroll();
        } catch (e) { /* nothing to show: a new conversation */ }
      },
      /**
       * Save the conversation to Files as Markdown (AI-Hub/NetBase/…), or have the AI sum
       * it up once and save the summary. AI-Hub does both, from what it keeps.
       */
      async aiSave(summary) {
        const id = this.aiConvToken(false);
        if (!id || !this.ai.msgs.length || this.ai.busy || this.ai.saving) { return; }
        this.ai.error = '';
        this.ai.saved = null;
        this.ai.saving = summary ? 'summary' : 'plain';
        this.aiScroll();
        try {
          let file = null;
          if (!summary) {
            file = await hub('/save', { app: 'netbase', conversation: id });
          } else {
            const r = await hub('/summary', { app: 'netbase', conversation: id });
            if (!r || !r.id) { throw new Error((r && r.error) || 'not-ready'); }
            const until = Date.now() + 10 * 60 * 1000;
            while (Date.now() < until && !file) {
              await new Promise((res) => setTimeout(res, 1500));
              const x = await hub('/result/' + encodeURIComponent(r.id));
              if (x.state === 'running') { continue; }
              if (x.state === 'done' && x.file) { file = x.file; break; }
              throw new Error(x.error || x.state);
            }
            if (!file) { throw new Error('timeout'); }
          }
          if (!file || !file.path) { throw new Error('not-saved'); }
          this.ai.saved = { path: file.path, url: file.url || '' };
        } catch (e) {
          const m = String((e && e.message) || e || '');
          this.ai.error = m === 'empty' || m === 'HTTP 404' ? this.t('There is nothing kept of this conversation to save.')
            : (summary && ['busy', 'not-ready', 'timeout'].indexOf(m) >= 0 ? this.aiError(e) : this.t('The conversation could not be saved.'));
        } finally {
          this.ai.saving = '';
          this.aiScroll();
        }
      },
      aiNotReady() {
        return {
          'no-key': this.t('AI-Hub has no API key yet.'),
          'no-cli': this.t('AI-Hub\'s command line tool is not set up.'),
          'no-model': this.t('AI-Hub has no model chosen yet.'),
          'no-store': this.t('AI-Hub cannot keep an answer on this server.'),
        }[this.ai.reason] || this.t('The assistant is not ready.');
      },
      aiToggle() {
        this.ai.open = !this.ai.open;
        if (this.ai.open) {
          this.$nextTick(() => { const ta = this.$el && this.$el.querySelector('.ai-col textarea'); if (ta) { ta.focus(); } this.aiScroll(); });
        }
      },
      /** The triangle on the handle points the way the assistant opens: in from the right, or up from below on a phone held upright. */
      aiTriangle() {
        if (this.narrow && !this.sideways) { return this.ai.open ? '▼' : '▲'; }
        return this.ai.open ? '▶' : '◀';
      },
      /** A fresh conversation token: random where the browser can, otherwise time plus chance. */
      aiNewConvId() {
        try {
          if (window.crypto && crypto.getRandomValues) {
            const a = new Uint8Array(12);
            crypto.getRandomValues(a);
            return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
          }
        } catch (e) { /* fall through to the time-and-chance token */ }
        return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
      },
      /** A new conversation. An answer still on its way to the old one is dropped, and the server forgets it. */
      aiClear() {
        const old = this.aiConvToken(false);
        this.ai.ask += 1;
        Object.assign(this.ai, { msgs: [], busy: false, error: '', saved: null, note: '' });
        this.ai.conversationId = '';
        try { sessionStorage.removeItem(AI_CONV_KEY); } catch (e) { /* nothing kept */ }
        if (old) {
          api('ai/forget', { method: 'POST', body: JSON.stringify({ conversation: old }) }).catch(() => { /* best effort */ });
        }
      },
      aiKey(e) {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !this.ai.composing && e.keyCode !== 229) {
          e.preventDefault();
          this.aiSend();
        }
      },
      aiScroll() { this.$nextTick(() => { const box = this.$refs.aiMsgs; if (box) { box.scrollTop = box.scrollHeight; } }); },
      // ---- copying a message, and images with a question (the owner, 2026-10-06) ----
      /**
       * Copy one message as it stands on the screen: the person's own words, or the answer's
       * plain text (Markdown marks and all). The clipboard API where the browser offers it,
       * otherwise a hidden text box and the copy command.
       */
      async aiCopy(m) {
        const text = String((m && m.text) || '');
        let ok = false;
        try {
          if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); ok = true; }
        } catch (e) { ok = false; }
        if (!ok) {
          const prev = document.activeElement;
          const ta = document.createElement('textarea');
          ta.value = text;
          ta.setAttribute('readonly', '');
          ta.style.cssText = 'position:fixed;top:-1000px;left:-1000px;opacity:0;';
          document.body.appendChild(ta);
          ta.select();
          try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
          document.body.removeChild(ta);
          if (prev && prev.focus) { try { prev.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
        }
        if (!ok) { return; }
        m.copied = (m.copied || 0) + 1;
        const mark = m.copied;
        setTimeout(() => { if (m.copied === mark) { m.copied = 0; } }, 1500);
      },
      /** A pasted image goes with the question; pasted words are pasted as ever (text from Word or Excel brings a picture of itself too). */
      aiPaste(e) {
        const cd = e.clipboardData;
        const files = Array.from((cd && cd.files) || []);
        if (!files.length) { return; }
        let text = '';
        try { text = cd.getData('text/plain') || ''; } catch (err) { text = ''; }
        if (text.trim()) { return; }
        e.preventDefault();
        this.aiAddFiles(files);
      },
      aiHasFiles(e) {
        const types = e.dataTransfer && e.dataTransfer.types;
        return !!types && Array.from(types).includes('Files');
      },
      aiDragOver(e) {
        if (!this.aiHasFiles(e)) { return; }
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        this.ai.drop = true;
      },
      aiDragLeave(e) {
        if (!e.currentTarget || !e.currentTarget.contains(e.relatedTarget)) { this.ai.drop = false; }
      },
      aiDrop(e) {
        this.ai.drop = false;
        if (!this.aiHasFiles(e)) { return; }
        e.preventDefault();
        this.aiAddFiles(Array.from(e.dataTransfer.files || []));
      },
      /**
       * Photos chosen with the button. The box is emptied, so that the same photo can be chosen
       * again after × has taken it off. A phone takes a moment to make large photos smaller: until
       * then nothing is sent, or the question would go without them.
       */
      async aiPicked(e) {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        if (!files.length) { return; }
        this.ai.adding = true;
        try { await this.aiAddFiles(files); } finally { this.ai.adding = false; }
      },
      /**
       * Add images to the question: PNG, JPEG, GIF or WebP, up to 4, at most 5 MB each. A photo
       * longer than 2000px is made smaller here first; anything refused says why under the
       * thumbnails. AI-Hub checks all of it again on the server.
       */
      async aiAddFiles(files) {
        const MAX_N = 4;
        const MAX_BYTES = 5 * 1024 * 1024;
        const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
        this.ai.attNote = '';
        if (!this.ai.ready) { return; }
        if (!this.ai.imagesOk) { this.ai.attNote = this.t('This AI connection cannot send images.'); return; }
        for (const f of files) {
          if (!TYPES.includes(f.type)) { this.ai.attNote = this.t('Only PNG, JPEG, GIF and WebP images can be sent.'); continue; }
          if (this.ai.images.length >= MAX_N) { this.ai.attNote = this.t('Up to 4 images can be sent at once.'); break; }
          let img = null;
          try { img = await this.aiPrepImage(f, MAX_BYTES); } catch (e) { this.ai.attNote = this.t('The image could not be read.'); continue; }
          if (!img) { this.ai.attNote = this.t('An image can be at most 5 MB.'); continue; }
          if (this.ai.images.length >= MAX_N) { this.ai.attNote = this.t('Up to 4 images can be sent at once.'); break; }
          this.ai.images.push(img);
        }
        this.aiScroll();
      },
      /** One image, ready to send: made smaller if its long side is over 2000px; null when it is still over the size limit. */
      async aiPrepImage(file, maxBytes) {
        const LONG = 2000;
        let blob = file;
        const src = URL.createObjectURL(file);
        try {
          const im = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = src; });
          const w = im.naturalWidth; const h = im.naturalHeight;
          if (!w || !h) { throw new Error('unreadable'); }
          if (Math.max(w, h) > LONG) {
            const k = LONG / Math.max(w, h);
            const c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
            const g = c.getContext('2d');
            const encode = (type) => new Promise((resolve) => c.toBlob(resolve, type, 0.9));
            g.drawImage(im, 0, 0, c.width, c.height);
            blob = await encode(file.type === 'image/jpeg' || file.type === 'image/webp' ? file.type : 'image/png');
            if (blob && blob.size > maxBytes && blob.type !== 'image/jpeg') {
              // A photo kept as PNG can still be too large: as JPEG, on white (JPEG has no transparency).
              g.globalCompositeOperation = 'destination-over';
              g.fillStyle = '#fff';
              g.fillRect(0, 0, c.width, c.height);
              blob = await encode('image/jpeg');
            }
            if (!blob) { throw new Error('unreadable'); }
          }
        } finally { URL.revokeObjectURL(src); }
        if (blob.size > maxBytes) { return null; }
        const url = await new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = reject; r.readAsDataURL(blob); });
        const comma = url.indexOf(',');
        return { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), name: file.name || '', type: blob.type || file.type, size: blob.size, url, data: url.slice(comma + 1) };
      },
      aiUnattach(k) {
        this.ai.images.splice(k, 1);
        this.ai.attNote = '';
      },
      /** "500px" or "30%", within sense (pixels 240–1200, a percentage of the window 15–60); null otherwise. */
      aiValidWidth(w) {
        const m = /^(\d{1,4}(?:\.\d{1,2})?)(px|%)$/.exec(String(w || '').trim());
        if (!m) return null;
        const n = Number(m[1]);
        if ((m[2] === 'px' && n >= 240 && n <= 1200) || (m[2] === '%' && n >= 15 && n <= 60)) return m[1] + m[2];
        return null;
      },
      /** The column's width as CSS. A percentage is of the layout, which is the window's width. */
      aiWidth() { return this.aiValidWidth(this.ai.width) || '500px'; },
      /** The kept width ("500px", "30%") as the number and the unit shown in Settings → AI assistant. */
      aiSplitWidth() {
        const m = /^(\d+(?:\.\d+)?)(px|%)$/.exec(this.ai.width);
        this.ai.widthW = m ? Number(m[1]) : 500;
        this.ai.widthU = m ? m[2] : 'px';
      },
      // ---- the edge between the work and the AI assistant (the owner, 2026-10-06) ----
      // Dragged, the column takes the width the pointer leaves it, in the unit the setting is
      // kept in (a percentage stays a percentage of the layout, which is the window's width),
      // within the limits Settings allows and never past the column's own 70%. Let go, it is
      // kept where Settings keeps it. A double click puts back 500px; ← → move it 10px.
      aiGripDown(e) {
        if (e.button !== 0) return;
        const col = e.currentTarget.parentElement;
        this._aiGrip = { x: e.clientX, w: col.getBoundingClientRect().width, was: this.aiWidth() };
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* the moves still come while the pointer is over it */ }
        document.documentElement.classList.add('nb-col-resizing');
        e.preventDefault();
      },
      aiGripMove(e) {
        if (this._aiGrip) this.aiGripPx(this._aiGrip.w + this._aiGrip.x - e.clientX, e.currentTarget.parentElement);
      },
      aiGripUp() {
        const g = this._aiGrip;
        if (!g) return;
        this._aiGrip = null;
        document.documentElement.classList.remove('nb-col-resizing');
        if (this.aiWidth() !== g.was) this.aiGripSave();
      },
      aiGripPx(px, col) {
        const box = (col && col.parentElement && col.parentElement.getBoundingClientRect().width) || window.innerWidth || 1000;
        px = Math.min(px, box * 0.7);
        const u = this.ai.widthU === '%' ? '%' : 'px';
        let n = u === '%' ? px / box * 100 : Math.round(px);
        n = u === '%' ? Math.min(60, Math.max(15, n)) : Math.min(1200, Math.max(240, n));
        this.ai.width = (Math.round(n * 100) / 100) + u;
        this.aiSplitWidth();
      },
      aiGripKey(e) {
        const d = { ArrowLeft: 10, ArrowRight: -10 }[e.key];
        if (!d) return;
        e.preventDefault();
        const col = e.currentTarget.parentElement;
        this.aiGripPx(col.getBoundingClientRect().width + d, col);
        clearTimeout(this._aiGripT);
        this._aiGripT = setTimeout(() => this.aiGripSave(), 400);
      },
      aiGripReset() { this.ai.width = '500px'; this.aiSplitWidth(); this.aiGripSave(); },
      async aiGripSave() {
        clearTimeout(this._aiGripT);
        try { await api('ai/width', { method: 'POST', body: JSON.stringify({ width: this.aiWidth() }) }); } catch (e) { /* kept on this page at least */ }
      },
      /**
       * Settings → AI assistant: the number and the unit, brought within sense (pixels
       * 240–1200, a percentage 15–60) the moment they change, applied at once and kept
       * on the server, per person -- the way the other settings in that dialog are.
       */
      async aiSaveWidth() {
        const u = this.ai.widthU === '%' ? '%' : 'px';
        let n = Number(this.ai.widthW);
        if (!(n > 0)) n = u === '%' ? 30 : 500;
        n = u === '%' ? Math.min(60, Math.max(15, n)) : Math.min(1200, Math.max(240, n));
        n = Math.round(n * 100) / 100;
        const w = n + u;
        this.ai.widthW = n; this.ai.widthU = u;
        if (w === this.ai.width) return;
        this.ai.width = w;
        try { await api('ai/width', { method: 'POST', body: JSON.stringify({ width: w }) }); } catch (e) { /* kept for this page at least */ }
      },
      /**
       * What the model is shown: which tab the person is on and the result on it,
       * as they see it -- the text of the active tool's section without its input
       * cards (the boxes and buttons that ask the question).
       */
      aiContext() {
        const out = { tab: this.tab, label: this.t(this.currentTab.label), text: '' };
        const content = this.$el && this.$el.querySelector('.main > .content');
        const section = content && Array.from(content.children).find((el) => el.tagName === 'SECTION');
        if (!section) return out;
        const parts = [];
        const skip = (el) => el.classList && (el.classList.contains('tool-card') || el.classList.contains('seg')
          || el.classList.contains('view-toggle') || el.classList.contains('scan-card') || el.classList.contains('card-tip'));
        for (const el of Array.from(section.children)) {
          if (skip(el)) continue;
          const text = (el.innerText || '').trim();
          if (text) parts.push(text);
        }
        out.text = parts.join('\n\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').slice(0, 20000);
        return out;
      },
      aiError(e) {
        const m = String((e && e.message) || e || '');
        if (m === 'busy') { return this.t('Too many questions at once. Wait a moment and ask again.'); }
        if (m === 'not-ready') { return this.aiNotReady(); }
        if (m === 'not-allowed') { return this.t('The administrator has not allowed the assistant for you.'); }
        if (m === 'timeout') { return this.t('No answer came back in time.'); }
        if (m === 'no-images') { return this.t('This AI connection cannot send images.'); }
        if (m === 'too-many-images') { return this.t('Up to 4 images can be sent at once.'); }
        if (m === 'image-too-large') { return this.t('An image can be at most 5 MB.'); }
        if (m === 'image-type') { return this.t('Only PNG, JPEG, GIF and WebP images can be sent.'); }
        return this.t('The assistant could not answer: {e}', { e: m });
      },
      async aiSend() {
        const text = this.ai.input.trim();
        const images = this.ai.images.slice();
        if ((!text && !images.length) || this.ai.busy || this.ai.adding || !this.ai.ready) { return; }
        this.ai.input = '';
        this.ai.error = '';
        this.ai.images = [];
        this.ai.attNote = '';
        this.ai.saved = null;
        this.ai.note = '';
        this.ai.msgs.push({ role: 'user', text, images: images.map((im) => ({ url: im.url, name: im.name })) });
        this.aiScroll();
        await this.aiRound(text, images);
      },
      /** One question and its answer. The ticket tells a reply to a conversation already cleared from one still wanted. */
      async aiRound(message, images = []) {
        const ticket = this.ai.ask;
        const conversation = this.aiConvToken(true);
        let fresh = false;
        // The server keeps the transcript for this token, so the history is only a
        // fallback -- it is used when no token is given; here the token wins.
        // A turn that had images says how many; the images themselves go with their own question only.
        const history = this.ai.msgs.slice(0, -1).map((m) => (m.images && m.images.length ? { role: m.role, text: m.text, images: m.images.length } : { role: m.role, text: m.text }));
        this.ai.busy = true;
        this.aiScroll();
        let answer = null;
        let changed = false;
        // what the tools really did, as AI-Hub recorded it from the calls (AI-Hub 0.1.5)
        let actions = [];
        try {
          const r = await api('ai/ask', { method: 'POST', body: JSON.stringify({ history, message, context: this.aiContext(), conversation,
            images: images.map((im) => ({ type: im.type, data: im.data })) }) });
          if (!r || !r.id) { throw new Error((r && r.error) || 'not-ready'); }
          const until = Date.now() + 10 * 60 * 1000;
          while (Date.now() < until) {
            await new Promise((res) => setTimeout(res, 1500));
            if (ticket !== this.ai.ask) { return; }
            const x = await api('ai/result/' + encodeURIComponent(r.id));
            if (x.state === 'running') { continue; }
            if (x.state === 'done') { answer = String(x.text || ''); fresh = !!x.fresh; changed = (x.tools || []).some((n) => AI_WRITE_TOOLS.includes(n)); actions = Array.isArray(x.actions) ? x.actions : []; break; }
            throw new Error(x.error || x.state);
          }
          if (answer === null) { throw new Error('timeout'); }
        } catch (e) {
          if (ticket === this.ai.ask) { this.ai.busy = false; this.ai.error = this.aiError(e); this.aiScroll(); }
          return;
        }
        if (ticket !== this.ai.ask) { return; }
        // AI-Hub no longer kept the conversation (a new login, or twelve hours unused): what the
        // screen still showed before this question is gone from the AI too, so it goes from here.
        if (fresh && this.ai.msgs.length > 1) {
          this.ai.msgs = this.ai.msgs.slice(-1);
          this.ai.note = this.t('The earlier conversation had ended, so this one starts afresh.');
        }
        // [[nb-confirm:<hash>]] marks a command the server refused to run until the
        // administrator approves it. The marker becomes a button; the text loses it.
        this.ai.msgs.push(Object.assign(this.aiAnswer(answer), { actions: actions.filter((a) => a && a.kind !== 'read') }));
        this.ai.busy = false;
        this.aiScroll();
        // the assistant changed the device list: show it (2026-11-07)
        if (changed) {
          try { await this.loadDevices(); } catch (e) { /* the list shows it on the next load */ }
        }
      },
      /**
       * The administrator approves one refused command. The approval is a message of
       * their own ("approve <hash>"), so the server takes it from them and never from
       * anything the model wrote; the hash names the exact command, so nothing else
       * is approved with it.
       */
      async aiApprove(m, hash) {
        if (this.ai.busy || !this.ai.ready) { return; }
        m.confirm = (m.confirm || []).filter((h) => h !== hash);
        const text = 'approve ' + hash;
        this.ai.error = '';
        this.ai.msgs.push({ role: 'user', text });
        this.aiScroll();
        await this.aiRound(text);
      },
      // A location preset in the reader's language; a floor ("2F") as written.
      locText(k) {
        if (!String(k).startsWith('loc:')) return k;
        const s = this.t(k);
        return s === k ? k.slice(4) : s;
      },
      // The list for one part: the presets in their groups, then what has been typed by
      // hand on any device (and the value in hand), so it can be picked again.
      whereChoices(f, current) {
        const groups = f.groups.map((g) => ({
          label: this.locText(g.label),
          items: this.byEnglish(g.items.map((k) => this.optionFor(String(k).startsWith('loc:') ? k.slice(4) : k, this.locText(k))), g.label === 'loc:Floors'),
        }));
        const known = new Set(groups.flatMap((g) => g.items.map((o) => o.v)));
        const own = [...this.usedWhere[f.key], current].filter((v, i, a) => v && !known.has(v) && a.indexOf(v) === i)
          .sort((x, y) => x.localeCompare(y)).map((v) => ({ v, label: v }));
        if (own.length) groups.push({ label: this.t('Entered by hand'), items: own });
        return groups;
      },
      // One entry of a list: "<the reader's language> - English" (English alone when the
      // two are the same), valued by what the reader sees, since that is what is saved.
      // The list is in English order (byEnglish), which the English half makes plain.
      optionFor(english, shown) {
        return { v: shown, en: english, label: shown && shown !== english ? shown + ' - ' + english : english };
      },
      // Every list in English order, whatever the language, so an entry is always in the
      // same place and typing its first letter jumps to it. Floors keep their own order
      // (B3 … 10F), which the alphabet would scramble.
      byEnglish(items, keepOrder) {
        if (keepOrder) return items;
        const c = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
        return items.slice().sort((a, b) => c.compare(a.en, b.en));
      },
      // "Other" turns the list into a text field in the same place, as for the type.
      pickWhere(key, ev) {
        if (ev.target.value === this.customType) { this.whereOwn[key] = true; this.editWhere[key] = ''; this.focusOwnType(ev); return; }
        this.editWhere[key] = ev.target.value;
      },
      pickWhereRow(r, key, ev) {
        if (ev.target.value === this.customType) { r.own[key] = true; r[key] = ''; this.focusOwnType(ev); return; }
        r[key] = ev.target.value;
      },
      // "1F Guest room Wall": the three parts in one line, empty ones left out.
      whereText(d) { return d ? [d.location, d.room, d.mount].filter(Boolean).join(' ') : ''; },
      // The same, each part on its own with its icon, for the tags of a device.
      whereParts(d) {
        return WHERE_FIELDS.filter((f) => String((d && d[f.key]) || '').trim())
          .map((f) => ({ key: f.key, label: this.t(f.label), text: String(d[f.key]).trim(), icon: CLASS_ICON[f.key] }));
      },
      kindWords(type) { return breakable(this.typeText(type)); },
      /** Whether anything is known of what a device is. */
      knownKind(d) { return !!(d && d.type && d.type !== 'unknown'); },
      ago, stamp,
      progressText(scan) {
        const p = scan && scan.progress;
        if (!p) return scan ? (scan.message || scan.phase) : '';
        const v = { done: p.done, total: p.total };
        switch (p.key) {
          case 'arp': return T('{done} devices in the ARP table', v);
          case 'sweep': return T('{done} / {total} addresses swept', v);
          case 'names': return T('Asking devices for their names ({done} / {total})', v);
          case 'names2': return T('Asking again, more slowly ({done} / {total})', v);
          case 'mcastListen': return T('Waiting for devices to announce themselves — this takes a few seconds');
          case 'mcast': return T('Multicast discovery complete');
          case 'ports': return T('Checking services ({done} / {total})', v);
          case 'portsAll': return T('Checking ports ({done} / {total})', v);
          case 'rdns': return T('Reverse DNS ({done} / {total})', v);
          default: return scan.message || scan.phase;
        }
      },
      // A short word for the step under way, so the bar resetting between steps
      // reads as "now doing the next thing" rather than "going backwards".
      phaseLabel(scan) {
        const key = (scan && scan.progress && scan.progress.key) || (scan && scan.phase) || '';
        switch (key) {
          case 'arp': return T('Reading the ARP table');
          case 'sweep': return T('Searching for devices');
          case 'names': case 'names2': return T('Asking for names');
          case 'mcastListen': case 'mcast': return T('Listening for announcements');
          case 'ports': case 'portsAll': return T('Checking ports');
          case 'rdns': return T('Reverse DNS');
          default: return T('Working…');
        }
      },
      // The listening step has no count to show a fraction of, so the bar runs
      // as an indeterminate stripe instead of sitting at a misleading 0%.
      phaseWaiting(scan) {
        return !!(scan && scan.progress && scan.progress.key === 'mcastListen');
      },
      icon(d) { return TYPE_ICON[d.type] || (d.type ? CUSTOM_TYPE_SVG : TYPE_ICON.unknown); },
      // A template's translated label, or the user's own words as they typed them.
      typeText(type) {
        if (!type) return this.t(TYPE_LABEL.unknown);
        return TYPE_LABEL[type] ? this.t(TYPE_LABEL[type]) : String(type);
      },
      // What the picker holds, for a stored type: a template key, or "Other"
      // with the text beside it.
      typePick(type) {
        if (!type || TYPE_LABEL[type]) return { type: type || 'unknown', text: '' };
        return { type: CUSTOM_TYPE, text: String(type) };
      },
      // Choosing "Other" turns the list into a text field in the same place;
      // put the cursor straight into it.
      focusOwnType(ev) {
        const box = ev.target.parentElement;
        this.$nextTick(() => { const input = box && box.querySelector('.type-own input'); if (input) input.focus(); });
      },
      // Back from the text field to the list: the device's own template if it
      // had one, otherwise "Unknown". The typed text is kept for a return trip.
      typeBack(previous) { return TYPE_LABEL[previous] ? previous : 'unknown'; },
      // The type to save. "Other" left blank keeps whatever the device had.
      typeToSave(type, text, previous) {
        if (type !== CUSTOM_TYPE) return type;
        return String(text || '').trim() || previous || 'unknown';
      },
      vendorText(d) {
        if (!d.vendor) return d.mac ? T('Not registered') : '—';
        return d.vendor === '__randomized__' ? T('Randomised (privacy) address') : d.vendor;
      },
      // Just the maker's name, for the label shown before the device icon. Empty
      // when the maker is unknown or a privacy MAC. Common company suffixes are
      // trimmed so the row stays short (ASUSTek COMPUTER INC. -> ASUSTek).
      vendorShort(d) {
        // A maker known only by the device's own name (SwitchBot's hubs carry Espressif's
        // MAC block), shown by that name rather than by the radio chip's maker.
        const said = [d.hostname, d.label, d.extra && d.extra.mdns].filter(Boolean).join(' ');
        if (/switch[ _-]?bot/i.test(said)) return 'SwitchBot';
        if (!d.vendor || d.vendor === '__randomized__') return '';
        let v = String(d.vendor)
          .replace(/[,.]?\s*(inc|inc\.|corp|corp\.|corporation|co\.,? ?ltd\.?|co\.|ltd\.?|gmbh|s\.a\.|technologies|technology|electronics|electronic|communications|computer|company|networks|international)\b\.?/gi, '')
          .replace(/\s{2,}/g, ' ').replace(/[\s,\.]+$/, '').trim();
        return v.length > 22 ? v.slice(0, 21) + '…' : v;
      },
      fieldLabel(key) {
        const map = {
          registrar: 'Registrar', created: 'Created', updated: 'Updated', expires: 'Expires',
          status: 'Status', registrant: 'Registrant', abuse: 'Abuse contact', nameservers: 'Name servers',
          range: 'Range', cidr: 'CIDR', name: 'Network name', org: 'Organisation', country: 'Country', asn: 'AS number',
          family: 'Family', address: 'Address', netmask: 'Netmask', wildcard: 'Wildcard', network: 'Network',
          broadcast: 'Broadcast', firstHost: 'First host', lastHost: 'Last host', hosts: 'Usable hosts',
          total: 'Total addresses', private: 'Private range',
        };
        return map[key] || key;
      },
      sortBy(key) {
        if (this.sortKey === key) { this.sortDir *= -1; } else { this.sortKey = key; this.sortDir = 1; }
        try { localStorage.setItem('netbase.sort', JSON.stringify({ key: this.sortKey, dir: this.sortDir })); } catch (e) { /* private window */ }
      },
      // カードは高さを固定して1〜2行で切り、マウスを乗せると全部をポップアップで見せる
      // （オーナー 2026-09-28 案2）。触れる画面ではカードを押せば詳しい画面が開く。
      showCardTip(g, ev) {
        clearTimeout(this.cardTipTimer);
        const el = ev.currentTarget;
        this.cardTipTimer = setTimeout(() => {
          if (!el || !el.isConnected) return;
          const r = el.getBoundingClientRect();
          const w = 280;
          const right = r.right + 8 + w <= window.innerWidth;
          this.cardTip = { g, x: right ? r.right + 8 : Math.max(8, r.left - 8 - w), y: Math.max(8, Math.min(r.top, window.innerHeight - 240)) };
        }, 350);
      },
      hideCardTip() { clearTimeout(this.cardTipTimer); this.cardTip = null; },
      setDeviceView(v) { this.deviceView = v; try { localStorage.setItem('netbase.deviceView', v); } catch (e) {} },
      setGroupBy(v) { this.deviceGroupBy = v; try { localStorage.setItem('netbase.deviceGroup', v); } catch (e) { /* private window */ } },
      sortClass(key) { return this.sortKey === key ? (this.sortDir > 0 ? 'sorted asc' : 'sorted desc') : ''; },
      fail(e) {
        clearTimeout(this.noteTimer);
        // A refusal that only wants the master key is not an error to read and
        // dismiss — it is a question. So it is asked instead of announced.
        if (e && e.needsKey) { this.keyAsk = true; return; }
        this.banner = { kind: 'error', text: String((e && e.message) || e), reload: !!(e && e.sessionLost) };
      },
      reloadPage() { window.location.reload(); },
      /**
       * An error stays up until it is read, but only until the next thing is
       * done. Before, it stayed until it was closed or the tab changed, so the
       * error of the last task sat over the next one as if it were about it.
       * What counts as the next task is what a person does: a button pressed,
       * Enter in a field, a choice made in a list, a row opened, a file dropped,
       * a key that acts on a file list. A refresh NetBase makes on its own is not
       * one, or a fresh error would be wiped by the reload that follows it. The
       * banner's own buttons are not one either, and a notice that the session
       * has run out stays: nothing works until the page is reloaded.
       */
      onRootAction(e) {
        const b = this.banner;
        if (!b || b.kind !== 'error' || b.reload) return;
        const t = e.target;
        if (!(t instanceof Element) || t.closest('.banner')) return;
        if (e.type === 'click' && !t.closest('button, .btn, a[href], [role=button], .mail-row')) return;
        if (e.type === 'change' && !t.matches('select, input[type=checkbox], input[type=radio]')) return;
        if (e.type === 'keydown') {
          const field = e.key === 'Enter' && t.matches('input, select');
          const list = ['Enter', 'F2', 'F5', 'Delete', 'Backspace'].includes(e.key) && t.closest('.pane-body');
          if (!field && !list) return;
        }
        clearTimeout(this.noteTimer);
        this.banner = null;
      },
      note(text) {
        this.banner = { kind: 'info', text };
        // An informational notice (a finished scan, a saved file) fades on its
        // own; an error stays until it is read and closed.
        clearTimeout(this.noteTimer);
        this.noteTimer = setTimeout(() => {
          if (this.banner && this.banner.kind === 'info') this.banner = null;
        }, 6000);
      },

      /** The machine NetBase is running on, which is in the list like any other. */
      /**
       * What to call a device on the list.
       *
       * The address now sits on its own line underneath, so a row that repeats
       * it as the name says nothing twice. Say instead that there is no name.
       */
      listName(device) {
        const real = (device && (device.label || device.hostname)) || '';
        return real ? { text: real, named: true } : { text: T('- no name -'), named: false };
      },
      isSelf(device) { return !!device && (device.sources || []).indexOf('self') >= 0; },
      // How the reported name was obtained, so an obtained name is never taken
      // for a NetBIOS name when it came from mDNS or a reverse lookup.
      nameSource(device) {
        const from = device && device.extra && device.extra.nameFrom;
        switch (from) {
          case 'netbios': return T('NetBIOS name');
          case 'mdns': return T('mDNS name');
          case 'rdns': return T('reverse DNS');
          case 'self': return T('this server');
          default: return '';
        }
      },
      /**
       * A device heard on this wire whose address belongs to somewhere else.
       *
       * It announced itself, so it is certainly here; but nothing on this
       * server can route to it and it cannot answer, so its ports cannot be
       * checked and its pages cannot be opened. Saying so is kinder than
       * letting somebody click and wait.
       */
      // The netmask for a device's address, when it sits on one of this
      // server's own subnets; blank for an address off this server's networks.
      netmaskFor(device) {
        if (!device || !device.ip) return '';
        const value = (ip) => ip.split('.').reduce((n, o) => (n * 256) + Number(o), 0);
        const here = value(device.ip);
        if (!Number.isFinite(here)) return '';
        for (const t2 of (this.status.targets || [])) {
          const [net, bitsText] = String(t2.cidr || '').split('/');
          const bits = Number(bitsText);
          if (!net || !Number.isFinite(bits)) continue;
          const mask = bits === 0 ? 0 : (-1 << (32 - bits)) >>> 0;
          if ((value(net) & mask) === (here & mask)) {
            const dotted = [24, 16, 8, 0].map((s) => (mask >>> s) & 255).join('.');
            return dotted + ' (/' + bits + ')';
          }
        }
        return '';
      },
      // The prefix length (e.g. 16) for a device's address when it is on one of
      // this server's own subnets, for the "IP/NN" form; null when off-network.
      cidrBitsFor(device) {
        if (!device || !device.ip) return null;
        const value = (ip) => String(ip).split('.').reduce((n, o) => (n * 256) + Number(o), 0);
        const here = value(device.ip);
        if (!Number.isFinite(here)) return null;
        for (const [net, bits] of this.localSubnets()) {
          const mask = bits === 0 ? 0 : (-1 << (32 - bits)) >>> 0;
          if ((value(net) & mask) === (here & mask)) return bits;
        }
        return null;
      },
      // Every IPv4 subnet this server has an interface on — its own networks,
      // including the container bridges (podman0, docker0). Used both for the
      // "IP/NN" prefix and to tell which addresses live on this machine.
      localSubnets() {
        const out = [];
        for (const ifc of (this.status.interfaces || [])) {
          if (ifc.loopback) continue;
          for (const a of (ifc.addresses || [])) {
            if ((a.family === 'inet') && a.network && Number.isFinite(Number(a.cidr))) {
              out.push([a.network, Number(a.cidr), String(ifc.name || '')]);
            }
          }
        }
        // Fall back to the scan targets if the interface list is not available.
        if (out.length === 0) {
          for (const t2 of (this.status.targets || [])) {
            const [net, bitsText] = String(t2.cidr || '').split('/');
            if (net && Number.isFinite(Number(bitsText))) out.push([net, Number(bitsText), String(t2.interface || '')]);
          }
        }
        return out;
      },
      // Is this address on one of the host's own container bridges (podman0,
      // docker0, virbr…)? Such addresses are containers on this very machine, so
      // they belong under "this server", not as separate devices.
      onHostBridge(ip) {
        if (!ip) return false;
        const value = (x) => String(x).split('.').reduce((n, o) => (n * 256) + Number(o), 0);
        const here = value(ip);
        if (!Number.isFinite(here)) return false;
        const bridge = /^(docker|podman|virbr|lxc|cni|br[-0-9])/i;
        for (const [net, bits, name] of this.localSubnets()) {
          if (!bridge.test(name)) continue;
          const mask = bits === 0 ? 0 : (-1 << (32 - bits)) >>> 0;
          if ((value(net) & mask) === (here & mask)) return true;
        }
        return false;
      },
      // The networks this server routes through a router, in order: [0] is the
      // primary (lowest-metric default route), [1..] are secondaries of a
      // redundant / multi-homed setup. From the server; the container bridges
      // and unrouted subnets are deliberately not here.
      routedNets() { return this.status.routedNetworks || []; },
      systemCidr() { const n = this.routedNets(); return n.length ? n[0].cidr : ''; },
      // Which routed network an address sits on: 0 = primary, 1.. = secondary,
      // -1 = none (a container bridge, an unused range, or a foreign device) —
      // "another network".
      netRank(device) {
        if (!device || !device.ip) return -1;
        const value = (ip) => String(ip).split('.').reduce((n, o) => (n * 256) + Number(o), 0);
        const here = value(device.ip);
        if (!Number.isFinite(here)) return -1;
        const nets = this.routedNets();
        for (let i = 0; i < nets.length; i++) {
          const [net, bitsText] = String(nets[i].cidr || '').split('/');
          const bits = Number(bitsText);
          if (!net || !Number.isFinite(bits)) continue;
          const mask = bits === 0 ? 0 : (-1 << (32 - bits)) >>> 0;
          if ((value(net) & mask) === (here & mask)) return i;
        }
        return -1;
      },
      // The label for an address's network: primary shows nothing (it is the
      // norm), a secondary shows which one, anything else is "another network".
      netBadge(device) {
        const r = this.netRank(device);
        if (r === 0) return '';
        if (r >= 1) return T('Secondary network {n}', { n: r });
        return T('another network');
      },
      netTitle(device) {
        const r = this.netRank(device);
        const nets = this.routedNets();
        if (r >= 1 && nets[r]) return T('A secondary routed network of this system, via {gw}.', { gw: nets[r].gateway });
        if (r < 0) return T('This address is on a network other than the system network ({net}).', { net: this.systemCidr() });
        return '';
      },
      // Vendor text for the address line's "(…)"; blank when there is nothing
      // useful to show (no MAC, or a MAC not in the registry).
      macVendor(device) {
        if (!device || !device.vendor) return '';
        return device.vendor === '__randomized__' ? T('Randomised (privacy) address') : device.vendor;
      },
      offNetwork(device) {
        if (!device || !device.ip || this.isSelf(device)) return false;
        // "Off network" means the server has no interface on this address's
        // subnet, so it cannot reach it — judged against every local subnet,
        // container bridges (podman0/docker0) included. Judging it against only
        // the scan targets (the physical NICs) wrongly flagged a container on
        // 10.88.x, which the server does reach through its bridge.
        const nets = this.localSubnets();
        if (!nets.length) return false;
        const value = (ip) => ip.split('.').reduce((n, o) => (n * 256) + Number(o), 0);
        const here = value(device.ip);
        if (!Number.isFinite(here)) return false;
        return !nets.some(([net, bits]) => {
          if (!net || !Number.isFinite(bits)) return false;
          const mask = bits === 0 ? 0 : (-1 << (32 - bits)) >>> 0;
          return (value(net) & mask) === (here & mask);
        });
      },
      /**
       * The one line that puts this server on a device's network.
       *
       * The last address on the network is picked because it is the one least
       * likely to be handed out by a router's DHCP pool, and the interface is
       * the one the announcement arrived on.
       */
      joinCommand(device) {
        if (!device || !device.ip) return '';
        const parts = device.ip.split('.');
        const wire = device.interface || (this.status.targets || []).map((t2) => t2.interface).find(Boolean) || 'eth0';
        return 'ip addr add ' + parts[0] + '.' + parts[1] + '.' + parts[2] + '.250/24 dev ' + wire;
      },
      allowed(tool) { return !!(this.status.can || {})[tool]; },
      /** The speed, as the number of probes a second it actually sends. */
      paceLabel(mode) {
        const p = (this.status.pacing || {})[String(mode)];
        const rate = p ? p.rate : Number(mode);
        let name = T('{n}/s', { n: rate.toLocaleString() });
        // The ends of the list are worth a word, because neither is free: the
        // slowest is the one that misses nothing, the fastest misses devices.
        const rates = this.paceRates;
        if (rate === rates[0]) name = T('{pace} — most thorough', { pace: name });
        if (rate === rates[rates.length - 1]) name = T('{pace} — misses some devices', { pace: name });
        return name;
      },
      /**
       * A wait, with what it costs on the worst device the scan can meet.
       *
       * 512 sockets go out at once and a device that answers nothing holds
       * every one of them for the whole wait, so this is the honest ceiling
       * per device — and with the whole range selected, it is minutes.
       */
      waitLabel(wait) {
        // The number on its own says nothing to anyone who has not thought
        // about what a silent port costs. What it buys and what it costs does.
        const seconds = T('{n} s', { n: wait });
        const waits = this.portWaits;
        if (wait === waits[0]) return T('{wait} — quick, misses slow devices', { wait: seconds });
        if (wait === waits[waits.length - 1]) return T('{wait} — finds the slowest, takes longest', { wait: seconds });
        return T('{wait} — the usual', { wait: seconds });
      },
      /** Seconds, said the way a person would say them. */
      duration(seconds) {
        if (seconds < 90) return T('about {n} s', { n: Math.max(1, Math.round(seconds)) });
        return T('about {n} min', { n: Math.round(seconds / 60) });
      },
      /**
       * Every port on this one device.
       *
       * A sweep gives each device a moment; a device asked on its own can be
       * asked about all 65,535. It is walked in slices so no single request
       * runs long, and what is found is written back to the device, so the
       * list shows it afterwards.
       */
      async scanAllPorts(device) {
        if (this.deep.busy || !device) return;
        this.deep = { id: device.id, busy: 'ports', percent: 0, note: '', pages: [] };
        const open = [];
        try {
          let from = 1;
          for (;;) {
            const slice = await api('device/ports', {
              method: 'POST',
              body: JSON.stringify({ ip: device.ip, from, wait: 0.3, save: false }),
            });
            open.push(...(slice.open || []));
            this.deep.percent = Math.min(100, Math.round((slice.to / 65535) * 100));
            if (slice.done) break;
            from = slice.next;
          }
          // The last call writes the whole answer against the device, and adds
          // its own patient look at the ports worth being sure about.
          const settled = await api('device/ports', {
            method: 'POST',
            body: JSON.stringify({ ip: device.ip, from: 65535, wait: 0.1, save: true, open }),
          });
          const found = (settled.open || [...new Set(open)]).slice().sort((a, b) => a - b);
          device.ports = found;
          this.deep.note = found.length
            ? T('{n} ports are open: {list}', { n: found.length, list: found.join(', ') })
            : T('Nothing answered on any port.');
          await this.loadDevices();
          this.showResult();
        } catch (e) { this.fail(e); this.deep.note = ''; } finally { this.deep.busy = ''; }
      },
      /**
       * Which of this device's open ports are really web pages.
       *
       * Asking is the only honest way to know. The number is a poor guess: a
       * router here answers on 22401, and plenty of devices have nothing at
       * all on 8080. Each port is asked for its front page, and one that
       * replies with a status line is a web page whatever its number.
       */
      async findWebPages(device) {
        if (this.deep.busy || !device || !device.ports.length) return;
        this.deep = { id: device.id, busy: 'web', percent: 0, note: '', pages: [] };
        try {
          const answer = await api('device/web', {
            method: 'POST',
            body: JSON.stringify({ ip: device.ip, ports: device.ports, save: true }),
          });
          this.deep.pages = answer.pages || [];
          this.deep.note = this.deep.pages.length
            ? T('{n} of {total} ports serve a web page.', { n: this.deep.pages.length, total: device.ports.length })
            : T('None of these ports serve a web page.');
          await this.loadDevices();
          this.showResult();
        } catch (e) { this.fail(e); this.deep.note = ''; } finally { this.deep.busy = ''; }
      },
      /** An answer that lands below the fold is an answer nobody sees. */
      showResult() {
        this.$nextTick(() => {
          const el = this.$refs.deepResult;
          if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        });
      },
      /** The device list again, with the drawer still on the same device. */
      async loadDevices() {
        try {
          const r = await api('devices');
          this.devices = r.devices || this.devices;
          if (this.selected) {
            const same = this.devices.find((d) => d.id === this.selected.id);
            if (same) this.selected = same;
          }
        } catch (e) { /* the panel still holds what it just found */ }
      },
      openTypedPort() {
        if (!this.openPortReady) return;
        this.openDeviceWindow(this.selected, Number(this.openPort), this.openScheme);
      },
      /** How many ports each depth actually probes, straight from the server. */
      portCount(depth) {
        if (depth === 'all') return 65535;
        if (depth === 'wellKnown') return 1023;
        if (depth === 'high') return 64512;
        const list = depth === 'detailed' ? this.status.detailedPorts : this.status.fingerprintPorts;
        return (list || []).length;
      },

      // ---- putting the tools in the order someone actually works in --------
      startTabDrag(item, event) {
        this.dragTab = item.id;
        if (event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'move';
          // Firefox refuses to start a drag with nothing on the clipboard.
          event.dataTransfer.setData('text/plain', item.id);
        }
      },
      endTabDrag() { this.dragTab = ''; this.overTab = ''; },
      dropTab(target) {
        const from = this.dragTab;
        this.endTabDrag();
        if (!from || (target && target.id === from)) return;
        const ids = this.visibleTabs.map((x) => x.id);
        const at = ids.indexOf(from);
        if (at < 0) return;
        ids.splice(at, 1);
        // Dropped on the list itself rather than on an item: put it last.
        const to = target ? ids.indexOf(target.id) : ids.length;
        ids.splice(to < 0 ? ids.length : to, 0, from);
        this.saveTabOrder(ids);
      },
      moveTabByKey(item, event) {
        // The same rearranging without a mouse: hold Alt and use the arrows.
        if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
        event.preventDefault();
        const ids = this.visibleTabs.map((x) => x.id);
        const at = ids.indexOf(item.id);
        const to = at + (event.key === 'ArrowUp' ? -1 : 1);
        if (at < 0 || to < 0 || to >= ids.length) return;
        ids.splice(to, 0, ids.splice(at, 1)[0]);
        this.saveTabOrder(ids);
        this.$nextTick(() => {
          const el = document.querySelectorAll('.nav-list .nav-item')[to];
          if (el) el.focus();
        });
      },
      async saveTabOrder(ids) {
        // Tools this account cannot see keep their remembered places, so a
        // permission granted later does not land the tool in a strange spot.
        const hidden = (this.settings.tabOrder || []).filter((id) => !ids.includes(id));
        const order = ids.concat(hidden);
        this.settings = { ...this.settings, tabOrder: order };
        try {
          await api('settings', { method: 'POST', body: JSON.stringify({ settings: { tabOrder: order } }) });
        } catch (e) { this.fail(e); }
      },
      /** Remember where the keys are kept, for this account. */
      async saveKeyFolder() {
        const folder = String(this.settings.keyFolder || '').replace(/^\/+|\/+$/g, '');
        this.settings = { ...this.settings, keyFolder: folder };
        try {
          await api('settings', { method: 'POST', body: JSON.stringify({ settings: { keyFolder: folder } }) });
        } catch (e) { this.fail(e); }
      },
      async resetTabOrder() {
        this.settings = { ...this.settings, tabOrder: [] };
        try {
          await api('settings', { method: 'POST', body: JSON.stringify({ settings: { tabOrder: [] } }) });
        } catch (e) { this.fail(e); }
      },

      // ---- appearance (follow Nextcloud, or force light/dark) ----
      parseColor(v) {
        if (!v) return null;
        let m = String(v).trim().match(/^#([0-9a-f]{3})$/i);
        if (m) { const h = m[1]; return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)]; }
        m = String(v).trim().match(/^#([0-9a-f]{6})$/i);
        if (m) { const h = m[1]; return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
        m = String(v).match(/rgba?\(([^)]+)\)/i);
        if (m) { const p = m[1].split(',').map(parseFloat); return [p[0], p[1], p[2]]; }
        return null;
      },
      // Nextcloud's own dark mode is an app, not a media query, so read the
      // colour it actually painted and fall back to the OS preference.
      ncIsDark() {
        try {
          const rgb = this.parseColor(getComputedStyle(document.body).getPropertyValue('--color-main-background'));
          if (rgb) return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255 < 0.5;
        } catch (e) { /* fall through */ }
        return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
      },
      applyTheme() {
        const want = this.settings.theme || 'auto';
        const dark = want === 'dark' ? true : want === 'light' ? false : this.ncIsDark();
        const el = document.getElementById('netbase-root');
        if (el) el.setAttribute('data-nbtheme', dark ? 'dark' : 'light');
      },
      async setTheme(id) {
        if (!THEME_OPTIONS.some((o) => o.id === id)) return;
        this.settings.theme = id;
        this.applyTheme();
        try { await api('settings', { method: 'POST', body: JSON.stringify({ settings: { theme: id } }) }); } catch (e) { this.fail(e); }
      },
      watchNcTheme() {
        // Only 'auto' cares: repaint when the OS flips, and when Nextcloud's own
        // dark-mode app swaps its stylesheet under us.
        const repaint = () => { if ((this.settings.theme || 'auto') === 'auto') this.applyTheme(); };
        try {
          if (window.matchMedia) {
            const mq = window.matchMedia('(prefers-color-scheme: dark)');
            mq.addEventListener ? mq.addEventListener('change', repaint) : mq.addListener(repaint);
          }
        } catch (e) { /* ignore */ }
        try {
          const mo = new MutationObserver(repaint);
          mo.observe(document.head, { childList: true });
          mo.observe(document.body, { attributes: true, attributeFilter: ['class', 'data-themes'] });
        } catch (e) { /* ignore */ }
      },
      async load() {
        try {
          this.status = await api('status');
          const allowed = this.visibleTabs.map((x) => x.id);
          if (!allowed.includes(this.tab) && allowed.length) this.tab = allowed[0];
          this.version = document.getElementById('netbase-root')?.dataset.version || '';
          if (this.status.can && this.status.can.devices) {
            const r = await api('devices');
            this.devices = r.devices || [];
          }
          if (this.status.can && this.status.can.scan) {
            this.advice = await api('scan/advice');
          }
          try { this.requirements = await api('requirements'); } catch (e) { /* optional */ }
          const s = await api('settings');
          this.settings = { ...this.settings, ...s };
          this.applyTheme();
          if (s.language && s.language !== 'auto') await this.applyLanguage(s.language);
          if (s.lastTargets) this.scanTargets = s.lastTargets;
          this.restoreDiagLast();
        } catch (e) { this.fail(e); }
      },

      /** How long a sweep takes, for the hint: minutes, or hours with a decimal from two hours on. */
      sweepTime(seconds) {
        const m = Math.max(1, Math.round((seconds || 0) / 60));
        return m < 120 ? T('{n} min', { n: m }) : T('{n} h', { n: Math.round(m / 6) / 10 });
      },
      /** The hint above the scan buttons follows the range being typed (and the speed), a moment after the typing stops. */
      queueAdvice() {
        clearTimeout(this._adviceTimer);
        if (!(this.status && this.status.can && this.status.can.scan) || this.scanning) return;
        this._adviceTimer = setTimeout(async () => {
          const targets = this.scanTargets.split(',').map((x) => x.trim()).filter(Boolean);
          try { this.advice = await api('scan/advice?' + qs({ targets, pace: this.pace })); } catch (e) { /* the hint is optional */ }
        }, 400);
      },

      async startScan(override = {}) {
        if (this.scanning || this._scanStarting) return;
        this._scanStarting = true;
        // The one before puts its devices back first: this one takes note of
        // which are online when it begins.
        await this._scanEnding;
        // A new scan clears whatever the last one, or another tool, left in the
        // notice bar, so "scan finished" from before is never shown over a scan
        // that is only just under way.
        clearTimeout(this.noteTimer);
        this.banner = null;
        this.tab = 'devices';
        const targets = this.scanTargets.split(',').map((x) => x.trim()).filter(Boolean);
        // The override wins over everything, including arpOnly, so "Port scan"
        // can turn the discovery phases off and not repeat what a refresh did.
        const options = { ...this.opts, pace: this.pace, arpOnly: this.scanWhat === 'arp', diagnose: this.scanDiag, ...override };
        this.scanKind = override.ports ? 'ports' : 'refresh';
        try {
          this.advice = await api('scan/advice?' + qs({ targets, pace: this.pace }));
          const r = await api('scan', { method: 'POST', body: JSON.stringify({ targets, options }) });
          this.scan = r.scan;
          this.scanning = true;
          api('settings', { method: 'POST', body: JSON.stringify({ settings: { lastTargets: this.scanTargets } }) }).catch(() => {});
          this.pump(r.scan.id);
        } catch (e) { this.fail(e); this.scanning = false; } finally { this._scanStarting = false; }
      },
      async pump(id) {
        // An answer about a scan that was stopped must not touch the next one.
        const mine = () => this.scanning && !!this.scan && this.scan.id === id;
        let missed = 0;
        while (mine() && this.scan.state === 'running') {
          try {
            const r = await api('scan/' + id + '/step', { method: 'POST', body: '{}' });
            if (!mine()) return;
            missed = 0;
            this.scan = r.scan;
            this.devices = r.devices || this.devices;
          } catch (e) {
            if (!mine()) return;
            // One lost request is not the end of a scan. A refusal is, and so
            // is a server that stays away.
            const refused = e.sessionLost || (e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429);
            if (refused || ++missed > 4) {
              await this.cancelScan();
              this.fail(e);
              return;
            }
            await new Promise((done) => setTimeout(done, Math.min(8000, 1000 * 2 ** (missed - 1))));
          }
        }
        if (!mine()) return;
        this.scanning = false;
        if (this.scan && this.scan.state === 'done') {
          // The devices online in the range just scanned (counted by the
          // server), not the whole list: other networks stay as they were.
          const range = (this.scan.targets || []).join(', ');
          let finished = T('Scan finished: {n} devices online in {range}', { n: this.scan.found, range });
          // addresses the sweep may not have asked for (the kernel's neighbour table stayed full)
          if (this.scan.missed > 0) finished += ' — ' + T("{n} addresses may not have been asked for, because the kernel's ARP table stayed full. Scan again, or have an administrator enlarge the table.", { n: this.scan.missed });
          this.note(finished);
        }
        // A diagnosis is for one scan: shown once it ends, and switched off.
        if (this.scan && this.scan.diag) {
          this.scanDiag = false;
          const head = 'NetBase ' + (this.version || '') + ' — scan diagnosis (' + (this.scan.state || '') + ')';
          this.diagView = { open: true, kind: 'scan', title: (this.scan.targets || []).join(', '), text: head + '\n' + this.scan.diag };
          this.diagLast = { ...this.diagView, open: false };
          this.storeDiagLast();
        }
      },
      async cancelScan() {
        if (!this.scan) return;
        const id = this.scan.id;
        this.scanning = false;
        this._scanEnding = (async () => {
          try { await api('scan/' + id, { method: 'DELETE' }); } catch (e) { /* the server ends it itself after a while */ }
          // What had not been looked at yet is online again.
          await this.loadDevices();
        })();
        await this._scanEnding;
      },
      // Clear the kernel neighbour (ARP) table through the admin-installed helper,
      // then refresh so the list shows only what answers now.
      async clearArp() {
        const r = await this.guarded('arpflush', () => api('arp-flush', { method: 'POST', body: '{}' }));
        if (!r) return;
        this.note(r.cleared ? T('Cleared {n} entries from the ARP table', { n: r.cleared }) : T('The ARP table was cleared'));
        this.startScan({ ports: false });
      },
      // The exact files an administrator installs to switch the button on.
      arpHelperPath() { return (this.status.arpFlush && this.status.arpFlush.helper) || '/usr/local/sbin/netbase-arp-flush'; },
      arpUser() { return (this.status.arpFlush && this.status.arpFlush.user) || 'www-data'; },
      arpSudoersPath() { return (this.status.arpFlush && this.status.arpFlush.sudoers) || '/etc/sudoers.d/netbase-arp'; },
      arpScript() {
        return [
          '#!/bin/sh',
          '# netbase-arp-flush — let NetBase clear the neighbour (ARP) table.',
          '# Installed by an administrator; run only by the sudoers rule below.',
          'case "$1" in',
          '  --check) exit 0 ;;   # NetBase probes with this; it does nothing',
          '  *) exec ip neigh flush all ;;',
          'esac',
        ].join('\n');
      },
      arpSudoers() { return this.arpUser() + ' ALL=(root) NOPASSWD: ' + this.arpHelperPath() + '\n'; },
      arpBareSteps() {
        const h = this.arpHelperPath();
        return [
          'sudo tee ' + h + ' >/dev/null <<\'EOF\'\n' + this.arpScript() + '\nEOF',
          'sudo chown root:root ' + h,
          'sudo chmod 755 ' + h,
          'sudo tee ' + this.arpSudoersPath() + ' >/dev/null <<\'EOF\'\n' + this.arpSudoers().trimEnd() + '\nEOF',
          'sudo chmod 440 ' + this.arpSudoersPath(),
        ].join('\n');
      },
      arpDockerHook() {
        const h = this.arpHelperPath();
        return [
          '# In the official image, drop this at',
          '# /docker-entrypoint-hooks.d/before-starting/netbase-arp.sh so it is',
          '# reinstalled on every start, and run the container with',
          '#   --cap-add=NET_ADMIN   (Podman: --cap-add=NET_ADMIN)',
          '# The container also needs the host network (--network=host) to reach',
          '# the LAN it is clearing.',
          '#!/bin/sh',
          'cat > ' + h + " <<'EOF'",
          this.arpScript(),
          'EOF',
          'chmod 755 ' + h,
          'printf \'%s\\n\' "' + this.arpSudoers().trimEnd() + '" > ' + this.arpSudoersPath(),
          'chmod 440 ' + this.arpSudoersPath(),
        ].join('\n');
      },

      openDevice(d) {
        this.selected = d;
        this.editLabel = d.label || '';
        this.editNotes = d.notes || '';
        this.editWakeMac = d.wakeMac || '';
        this.editWhere = { location: d.location || '', room: d.room || '', mount: d.mount || '' };
        if ((d.mac || d.wakeMac) && this.allowed('wol') && this.wolMethod === 'ssh') {
          const last = this.settings.wol && this.settings.wol.connection;
          if (!this.wolConn && last) this.wolConn = String(last);
          if (this.allowed('sshexec') && !this.connections.length) this.loadConnections();
        }
        this.whereOwn = { location: false, room: false, mount: false };
        const pick = this.typePick(d.type);
        this.editType = pick.type;
        this.editTypeText = pick.text;
      },
      async saveDevice() {
        try {
          const dtype = this.typeToSave(this.editType, this.editTypeText, this.selected.type);
          const r = await api('devices/' + this.selected.id, {
            method: 'PATCH',
            body: JSON.stringify({ label: this.editLabel, notes: this.editNotes, wakeMac: this.editWakeMac.trim(), ...this.editWhere, dtype, known: true }),
          });
          const i = this.devices.findIndex((d) => d.id === r.device.id);
          if (i >= 0) this.devices.splice(i, 1, r.device);
          this.selected = null;
        } catch (e) { this.fail(e); }
      },
      // The named devices, gathered for editing in one place rather than one
      // drawer at a time. "Named" is anything you have saved — given a name, or
      // otherwise marked as known.
      openRegEditor() {
        this.regError = '';
        this.editRegRows = this.devices
          .filter((d) => d.known || d.label)
          .slice()
          .sort((a, b) => String(a.label || a.hostname || a.ip).localeCompare(String(b.label || b.hostname || b.ip)))
          .map((d) => {
            const pick = this.typePick(d.type);
            return { was: null, error: '', id: d.id, ip: d.ip, mac: d.mac, hostname: d.hostname, label: d.label || '', type: pick.type, typeText: pick.text, oldType: d.type, notes: d.notes || '', location: d.location || '', room: d.room || '', mount: d.mount || '', own: { location: false, room: false, mount: false }, remove: false };
          });
        this.editRegRows.forEach((r) => { r.was = this.regValues(r); });
        this.editReg = true;
      },
      /** What one row would save. */
      regValues(r) {
        return { label: r.label, notes: r.notes, location: r.location, room: r.room, mount: r.mount, dtype: this.typeToSave(r.type, r.typeText, r.oldType) };
      },
      async saveRegEditor() {
        this.busy.reg = true;
        this.regError = '';
        try {
          const failed = [];
          for (const r of this.editRegRows.slice()) {
            r.error = '';
            // Only what was changed here is sent, so that what somebody else
            // changed in the meantime stays.
            const now = this.regValues(r);
            const changed = Object.fromEntries(Object.entries(now).filter(([k, v]) => v !== r.was[k]));
            if (!r.remove && !Object.keys(changed).length) continue;
            try {
              if (r.remove) {
                await api('devices/' + r.id, { method: 'DELETE' });
                this.editRegRows = this.editRegRows.filter((x) => x.id !== r.id);
              } else {
                await api('devices/' + r.id, { method: 'PATCH', body: JSON.stringify({ ...changed, known: true }) });
                r.was = now;
              }
            } catch (e) {
              r.error = String((e && e.message) || e);
              failed.push(r.label || r.hostname || r.ip);
              // Nothing after it would be accepted either.
              if (e && e.sessionLost) break;
            }
          }
          await this.loadDevices();
          if (failed.length) {
            const first = this.editRegRows.find((r) => r.error);
            this.regError = T('Not saved: {names}', { names: failed.join(', ') }) + (first ? ' — ' + first.error : '');
            return;
          }
          this.editReg = false;
        } finally { this.busy.reg = false; }
      },
      async removeDevice(d) {
        if (!await this.askFor({
          icon: '🗑️', title: T('Forget this device'), subject: d.label || d.name || d.hostname || d.ip, input: false, danger: true, above: true,
          body: T('Its name, notes and place are deleted. A scan lists the device again if it still answers.'), confirm: T('Forget this device'),
        })) return;
        try {
          await api('devices/' + d.id, { method: 'DELETE' });
          this.devices = this.devices.filter((x) => x.id !== d.id);
          this.selected = null;
        } catch (e) { this.fail(e); }
      },
      // Named by the row, so the server picks the MAC (a typed one first) and
      // sends it the way the administrator set; nothing here says where to.
      async wake(d) {
        if (this.wolBusy) return;
        this.wolBusy = true;
        try {
          const body = { id: d.id };
          if (this.wolMethod === 'ssh') body.connection = parseInt(this.wolConn, 10) || 0;
          const r = await api('tools/wol', { method: 'POST', body: JSON.stringify(body) });
          if (this.wolMethod === 'ssh' && this.settings.wol) this.settings.wol.connection = body.connection;
          if (r && r.sent === false) {
            const why = r.error ? T(r.error) : T('The wake-up command ended with status {code}.', { code: r.exitStatus });
            this.fail(new Error(r.output ? why + '\n' + r.output : why));
          } else if (r && r.method && r.method !== 'broadcast') {
            this.note(T('Wake-up sent for {mac}', { mac: r.mac }));
          } else {
            this.note(T('Magic packet sent to {mac}', { mac: (r && r.mac) || d.wakeMac || d.mac }));
          }
        } catch (e) { this.fail(e); } finally { this.wolBusy = false; }
      },
      /**
       * Ping one device from the list.
       *
       * The device is named by its row id, never by an address typed here, so
       * this can only ever reach something the list already holds — and the
       * server refuses an address that is not on one of its own subnets.
       */
      /**
       * Which of a device's addresses to ping.
       *
       * A machine with a foot in several networks is one row per address, shown
       * as one device — and the row menu hands over the group's representative,
       * which is chosen for having a name, not for being reachable. On this
       * server that picked the container bridge (10.88.0.1) over the address
       * anyone means (10.0.0.1), and could just as easily have picked a stale
       * address on a network this machine no longer has, which the server then
       * refuses.
       *
       * So the address is chosen on its own merits: the routed networks first,
       * primary before secondary, then an address this server merely has an
       * interface on (a container bridge), and never one it has no interface on
       * at all. Ties go to the lowest address, so the answer does not wander
       * between scans.
       */
      pingTarget(device) {
        if (!device || !device.ip) return device;
        const group = this.deviceGroups.find((g) => g.members.some((m) => m.id === device.id));
        const members = (group ? group.members : [device]).filter((m) => m && m.ip);
        if (members.length < 2) return device;

        const value = (ip) => String(ip).split('.').reduce((n, o) => (n * 256) + Number(o), 0);
        const onThisMachine = (ip) => {
          const here = value(ip);
          if (!Number.isFinite(here)) return false;
          return this.localSubnets().some(([net, bits]) => {
            if (!net || !Number.isFinite(bits)) return false;
            const mask = bits === 0 ? 0 : (-1 << (32 - bits)) >>> 0;
            return (value(net) & mask) === (here & mask);
          });
        };
        // Lower is better. 0..n are the routed networks in their own order;
        // 900 is reachable but unrouted; 999 is out of reach and never chosen.
        const rank = (m) => {
          const r = this.netRank(m);
          if (r >= 0) return r;
          return onThisMachine(m.ip) ? 900 : 999;
        };
        const best = members
          .filter((m) => rank(m) < 999)
          .sort((a, b) => (rank(a) - rank(b)) || (value(a.ip) - value(b.ip)))[0];
        return best || device;
      },
      openAddDevice() {
        this.addDev = { open: true, ip: '', label: '', mac: '', busy: false, error: '' };
        this.$nextTick(() => { if (this.$refs.addDevIp) this.$refs.addDevIp.focus(); });
      },
      async addDevice() {
        const ip = this.addDev.ip.trim();
        if (!ip || this.addDev.busy) return;
        this.addDev.busy = true;
        this.addDev.error = '';
        try {
          const r = await api('devices', { method: 'POST', body: JSON.stringify({ ip, label: this.addDev.label.trim(), mac: this.addDev.mac.trim() }) });
          this.addDev.open = false;
          await this.loadDevices();
          const added = r && r.device ? this.devices.find((x) => x.id === r.device.id) : null;
          if (added) this.openDevice(added);
        } catch (e) {
          this.addDev.error = String((e && e.message) || e);
        } finally {
          this.addDev.busy = false;
        }
      },
      async pingDevice(device) {
        const d = this.pingTarget(device);
        if (!d || !d.id) return;
        this.pingBox = { open: true, device: d, busy: true, result: null, error: '' };
        try {
          const r = await api('devices/' + d.id + '/ping', { method: 'POST', body: JSON.stringify({ count: 4 }) });
          // A second click while one is in flight can land after the box was
          // closed or pointed at another device; only the current one is shown.
          if (this.pingBox.open && this.pingBox.device && this.pingBox.device.id === d.id) {
            this.pingBox.result = r;
            this.pingBox.busy = false;
          }
        } catch (e) {
          if (this.pingBox.open && this.pingBox.device && this.pingBox.device.id === d.id) {
            this.pingBox.error = String((e && e.message) || e);
            this.pingBox.busy = false;
          }
        }
      },
      toolFor(tool) {
        const target = this.selected.ip;
        this.selected = null;
        // NETBASE-STORE-REMOVED: per-device ping, ports and nmap
//         if (tool === 'ping') { this.pingHost = target; this.tab = 'ping'; this.runPing(); }
//         if (tool === 'ports') { this.portHost = target; this.tab = 'ports'; this.runPorts(); }
//         if (tool === 'nmap') { this.nmapTargets = target; this.tab = 'nmap'; }
      },

      async guarded(key, fn) {
        this.busy[key] = true;
        try { return await fn(); } catch (e) { this.fail(e); return null; } finally { this.busy[key] = false; }
      },
      // ---- device windows: the page comes through this server, so it works
      // from outside the LAN and several can be open at once ----
      async openDeviceWindow(device, port, scheme) {
        // A typed port carries its own protocol; a port the scan found is
        // looked up in the table.
        scheme = scheme || WEB_PORTS[port];
        if (!scheme || !device || !device.ip) return;
        const host = device.ip.includes(':') ? '[' + device.ip + ']' : device.ip;
        const base = scheme + '://' + host + (port === 80 || port === 443 ? '' : ':' + port);
        const offset = this.narrow ? 0 : (this.windows.length % 6) * 28;
        const w = {
          id: ++this.windowSeq, base, url: '', src: '', error: '', busy: true, full: false, escapes: 0, field: null, zoom: 1, fit: false, shooting: false, toast: null,
          loading: false, loadSecs: 0, loadTimer: null,
          compat: false, key: '', frame: 0, framed: false, pending: {},
          here: '', path: '', at: '', trail: [], trailAt: -1, rewinding: false, help: false, diag: null, z: ++this.windowTop,
          heard: false, checking: 0, broughtBack: 0, asking: false, refusedAt: 0, framedAt: 0, loadAt: 0, seen: '',
          title: (device.name || device.ip) + ' · ' + port,
          x: this.narrow ? 0 : Math.max(20, Math.round(window.innerWidth / 2 - 520) + offset),
          y: this.narrow ? 0 : 90 + offset,
          w: this.narrow ? window.innerWidth : Math.min(1040, window.innerWidth - 60),
          h: this.narrow ? window.innerHeight : Math.min(700, window.innerHeight - 140),
        };
        this.windows.push(keepWhole(w));
        // Vue watches the copy it stored, not the object that was handed in.
        const live = this.windows[this.windows.length - 1];
        this.selected = null;
        try {
          // The address is issued by the server, signed: the window itself is
          // kept away from Nextcloud, so it cannot ask on its own behalf.
          await this.loadWindowTicket(live);
        } catch (e) {
          live.error = e.message || String(e);
        }
        live.busy = false;
      },
      /** A fresh address for a window, and whether its frame is sandboxed. */
      async loadWindowTicket(w, path = '') {
        const res = await api('proxy/ticket', { method: 'POST', body: JSON.stringify({ base: w.base }) });
        // Closed while the answer was on its way: nothing to load, no clock to start.
        if (!this.windows.some((x) => x.id === w.id)) return;
        w.url = res.url;
        // The window starts over: what it had been through belongs to the
        // address it had before, and "Back" would lead to that.
        Object.assign(w, { here: '', path: '', at: '', trail: [], trailAt: -1, rewinding: false, escapes: 0, error: '', seen: '' });
        w.compat = !!res.compat;
        w.key = res.key;
        // A new frame: its sandbox is fixed by what it has when it loads.
        w.frame += 1;
        w.framed = false;
        this.sendWindow(w, res.url + path);
      },
      /** Show an address of the proxy's in a window. The mark at its end makes it a new address, so the frame loads it again. */
      sendWindow(w, href) {
        const [address, hash] = href.split('#');
        w.error = '';
        w.src = address + (address.includes('?') ? '&' : '?') + '_nb=' + Date.now() + (hash === undefined ? '' : '#' + hash);
        this.startWindowLoad(w);
      },
      /** Whether compatibility mode can be offered: it is kept by IP address. */
      canCompat(w) {
        return !!this.status.isAdmin && /^https?:\/\/(\[[0-9a-fA-F:]+\]|\d{1,3}(\.\d{1,3}){3})(:\d+)?$/.test(w.base);
      },
      async setCompat(w, on) {
        if (on) {
          const yes = await this.askFor({
            icon: '⚠️', title: T('Compatibility mode'), subject: w.base.replace(/^https?:\/\//, ''), input: false, danger: true, above: true,
            body: T('This device’s page will be able to act with the Nextcloud permissions of whoever opens it. Turn it on only for a device you trust.') + ' '
              + T('It applies to every port of this IP address. If NetBase does not know the device’s MAC address, it also applies to any other device that gets this address later.'),
            confirm: T('Turn on'),
          });
          if (!yes || !await this.confirmPassword()) return;
        }
        try {
          await api('proxy/compat', { method: on ? 'POST' : 'DELETE', body: JSON.stringify({ base: w.base }) });
          await this.loadWindowTicket(w);
        } catch (e) { this.windowToast(w, e.message || String(e), 'error'); }
      },
      /** Nextcloud's own password box, where this account is asked for one. */
      confirmPassword() {
        const box = window.OC && OC.PasswordConfirmation;
        if (!box || !box.requiresPasswordConfirmation()) return Promise.resolve(true);
        return new Promise((done) => box.requirePasswordConfirmation(() => done(true), {}, () => done(false)));
      },
      // A slow line or a sleepy device can leave the frame blank for a while;
      // this shows that it is working, and how long it has been, until the page
      // loads (onWindowLoad) or an error replaces it.
      startWindowLoad(w) {
        if (!w) return;
        w.loading = true;
        w.loadAt = Date.now();
        w.loadSecs = 0;
        clearInterval(w.loadTimer);
        const t0 = Date.now();
        w.loadTimer = setInterval(() => { w.loadSecs = Math.floor((Date.now() - t0) / 1000); }, 1000);
      },
      endWindowLoad(w) {
        if (!w) return;
        w.loading = false;
        clearInterval(w.loadTimer);
        w.loadTimer = null;
      },
      /**
       * The net under the window.
       *
       * The proxy corrects the addresses it can see — in the markup, in the
       * scripts, and in what a script asks for while it runs. What it cannot
       * see is a page that hands the address to somebody else first: an ASUS
       * router's login page sets its own location through jQuery, and the
       * plain path it uses lands on Nextcloud's root instead of the device.
       *
       * The window can see it happen, though. The frame is on this origin, so
       * a page that has slipped out of the proxy's path is visible from here
       * and can simply be sent back to where it meant to go.
       */
      onWindowLoad(w, event) {
        const frame = event && event.target;
        let here = '';
        try { here = frame.contentWindow.location.pathname + frame.contentWindow.location.search; } catch (e) { this.endWindowLoad(w); this.applyZoom(w); this.checkInside(w); return; }
        if (!here || !w.url) { this.endWindowLoad(w); return; }
        const prefix = w.url.replace(/\/$/, '');
        // A ticket of its own, which the server issues when a device sends the
        // window to another address of its own (http to https on port 4444, a
        // controller to its access point), is still inside the proxy. Taken for
        // an escape, the window "corrected" it into a loop and gave up with
        // "keeps leaving the device window" (a Check Point appliance, 2026-10-19).
        const root = prefix.slice(0, prefix.indexOf('/proxy/') + 7);
        if (here.indexOf(prefix) === 0 || (root.length > 7 && here.indexOf(root) === 0)) {
          this.endWindowLoad(w);                        // the page is here — stop the loading indicator
          // Clicking a button up here takes the focus off whatever was being
          // typed into down there, so the field has to be remembered while it
          // still has it.
          try {
            const doc = frame.contentWindow.document;
            doc.addEventListener('focusin', (e) => { w.field = e.target; }, true);
            // A device that answers with nothing at all (a Panasonic AV server
            // sends "200, Content-Length: 0") leaves a blank window that looks
            // like NetBase failed; say what came back instead.
            const body = doc.body;
            if (!doc.querySelector('script,meta[http-equiv],frameset,frame,iframe,img,svg,object,embed,canvas,video,form,input')
              && !(body && body.textContent.trim())) {
              this.windowToast(w, T('The device sent an empty page. Its web interface may be at another address or port.'), 'info', 12000);
            }
          } catch (e) { /* not ours to listen to */ }
          if (w.fit) { this.applyFit(w, frame.contentWindow); } else { this.applyZoom(w, frame.contentWindow); }
          return;                                       // still inside the proxy
        }
        if (here === 'about:blank') return;
        // Twice is a mistake worth correcting; a third time is a page that
        // will not be helped, and would only bounce here for ever.
        w.escapes = (w.escapes || 0) + 1;
        if (w.escapes > 2) { w.error = T('This page keeps leaving the device window.'); this.endWindowLoad(w); return; }
        this.startWindowLoad(w);                         // a correction reload is coming; keep showing progress
        frame.contentWindow.location.replace(prefix + here);
      },
      /**
       * The same net under a sandboxed window, which cannot be looked into.
       *
       * A page served by NetBase says so when asked. When nothing in the window
       * does, it is either a file shown as it is — the server knows — or a page
       * that has gone somewhere else. Then the last page that was the device's
       * is brought back, and the person is told. A page that leaves again at
       * once would only go round in circles, and is not.
       */
      async checkInside(w) {
        if (w.compat || !w.url) return;
        const src = w.src, check = w.checking = (w.checking || 0) + 1;
        const stale = () => w.checking !== check || w.src !== src || !this.windows.some((x) => x.id === w.id);
        w.heard = false;
        this.tellPage(w, { netbase: 'hello' });
        await new Promise((done) => setTimeout(done, 1500));
        if (stale() || w.heard) return;
        let file = true;
        try { file = (await api('proxy/shown', { method: 'POST', body: JSON.stringify({ base: w.seen || w.base }) })).file; } catch (e) { /* not known: left as it is */ }
        if (stale() || w.heard) return;
        if (file) { w.framed = false; return; }
        if (Date.now() - w.broughtBack < 15000) { w.error = T('This page keeps leaving the device window.'); return; }
        w.broughtBack = Date.now();
        w.rewinding = true;
        this.sendWindow(w, w.here || w.url);
        this.windowToast(w, T('The page tried to leave this window, so NetBase brought it back. If this keeps happening, the page may need compatibility mode.'), 'info', 12000);
      },
      canZoom(w, direction) {
        const at = ZOOM_STEPS.indexOf(w.zoom);
        const next = (at < 0 ? ZOOM_STEPS.indexOf(1) : at) + direction;
        return next >= 0 && next < ZOOM_STEPS.length;
      },
      /**
       * Fit the page to the window, and keep it fitted.
       *
       * A device interface is drawn for whatever screen its maker had in mind
       * — often 1024 wide, sometimes far more — and a window is whatever size
       * the person dragged it to. This measures what the page actually needs
       * and picks the factor, rather than making them hunt for it a step at a
       * time. It stays on: every page the window goes to is measured again,
       * and so is every drag of the window's corner.
       */
      toggleFit(w) {
        w.fit = !w.fit;
        if (w.fit) { this.applyFit(w); return; }
        w.zoom = 1;
        this.applyZoom(w);
      },
      applyFit(w, win) {
        try {
          const target = win || this.windowFrame(w);
          const frame = document.querySelector('.devwin-frame[data-window="' + w.id + '"]');
          if (!target) { this.tellPage(w, { netbase: 'zoom', fit: true, zoom: w.zoom }); return; }
          if (!target.document || !frame) return;
          const root = target.document.documentElement;
          const body = target.document.body;
          // Measured at its own size, or the last factor is measured with it.
          root.style.zoom = '';
          const needs = Math.max(root.scrollWidth || 0, body ? body.scrollWidth : 0);
          const room = frame.clientWidth;
          if (!needs || !room) { this.applyZoom(w, target); return; }
          const factor = Math.min(3, Math.max(0.25, room / needs));
          w.zoom = Math.round(factor * 100) / 100;
          root.style.zoom = w.zoom === 1 ? '' : String(w.zoom);
        } catch (e) { /* a document we may not touch */ }
      },
      zoomWindow(w, direction) {
        if (!this.canZoom(w, direction)) return;
        // Reaching for the step buttons means taking over from the fitting.
        w.fit = false;
        const at = ZOOM_STEPS.indexOf(w.zoom);
        w.zoom = ZOOM_STEPS[(at < 0 ? ZOOM_STEPS.indexOf(1) : at) + direction];
        this.applyZoom(w);
      },
      resetZoom(w) { w.fit = false; w.zoom = 1; this.applyZoom(w); },
      /**
       * A picture of the page as it stands.
       *
       * Taken by the server's own headless browser, through the same proxy
       * ticket this window is using — so it carries the same signed-in session
       * and shows what is on the screen, not a login page.
       */
      async shootWindow(w) {
        if (w.shooting || !w.url) return;
        w.shooting = true;
        try {
          const frame = document.querySelector('.devwin-frame[data-window="' + w.id + '"]');
          const token = (w.here || w.url).slice(this.proxyRoot(w).length).split('/')[0];
          const url = BASE + 'api/window/shot?' + qs({
            token,
            path: w.path || '',
            width: Math.round((frame && frame.clientWidth) || 1280),
            height: Math.round((frame && frame.clientHeight) || 900),
          });
          const response = await fetch(url);
          if (!response.ok) {
            let said = '';
            try { said = (await response.json()).error || ''; } catch (e) { said = ''; }
            throw new Error(said || ('HTTP ' + response.status));
          }
          const blob = await response.blob();
          const name = (w.title || 'device').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '')
            + '-' + stampFile() + '.png';
          const link = document.createElement('a');
          link.href = URL.createObjectURL(blob);
          link.download = name;
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 4000);
          this.windowToast(w, T('Saved as {name}', { name }), 'ok');
        } catch (e) {
          let msg = String((e && e.message) || e);
          if (/headless browser/i.test(msg)) { msg = T('This server has no headless browser installed, so it cannot take a picture of the page.'); }
          this.windowToast(w, msg, 'error');
        } finally { w.shooting = false; }
      },
      /**
       * A short message shown inside a device window. A window's z-index is
       * raised above the app's own banner on every focus, so a note put in the
       * banner would be hidden behind the very window it is about; this puts it
       * in the window instead.
       */
      windowToast(w, text, kind = 'ok', ms = 0) {
        w.toast = { text, kind };
        const shown = text;
        const wait = ms || (kind === 'error' ? 8000 : 4000);
        setTimeout(() => { if (w.toast && w.toast.text === shown) { w.toast = null; } }, wait);
      },
      /**
       * The zoom, put on the device's own document.
       *
       * Not on the frame: scaling the frame would scale the window with it.
       * The page is on this origin, so its root element can simply be told to
       * draw itself larger, and it reflows into the same window the way a
       * browser's own zoom does. Every page the window goes on to show is a
       * new document, so this is applied again on each load.
       */
      applyZoom(w, win) {
        try {
          const target = win || this.windowFrame(w);
          if (!target) { this.tellPage(w, { netbase: 'zoom', fit: !!w.fit, zoom: w.zoom }); return; }
          if (!target.document || !target.document.documentElement) return;
          target.document.documentElement.style.zoom = w.zoom === 1 ? '' : String(w.zoom);
        } catch (e) { /* a document we may not touch */ }
      },
      /** Ask a sandboxed page to do what cannot be done by reaching into it. */
      tellPage(w, message) {
        const el = document.querySelector('.devwin-frame[data-window="' + w.id + '"]');
        // "*": the page has no origin to name. Only that frame receives it.
        if (el && el.contentWindow) el.contentWindow.postMessage(message, '*');
      },
      /** tellPage(), where one answer is awaited; answers nobody asked for are ignored. */
      askPage(w, answer, message, keep = true) {
        if (w.pending[answer]) clearTimeout(w.pending[answer].wait);
        const wait = setTimeout(() => { delete w.pending[answer]; this.note(T('The page cannot be read yet')); }, 3000);
        w.pending[answer] = { wait, keep };
        this.tellPage(w, message);
      },
      answered(w, answer) {
        const asked = w.pending[answer];
        if (!asked) return null;
        clearTimeout(asked.wait);
        delete w.pending[answer];
        return asked.keep;
      },
      /** What a sandboxed page says back. Only the window's own page is listened to. */
      onPageAnswer(event, data) {
        const frame = [...document.querySelectorAll('.devwin-frame')].find((f) => f.contentWindow === event.source);
        const w = frame && this.windows.find((x) => String(x.id) === frame.getAttribute('data-window'));
        if (!w) return;
        if (data.netbase === 'framed') { w.framed = true; w.framedAt = Date.now(); return; }
        if (data.netbase === 'answerframe') { if (w.framed !== true) { w.framed = 'answer'; w.framedAt = Date.now(); } return; }
        // Any answer shows that the window still holds a page of the proxy's.
        if (data.netbase !== 'hello' || data.key === w.key) w.heard = true;
        if (data.netbase === 'empty') { this.windowToast(w, T('The device sent an empty page. Its web interface may be at another address or port.'), 'info', 12000); return; }
        if (data.netbase === 'zoomed') { if (w.fit && Number(data.zoom) > 0) w.zoom = Number(data.zoom); return; }
        const kept = this.answered(w, data.netbase);
        if (kept === null) return;
        if (data.netbase === 'hello') {
          if (data.key === w.key) this.askPage(w, 'pasted', { netbase: 'paste', text: kept });
        } else if (data.netbase === 'pasted') {
          this.note(data.ok ? T('Pasted') : T('Put the cursor in a field on the page first'));
        } else if (data.netbase === 'copied') {
          const text = String(data.text || '').replace(/\n{3,}/g, '\n\n').trim();
          if (!text) { this.note(T('There is no text on this page')); return; }
          this.copyText(text, T('Page text copied'));
        }
      },
      /** The frame of a window, while it is still showing what we put there. */
      windowFrame(w) {
        const el = document.querySelector('.devwin-frame[data-window="' + w.id + '"]');
        try { return el && el.contentWindow && el.contentWindow.document ? el.contentWindow : null; } catch (e) { return null; }
      },
      /**
       * What is on the device's page, onto the clipboard.
       *
       * The frame is served from this origin, so the selection inside it can
       * be read — which is the whole point: a serial number or an error line
       * on a device page is otherwise retyped by hand.
       */
      copyFromWindow(w) {
        const win = this.windowFrame(w);
        if (!win) { this.askPage(w, 'copied', { netbase: 'copy' }); return; }
        let text = '';
        try {
          const picked = String(win.getSelection ? win.getSelection() : '');
          text = picked.trim() || (win.document.body ? win.document.body.innerText : '');
        } catch (e) { text = ''; }
        text = text.replace(/\n{3,}/g, '\n\n').trim();
        if (!text) { this.note(T('There is no text on this page')); return; }
        this.copyText(text, T('Page text copied'));
      },
      /**
       * The clipboard into whatever the cursor is in.
       *
       * A device password is nearly always pasted rather than typed, and a
       * password box inside a frame does not always take the browser's own
       * paste — so this puts it in and tells the page it changed, which is
       * what a script watching the field is waiting for.
       */
      async pasteIntoWindow(w) {
        const win = this.windowFrame(w);
        let text = '';
        try { text = await navigator.clipboard.readText(); } catch (e) {
          this.note(T('The browser did not allow the clipboard to be read'));
          return;
        }
        if (!text) { this.note(T('The clipboard is empty')); return; }
        if (!win) { this.askPage(w, 'hello', { netbase: 'hello' }, text); return; }
        // Whatever had the focus last, falling back to whatever has it now.
        let field = w.field;
        try {
          if (!field || !field.isConnected) field = win.document.activeElement;
        } catch (e) { field = null; }
        const kind = field && field.tagName ? field.tagName.toLowerCase() : '';
        if (kind !== 'input' && kind !== 'textarea' && !(field && field.isContentEditable)) {
          this.note(T('Put the cursor in a field on the page first'));
          return;
        }
        if (field.isContentEditable) {
          field.textContent = text;
        } else {
          field.value = text;
        }
        // Whatever the page has watching this field has to hear about it.
        ['input', 'change'].forEach((name) => {
          field.dispatchEvent(new win.Event(name, { bubbles: true }));
        });
        try { field.focus(); } catch (e) { /* it may not want to be focused */ }
        this.note(T('Pasted'));
      },
      focusWindow(w) { w.z = ++this.windowTop; },
      onViewportResize() {
        this.narrow = isNarrow();
        this.sideways = isSideways();
        if (this.narrow) return;
        // Turning a phone back to a desktop width would otherwise leave the
        // windows off the edge of the screen, with no title bar to drag.
        for (const w of [...this.windows, ...this.terms, ...(TOUCH.matches ? this.textWins : [])]) {
          // A maximised window keeps filling the browser as it grows or shrinks.
          if (w.full) {
            Object.assign(w, { x: 12, y: 60, w: window.innerWidth - 24, h: window.innerHeight - 76 });
            continue;
          }
          w.w = Math.min(w.w, window.innerWidth - 40);
          w.h = Math.min(w.h, window.innerHeight - 100);
          w.x = Math.max(0, Math.min(w.x, window.innerWidth - 120));
          w.y = Math.max(0, Math.min(w.y, window.innerHeight - 60));
          keepWhole(w);
        }
      },
      /** The device window a message came from: the page in it, or a frame inside that page. */
      windowOfSource(source) {
        const frames = [...document.querySelectorAll('.devwin-frame')];
        let src = source, frame = null;
        for (let i = 0; src && i < 8 && !frame; i++) {
          frame = frames.find((f) => f.contentWindow === src) || null;
          if (src === src.parent) break;
          src = src.parent;
        }
        return frame ? this.windows.find((x) => String(x.id) === frame.getAttribute('data-window')) || null : null;
      },
      onWindowMessage(event) {
        const data = event && event.data;
        // A sandboxed page says "null"; who it is comes from the frame it sits in.
        const ours = event.origin === location.origin || event.origin === 'null';
        if (data && ['zoomed', 'copied', 'pasted', 'hello', 'framed', 'answerframe', 'empty'].indexOf(data.netbase) >= 0) {
          if (ours) this.onPageAnswer(event, data);
          return;
        }
        // A click inside the window: the next page is on its way. Shown as
        // loading until a page (or a frame's page) says it has arrived, so a slow
        // device does not look as if the click did nothing. A download fires the
        // first and never the second, hence the limit.
        if (data && data.netbase === 'busy' && ours) {
          const w = this.windowOfSource(event.source);
          if (!w || w.error) return;
          if (data.state === 'loading') {
            // A page that leaves by itself does not cover the window. When the
            // next one began is still noted: what was said about this one
            // (that it is built from frames) goes with it.
            if (data.quiet) { w.loadAt = Date.now(); return; }
            w.navPending = true;
            this.startWindowLoad(w);
            clearTimeout(w.navGuard);
            w.navGuard = setTimeout(() => { if (w.navPending) { w.navPending = false; this.endWindowLoad(w); } }, 45000);
          } else if (w.navPending) {
            w.navPending = false;
            clearTimeout(w.navGuard);
            this.endWindowLoad(w);
          }
          return;
        }
        if (data && data.netbase === 'diag' && data.ev && ours) {
          // From the page itself or from a frame inside it: the window is the one
          // whose frame the sender sits in.
          const frames = [...document.querySelectorAll('.devwin-frame')];
          let src = event.source, frame = null;
          for (let i = 0; src && i < 8 && !frame; i++) {
            frame = frames.find((f) => f.contentWindow === src) || null;
            if (src === src.parent) break;
            src = src.parent;
          }
          const w = frame && this.windows.find((x) => String(x.id) === frame.getAttribute('data-window'));
          if (w && w.diag && w.diag.on && w.diag.events.length < 600) w.diag.events.push(data.ev);
          return;
        }
        if (data && data.netbase === 'elsewhere' && ours) {
          const w = this.windowOfSource(event.source);
          if (w) this.openElsewhere(w, String(data.to || ''));
          return;
        }
        if (!data || !ours || (data.netbase !== 'frames' && data.netbase !== 'here')) return;
        const frame = [...document.querySelectorAll('.devwin-frame')].find((f) => f.contentWindow === event.source);
        if (!frame) return;
        const w = this.windows.find((x) => String(x.id) === frame.getAttribute('data-window'));
        if (!w || !w.url) return;
        // The window says where it has got to, so the address line follows the
        // page the way a browser's would, and a reload comes back to it.
        // The cache-buster is ours, not the page's; it has no place in a trail.
        const href = data.href ? String(data.href).replace(/([?&])_nb=\d+&?/, '$1').replace(/[?&]$/, '') : '';
        const place = this.proxyPlace(w, href);
        if (place) {
          w.heard = true;
          // What the page before this one needed says nothing about this one.
          if (w.here !== href && w.framedAt < w.loadAt) w.framed = false;
          if (data.netbase === 'frames' && !w.compat) { w.framed = true; w.framedAt = Date.now(); }
          w.here = href;
          w.path = place.path;
          w.at = place.base;
          w.seen = place.seen;
          // The window keeps its own trail, because a page held at arm's
          // length cannot be asked to go back by the app around it.
          const back = w.rewinding && w.trailAt >= 0;
          w.rewinding = false;
          if (back) {
            // Where "Back" has led; a page that sends itself on counts as that place.
            w.trail[w.trailAt] = href;
          } else if (w.trail[w.trailAt] !== href) {
            w.trail = w.trail.slice(0, w.trailAt + 1);
            w.trail.push(href);
            w.trailAt = w.trail.length - 1;
          }
        }
      },
      /** The part of the proxy's addresses that comes before the ticket. */
      proxyRoot(w) { return w.url.slice(0, w.url.indexOf('/proxy/') + 7); },
      /**
       * What device address an address of the proxy's stands for.
       *
       * A device that moves its page to https, or to another port, is served
       * under a second ticket, so the ticket itself is read. It has to be the
       * same device: a page cannot make the window say it is another one.
       */
      proxyPlace(w, href) {
        const root = this.proxyRoot(w);
        if (root.length < 8 || href.indexOf(root) !== 0) return null;
        const m = /^([^/?#]+)\/?([^?#]*)/.exec(href.slice(root.length));
        if (!m) return null;
        const path = m[2].indexOf('__nb/') === 0 ? '' : m[2];
        if (href.indexOf(w.url.replace(/\/$/, '')) === 0) return { base: w.base, path, seen: w.base };
        try {
          const claim = m[1].split('.')[0].replace(/-/g, '+').replace(/_/g, '/');
          const base = String(JSON.parse(atob(claim)).b);
          const host = new URL(base).hostname;
          if (host === new URL(w.base).hostname) return { base, path, seen: base };
          // A router that sends you to its own name. The server made sure of it
          // before it gave the ticket; here it cannot be, so the window goes on
          // showing the address it was opened by.
          if (/[a-z]/i.test(host) && host[0] !== '[') return { base: w.base, path, seen: base };
        } catch (e) { /* not a ticket */ }
        return null;
      },
      /**
       * A page in a window leads to another device.
       *
       * It is not opened on the page's word: NetBase may hold a password for
       * that device. The person is asked, here and not in the page, and what
       * opens then is a window like any other.
       */
      async openElsewhere(w, to) {
        let base = '', path = '';
        try {
          const u = new URL(to);
          if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
          base = u.protocol + '//' + u.host;
          path = (u.pathname + u.search + u.hash).replace(/^\//, '');
        } catch (e) { return; }
        this.endWindowLoad(w);
        w.heard = true;
        // One question at a time, never in place of another that is open, and
        // not again right after a no.
        if (w.asking || this.ask.open || Date.now() - w.refusedAt < 10000) return;
        w.asking = true;
        const yes = await this.askFor({
          icon: '🔗', title: T('Open another device?'), subject: (w.at || w.base).replace(/^https?:\/\//, ''), input: false, above: true,
          body: T('The page in this window leads to another device: {address}. If NetBase remembers a password for it, it will be signed in with that. Open it only if this is where you meant to go.', { address: base + '/' + path }),
          confirm: T('Open'),
        });
        w.asking = false;
        if (!yes) { w.refusedAt = Date.now(); return; }
        w.base = base;
        w.title = base.replace(/^https?:\/\//, '');
        try { await this.loadWindowTicket(w, path); } catch (e) { this.windowToast(w, e.message || String(e), 'error'); }
      },
      // ---- one right-button menu for the whole app (modelled on EditBase) ----
      // The native menu is refused everywhere inside NetBase, except inside an
      // xterm terminal, which needs the right button for its own paste. In its
      // place a small menu offers only what the spot already offers elsewhere.
      onRootCtxMenu(event) {
        const t = event.target;
        // The terminal keeps the browser's (or xterm's) own right button.
        if (t && t.closest && t.closest('.term-screen, .xterm')) { return; }
        // A more specific handler (a device row, a file row, a menu's own
        // backdrop) has already taken it and refused the native menu.
        if (event.defaultPrevented) { return; }
        // A place to type: cut / copy / paste / select all.
        const field = this.ctxField(t);
        if (field) { event.preventDefault(); this.nbCtxField(field, event); return; }
        // A tool's result: copy it (or the selection), or save it to Files.
        if (t && t.closest && t.closest('.content') && this.hasResult) {
          event.preventDefault();
          const sel = String((window.getSelection && window.getSelection().toString()) || '').trim();
          const items = [];
          if (sel) items.push({ icon: '⧉', label: T('Copy'), run: () => this.copyText(sel, T('Copied')) });
          else items.push({ icon: '⧉', label: T('Copy'), run: () => this.copyResult() });
          items.push({ icon: '💾', label: T('Save it to your Nextcloud files'), run: () => this.saveResultToFiles() });
          this.ctxmOpen(event.clientX, event.clientY, '', items);
          return;
        }
        // Everywhere else the native menu is still refused, but nothing of ours
        // is put in its place.
        event.preventDefault();
        this.ctxmClose();
      },
      /** The place to type the point is in, or null -- never the xterm helper. */
      ctxField(node) {
        let el = node;
        while (el && el.nodeType === 1 && el !== document.body) {
          if (el.classList && (el.classList.contains('term-screen') || el.classList.contains('xterm'))) return null;
          const tag = el.tagName;
          if (tag === 'TEXTAREA') return el;
          if (tag === 'INPUT') {
            const ty = (el.getAttribute('type') || 'text').toLowerCase();
            return ['text', 'search', 'url', 'tel', 'email', 'password', 'number', ''].indexOf(ty) >= 0 ? el : null;
          }
          if (el.isContentEditable) return el;
          el = el.parentElement;
        }
        return null;
      },
      /** A device row's own actions -- the same ways in the row offers elsewhere. */
      nbCtxDevice(device, event) {
        const items = this.rowActions(device).map((a) => ({ icon: a.icon, label: a.label, run: a.run }));
        if (!items.length) items.push({ label: T('No way in on the ports it has open'), disabled: true });
        items.push({ sep: true });
        // Ping does not depend on an open port: a device that answers nothing at
        // all is exactly the one worth pinging.
        if (device && device.ip) items.push({ icon: '📡', label: T('Ping this device'), run: () => this.pingDevice(device) });
        items.push({ icon: '📋', label: T('Properties'), run: () => this.openDevice(device) });
        this.ctxmOpen(event.clientX, event.clientY, device ? (device.name || device.ip) : '', items);
      },
      /** Cut / copy / paste / select all for a place to type (as EditBase does). */
      nbCtxField(field, event) {
        const editable = !field.disabled && !field.readOnly;
        const start = field.selectionStart;
        const end = field.selectionEnd;
        const hasSel = start != null && end != null && end > start;
        const value = field.value != null ? field.value : (field.textContent || '');
        const canPaste = editable && !!(navigator.clipboard && navigator.clipboard.readText);
        this.ctxmOpen(event.clientX, event.clientY, '', [
          { icon: '✂', label: T('Cut'), disabled: !editable || !hasSel, run: () => this.fieldClip(field, 'cut') },
          { icon: '⧉', label: T('Copy'), disabled: !hasSel, run: () => this.fieldClip(field, 'copy') },
          { icon: '📋', label: T('Paste'), disabled: !canPaste, run: () => this.fieldPaste(field) },
          { sep: true },
          { label: T('Select all'), disabled: !value.length, run: () => { field.focus(); if (field.select) field.select(); } },
        ]);
      },
      /** Cut or copy the field's selection. execCommand dispatches input, so v-model follows. */
      fieldClip(field, how) {
        field.focus();
        try { document.execCommand(how); } catch (e) { /* the keyboard shortcut still works */ }
      },
      /** Paste at the caret. execCommand('paste') is blocked, so the clipboard is read. */
      async fieldPaste(field) {
        field.focus();
        let text = '';
        try { text = await navigator.clipboard.readText(); }
        catch (e) { this.note(T('The browser did not allow the clipboard to be read')); return; }
        if (!text) return;
        const v = field.value || '';
        const s = field.selectionStart == null ? v.length : field.selectionStart;
        const e = field.selectionEnd == null ? s : field.selectionEnd;
        field.value = v.slice(0, s) + text + v.slice(e);
        const at = s + text.length;
        try { field.setSelectionRange(at, at); } catch (err) { /* number inputs refuse a range */ }
        // Tell Vue: v-model listens for input, not for a value set from script.
        field.dispatchEvent(new Event('input', { bubbles: true }));
      },
      /** Place the menu at the pointer, then keep the whole of it on screen. */
      ctxmOpen(x, y, head, items) {
        const clean = [];
        for (const it of (items || [])) {
          if (!it) continue;
          if (it.sep && (!clean.length || clean[clean.length - 1].sep)) continue;
          clean.push(it);
        }
        while (clean.length && clean[clean.length - 1].sep) clean.pop();
        if (!clean.length) { this.ctxmClose(); return; }
        this.nbctx = { open: true, x: Math.max(6, x), y: Math.max(6, y), head: head || '', items: clean };
        this.$nextTick(() => {
          const el = this.$el && this.$el.querySelector ? this.$el.querySelector('.nb-ctxmenu') : null;
          if (!el) return;
          const r = el.getBoundingClientRect();
          if (r.right > window.innerWidth - 6) this.nbctx.x = Math.max(6, window.innerWidth - r.width - 6);
          if (r.bottom > window.innerHeight - 6) this.nbctx.y = Math.max(6, window.innerHeight - r.height - 6);
        });
      },
      ctxmClose() { if (this.nbctx.open) this.nbctx.open = false; },
      ctxmRun(it) {
        this.ctxmClose();
        if (it && typeof it.run === 'function') it.run();
      },
      onCtxKey(event) {
        if (event.key !== 'Escape') return;
        // Escape puts away whichever menu is open: the app's own, or a row's.
        if (this.nbctx.open) this.ctxmClose();
        for (const m of [this.fileMenu, this.localMenu, this.bookmarkMenu]) if (m && m.open) m.open = false;
      },
      /**
       * The ways into this device, from the ports it actually has open.
       *
       * Nothing speculative: a port that is not open is not offered, and a web
       * page is offered only for a port NetBase knows serves one or has been
       * shown to.
       */
      rowActions(device) {
        if (!device) return [];
        const ports = (device.ports || []).map(Number);
        const web = this.knownWeb(device);
        const out = [];
        const canOpen = this.allowed('preview');
        const has = (p) => ports.indexOf(p) >= 0;
        if (canOpen && has(80)) out.push({ icon: '🖥', label: T('Open over HTTP'), run: () => this.openDeviceWindow(device, 80, 'http') });
        if (canOpen && has(443)) out.push({ icon: '🔒', label: T('Open over HTTPS'), run: () => this.openDeviceWindow(device, 443, 'https') });
        // Any other port that has been shown to serve a page.
        web.filter((p) => p !== 80 && p !== 443).forEach((p) => {
          if (canOpen) out.push({ icon: '🖥', label: T('Open port {port}', { port: p }), run: () => this.openDeviceWindow(device, p, p === 443 ? 'https' : 'http') });
        });
        if (has(21) && this.allowed('files')) out.push({ icon: '📁', label: T('Open over FTP'), run: () => this.openPortTool(device, 21) });
        if (has(22) && this.allowed('sshexec')) out.push({ icon: '🖳', label: T('Open an SSH window'), run: () => this.openTerminal('ssh', device.ip, 22) });
        if (has(23) && this.allowed('sshexec')) out.push({ icon: '🖳', label: T('Open a Telnet window'), run: () => this.openTerminal('telnet', device.ip, 23) });
        return out;
      },
      closeWindow(w) {
        if (w.diag && w.diag.on) this.finishDiag(w, false);
        clearInterval(w.loadTimer);
        clearTimeout(w.navGuard);
        for (const asked of Object.values(w.pending)) clearTimeout(asked.wait);
        this.windows = this.windows.filter((x) => x.id !== w.id);
      },
      /**
       * Diagnose: the window is loaded again from the start with a recorder in
       * the page, and the server notes every request it carries for this
       * device, until the person presses Finish. Neither keeps what was in the
       * page, typed into it or sent — see DeviceDiagService.
       */
      async startDiag(w) {
        if (!w || (w.diag && w.diag.busy)) return;
        w.diag = { on: false, busy: true, started: Date.now(), events: [] };
        try {
          await api('proxy/diag', { method: 'POST', body: JSON.stringify({ base: w.base, action: 'start' }) });
          w.diag = { on: true, busy: false, started: Date.now(), events: [] };
          this.reloadWindow(w);
        } catch (e) {
          w.diag = null;
          this.windowToast(w, e.message || String(e), 'error', 5000);
        }
      },
      async finishDiag(w, show = true) {
        const d = w && w.diag;
        if (!d || d.busy) return;
        d.busy = true;
        let server;
        try {
          server = await api('proxy/diag', { method: 'POST', body: JSON.stringify({ base: w.base, action: 'stop' }) });
        } catch (e) {
          server = { entries: [], error: e.message || String(e) };
        }
        w.diag = null;
        if (!show) return;
        this.diagView = { open: true, title: w.title, text: this.diagText(w, d, server) };
      },
      /** The report, in one fixed form (English) so it reads the same to whoever is asked for help. */
      diagText(w, d, server) {
        const secs = (ms) => (ms / 1000).toFixed(1).padStart(6) + 's';
        const size = (b) => b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : b >= 1024 ? (b / 1024).toFixed(1) + ' KB' : b + ' B';
        const lines = [];
        lines.push('NetBase ' + (this.version || '') + ' — device window diagnosis');
        lines.push('Device:   ' + w.base);
        lines.push('Browser:  ' + navigator.userAgent);
        lines.push('Recorded: ' + new Date(d.started).toISOString().replace('T', ' ').slice(0, 19) + ' UTC, for ' + Math.round((Date.now() - d.started) / 1000) + ' s');
        const entries = (server && server.entries) || [];
        lines.push('');
        lines.push('== Requests the server carried (' + entries.length + ') ==');
        if (server && server.error) lines.push('  (could not be read: ' + server.error + ')');
        for (const e of entries) {
          let line = secs((e.t || 0) * 1000) + '  ' + (e.m || '?') + ' ' + (e.p || '') + '  → ' + (e.s || 'no answer');
          if (e.ct) line += '  ' + e.ct;
          line += '  ' + size(e.b || 0) + '  ' + (e.ms || 0) + ' ms  ' + (e.how || '');
          if (e.retries) line += '  (tried again ' + e.retries + 'x)';
          lines.push(line);
          if (e.loc) lines.push('          redirect → ' + e.loc);
          if (e.auth) lines.push('          asks for a password (' + e.auth + ')');
          if (e.cookie) lines.push('          sets a cookie (kept by the server)');
          if (e.held && e.held.length) lines.push('          not passed to the browser: ' + e.held.join(', '));
          if (e.err) lines.push('          error: ' + e.err);
        }
        lines.push('');
        lines.push('== In the page (' + d.events.length + ') ==');
        for (const e of d.events) {
          const where = (e.frame ? 'frame ' : '') + (e.at || '');
          let text;
          switch (e.k) {
            case 'open': text = 'page started'; break;
            case 'leave': text = 'page left'; break;
            case 'page': text = (e.when === 'ready' ? 'parsed' : 'loaded') + ': "' + (e.title || '') + '", ' + e.elements + ' elements, ' + e.frames + ' frames, ' + e.scripts + ' scripts, '
              + e.text + ' characters of text, ' + e.height + ' px high' + (e.shown ? '' : ', not shown') + (e.state !== 'complete' && e.when !== 'ready' ? ', ' + e.state : '');
              if (e.outside && e.outside.length) text += '\n          aimed outside the window: ' + e.outside.join(' | ');
              break;
            case 'error': text = 'script error: ' + e.msg + (e.src ? '  at ' + e.src + ':' + e.line + ':' + e.col : ''); break;
            case 'rejection': text = 'unhandled promise rejection: ' + e.msg; break;
            case 'console': text = 'console.error: ' + e.msg; break;
            case 'load-failed': text = 'failed to load <' + e.tag + '> ' + e.url; break;
            case 'blocked': text = 'blocked by the window\'s security policy (' + e.rule + '): ' + e.url; break;
            case 'click': text = 'click <' + e.tag + (e.type ? ' type=' + e.type : '') + (e.id ? ' id=' + e.id : '') + (e.name ? ' name=' + e.name : '') + '>'
              + (e.href ? ' href=' + e.href : '') + (e.onclick ? ' (onclick)' : '') + (e.target ? ' target=' + e.target : '') + (e.disabled ? ' (disabled)' : '') + (e.prevented ? ' — the page stopped it' : ''); break;
            case 'submit': text = 'form sent (' + e.by + '): ' + e.method + ' ' + e.url + ', ' + e.fields + ' fields' + (e.target ? ', target=' + e.target : ''); break;
            case 'fetch': case 'xhr': text = e.k + ' ' + e.method + ' ' + e.url + ' → ' + (e.status || 'failed') + ' (' + e.ms + ' ms)' + (e.err ? ' ' + e.err : ''); break;
            default: text = e.k;
          }
          lines.push(secs((e.t || d.started) - d.started) + '  [' + where + '] ' + text);
        }
        if (!entries.length && !d.events.length) lines.push('  Nothing was recorded.');
        return lines.join('\n');
      },

      // ---- terminal windows: the same frame as a device window, holding a
      // line of text rather than a page ----
      /**
       * A terminal for one device, opened beside the list rather than instead
       * of it. Ports 22 and 23 used to change tab, which closed the device and
       * left no way back to where the person was.
       */
      // ---- the local shell: a terminal on this very server ----
      /**
       * Ask the server to open a shell, and do whatever it says has to happen
       * first. A closed network opens straight away; an online one sends a
       * code to the administrator's mailbox and waits for it to be typed back.
       */
      async beginShell() {
        if (this.shellBusy) return;
        this.shellBusy = true;
        this.shellError = '';
        try {
          const r = await api('shell/begin', { method: 'POST', body: '{}' });
          if (r.mode === 'open') {
            // A closed network: no dialog, straight to the terminal.
            this.shellStage = 'idle';
            this.shellModal = false;
            this.openShellWindow();
          } else if (r.mode === 'verify') {
            this.shellEmail = r.email || '';
            this.shellCode = '';
            this.shellError = '';
            this.shellStage = 'verify';
            this.shellModal = true;
            this.$nextTick(() => { const b = this.$refs.shellCode; const el = Array.isArray(b) ? b[0] : b; if (el) el.focus(); });
          } else if (r.mode === 'no-email') {
            this.shellStage = 'no-email';
            this.shellModal = true;
          } else {
            this.shellStage = 'mail-failed';
            this.shellModal = true;
          }
        } catch (e) {
          this.note(String((e && e.message) || e));
        } finally {
          this.shellBusy = false;
        }
      },
      async verifyShell() {
        if (this.shellBusy || this.shellCode.length !== 6) return;
        this.shellBusy = true;
        this.shellError = '';
        try {
          const r = await api('shell/verify', { method: 'POST', body: JSON.stringify({ code: this.shellCode }) });
          if (r.ok) {
            this.shellStage = 'idle';
            this.shellCode = '';
            this.shellModal = false;
            this.openShellWindow();
          } else if (r.error === 'too-many') {
            this.shellError = T('Too many wrong codes. Send a new one.');
            this.shellCode = '';
          } else if (r.error === 'expired') {
            this.shellError = T('That code has expired. Send a new one.');
            this.shellCode = '';
          } else {
            this.shellError = r.remaining != null
              ? T('That code is not right. {n} tries left.', { n: r.remaining })
              : T('That code is not right.');
            this.shellCode = '';
          }
        } catch (e) {
          this.shellError = String((e && e.message) || e);
        } finally {
          this.shellBusy = false;
        }
      },
      openShellWindow() {
        const w = this.openTerminal('shell');
        return w;
      },
      /**
       * Keep a typed code to six digits.
       *
       * The regex belongs here rather than in the template: a backslash
       * written there does not survive the build, and "\D" quietly became a
       * plain "D" — which stripped the letter D and let anything else stay.
       */
      onlyDigits(value) {
        return String(value == null ? '' : value).replace(/\D/g, '').slice(0, 6);
      },
      closeShellModal() {
        this.shellModal = false;
        this.shellStage = 'idle';
        this.shellCode = '';
        this.shellError = '';
      },

      openTerminal(kind, host, port, auth = null) {
        const offset = this.narrow ? 0 : (this.terms.length % 6) * 26;
        const w = {
          id: ++this.windowSeq, kind, host, port: port || (kind === 'telnet' ? 23 : 22),
          user: '', password: '', signedIn: kind !== 'telnet', prompt: '',
          lines: [], command: '', history: [], at: -1, busy: false, cwd: '', full: false,
          // What this window has to say for itself, and whether the next key
          // carries Meta or Ctrl.
          toast: null, meta: false, ctrl: false, keyMenu: false, menuX: 0, menuY: 0,
          // How this window signs in, kept with the window: two consoles open
          // on two servers must not share one set of credentials.
          auth: auth ? { ...auth } : null,
          z: ++this.windowTop,
          x: this.narrow ? 0 : Math.max(20, Math.round(window.innerWidth / 2 - 430) + offset),
          y: this.narrow ? 0 : 96 + offset,
          w: this.narrow ? window.innerWidth : Math.min(860, window.innerWidth - 60),
          h: this.narrow ? window.innerHeight : Math.min(520, window.innerHeight - 150),
        };
        this.terms.push(keepWhole(w));
        const live = this.terms[this.terms.length - 1];
        this.selected = null;
        // Both the SSH terminal and the local shell are real screens driven by
        // a held-open stream; Telnet alone is the line-at-a-time console.
        if (kind === 'ssh' || kind === 'shell') {
          live.sid = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
          this.$nextTick(() => this.startPty(live));
        }
        return live;
      },
      /**
       * Open the screen and the connection behind it.
       *
       * The stream is one request that never returns until the session ends,
       * so what arrives is written to the screen as it arrives. Keystrokes go
       * back the other way, one small request at a time — a terminal types far
       * more slowly than a network carries.
       */
      startPty(w) {
        const box = this.$refs['screen' + w.id];
        const el = Array.isArray(box) ? box[0] : box;
        if (!el || !window.Terminal) {
          this.termNote(w, T('This browser could not start a terminal.'));
          return;
        }
        const dark = document.documentElement.dataset.themeDark !== undefined
          || document.body.classList.contains('theme--dark')
          || window.matchMedia('(prefers-color-scheme: dark)').matches;
        const term = new window.Terminal({
          fontSize: this.termSize(),
          fontFamily: this.termFontCss(this.settings.termFont),
          // TeraTerm's window setup: the cursor, and how much is kept to scroll back to.
          cursorBlink: this.settings.termCursorBlink !== false,
          cursorStyle: ['block', 'underline', 'bar'].includes(this.settings.termCursor) ? this.settings.termCursor : 'block',
          scrollback: Math.max(100, Math.min(100000, Number(this.settings.termScrollback) || 5000)),
          theme: dark
            ? { background: '#14161a', foreground: '#e6e6e6', cursor: '#e6e6e6' }
            : { background: '#1b1d21', foreground: '#e6e6e6', cursor: '#e6e6e6' },
        });
        const fit = window.FitAddon ? new window.FitAddon.FitAddon() : null;
        if (fit) term.loadAddon(fit);
        term.open(el);
        if (fit) { try { fit.fit(); } catch (e) { /* the window may not be laid out yet */ } }
        // Whatever changes the box -- the window dragged or maximised, the
        // browser resized, the toolbar wrapping onto a second line -- the rows
        // and columns are measured again, and onResize below tells the far end.
        // Only a resize, a maximise and the font buttons did that before, and
        // never the browser's own window (GitHub issue #1).
        let observer = null;
        if (fit && window.ResizeObserver) {
          let frame = 0;
          observer = new ResizeObserver(() => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
              if (!el.offsetWidth || !el.offsetHeight) return;
              try { fit.fit(); } catch (e) { /* mid-drag */ }
            });
          });
          observer.observe(el);
        }
        SCREENS.set(w.id, { term, fit, observer, abort: null });
        term.onData((data) => {
          // Ctrl and Meta were armed by their buttons, and each holds for one
          // keystroke: Ctrl folds the key down to its control code, Meta puts
          // an ESC in front of whatever comes out.
          if (w.ctrl) {
            w.ctrl = false;
            if (data.length === 1) {
              const code = data.toUpperCase().charCodeAt(0);
              if (code >= 64 && code <= 95) data = String.fromCharCode(code - 64);
            }
          }
          if (w.meta) { w.meta = false; data = '\x1b' + data; }
          // TeraTerm's "New-line, transmit" and the Backspace key: what the
          // far end expects them to send.
          if (this.settings.termNewline === 'crlf') data = data.replace(/\r(?!\n)/g, '\r\n');
          if (this.settings.termBackspace === 'bs') data = data.replace(/\x7f/g, '\x08');
          this.ptyType(w, data);
        });
        term.onResize(({ cols, rows }) => this.ptySize(w, cols, rows));
        term.focus();
        this.streamPty(w);
      },
      async streamPty(w) {
        const live = SCREENS.get(w.id);
        if (!live) return;
        const controller = new AbortController();
        live.abort = controller;
        const body = {
          session: w.sid,
          cols: live.term.cols || 80,
          rows: live.term.rows || 24,
        };
        if (w.kind === 'shell') {
          // A shell on this server needs no connection details: it opens only
          // for an administrator who has already passed the gate.
          try {
            const r = await fetch(BASE + 'api/shell/pty', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', requesttoken: TOKEN },
              credentials: 'same-origin',
              body: JSON.stringify(body),
              signal: controller.signal,
            });
            if (!r.ok || !r.body) { this.termNote(w, T('Could not open a shell.')); return; }
            const reader = r.body.getReader();
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              if (!value || !value.length) continue;
              const said = value.some((b) => b === 0) ? value.filter((b) => b !== 0) : value;
              if (said.length) live.term.write(said);
            }
          } catch (e) {
            if (!controller.signal.aborted) this.termNote(w, String((e && e.message) || e));
          }
          this.termNote(w, T('The shell has closed.'));
          return;
        }
        if (w.conn) {
          body.id = w.conn;
        } else {
          const a = w.auth || {};
          body.connection = {
            kind: 'ssh', mode: 'ssh', host: w.host, port: w.port || 22,
            username: w.user || a.username || '',
            authType: a.authType === 'key' ? 'key' : 'password',
            secret: a.secret || '', privateKeyPath: a.privateKeyPath || '', passphrase: a.passphrase || '',
          };
        }
        try {
          const r = await fetch(BASE + 'api/ssh/pty', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', requesttoken: TOKEN },
            credentials: 'same-origin',
            body: JSON.stringify(body),
            signal: controller.signal,
          });
          if (!r.ok || !r.body) { this.termNote(w, T('Could not connect')); return; }
          const reader = r.body.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value || !value.length) continue;
            // A zero byte is the server asking whether anyone is still here;
            // it is not part of what the shell said.
            const said = value.some((b) => b === 0) ? value.filter((b) => b !== 0) : value;
            if (said.length) live.term.write(said);
          }
        } catch (e) {
          if (!controller.signal.aborted) this.termNote(w, String((e && e.message) || e));
        }
        this.termNote(w, T('The connection has closed.'));
      },
      termNote(w, text) {
        const live = SCREENS.get(w.id);
        if (live) live.term.write('\r\n\x1b[33m' + text + '\x1b[0m\r\n');
      },
      /**
       * Keystrokes, in the order they were typed.
       *
       * One request per key would race: two of them in flight at once arrive
       * in whichever order the server happens to take them, and "whoami"
       * lands as "whaomi". So a window sends one request at a time and
       * everything typed meanwhile rides along in the next one.
       */
      ptyType(w, data) {
        const live = SCREENS.get(w.id);
        if (!live || !w.sid) return;
        live.outbox = (live.outbox || '') + data;
        if (live.sending) return;
        live.sending = true;
        (async () => {
          const path = w.kind === 'shell' ? 'shell/pty/type' : 'ssh/pty/type';
          while (live.outbox) {
            const chunk = live.outbox;
            live.outbox = '';
            try {
              await api(path, { method: 'POST', body: JSON.stringify({ session: w.sid, data: chunk }) });
            } catch (e) { /* the stream reports a lost session; a lost key need not */ }
          }
          live.sending = false;
        })();
      },
      async ptySize(w, cols, rows) {
        if (!w.sid) return;
        try {
          await api(w.kind === 'shell' ? 'shell/pty/size' : 'ssh/pty/size', { method: 'POST', body: JSON.stringify({ session: w.sid, cols, rows }) });
        } catch (e) { /* the next redraw will sort itself out */ }
      },
      clearTerm(w) {
        const live = SCREENS.get(w.id);
        if (live) { live.term.clear(); return; }
        w.lines = [];
      },
      /**
       * Copy from the screen: whatever is selected, or — with `all`, or when
       * nothing is selected — the entire buffer, scrollback included.
       *
       * What it says, it says inside this window. A banner across the whole
       * app for something one terminal did is too loud, and it covers the app
       * rather than the screen the text came from.
       */
      async copyTerm(w, all = false) {
        const live = SCREENS.get(w.id);
        if (!live || !live.term) return;
        let text = all ? '' : live.term.getSelection();
        if (!text) {
          const buf = live.term.buffer.active;
          const lines = [];
          for (let i = 0; i < buf.length; i++) {
            const line = buf.getLine(i);
            lines.push(line ? line.translateToString(true) : '');
          }
          text = lines.join('\n').replace(/\s+$/, '') + '\n';
        }
        if (!text.trim()) { this.windowToast(w, T('There is nothing on the screen yet.'), 'error', 2500); return; }
        await this.toClipboard(text);
        this.windowToast(w, all ? T('The whole screen is on the clipboard') : T('Copied'), 'ok', 1200);
        live.term.focus();
      },
      /** Paste the clipboard into the terminal, as if it had been typed. */
      async pasteTerm(w) {
        const live = SCREENS.get(w.id);
        if (!live) return;
        let text = '';
        try {
          text = await navigator.clipboard.readText();
        } catch (e) {
          this.windowToast(w, T('The browser did not allow the clipboard to be read'), 'error');
          return;
        }
        if (!text) { this.windowToast(w, T('The clipboard is empty'), 'error', 2500); return; }
        // Through the terminal, which tells a shell that asked to know that this
        // is pasted text: several lines then wait for Enter instead of running
        // one after the other as they arrive. Text cannot end that mark itself,
        // and a Ctrl or Meta that is armed waits for a key.
        const { ctrl, meta } = w;
        w.ctrl = false; w.meta = false;
        live.term.paste(text.replace(/\x1b\[20[01]~/g, ''));
        w.ctrl = ctrl; w.meta = meta;
        live.term.focus();
      },
      /**
       * Meta for the next keystroke only.
       *
       * A terminal receives Meta as an ESC in front of the key. Not every
       * keyboard sends Alt that way — and a browser keeps some Alt
       * combinations for itself — so it can be armed here instead, and the
       * next key carries it.
       */
      toggleMeta(w) {
        w.meta = !w.meta;
        // Armed for the next keystroke, which is typed at the screen — so the
        // menu gets out of the way.
        w.keyMenu = false;
        const live = SCREENS.get(w.id);
        if (live) live.term.focus();
      },
      /**
       * Open the key-and-font menu under its button.
       *
       * Its place is worked out in viewport coordinates, because the toolbar
       * scrolls sideways on a narrow window and anything drawn inside it
       * would be cut off at the bar's edge.
       */
      toggleKeyMenu(w, ev) {
        if (w.keyMenu) { w.keyMenu = false; return; }
        const box = ev && ev.currentTarget ? ev.currentTarget.getBoundingClientRect() : null;
        const width = 260;
        w.menuX = box ? Math.max(8, Math.min(box.left, window.innerWidth - width - 8)) : 8;
        w.menuY = box ? box.bottom + 4 : 8;
        w.keyMenu = true;
      },
      /** The language NetBase is being used in, as Nextcloud or the settings name it. */
      chosenLanguage() {
        return String(this.settings.language && this.settings.language !== 'auto'
          ? this.settings.language
          : (document.documentElement.lang || 'en'));
      },
      /**
       * The locale of the person using NetBase, or '' when it cannot be told.
       *
       * The language is the one NetBase speaks to them; the country comes from
       * where they are, as far as the page knows it: Nextcloud's own region
       * setting first, then the browser's languages — only when either names
       * the same language — and else the country that language is most used in.
       */
      knownLocale() {
        const chosen = this.chosenLanguage();
        // a language with its country (zh_CN, pt_BR, or the page's own pt-BR) names the locale itself
        const full = /^([a-z]{2})[-_]([a-z]{2})$/i.exec(chosen);
        if (full) return full[1].toLowerCase() + '_' + full[2].toUpperCase() + '.UTF-8';
        const lang = chosen.slice(0, 2).toLowerCase();
        const around = [document.documentElement.dataset.locale || '']
          .concat(Array.from(navigator.languages || [navigator.language || '']));
        for (const place of around) {
          const m = /^([a-z]{2})[-_]([a-z]{2})(?![a-z])/i.exec(String(place));
          if (m && m[1].toLowerCase() === lang) return lang + '_' + m[2].toUpperCase() + '.UTF-8';
        }
        return LOCALE_HINTS[lang] ? LOCALE_HINTS[lang] + '.UTF-8' : '';
      },
      /** A locale worth suggesting, from the language NetBase is being used in. */
      suggestedLocale() {
        const lang = this.chosenLanguage().slice(0, 2).toLowerCase();
        return this.knownLocale() || (lang + '_' + lang.toUpperCase() + '.UTF-8');
      },
      /** The example under the terminal's variables: the viewer's own locale, or one every server has. */
      termEnvExample() {
        return 'LANG=' + (this.knownLocale() || 'C.UTF-8');
      },
      /**
       * Reloading PHP is what makes a new locale visible to the shell.
       *
       * Only Debian and Ubuntu name the unit after the PHP version; elsewhere
       * it is plain php-fpm, and a server running PHP inside Apache has no
       * such unit at all — so the line says to use whatever runs PHP here.
       */
      phpFpmReload() {
        const version = String((this.requirements && this.requirements.phpVersion) || '').split('.').slice(0, 2).join('.');
        const manager = (this.requirements && this.requirements.packageManager) || '';
        const unit = (manager === 'apt-get' && version) ? ('php' + version + '-fpm') : 'php-fpm';
        return 'sudo systemctl reload ' + unit + '   # whatever runs PHP here, or restart the web server';
      },
      /**
       * How to give this server another language.
       *
       * Written for the package manager the machine actually uses, with the
       * locale itself on the first line so any language can be had without
       * rewriting the rest.
       */
      localeSteps() {
        const want = this.suggestedLocale();
        const manager = (this.requirements && this.requirements.packageManager) || '';
        if (manager === 'dnf' || manager === 'yum') {
          return [
            'LOCALE=' + want,
            '',
            '# Fedora / RHEL: the language pack carries the locale',
            'sudo ' + manager + ' install -y glibc-langpack-' + want.split('_')[0],
            '',
            '# let PHP see it',
            this.phpFpmReload(),
          ].join('\n');
        }
        return [
          'LOCALE=' + want,
          '',
          '# Debian / Ubuntu',
          'sudo apt-get update',
          'sudo apt-get install -y locales',
          'sudo sed -i "s/^# *${LOCALE}/${LOCALE}/" /etc/locale.gen',
          'sudo locale-gen',
          '',
          '# let PHP see it',
          this.phpFpmReload(),
        ].join('\n');
      },
      localeDockerHook() {
        return [
          '#!/bin/sh',
          '# /docker-entrypoint-hooks.d/before-starting/locale.sh',
          '# Runs on every start, so it outlives an image update.',
          'LOCALE=' + this.suggestedLocale(),
          'apt-get update >/dev/null 2>&1 || true',
          'apt-get install -y locales >/dev/null 2>&1 || true',
          'sed -i "s/^# *${LOCALE}/${LOCALE}/" /etc/locale.gen 2>/dev/null || true',
          'locale-gen >/dev/null 2>&1 || true',
        ].join('\n');
      },
      /** The extra folder to look in for fonts, and the list it changes. */
      async saveFontDir() {
        try {
          await api('settings', { method: 'POST', body: JSON.stringify({ settings: { admin: { fontDir: this.settings.admin.fontDir || '' } } }) });
          const fresh = await api('settings');
          this.settings = { ...this.settings, ...fresh };
        } catch (e) { this.fail(e); }
      },
      /** The shell's language and environment, kept for the next one opened. */
      saveShell() {
        api('settings', {
          method: 'POST',
          body: JSON.stringify({ settings: { shellLang: this.settings.shellLang || '', shellEnv: this.settings.shellEnv || '' } }),
        }).catch((e) => this.fail(e));
      },
      /**
       * The record of the last diagnosed scan, kept in this tab's sessionStorage
       * when the person asked for it (Settings > Diagnose the scan). It is kept
       * under the user's id and checked against it when read, so another person
       * signing in in the same tab never meets it.
       */
      diagKeepKey() {
        let uid = '';
        try { uid = (window.OC && OC.getCurrentUser && OC.getCurrentUser().uid) || document.head.getAttribute('data-user') || ''; } catch (e) { uid = ''; }
        return uid ? 'netbase.scanDiag.' + uid : '';
      },
      storeDiagLast() {
        const key = this.diagKeepKey();
        if (!key || !this.settings.scanDiagKeep || !this.diagLast) return;
        try { sessionStorage.setItem(key, JSON.stringify({ kind: this.diagLast.kind, title: this.diagLast.title, text: this.diagLast.text })); } catch (e) { /* kept for this page only */ }
      },
      restoreDiagLast() {
        const key = this.diagKeepKey();
        if (!key || !this.settings.scanDiagKeep || this.diagLast) return;
        try {
          const v = JSON.parse(sessionStorage.getItem(key) || 'null');
          if (v && v.kind === 'scan' && typeof v.text === 'string') this.diagLast = { open: false, kind: 'scan', title: String(v.title || ''), text: v.text };
        } catch (e) { /* nothing kept */ }
      },
      saveScanDiagKeep() {
        if (this.settings.scanDiagKeep) {
          this.storeDiagLast();
        } else {
          // Turned off: nothing is left in the browser.
          const key = this.diagKeepKey();
          try { if (key) sessionStorage.removeItem(key); } catch (e) { /* nothing kept */ }
        }
        api('settings', {
          method: 'POST',
          body: JSON.stringify({ settings: { scanDiagKeep: this.settings.scanDiagKeep ? '1' : '0' } }),
        }).catch((e) => this.fail(e));
      },
      /** How much of a terminal to keep, and for how long. */
      saveTermLog() {
        const steps = Math.max(1, Math.min(10000, Number(this.settings.termLogSteps) || 5000));
        const days = Math.max(1, Math.min(3650, Number(this.settings.termLogDays) || 30));
        this.settings.termLogSteps = steps;
        this.settings.termLogDays = days;
        api('settings', {
          method: 'POST',
          body: JSON.stringify({ settings: { termLogOn: this.settings.termLogOn ? '1' : '0', termLogSteps: String(steps), termLogDays: String(days) } }),
        }).catch((e) => this.fail(e));
      },
      /** The terminal settings, TeraTerm's way. Each takes effect in windows opened afterwards. */
      saveTermSettings() {
        const st = this.settings;
        st.termScrollback = Math.max(100, Math.min(100000, Number(st.termScrollback) || 5000));
        st.termKeepalive = Math.max(0, Math.min(600, Number(st.termKeepalive) || 0));
        api('settings', {
          method: 'POST',
          body: JSON.stringify({ settings: {
            termType: String(st.termType || 'xterm-256color').trim(), termEncoding: st.termEncoding || 'utf-8', termEnv: st.termEnv || '',
            termKeepalive: String(st.termKeepalive), termNewline: st.termNewline, termBackspace: st.termBackspace,
            termScrollback: String(st.termScrollback), termCursor: st.termCursor, termCursorBlink: st.termCursorBlink ? '1' : '0',
          } }),
        }).catch((e) => this.fail(e));
      },
      async openTermLog() {
        this.termLog.open = true;
        this.termLog.session = null;
        this.termLog.steps = [];
        this.termLog.loading = true;
        try {
          const r = await api('termlog');
          this.termLog.sessions = r.sessions || [];
        } catch (e) { this.fail(e); } finally { this.termLog.loading = false; }
      },
      async readTermLog(session) {
        this.termLog.loading = true;
        try {
          const r = await api('termlog/read?' + qs({ session: session.session }));
          this.termLog.session = session;
          this.termLog.steps = r.steps || [];
        } catch (e) { this.fail(e); } finally { this.termLog.loading = false; }
      },
      /** Drop one recorded session, or every one of them. */
      async forgetTermLog(session) {
        try {
          await api('termlog/forget', { method: 'POST', body: JSON.stringify({ session: session || '' }) });
          this.termLog.session = null;
          this.termLog.steps = [];
          this.termLog.sessions = session
            ? this.termLog.sessions.filter((s) => s.session !== session)
            : [];
        } catch (e) { this.fail(e); }
      },
      /** The stack behind a chosen face, falling back to the default one. */
      termFontCss(id) {
        if (String(id || '').startsWith('server:')) {
          this.ensureServerFont(id);
          return '"' + SERVER_FONT_PREFIX + String(id).slice(7) + '", monospace';
        }
        return (TERM_FONTS.find((f) => f.id === id) || TERM_FONTS[0]).css;
      },
      /**
       * Make one of the server's own fonts available to the browser.
       *
       * The file lives on the server, so it has to be fetched before anything
       * can be drawn in it. The rule is added once per font and the browser
       * keeps the file, so this is paid the first time only.
       */
      ensureServerFont(id) {
        const hash = String(id || '').slice(7);
        if (!hash || SERVER_FONTS_ADDED.has(hash)) return;
        SERVER_FONTS_ADDED.add(hash);
        const style = document.createElement('style');
        style.textContent = '@font-face{font-family:"' + SERVER_FONT_PREFIX + hash + '";'
          + 'src:url("' + BASE + 'api/font/' + encodeURIComponent(hash) + '");font-display:swap;}';
        document.head.appendChild(style);
      },
      /** A file size a person can judge at a glance. */
      fontSize(bytes) {
        const mb = (Number(bytes) || 0) / 1048576;
        return mb >= 1 ? mb.toFixed(1) + ' MB' : Math.max(1, Math.round((Number(bytes) || 0) / 1024)) + ' KB';
      },
      termSize() {
        const n = Number(this.settings.termFontSize) || TERM_SIZE_DEFAULT;
        return Math.max(TERM_SIZE_MIN, Math.min(TERM_SIZE_MAX, Math.round(n)));
      },
      /**
       * Put the chosen face and size on every terminal that is open, and keep
       * the choice for next time.
       *
       * Changing the size changes how many rows and columns fit, so each
       * screen is measured again and the far end is told the new shape —
       * otherwise the shell would keep wrapping to the old width.
       */
      applyTermFont() {
        const family = this.termFontCss(this.settings.termFont);
        const size = this.termSize();
        this.settings.termFontSize = size;
        for (const w of this.terms) {
          const live = SCREENS.get(w.id);
          if (!live || !live.term) continue;
          live.term.options.fontFamily = family;
          live.term.options.fontSize = size;
          if (live.fit) { try { live.fit.fit(); } catch (e) { /* mid-drag */ } }
          this.ptySize(w, live.term.cols, live.term.rows);
        }
        api('settings', {
          method: 'POST',
          body: JSON.stringify({ settings: { termFont: this.settings.termFont, termFontSize: String(size) } }),
        }).catch(() => { /* the look is applied either way */ });
      },
      stepTermSize(by) {
        this.settings.termFontSize = Math.max(TERM_SIZE_MIN, Math.min(TERM_SIZE_MAX, this.termSize() + by));
        this.applyTermFont();
      },
      /** Ctrl for the next keystroke only, the same way Meta works. */
      toggleCtrl(w) {
        w.ctrl = !w.ctrl;
        w.keyMenu = false;
        const live = SCREENS.get(w.id);
        if (live) live.term.focus();
      },
      /**
       * One key, straight to the shell.
       *
       * These are the keys a browser is most likely to keep for itself —
       * Ctrl+C while something is selected is its copy, Ctrl+R its reload — so
       * a button sends the code the terminal expects and the browser never
       * sees it.
       */
      sendKey(w, name) {
        const live = SCREENS.get(w.id);
        const code = KEY_CODES[name];
        if (!live || !code) return;
        this.ptyType(w, code);
        // The menu has had its use: shut it, or it stands over the screen the
        // key was just sent to.
        w.keyMenu = false;
        live.term.focus();
      },
      /**
       * A picture of the screen, saved as a PNG.
       *
       * The rows are drawn from the elements xterm has already laid out, so
       * the colours in the file are the colours on the screen. A wide
       * character takes two cells, as it does in the terminal itself.
       */
      shootTerm(w) {
        const live = SCREENS.get(w.id);
        if (!live || !live.term) return;
        const rowBox = live.term.element && live.term.element.querySelector('.xterm-rows');
        const rows = rowBox ? [...rowBox.children] : [];
        if (!rows.length) { this.windowToast(w, T('The screen could not be read.'), 'error'); return; }

        const wide = (ch) => /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︐-︙︰-﹯＀-｠￠-￦]/.test(ch);
        const face = getComputedStyle(rowBox);
        const size = parseFloat(face.fontSize) || 13;
        const cols = live.term.cols || 80;
        const cell = rowBox.getBoundingClientRect().width / cols;
        const rowH = rows[0].getBoundingClientRect().height || Math.round(size * 1.2);
        const pad = 8;
        const ratio = Math.min(2, window.devicePixelRatio || 1);
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil((cols * cell + pad * 2) * ratio);
        canvas.height = Math.ceil((rows.length * rowH + pad * 2) * ratio);
        const ctx = canvas.getContext('2d');
        ctx.scale(ratio, ratio);
        ctx.fillStyle = (live.term.options && live.term.options.theme && live.term.options.theme.background) || '#1b1d21';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.font = size + 'px ' + face.fontFamily;
        ctx.textBaseline = 'top';
        const lift = Math.max(0, (rowH - size) / 2);

        rows.forEach((row, r) => {
          const y = pad + r * rowH;
          let col = 0;
          for (const node of row.childNodes) {
            const text = node.textContent || '';
            if (!text) continue;
            const style = getComputedStyle(node.nodeType === 1 ? node : row);
            const paint = style.backgroundColor;
            const inked = paint && !/^rgba\(0, 0, 0, 0\)$|^transparent$/.test(paint);
            for (const ch of text) {
              const span = wide(ch) ? 2 : 1;
              const x = pad + col * cell;
              if (inked) { ctx.fillStyle = paint; ctx.fillRect(x, y, cell * span, rowH); }
              if (ch.trim()) { ctx.fillStyle = style.color; ctx.fillText(ch, x, y + lift); }
              col += span;
            }
          }
        });

        const name = 'netbase-' + (w.kind === 'shell' ? 'shell' : 'ssh') + '-' + stampFile() + '.png';
        canvas.toBlob((blob) => {
          if (!blob) { this.windowToast(w, T('The screen could not be read.'), 'error'); return; }
          const link = document.createElement('a');
          link.href = URL.createObjectURL(blob);
          link.download = name;
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 4000);
          this.windowToast(w, T('Saved as {name}', { name }), 'ok', 2500);
        }, 'image/png');
      },
      /** Make the screen match the window it sits in. */
      refitTerm(w) {
        const live = SCREENS.get(w.id);
        if (!live || !live.fit) return;
        this.$nextTick(() => { try { live.fit.fit(); } catch (e) { /* mid-drag */ } });
      },
      closeTerm(w) {
        const live = SCREENS.get(w.id);
        if (live) {
          if (live.abort) { try { live.abort.abort(); } catch (e) { /* already gone */ } }
          if (live.observer) live.observer.disconnect();
          try { live.term.dispose(); } catch (e) { /* already gone */ }
          SCREENS.delete(w.id);
        }
        if (w.sid) api(w.kind === 'shell' ? 'shell/pty/close' : 'ssh/pty/close', { method: 'POST', body: JSON.stringify({ session: w.sid }) }).catch(() => {});
        this.terms = this.terms.filter((x) => x.id !== w.id);
      },
      termPrompt(w) {
        if (w.kind === 'telnet') return w.prompt || (w.host + '>');
        return (w.user ? w.user + '@' : '') + w.host + ':' + (w.cwd || '~') + '$';
      },
      say(w, kind, text, prompt) {
        String(text == null ? '' : text).split('\n').forEach((line, i) => {
          w.lines.push({ kind, text: line, prompt: i === 0 ? (prompt || '') : '' });
        });
        if (w.lines.length > 2000) w.lines.splice(0, w.lines.length - 2000);
        this.$nextTick(() => {
          const box = this.$refs['term' + w.id];
          const el = Array.isArray(box) ? box[0] : box;
          if (el) el.scrollTop = el.scrollHeight;
        });
      },
      /** Telnet asks who you are before it will say anything useful. */
      async signInTerm(w) {
        if (w.busy) return;
        w.busy = true;
        try {
          const r = await api('telnet/run', { method: 'POST', body: JSON.stringify({
            host: w.host, port: w.port, user: w.user, password: w.password, command: '',
          }) });
          if (!r.ok) { this.say(w, 'err', '⚠ ' + (r.error || T('Could not connect'))); return; }
          w.signedIn = true;
          w.prompt = r.prompt || '';
          if (r.output) this.say(w, 'out', r.output);
        } catch (e) { this.fail(e); } finally { w.busy = false; }
      },
      /**
       * The connection a window signs in with, as the API wants it.
       *
       * A window opened from a saved connection sends its id; one opened by
       * typing the details sends the details themselves, and they never go to
       * the browser's storage — they live in the window and die with it.
       */
      sshTarget(w, extra) {
        const a = w.auth || {};
        return {
          ...extra,
          connection: {
            kind: 'ssh', mode: 'ssh',
            host: w.host, port: w.port || 22,
            username: w.user || a.username || '',
            authType: a.authType === 'key' ? 'key' : 'password',
            secret: a.secret || '',
            privateKeyPath: a.privateKeyPath || '',
            passphrase: a.passphrase || '',
          },
        };
      },
      /** Telnet, in a window of its own; it asks who you are once it is open. */
      /** The port follows the kind, unless somebody has set one deliberately. */
      /**
       * SSH or Telnet: move the port to the usual one for the kind chosen.
       *
       * This was called adhocKindChanged — the same name the file transfer
       * panel uses for its own version. Two methods of one name in one
       * object is not an error in JavaScript: the second simply replaces
       * the first. So choosing Telnet ran the file-transfer version, which
       * set a port on a different form, and the port here never left 22.
       */
      /**
       * A device or a recent address is not a connection — it is a name for the
       * box below. Only a saved one stays in the picker.
       */
      /**
       * Switching between typing and picking.
       *
       * Leaving the list means the saved connection is no longer the target,
       * so it is let go; the typed details are left exactly as they were, so
       * going back and forth does not cost the reader their work.
       */
      setSshMode(mode) {
        if (this.sshMode === mode) return;
        this.sshMode = mode;
        this.sshPick = '';
        this.sshRunResult = null;
      },
      /**
       * One list, three kinds of entry — and the same rule on both screens.
       *
       * A saved connection is chosen, and nothing more: connecting is a button
       * of its own, so choosing one cannot start a session nobody asked for.
       * A device or a recent address only names a machine, with no account
       * behind it, so it fills the typed form and the choice moves there — if
       * it did not, the toggle would say "pick from the list" while the reader
       * was plainly typing.
       */
      sshPicked() {
        const value = String(this.sshPick || '');
        if (value && !value.startsWith('c')) {
          this.sshMode = 'type';
          this.sshPick = '';
          this.sshAdhoc.host = value;
          this.rememberHost(value);
        }
        this.sshRunResult = null;
      },
      sshKindChanged() {
        const usual = { ssh: 22, telnet: 23 };
        const other = this.sshAdhoc.kind === 'telnet' ? usual.ssh : usual.telnet;
        if (!this.sshAdhoc.port || this.sshAdhoc.port === other) {
          this.sshAdhoc.port = usual[this.sshAdhoc.kind] || 22;
        }
      },
      /** Ask who to sign in as, before opening a console. */
      askSsh(host, port = 22) {
        this.sshAsk = {
          open: true, host: host || '', port: port || 22,
          username: '', authType: 'password', secret: '', privateKeyPath: '', passphrase: '',
        };
      },
      connectAsk() {
        const ask = this.sshAsk;
        if (!ask.host || !ask.username) return;
        this.sshAsk = { ...ask, open: false };
        this.sshPick = '';
        const w = this.openTerminal('ssh', ask.host, ask.port || 22, {
          username: ask.username, authType: ask.authType,
          secret: ask.secret, privateKeyPath: ask.privateKeyPath, passphrase: ask.passphrase,
        });
        w.user = ask.username;
      },
      async sendTerm(w) {
        const command = (w.command || '').trim();
        if (!command || w.busy) return;
        w.history.push(command);
        w.at = w.history.length;
        w.command = '';
        this.say(w, 'cmd', command, this.termPrompt(w));
        w.busy = true;
        try {
          if (w.kind === 'telnet') {
            const r = await api('telnet/run', { method: 'POST', body: JSON.stringify({
              host: w.host, port: w.port, user: w.user, password: w.password, command,
            }) });
            if (!r.ok) { this.say(w, 'err', '⚠ ' + (r.error || T('Could not connect'))); return; }
            if (r.prompt) w.prompt = r.prompt;
            this.say(w, 'out', r.output || '');
            return;
          }
          const target = w.conn
            ? { id: w.conn, command, cwd: w.cwd }
            : this.sshTarget(w, { command, cwd: w.cwd });
          const r = await api('ssh/shell', { method: 'POST', body: JSON.stringify(target) });
          if (r.cwd) w.cwd = r.cwd;
          if (r.output) this.say(w, 'out', r.output);
          if (r.error) this.say(w, 'err', r.error);
        } catch (e) { this.say(w, 'err', String(e.message || e)); } finally { w.busy = false; }
      },
      termHistory(w, step) {
        if (!w.history.length) return;
        w.at = Math.max(0, Math.min(w.history.length, w.at + step));
        w.command = w.at < w.history.length ? w.history[w.at] : '';
      },
      backWindow(w) {
        if (w.trailAt < 1) return;
        w.trailAt -= 1;
        w.rewinding = true;
        this.sendWindow(w, w.trail[w.trailAt]);
      },
      homeWindow(w) {
        if (!w.url) return;
        this.sendWindow(w, w.url);
      },
      reloadWindow(w) {
        const at = w.here || w.url;
        if (at) this.sendWindow(w, at);
      },
      toggleFull(w) {
        if (w.full) {
          Object.assign(w, w.full);
          w.full = false;
          this.refitTerm(w);
          return;
        }
        w.full = { x: w.x, y: w.y, w: w.w, h: w.h };
        Object.assign(w, { x: 12, y: 60, w: window.innerWidth - 24, h: window.innerHeight - 76 });
        this.focusWindow(w);
        this.refitTerm(w);
      },
      startDrag(w, event) {
        this.focusWindow(w);
        this.drag = { w, mode: 'move', x: event.clientX, y: event.clientY, ox: w.x, oy: w.y };
        this.bindDrag();
      },
      startResize(w, event) {
        this.focusWindow(w);
        this.drag = { w, mode: 'size', x: event.clientX, y: event.clientY, ow: w.w, oh: w.h };
        this.bindDrag();
      },
      bindDrag() {
        const move = (e) => {
          const d = this.drag;
          if (!d) return;
          const dx = e.clientX - d.x;
          const dy = e.clientY - d.y;
          if (d.mode === 'move') {
            d.w.x = Math.max(0, Math.min(window.innerWidth - 120, d.ox + dx));
            d.w.y = Math.max(48, Math.min(window.innerHeight - 60, d.oy + dy));
          } else {
            d.w.w = Math.max(360, d.ow + dx);
            d.w.h = Math.max(240, d.oh + dy);
          }
        };
        const up = () => {
          const dragged = this.drag;
          this.drag = null;
          window.removeEventListener('mousemove', move);
          window.removeEventListener('mouseup', up);
          // A terminal is measured in characters, so a resized window has to
          // be told its new size before the next thing is drawn on it.
          if (dragged && dragged.mode === 'size') this.refitTerm(dragged.w);
        };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', up);
      },

      /** A device's own web interface, when the port says it has one. */
      /** The device's own address for a web port, whoever is asking. */
      webUrl(device, port) {
        // A device interface can sit on any port its maker felt like. Anything
        // that is not a known service of another kind is worth trying, rather
        // than hiding a working page behind an unfamiliar number.
        const scheme = WEB_PORTS[port] || (NOT_WEB_PORTS.has(Number(port)) ? null : 'http');
        if (!scheme || !device || !device.ip) return null;
        const host = device.ip.includes(':') ? '[' + device.ip + ']' : device.ip;
        return scheme + '://' + host + (port === 80 || port === 443 ? '' : ':' + port);
      },
      /**
       * Whether a port number is one NetBase will offer to act on.
       *
       * The common ports and no others. A deeper scan turns up numbers whose
       * purpose nobody knows — 22401 on a router here — and guessing that they
       * are web pages made every one of them a link that mostly led nowhere.
       * A number NetBase cannot vouch for is printed as a number.
       */
      mainPort(port) {
        return (this.status.fingerprintPorts || []).indexOf(Number(port)) >= 0;
      },
      /** Ports this device has been asked about and answered with a page. */
      knownWeb(device) {
        return (device && device.extra && Array.isArray(device.extra.web)) ? device.extra.web : [];
      },
      portLink(device, port) {
        // Without the right to open a device page, the number is just a number:
        // better plain text than a link that can only fail.
        const worth = this.mainPort(port) || this.knownWeb(device).indexOf(Number(port)) >= 0;
        const href = this.allowed('preview') && worth ? this.webUrl(device, port) : null;
        if (!href) return null;
        return { href, title: T('Open {url} in a window, through this server', { url: href }) };
      },
      /** Ports NetBase can act on itself, rather than hand to the browser. */
      portTool(device, port) {
        const tool = TOOL_PORTS[port];
        if (!tool || !device.ip || !this.mainPort(port)) return null;
        if (!this.allowed(tool.tab === 'files' ? 'files' : tool.tab)) return null;
        return { ...tool, title: T(tool.label) };
      },
      openPortTool(device, port) {
        const tool = this.portTool(device, port);
        if (!tool) return;
        this.selected = null;
        this.tab = tool.tab;
        if (tool.tab === 'files') {
          // The type drives the saved list as well as the protocol, so both
          // move together; setting only one of them would leave the list
          // showing a different kind of server than the form is set to.
          this.filesKind = tool.kind;
          this.adhoc = { ...this.adhoc, kind: tool.kind, host: device.ip, port: port === 22 ? 22 : 21, mode: tool.kind === 'ftp' ? 'none' : 'ssh' };
          this.filesMode = 'type';
          this.filesPick = '';
          this.filesConn = 0;
        } else if (tool.tab === 'ssh') {
          this.sshMode = 'type'; this.sshPick = ''; this.sshAdhoc.host = device.ip;
          if (port === 23) { this.runTelnet(); } else { this.runSsh(); }
        } else if (tool.tab === 'mail') {
          this.mailView = 'server';
          this.mailHost = device.ip;
          this.mailProtocol = tool.protocol;
          this.mailPort = port;
          this.mailMode = 'auto';
          this.runMailProbe();
        }
      },
      showPage(url) {
        this.preview = { open: true, url, src: '', loading: true, error: null, full: false };
        this.reloadPreview();
      },
      reloadPreview() {
        if (!this.preview.url) return;
        this.preview.loading = true;
        this.preview.error = null;
        // The cache buster makes "reload" mean a fresh render, not a fresh copy
        // of the same picture.
        this.preview.src = BASE + 'api/preview?' + qs({
          url: this.preview.url,
          width: 1280,
          height: 900,
          full: this.preview.full ? 1 : 0,
          t: Date.now(),
        });
      },
      async previewFailed() {
        this.preview.loading = false;
        // The endpoint answers with JSON when it cannot render, so read it.
        try {
          const res = await fetch(this.preview.src, { credentials: 'same-origin' });
          const body = await res.json();
          this.preview.error = (body && body.error) || T('The page could not be rendered.');
        } catch (e) {
          this.preview.error = T('The page could not be rendered.');
        }
      },
      closePreview() { this.preview = { open: false, url: '', src: '', loading: false, error: null, full: false }; },

      /** Every web interface a device offers, for the buttons in its panel. */
      webLinks(device) {
        if (!device) return [];
        return (device.ports || []).filter((p) => WEB_PORTS[p]).map((p) => ({
          port: p,
          href: this.webUrl(device, p),
          label: WEB_PORTS[p] === 'https' ? T('Open (HTTPS {port})', { port: p }) : T('Open (HTTP {port})', { port: p }),
        }));
      },
      // reading this.locale makes every t() re-evaluate when the language changes
      async applyLanguage(lang) {
        if (!lang || lang === 'auto') {
          i18nOverride = null;
        } else {
          try {
            const r = await api('i18n/' + encodeURIComponent(lang));
            i18nOverride = (r && r.translations) ? r.translations : {};
          } catch (e) { i18nOverride = null; }
        }
        this.locale++;
      },
      async setLanguage(lang) {
        this.settings.language = lang;
        await this.applyLanguage(lang);
        try {
          await api('settings', { method: 'POST', body: JSON.stringify({ settings: { language: lang } }) });
        } catch (e) { this.fail(e); }
        // Findings and presets are written on the server in the chosen
        // language, so anything already on screen is now stale.
        this.requirements = await api('requirements').catch(() => this.requirements);
        this.status = await api('status').catch(() => this.status);
      },
      levelLabel(level) { return { bad: 'fix', warn: 'check', info: 'note', ok: 'ok' }[level] || level; },
      algoLabel(name) { return ALGO_LABELS[name] || ''; },
      modeLabel(mode) {
        // SSL/TLS and STARTTLS are what every mail client calls these, and what
        // the people setting them up have read in their provider's instructions.
        // Translating them into something more explanatory only made them
        // unrecognisable.
        return { none: 'None (plain text)', starttls: 'STARTTLS', tls: 'SSL/TLS', ssh: 'SSH (always encrypted)' }[mode] || mode;
      },
      capabilityText(caps) {
        if (!caps) return '';
        if (Array.isArray(caps)) return caps.join('\n');
        return Object.entries(caps).map(([k, v]) => (v === true ? k : k + ' ' + v)).join('\n');
      },
      fmtBytes(n) {
        if (n === null || n === undefined || n === '') return '';
        const units = ['B', 'kB', 'MB', 'GB', 'TB'];
        let value = Number(n); let i = 0;
        while (value >= 1024 && i < units.length - 1) { value /= 1024; i++; }
        return (i === 0 ? value : value.toFixed(1)) + ' ' + units[i];
      },
      joinPath(base, name) { return (base === '/' ? '' : (base || '')) + '/' + name; },
      connById(id) { return this.connections.find((c) => c.id === id) || null; },

      // ---- saved connections ----
      async loadConnections() {
        const r = await this.guarded('connections', () => api('connections'));
        if (!r) return;
        this.connections = r.connections || [];
        this.connKinds = r.kinds || {};
        this.connGroups = r.groups || {};
        this.connCaps = r.capabilities || {};
        // An empty list means "none saved" or "nowhere to save them", and the
        // two need telling apart before anything is said to the reader.
        this.connSetup = r.setup || this.connSetup;
      },
      openConn(existing, kind) {
        this.connNote = '';
        if (existing) {
          const o = existing.options || {};
          this.connForm = {
            id: existing.id, kind: existing.kind, name: existing.name || '', host: existing.host || '',
            port: existing.port, mode: o.mode || 'none', username: existing.username || '', secret: '',
            authType: o.authType || 'password', privateKey: '', passphrase: '',
            from: o.from || '', path: o.path || '', passive: o.passive !== false,
            sendHost: o.sendHost || '', sendPort: o.sendPort || 0, sendMode: o.sendMode || 'starttls',
            notes: existing.notes || '', hasSecret: !!existing.hasSecret,
          };
        } else {
          const use = kind || 'ftp';
          const def = this.connKinds[use] || { port: 22, modes: ['none'] };
          this.connForm = { id: 0, kind: use, name: '', host: '', port: def.port, mode: def.modes[0], username: '', secret: '', authType: 'password', privateKey: '', privateKeyPath: '', passphrase: '', from: '', path: '', passive: true, sendHost: '', sendPort: 0, sendMode: 'starttls', notes: '', hasSecret: false };
        }
        this.connModal = true;
      },
      /**
       * The picture for one tool, drawn rather than spelled with an emoji.
       *
       * An emoji is whatever the reader's system decides it is, and several of
       * the ones this used said nothing about the tool: a satellite dish for
       * the machines on the LAN, a card index for domain registration, an
       * abacus for address maths. These are one set at one weight, and they
       * take the colour of the row they sit in.
       */
      tabIcon(id) {
        const icons = {
          // A rack of machines, because that is what answers on the network.
          devices: '<rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><circle class="solid" cx="6.6" cy="7" r="1"/><circle class="solid" cx="6.6" cy="17" r="1"/><path d="M10 7h7M10 17h7"/>',
          // A signpost: a name pointing at an address, which is what DNS does.
          dns: '<path d="M4 4v16"/><path d="M4 5.5h11l3 3-3 3H4"/><path d="M4 14h8l3 3-3 3H4"/>',
          // A magnifier over a document: looking up who a name is registered to.
          whois: '<path d="M6 3h8l4 4v6"/><path d="M14 3v4h4"/><path d="M6 3v18h5"/><circle cx="16.5" cy="17.5" r="3.5"/><path d="M19.2 20.2 22 23"/>',
          // A padlock on a page: the certificate and the headers behind a site.
          tls: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/><path d="M9.5 16.5v-2a2.5 2.5 0 0 1 5 0v2"/><rect x="8.5" y="16.5" width="7" height="4" rx="1"/>',
          // One network cut into parts: what a subnet calculation produces.
          subnet: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18"/><path d="M12 12H3"/><path d="M21 7.5h-9"/><path d="M21 16.5h-9"/>',
          // A stopwatch: how fast, and how long it took.
          bench: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 13.5V9"/><path d="M9.5 2.5h5"/><path d="M12 2.5v3"/><path d="M18.5 7 20 5.5"/>',
          // An envelope. The owner asked for a mail icon, and a mail icon it is.
          mail: '<rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="m3 7 8.3 6a1.2 1.2 0 0 0 1.4 0L21 7"/>',
          // A folder with an arrow leaving it, pointing right: files on the move.
          files: '<path d="M3 8.5V6a1.5 1.5 0 0 1 1.5-1.5h4L11 7h8.5A1.5 1.5 0 0 1 21 8.5V18a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z"/><path d="M9.5 13.5h7"/><path d="m13.8 10.8 2.7 2.7-2.7 2.7"/>',
          // A dark screen with a key on it: a shell you have to unlock.
          ssh: '<rect x="2.5" y="4" width="19" height="16" rx="2" class="solid"/><rect x="2.5" y="4" width="19" height="16" rx="2"/><circle cx="9.5" cy="12" r="2.4" fill="none" stroke="var(--surface, #fff)"/><path d="M11.9 12h5.6M15.4 12v2.2M17.5 12v1.6" stroke="var(--surface, #fff)"/>',
          // A clock with its hands off true: drift from a time server.
          ntp: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.4l3.4 2"/>',
        };
        const path = icons[id] || '<circle cx="12" cy="12" r="8"/>';
        return '<svg viewBox="0 0 24 24" aria-hidden="true">' + path + '</svg>';
      },
      connKindChanged() {
        const def = this.connKinds[this.connForm.kind] || { port: 0, modes: ['none'] };
        this.connForm.port = def.port;
        this.connForm.mode = def.modes[0];
      },
      async saveConn() {
        const body = { connection: { ...this.connForm } };
        // An untouched credential field means "keep the stored one".
        if (this.connForm.id && this.connForm.secret === '') delete body.connection.secret;
        if (this.connForm.id && this.connForm.privateKey === '') delete body.connection.privateKey;
        if (this.connForm.privateKeyPath === '') delete body.connection.privateKeyPath;
        if (this.connForm.id && this.connForm.passphrase === '') delete body.connection.passphrase;
        const saved = await this.guarded('conn', () => api(
          this.connForm.id ? 'connections/' + this.connForm.id : 'connections',
          { method: this.connForm.id ? 'PUT' : 'POST', body: JSON.stringify(body) },
        ));
        if (!saved) return;
        await this.loadConnections();
        this.connModal = false;
        this.note(T('Connection saved'));
        // The details were typed into the quick form: carry on with the saved
        // connection instead, so the list and the browser agree.
        if (this.adhocActive && (saved.connection.kind === 'ftp' || saved.connection.kind === 'sftp')) {
          this.adhocActive = false;
          this.filesConn = saved.connection.id;
          this.browse(this.filesPath || '', this.filesHere());
        }
        if (!this.filesConn && ['ftp', 'sftp', 'scp'].includes(saved.connection.kind)) {
          // Saved into the list its own type is kept in, and the screen moves
          // there — otherwise it would be filed somewhere the reader is not
          // looking and appear to have vanished.
          this.filesKind = saved.connection.kind;
          this.adhoc.kind = saved.connection.kind;
          this.filesMode = 'saved';
          this.filesConn = saved.connection.id;
        }
        // The same rule as file transfer above: what was just saved is filed in
        // its own list and the screen moves there, so it cannot appear to have
        // vanished. Moving the screen matters twice over here — leaving the
        // toggle on "enter it by hand" while an id was set would test the saved
        // account while the typed one was on screen.
        // The same record may lead to another mailbox now.
        if (this.mailList && this.mailList.at.id && this.mailList.at.id === saved.connection.id) this.leaveMailbox();
        if (!this.mailAccountId && ['imap', 'pop3', 'smtp'].includes(saved.connection.kind)) {
          if (this.acctMode !== 'saved') this.leaveMailbox();
          this.acctMode = 'saved';
          this.mailAccountId = saved.connection.id;
        }
      },
      async deleteConn(conn) {
        if (!conn || !conn.id) return;
        const r = await this.guarded('conn', () => api('connections/' + conn.id, { method: 'DELETE' }));
        if (!r) return;
        if (this.filesConn === conn.id) { this.filesConn = 0; this.leaveServer(); }
        if (this.mailAccountId === conn.id) this.mailAccountId = 0;
        if (this.mailList && this.mailList.at.id === conn.id) this.leaveMailbox();
        this.connModal = false;
        await this.loadConnections();
      },
      async testConn(conn) {
        if (!conn) return;
        const r = await this.guarded('conntest', () => api('connections/' + conn.id + '/test', { method: 'POST', body: '{}' }));
        if (!r) return;
        this.note(r.ok ? T('{name}: connected', { name: conn.name }) : T('{name}: {error}', { name: conn.name, error: r.error || 'failed' }));
        await this.loadConnections();
      },

      // ---- where connections are kept ----
      /** The settings of one kind, as the server last reported them. */
      connGroupOf(group) {
        const groups = (this.connSetup && this.connSetup.groups) || {};
        return groups[group] || {};
      },
      /** The field chosen for one part of a connection: the draft, else what is stored. */
      connMapValue(group, slot) {
        const draft = this.connMapDraft[group] || {};
        if (draft[slot] !== undefined) return draft[slot];
        const stored = this.connGroupOf(group).mapping || {};
        return stored[slot] || '';
      },
      setConnMap(group, slot, key) {
        this.connMapDraft = { ...this.connMapDraft, [group]: { ...(this.connMapDraft[group] || {}), [slot]: key } };
      },
      /** A password may only be offered a field RegiBase itself marks secret. */
      connFieldsFor(group, secretOnly) {
        // The fields of the collection chosen right now, not of the one that
        // happens to be stored: picking a different collection used to leave
        // the assignment offering the previous collection's fields.
        const chosen = Number(this.connGroupOf(group).collection) || 0;
        const all = (this.connSetup && this.connSetup.collections) || [];
        const found = all.find((c) => c.id === chosen);
        const fields = (found && found.fields) || [];
        return secretOnly ? fields.filter((f) => f.secret) : fields;
      },
      /** Point one kind at a different collection. */
      setConnCollection(group, value) {
        const g = this.connGroupOf(group);
        if (g) g.collection = Number(value) || 0;
        // Only this kind's draft is cleared; the others are untouched, because
        // every kind is on screen at once now.
        this.connMapDraft = { ...this.connMapDraft, [group]: {} };
      },
      async loadConnSetup() {
        const r = await this.guarded('connsetup', () => api('connections/setup'));
        if (r) this.connSetup = r.setup;
      },
      openConnSetup() {
        this.connSetupModal = true;
        this.connMapDraft = {};
        this.connNewName = {};
        this.connMaster = '';
        this.connGroup = 'ssh';
        this.loadConnSetup();
      },
      /** The key, given at the moment it is needed. */
      async unlockFromAsk() {
        const password = this.keyAskValue;
        const r = await this.guarded('connsetup', () => api('connections/unlock', { method: 'POST', body: JSON.stringify({ password }) }));
        this.keyAskValue = '';
        if (!r) return;
        if (!r.ok) { this.note(T('That master key was not right')); return; }
        this.keyAsk = false;
        this.connSetup = r.setup;
        await this.loadConnections();
        // The key was wanted for something. Do that thing, rather than leaving
        // the reader to work out that they must now press Save again.
        const again = this.keyAskRetry;
        this.keyAskRetry = null;
        if (again) await again();
      },
      async unlockConns() {
        const password = this.connMaster;
        const r = await this.guarded('connsetup', () => api('connections/unlock', { method: 'POST', body: JSON.stringify({ password }) }));
        this.connMaster = '';
        if (!r) return;
        if (!r.ok) { this.note(T('That master key was not right')); return; }
        this.connSetup = r.setup;
        await this.loadConnections();
        const again = this.keyAskRetry;
        this.keyAskRetry = null;
        if (again) await again();
      },
      async lockConns() {
        const r = await this.guarded('connsetup', () => api('connections/lock', { method: 'POST', body: '{}' }));
        if (!r) return;
        this.connSetup = r.setup;
        await this.loadConnections();
      },
      async makeConnCollection(group) {
        this.keyAskRetry = () => this.makeConnCollection(group);
        const name = (this.connNewName[group] || '').trim();
        const r = await this.guarded('connsetup', () => api('connections/collection', {
          method: 'POST', body: JSON.stringify({ group, name }),
        }));
        if (!r) return;
        this.connSetup = r.setup;
        this.keyAskRetry = null;
        this.connMapDraft = { ...this.connMapDraft, [group]: {} };
        this.connNewName = { ...this.connNewName, [group]: '' };
        this.note(T('Collection created'));
        await this.loadConnections();
      },
      async saveConnMapping(group) {
        this.keyAskRetry = () => this.saveConnMapping(group);
        const mapping = {};
        for (const slot of Object.keys((this.connSetup && this.connSetup.slots) || {})) {
          const chosen = this.connMapValue(group, slot);
          if (chosen) mapping[slot] = chosen;
        }
        const collection = Number(this.connGroupOf(group).collection) || 0;
        const r = await this.guarded('connsetup', () => api('connections/mapping', {
          method: 'POST', body: JSON.stringify({ group, collection, mapping }),
        }));
        if (!r) return;
        this.keyAskRetry = null;
        this.connSetup = r.setup;
        this.connMapDraft = { ...this.connMapDraft, [group]: {} };
        this.note(T('Saved'));
        await this.loadConnections();
      },

      // ---- mail ----
      async runMailAudit() {
        const selectors = this.mailSelectors.split(',').map((x) => x.trim()).filter(Boolean);
        this.mailAudit = await this.guarded('mailAudit', () => api('mail/audit?' + qs({ domain: this.mailDomain, selectors, blocklists: this.mailBlocklists ? 1 : 0 })));
      },
      applyMailPreset(p) { this.mailProtocol = p.protocol; this.mailPort = p.port; this.mailMode = p.mode; if (this.mailHost) this.runMailProbe(); },
      async runMailProbe() {
        this.mailProbeResult = await this.guarded('mailProbe', () => api('mail/probe?' + qs({ host: this.mailHost, port: this.mailPort || 0, protocol: this.mailProtocol, mode: this.mailMode })));
        if (this.mailProbeResult && !this.relayHost) this.relayHost = this.mailHost;
      },
      async runRelay() {
        this.relayResult = await this.guarded('relay', () => api('mail/relay', { method: 'POST', body: JSON.stringify({ host: this.relayHost, port: this.relayPort, mode: 'starttls' }) }));
      },
      async runBlocklist() {
        this.blResult = await this.guarded('bl', () => api('mail/blocklist?' + qs({ ip: this.blIp })));
      },
      /**
       * What to test against: one account, whichever way it was named.
       *
       * The id comes from the toggle rather than from whatever was chosen
       * before it, so an account picked earlier cannot quietly take over a
       * test whose details are plainly being typed.
       */
      mailHere() {
        const id = this.acctMode === 'saved' ? this.mailAccountId : 0;
        return { id, connection: id ? {} : { ...this.mailAdhoc } };
      },
      /**
       * The body of a request about mail.
       *
       * What is done to a message goes to the account and the folder its list
       * was read from (mailList.at, mailList.folder), never to what is chosen at
       * the moment: message numbers mean something else in every mailbox.
       */
      mailTarget(extra, at = this.mailHere()) {
        return { id: at.id, connection: { ...at.connection }, ...extra };
      },
      /** Close the open mailbox; an answer still on its way is not shown any more. */
      leaveMailbox() {
        this._mailTurn = (this._mailTurn || 0) + 1;
        this.mailList = null;
        this.mailOpen = null;
        this.mailFolder = '';
        this.mailSearch = '';
      },
      /** Open the mailbox of the account chosen above. */
      enterMailbox() {
        const at = this.mailHere();
        if (this.mailList && JSON.stringify(this.mailList.at) !== JSON.stringify(at)) this.leaveMailbox();
        return this.loadMail(0, false, at);
      },
      async runSend() {
        const body = this.mailTarget({ to: this.sendTo, subject: this.sendSubject, body: this.sendBody });
        this.sendResult = await this.guarded('send', () => api('mail/send', { method: 'POST', body: JSON.stringify(body) }));
        if (this.sendResult) this.note(this.sendResult.ok ? T('The server accepted the message') : T('Sending failed: {error}', { error: this.sendResult.error }));
      },
      /** The newest messages, or older ones added under them. */
      async loadMail(offset, more = false, at = (this.mailList && this.mailList.at) || this.mailHere()) {
        const turn = this._mailTurn = (this._mailTurn || 0) + 1;
        const folder = more && this.mailList ? this.mailList.folder : this.mailFolder;
        const body = this.mailTarget({ folder, offset, limit: 50, search: this.mailSearch.trim() }, at);
        const r = await this.guarded('mailread', () => api('mail/messages', { method: 'POST', body: JSON.stringify(body) }));
        if (turn !== this._mailTurn) return;
        if (!r) {
          // The list on screen is still the one of the folder before.
          if (this.mailList) this.mailFolder = this.mailList.folder;
          return;
        }
        if (more && this.mailList) {
          this.mailList = { ...r, at, offset: this.mailList.offset, messages: this.mailList.messages.concat(r.messages) };
        } else {
          this.mailList = { ...r, at };
          this.mailOpen = null;
        }
        this.mailFolder = r.folder;
      },
      async openMail(m) {
        const list = this.mailList;
        if (!list) return;
        this.mailOpen = null;
        const turn = this._mailRead = (this._mailRead || 0) + 1;
        const mark = this.mailMarkSeen && list.kind === 'imap' && m.seen === false;
        const body = this.mailTarget({ folder: list.folder, ref: m.ref, markSeen: mark }, list.at);
        const r = await this.guarded('mailopen', () => api('mail/message', { method: 'POST', body: JSON.stringify(body) }));
        // Another message, or another mailbox, is on screen by now.
        if (!r || turn !== this._mailRead || !this.mailList || this.mailList.folder !== list.folder || this.mailList.at !== list.at) return;
        this.mailOpen = r;
        this.mailShow = r.html ? 'html' : 'text';
        this.mailMoveTo = '';
        if (mark) m.seen = true;
        // On a phone the message is under the list, out of sight.
        if (TOUCH.matches) this.$nextTick(() => {
          const v = this.$el && this.$el.querySelector ? this.$el.querySelector('.mail-view') : null;
          const above = v && v.previousElementSibling;
          if (above && v.offsetTop >= above.offsetTop + above.offsetHeight) v.scrollIntoView({ block: 'start' });
        });
      },
      saveMailMarkSeen() { try { localStorage.setItem('netbase.mailMarkSeen', this.mailMarkSeen ? '1' : '0'); } catch (e) { /* private window */ } },
      /** "Name <a@b>", quoted when the name holds a comma or the like. */
      mailAddr(a) {
        if (!a || !a.address) return '';
        if (!a.name) return a.address;
        return (/[,;<>@"]/.test(a.name) ? '"' + a.name.replace(/"/g, '') + '"' : a.name) + ' <' + a.address + '>';
      },
      /** Where a deleted message goes: the Trash folder, or null when it is removed for good. */
      mailTrash() {
        const fs = (this.mailList && this.mailList.folders) || [];
        const t = fs.find((f) => f.use === 'trash') || fs.find((f) => /^(?:inbox[./])?(?:trash|deleted|deleted items|deleted messages|bin|ゴミ箱|ごみ箱|削除済み|削除済みアイテム)$/i.test(f.label));
        return t ? t.name : null;
      },
      openCompose(mode) {
        const o = this.mailOpen;
        const list = this.mailList;
        const from = String(this.composeFrom || '');
        const me = from.toLowerCase();
        const c = { open: true, mode, to: '', cc: '', bcc: '', showCc: false, subject: '', body: '', attach: [], saveSent: !/gmail|googlemail/i.test(String(this.mailAdhoc.sendHost || this.mailAdhoc.host || '')),
          inReplyTo: '', references: '', answered: null, forwarded: null, busy: false,
          // Sent from the account whose mailbox it was started in, whatever is chosen by the time it goes.
          at: (list && list.at) || this.mailHere(), from, imap: !!list && list.kind === 'imap', row: this.mailRow };
        if (o && mode !== 'new') {
          const when = o.date ? new Date(o.date * 1000).toLocaleString() : (o.dateText || '');
          const quote = String(o.quote || o.text || '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
          if (mode === 'forward') {
            c.subject = /^\s*(fwd?|fw|wg|tr|rv)\s*:/i.test(o.subject || '') ? o.subject : 'Fwd: ' + (o.subject || '');
            c.body = '\n\n---------- ' + T('Forwarded message') + ' ----------\n' + T('From') + ': ' + (o.from || '') + '\n' + T('Date') + ': ' + when + '\n'
              + T('Mail subject') + ': ' + (o.subject || '') + '\n' + T('To') + ': ' + (o.to || '') + '\n\n' + quote + '\n';
            c.attach = (o.attachments || []).map((a) => ({ kind: 'original', folder: list.folder, ref: o.ref, index: a.index, name: a.name, size: a.size }));
            if (list.kind === 'imap') c.forwarded = { folder: list.folder, ref: o.ref };
          } else {
            const target = (o.replyToList && o.replyToList.length ? o.replyToList : o.fromList) || [];
            c.to = target.map((a) => this.mailAddr(a)).join(', ');
            if (mode === 'all') {
              const seen = new Set(target.map((a) => a.address.toLowerCase()).concat(me ? [me] : []));
              const rest = [...(o.toList || []), ...(o.ccList || [])].filter((a) => { const k = a.address.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
              c.cc = rest.map((a) => this.mailAddr(a)).join(', ');
              c.showCc = !!c.cc;
            }
            c.subject = /^\s*(re|aw|sv|antw)\s*:/i.test(o.subject || '') ? o.subject : 'Re: ' + (o.subject || '');
            c.body = '\n\n' + T('On {date}, {from} wrote:', { date: when, from: this.mailName(o.from) }) + '\n' + quote.split('\n').map((l) => '> ' + l).join('\n') + '\n';
            c.inReplyTo = o.messageId || '';
            c.references = o.references || '';
            if (list.kind === 'imap') c.answered = { folder: list.folder, ref: o.ref };
          }
        }
        this.compose = c;
        this.$nextTick(() => { const el = document.getElementById(mode === 'new' || mode === 'forward' ? 'nb-compose-to' : 'nb-compose-subject'); if (el) el.focus(); });
      },
      attachFromNextcloud() {
        this.pickFile('Choose a file to attach', (p, entry) => {
          if (!p) return;
          this.compose.attach.push({ kind: 'nextcloud', path: p, name: String(p).split('/').pop(), size: entry && entry.size });
        });
      },
      async sendCompose() {
        const c = this.compose;
        if (c.busy) return;
        c.busy = true;
        try {
          const body = this.mailTarget({
            to: c.to, cc: c.cc, bcc: c.bcc, subject: c.subject, body: c.body, inReplyTo: c.inReplyTo, references: c.references,
            attach: c.attach.map((a) => (a.kind === 'original' ? { kind: 'original', folder: a.folder, ref: a.ref, index: a.index } : { kind: 'nextcloud', path: a.path })),
            saveSent: !!(c.imap && c.saveSent), answered: c.answered, forwarded: c.forwarded,
          }, c.at);
          const r = await api('mail/compose', { method: 'POST', body: JSON.stringify(body) });
          c.open = false;
          this.note([T('The message was sent.'), r.savedTo ? T('A copy is in {folder}.', { folder: this.mailFolderLabel(r.savedTo) }) : '', r.note || ''].filter(Boolean).join(' '));
          if (c.row && c.answered) c.row.answered = true;
          if (c.row && c.forwarded) c.row.forwarded = true;
        } catch (e) {
          this.fail(e);
        } finally {
          c.busy = false;
        }
      },
      mailFolderLabel(name) { const f = ((this.mailList && this.mailList.folders) || []).find((x) => x.name === name); return f ? f.label : name; },
      async mailAct(action, target = '') {
        const o = this.mailOpen;
        const list = this.mailList;
        const row = this.mailRow;
        if (!o || !list) return;
        const pop = list.kind !== 'imap';
        const trash = this.mailTrash();
        if (action === 'delete' && (pop || !trash || trash === list.folder)) {
          if (!await this.askFor({ icon: '🗑️', title: T('Delete'), subject: o.subject || T('(no subject)'), input: false, danger: true,
            body: T('This message is removed from the server for good. It cannot be undone.'), confirm: T('Delete') })) return;
        }
        const r = await this.guarded('mailact', () => api('mail/action', { method: 'POST', body: JSON.stringify(this.mailTarget({ action, folder: list.folder, refs: [o.ref], target }, list.at)) }));
        if (!r) return;
        if (action === 'seen' || action === 'unseen') { if (row) row.seen = action === 'seen'; return; }
        if (action === 'flag' || action === 'unflag') { if (row) row.flagged = action === 'flag'; return; }
        // moved or deleted: it leaves this folder's list
        const same = !!this.mailList && this.mailList.at === list.at && this.mailList.folder === list.folder;
        if (same) {
          this.mailList.messages = this.mailList.messages.filter((m) => m.ref !== o.ref);
          this.mailList.total = Math.max(0, this.mailList.total - 1);
          if (this.mailOpen && this.mailOpen.ref === o.ref) this.mailOpen = null;
        }
        this.note(r.movedTo ? T('Moved to {folder}.', { folder: this.mailFolderLabel(r.movedTo) }) : T('Deleted.'));
        if (pop && same) this.loadMail(0);
      },
      async saveMailAttachment(a) {
        const list = this.mailList;
        const body = this.mailTarget({ folder: list.folder, ref: this.mailOpen.ref, part: a.index, target: this.filesTarget || 'NetBase' }, list.at);
        const r = await this.guarded('mailatt', () => api('mail/attachment', { method: 'POST', body: JSON.stringify(body) }));
        if (r) this.note(T('{name} saved to {folder}', { name: r.name || a.name, folder: r.path || (this.filesTarget || 'NetBase') }));
      },
      /**
       * An HTML message, for a frame that runs no scripts and fetches nothing:
       * only pictures carried in the message itself (data:) are shown. Links
       * open in a new tab, outside the frame.
       */
      mailFrame(html) {
        const csp = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:";
        return '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + csp + '">'
          + '<base target="_blank"><style>html{background:#fff;color:#111}body{font-family:system-ui,sans-serif;font-size:14px;margin:12px;overflow-wrap:anywhere}img{max-width:100%;height:auto}</style></head><body>'
          + String(html).replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<meta[^>]+http-equiv[^>]*>/gi, '')
          + '</body></html>';
      },
      /** "Sato Taro <taro@example.jp>" → "Sato Taro"; an address alone stays as it is. */
      mailName(from) {
        const m = String(from || '').match(/^\s*"?([^"<]+?)"?\s*<[^>]+>\s*$/);
        return m ? m[1] : String(from || '');
      },
      mailWhen(ts) {
        if (!ts) return '';
        const d = new Date(ts * 1000);
        const now = new Date();
        return d.toDateString() === now.toDateString()
          ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : d.toLocaleDateString();
      },
      async runMailbox() {
        const body = this.mailTarget({});
        this.mailboxResult = await this.guarded('mailbox', () => api('mail/login', { method: 'POST', body: JSON.stringify(body) }));
      },
      /**
       * Typing or the list — the same rule the SSH and file transfer screens
       * follow. Leaving the list also drops what was chosen there, so nothing
       * is tested against a server the screen is no longer showing.
       */
      setAcctMode(mode) {
        if (this.acctMode === mode) return;
        this.acctMode = mode;
        this.mailAccountId = 0;
        this.leaveMailbox();
        this.sendResult = null;
        this.mailboxResult = null;
      },
      /** The default ports follow the protocol, both halves at once. */
      mailKindChanged() {
        this.mailAdhoc.port = this.mailAdhoc.kind === 'pop3' ? 995 : 993;
        if (this.mailAdhoc.kind === 'smtp') {
          this.mailAdhoc.port = 587;
        }
      },
      /** Hand the typed account to the editor so it can be kept as one record. */
      saveMailAdhoc() {
        this.openConn(null, this.mailAdhoc.kind);
        this.connForm = { ...this.connForm, ...this.mailAdhoc, id: 0, name: this.mailAdhoc.host };
      },

      // ---- FTP / SFTP ----
      // Every call carries either the id of a saved connection or the details
      // of the one-off one, so both work through the same endpoints.
      /**
       * Hand the far end what it needs for one file action.
       *
       * The sudo password rides along only when the reader asked to act as
       * root, and only on this request; nothing here keeps a copy.
       */
      fileTarget(extra, at = this.filesAt()) {
        this.touchRoot();
        const out = { id: at.id, connection: { ...at.connection }, ...extra };
        // Only to the server it was typed for.
        if (this.asRoot && this.sudoOn && this.sudoAt && this.sameServer(this.sudoAt, at)) {
          out.sudoPassword = this.sudoPassword;
          out.sudoUser = String(this.sudoUser || 'root').trim();
        }
        // Which protocol the screen is set to. A connection saved as SSH can be
        // opened over SFTP or over SCP, and only SCP can act as root — without
        // this the server chose SFTP and "act as root" did nothing at all.
        out.prefer = at.prefer;
        return out;
      },
      /** The server chosen in the form above: what Connect opens. */
      filesHere() {
        return { id: this.filesConn, connection: this.filesConn ? {} : { ...this.adhoc }, prefer: this.filesKind };
      },
      /**
       * The server the folder on screen was read from.
       *
       * Everything done to what is listed goes there. The form can say something
       * else by then, and a window or a job that was started here keeps the
       * answer, so that connecting to another server does not redirect it.
       */
      filesAt() { return (this.filesData && this.filesData.at) || this.filesHere(); },
      sameServer(a, b) { return JSON.stringify([a.id, a.connection, a.prefer]) === JSON.stringify([b.id, b.connection, b.prefer]); },
      /** Close the folder on screen. An answer still on its way is not shown, and root on that server ends. */
      leaveServer() {
        this._browseTurn = (this._browseTurn || 0) + 1;
        this.filesData = null;
        this.remotePicked = {};
        if (this.searchBox.open) this.closeSearch();
        if (this.sudoOn) {
          this.stopRootWatch();
          this.sudoOn = false;
          this.sudoPassword = '';
          this.sudoFrom = '';
          this.asRoot = false;
        }
      },
      /** Open what was double-clicked: a folder walks into it. */
      openEntry(entry) {
        if (entry && entry.directory) this.browse(this.joinPath(this.filesData.path, entry.name));
      },
      sortFiles(by) {
        if (this.fileSort.by === by) { this.fileSort = { by, desc: !this.fileSort.desc }; return; }
        this.fileSort = { by, desc: false };
      },
      fileSortClass(by) {
        return this.fileSort.by === by ? (this.fileSort.desc ? 'sorted desc' : 'sorted asc') : '';
      },
      /** The menu for one row, placed where the pointer is. */
      openFileMenu(entry, event) {
        this.filePicked = entry.name;
        // Right-clicking one of several chosen rows acts on all of them; any
        // other row becomes the only one chosen, as in every file manager.
        if (!this.remotePicked[entry.name]) this.remotePicked = { [entry.name]: true };
        const rows = this.pickedRows('remote');
        this.fileMenu = { open: true, entry, rows: rows.length ? rows : [entry], x: Math.max(8, event.clientX), y: Math.max(8, event.clientY) };
        this.fitRowMenu(this.fileMenu);
      },
      /**
       * Move an open row menu to where all of it can be seen. It opens where
       * the pointer was; how tall it is depends on what the row offers, so it
       * is measured once drawn instead of guessed. The guess (430px) cut the
       * end of the file menu off below the window once the menu had grown past
       * it. A menu taller than the window scrolls inside itself (see the CSS).
       */
      fitRowMenu(state) {
        this.$nextTick(() => {
          const el = this.$el && this.$el.querySelector ? this.$el.querySelector('.row-menu') : null;
          if (!el || !state.open) return;
          const r = el.getBoundingClientRect();
          if (r.right > window.innerWidth - 8) state.x = Math.max(8, window.innerWidth - r.width - 8);
          if (r.bottom > window.innerHeight - 8) state.y = Math.max(8, window.innerHeight - r.height - 8);
        });
      },
      async runFileMenu(what) {
        const e = this.fileMenu.entry;
        const rows = (this.fileMenu.rows || []).length ? this.fileMenu.rows : [e];
        this.fileMenu = { open: false, x: 0, y: 0, entry: {}, rows: [] };
        if (!e || !e.name) return;
        const full = this.joinPath(this.filesData.path, e.name);
        if (what === 'copyTo') return this.openFileOp('copy', rows);
        if (what === 'moveTo') return this.openFileOp('move', rows);
        if (what === 'compress') return this.openFileOp('compress', rows);
        if (what === 'extract') return this.openFileOp('extract', rows);
        if (what === 'textconv') return this.openTextConv('remote', rows);
        if (what === 'chmod') return this.openFileOp('chmod', rows);
        if (rows.length > 1) {
          if (what === 'download') { this.remotePicked = Object.fromEntries(rows.map((r) => [r.name, true])); return this.enqueue('remote'); }
          if (what === 'delete') return this.deleteMany(rows);
          if (what === 'chown' || what === 'chgrp') return this.chownMany(what, rows);
          return;
        }
        if (what === 'copyUrl') {
          const url = this.fileUrl(full);
          try { await navigator.clipboard.writeText(url); this.note(T('Copied')); }
          catch (err) { this.note(url); }
          return;
        }
        if (what === 'open') return this.browse(full);
        if (what === 'view') return this.openText(e);
        if (what === 'download') return this.downloadFile(e);
        if (what === 'rename') return this.fileAction('rename', e);
        if (what === 'delete') return this.fileAction(e.directory ? 'rmdir' : 'delete', e);
        if (what === 'chown' || what === 'chgrp' || what === 'touch') return this.fileAction(what, e);
        if (what === 'copyPath') {
          try { await navigator.clipboard.writeText(full); this.note(T('Copied')); }
          catch (err) { this.note(full); }
        }
      },
      /** A test for names: plain text matches anywhere; * and ? are wildcards. Case is ignored. */
      nameMatcher(filter) {
        const f = String(filter || '').trim().toLowerCase();
        if (!f) return () => true;
        if (!/[*?]/.test(f)) return (name) => String(name).toLowerCase().includes(f);
        const re = new RegExp('^' + f.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
        return (name) => re.test(String(name).toLowerCase());
      },
      /**
       * What comparing the two sides says about one row: there only on this
       * side, newer than the other side's, or a different size. Facts, in
       * words — not a colour that says which side is right.
       */
      compareTag(side, e) {
        if (!this.compare || !this.localData || !this.filesData) return '';
        const other = (side === 'local' ? this.remoteByName : this.localByName)[e.name];
        if (!other) return T('Only here');
        if (e.directory || other.directory) return '';
        if (e.size !== null && other.size !== null && e.size !== other.size) return T('Size differs');
        if (e.modified && other.modified && e.modified > other.modified + 1) return T('Newer');
        return '';
      },
      /** The keys a file manager answers to, in whichever pane has the focus. */
      paneKey(side, e) {
        if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
        const remote = side === 'remote';
        const rows = this.pickedRows(side);
        const one = rows.length === 1 ? rows[0] : null;
        const key = e.key;
        let done = true;
        if (key === 'F5') {
          if (remote) this.browse(this.filesData ? this.filesData.path : this.filesPath); else this.browseLocal(this.localPath);
        } else if (key === 'Backspace') {
          if (remote && this.filesData && this.filesData.parent) this.browse(this.filesData.parent);
          else if (!remote && this.localData && this.localData.parent !== null) this.browseLocal(this.localData.parent);
        } else if (key === 'Enter' && one) {
          if (remote) { if (one.directory) this.openEntry(one); else this.openText(one); } else if (one.directory) this.browseLocal(one.path);
        } else if (key === 'Delete' && rows.length) {
          if (!remote) this.localDelete(rows);
          else if (rows.length > 1) this.deleteMany(rows);
          else this.fileAction(one.directory ? 'rmdir' : 'delete', one);
        } else if (key === 'F2' && one) {
          if (remote) this.fileAction('rename', one); else this.localRename(one);
        } else if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === 'a') {
          this.pickAll(side);
        } else if (key === 'ArrowDown' || key === 'ArrowUp') {
          const list = remote ? this.sortedFiles : this.sortedLocal;
          if (!list.length) return;
          const at = one ? list.findIndex((r) => r.name === one.name) : -1;
          const next = list[Math.max(0, Math.min(list.length - 1, at + (key === 'ArrowDown' ? 1 : -1)))];
          if (remote) this.remotePicked = { [next.name]: true }; else this.localPicked = { [next.name]: true };
        } else {
          done = false;
        }
        if (done) e.preventDefault();
      },
      openLocalMenu(entry, event) {
        if (!this.localPicked[entry.name]) this.localPicked = { [entry.name]: true };
        const rows = this.pickedRows('local');
        this.localMenu = { open: true, entry, rows: rows.length ? rows : [entry], x: Math.max(8, event.clientX), y: Math.max(8, event.clientY) };
        this.fitRowMenu(this.localMenu);
      },
      runLocalMenu(what) {
        const { entry, rows } = this.localMenu;
        this.localMenu = { open: false, x: 0, y: 0, entry: {}, rows: [] };
        if (what === 'open') return this.browseLocal(entry.path);
        if (what === 'send') { this.localPicked = Object.fromEntries(rows.map((r) => [r.name, true])); return this.enqueue('local'); }
        if (what === 'rename') return this.localRename(entry);
        if (what === 'textconv') return this.openTextConv('local', rows);
        if (what === 'delete') return this.localDelete(rows);
      },
      async localNewFolder() {
        const name = await this.askFor({ icon: '📁', title: T('New folder'), label: T('Name for the new folder'), confirm: T('Create') });
        if (!name) return;
        const r = await this.guarded('localop', () => api('nc-files/op', { method: 'POST', body: JSON.stringify({ action: 'mkdir', path: this.localPath || '', name }) }));
        if (r) this.browseLocal(this.localPath);
      },
      async localRename(entry) {
        const name = await this.askFor({ icon: entry.directory ? '📁' : '📄', title: T('Rename'), subject: entry.name, label: T('New name'), value: entry.name });
        if (!name || name === entry.name) return;
        const r = await this.guarded('localop', () => api('nc-files/op', { method: 'POST', body: JSON.stringify({ action: 'rename', path: entry.path, name }) }));
        if (r) this.browseLocal(this.localPath);
      },
      /** Into the Nextcloud trash, as from Files — said so, since it can be brought back from there. */
      async localDelete(rows) {
        const says = rows.length > 1 ? T('Move {n} items to the Nextcloud trash?', { n: rows.length }) : T('Move {name} to the Nextcloud trash?', { name: rows[0].name });
        if (!await this.askFor({ icon: '🗑️', title: T('Delete'), subject: rows.map((r) => r.name).slice(0, 5).join(', '), input: false, danger: true, body: says + ' ' + T('It can be restored from the trash in Files.'), confirm: T('Delete') })) return;
        const failed = [];
        for (const row of rows) {
          try { await api('nc-files/op', { method: 'POST', body: JSON.stringify({ action: 'delete', path: row.path }) }); }
          catch (e) { failed.push(row.name + ': ' + String((e && e.message) || e)); }
        }
        if (failed.length) this.note(failed.join(' / '));
        this.browseLocal(this.localPath);
      },
      openSearch() {
        if (!this.filesData) return;
        this.searchBox = { open: true, at: this.filesAt(), path: this.filesData.path, pattern: this.searchBox.pattern || '', busy: false, done: false, results: [], more: false, stop: null };
        this.$nextTick(() => { if (this.$refs.searchInput) this.$refs.searchInput.focus(); });
      },
      async runSearch() {
        const box = this.searchBox;
        if (box.busy || !box.pattern.trim()) return;
        const controller = new AbortController();
        box.busy = true; box.done = false; box.results = []; box.more = false; box.stop = () => controller.abort();
        try {
          const r = await this.runFileOp({ action: 'search', path: box.path, pattern: box.pattern.trim() }, controller.signal, box.at);
          box.results = r.results || [];
          box.more = !!r.more;
          box.done = true;
        } catch (e) {
          if (!(e && (e.name === 'AbortError' || /abort/i.test(String(e.message || ''))))) this.note(String((e && e.message) || e));
        } finally {
          box.busy = false;
          box.stop = null;
        }
      },
      stopSearch() { if (this.searchBox.stop) this.searchBox.stop(); },
      closeSearch() { this.stopSearch(); this.searchBox.open = false; },
      async goSearchHit(hit) {
        const parent = hit.path.replace(/\/[^/]*$/, '') || '/';
        this.searchBox.open = false;
        if (hit.directory) { await this.browse(hit.path); return; }
        await this.browse(parent);
        const name = hit.path.split('/').pop();
        this.remotePicked = { [name]: true };
      },
      openBookmarks(event) {
        this.bookmarkMenu = { open: true, x: Math.max(8, event.clientX - 120), y: Math.max(8, event.clientY + 12) };
        this.fitRowMenu(this.bookmarkMenu);
      },
      async addBookmark() {
        if (!this.filesData) return;
        const name = await this.askFor({ icon: '★', title: T('Add this folder'), subject: this.filesData.path, label: T('Name for the bookmark'), value: this.filesData.path.split('/').filter(Boolean).pop() || '/' });
        if (!name) return;
        const list = this.currentBookmarks.concat([{ name, remote: this.filesData.path, local: this.localPath || '' }]);
        await this.saveBookmarks(list);
        this.bookmarkMenu.open = false;
      },
      async removeBookmark(i) {
        const list = this.currentBookmarks.slice();
        list.splice(i, 1);
        await this.saveBookmarks(list);
      },
      async goBookmark(b) {
        this.bookmarkMenu.open = false;
        const sync = this.syncBrowse;
        this.syncBrowse = false;
        await this.browse(b.remote);
        if (b.local) await this.browseLocal(b.local);
        this.syncBrowse = sync;
        if (sync) this.syncBase = { local: this.localPath || '', remote: this.filesData ? this.filesData.path : '' };
      },
      async saveBookmarks(list) {
        const all = { ...(this.settings.fileBookmarks || {}) };
        if (list.length) all[this.bookmarkKey] = list; else delete all[this.bookmarkKey];
        this.settings = { ...this.settings, fileBookmarks: all };
        try { await api('settings', { method: 'POST', body: JSON.stringify({ settings: { fileBookmarks: all } }) }); } catch (e) { this.fail(e); }
      },
      /** Synchronized browsing starts from the two folders open now, as the pair to keep in step. */
      syncToggled() {
        this.syncBase = this.syncBrowse && this.filesData ? { local: this.localPath || '', remote: this.filesData.path } : null;
        if (this.syncBrowse && !this.filesData) this.syncBrowse = false;
      },
      /**
       * Open on the other side the folder that matches where this side went.
       * Leaving the pair of starting folders, or reaching a folder the other
       * side does not have, ends it — and says so — rather than leaving one
       * side behind without a word.
       */
      async mirror(from, path) {
        const base = this.syncBase;
        if (!base) return;
        const here = String(from === 'remote' ? base.remote : base.local).replace(/\/+$/, '');
        const p = String(path || '').replace(/\/+$/, '');
        if (p !== here && !p.startsWith(here + '/') && !(here === '' && from === 'local')) {
          this.syncBrowse = false;
          this.note(T('Synchronized browsing is off: this folder is outside the pair it started from.'));
          return;
        }
        const rel = p.slice(here.length).replace(/^\/+/, '');
        const there = String(from === 'remote' ? base.local : base.remote).replace(/\/+$/, '');
        const target = rel ? (there === '' ? rel : there + '/' + rel) : (there || (from === 'remote' ? '' : '/'));
        this.syncing = true;
        try {
          const ok = from === 'remote' ? await this.browseLocal(target) : await this.browse(target);
          if (!ok) {
            this.syncBrowse = false;
            this.note(T('Synchronized browsing is off: the other side has no folder {name}.', { name: rel || '/' }));
          }
        } finally {
          this.syncing = false;
        }
      },
      /** sftp://user@host:port/path, for pasting into another client. */
      fileUrl(path) {
        const c = this.filesSaved || this.adhoc;
        const kind = (this.filesKind || c.kind || 'sftp') === 'ftp' ? (c.mode === 'tls' ? 'ftps' : 'ftp') : (this.filesKind === 'scp' ? 'scp' : 'sftp');
        const fallback = kind.startsWith('ftp') ? 21 : 22;
        const port = Number(c.port) && Number(c.port) !== fallback ? ':' + c.port : '';
        const user = c.username ? encodeURIComponent(c.username) + '@' : '';
        const host = String(c.host || '').includes(':') ? '[' + c.host + ']' : c.host;
        return kind + '://' + user + host + port + encodeURI(path.startsWith('/') ? path : '/' + path);
      },
      openFileOp(kind, rows) {
        const here = (this.filesData && this.filesData.path) || '/';
        const one = rows.length === 1 ? rows[0] : null;
        const perms = one ? String(one.permissions || '') : '';
        this.fileOp = {
          open: true, kind, rows, at: this.filesAt(), paths: rows.map((r) => this.joinPath(here, r.name)),
          dest: here, ncDest: this.filesTarget || 'NetBase', where: 'server', format: 'zip',
          name: one ? one.name : 'archive',
          mode: /^[0-7]{3,4}$/.test(perms) ? perms.replace(/^0(?=[0-7]{3}$)/, '') : (one && one.directory ? '755' : '644'),
          recurse: false, applyTo: 'all', busy: false, progress: '',
          into: 'folder', onExists: 'skip', archLoading: false,
        };
        if (kind === 'compress' || kind === 'extract') this.loadArchivers();
      },
      /**
       * What the connected server can make and open, asked once per connection
       * (and again after acting as another user, who may see other tools).
       */
      async loadArchivers() {
        const key = this.bookmarkKey + '|' + (this.sudoOn ? this.sudoUser : '');
        if (this.archInfo && this.archInfo.key === key) { this.pickArchiveFormat(); return; }
        this.archInfo = null;
        this.fileOp.archLoading = true;
        try {
          const r = await this.runFileOp({ action: 'archivers', paths: [] }, undefined, this.fileOp.at);
          this.archInfo = { key, formats: r.formats || null, shell: !!r.shell };
        } catch (e) {
          this.archInfo = { key, formats: null, shell: false };
        } finally {
          this.fileOp.archLoading = false;
        }
        this.pickArchiveFormat();
      },
      /** Keep the chosen format if it can be made here, otherwise the first that can. */
      pickArchiveFormat() {
        if (this.fileOp.kind !== 'compress') return;
        const ok = this.archiveChoices.filter((f) => !f.why);
        if (ok.length && !ok.some((f) => f.id === this.fileOp.format)) this.fileOp.format = ok[0].id;
      },
      archiveOf(name) {
        const lower = String(name || '').toLowerCase();
        const hit = ARCHIVE_ENDINGS.find(([ext]) => lower.endsWith(ext) && lower.length > ext.length);
        return hit ? hit[1] : null;
      },
      archiveStem(name) {
        const lower = String(name || '').toLowerCase();
        const hit = ARCHIVE_ENDINGS.find(([ext]) => lower.endsWith(ext) && lower.length > ext.length);
        return hit ? String(name).slice(0, -hit[0].length) : String(name || '');
      },
      archiveSingle(name) { return ARCHIVE_SINGLE.includes(this.archiveOf(name)); },
      archiveExt(id) { const f = ARCHIVE_FORMATS.find((x) => x[0] === id); return f ? f[2] : ''; },
      /** The encoding conversion, for files on the server or in Nextcloud. */
      openTextConv(side, rows) {
        const here = (this.filesData && this.filesData.path) || '/';
        this.textConv = {
          open: true, side, rows, at: this.filesAt(), files: [], loading: true, from: 'auto', to: 'UTF-8', newline: 'keep', bom: 'keep', output: 'copy',
          busy: false, progress: '', lost: [],
          paths: rows.map((r) => (side === 'remote' ? this.joinPath(here, r.name) : r.path)),
        };
        this.inspectTextConv();
      },
      /** One request for either side; the server side streams, Nextcloud's answers at once. */
      async textConvCall(body) {
        if (this.textConv.side === 'local') return api('nc-files/op', { method: 'POST', body: JSON.stringify(body) });
        const progress = this.fileOp.progress;
        try { return await this.runFileOp(body, undefined, this.textConv.at); } finally { this.textConv.progress = this.fileOp.progress; this.fileOp.progress = progress; }
      },
      async inspectTextConv() {
        const c = this.textConv;
        c.loading = true;
        try {
          const r = await this.textConvCall({ action: 'inspect', paths: c.paths, encFrom: c.from });
          c.files = r.files || [];
        } catch (e) {
          this.fail(e);
          c.open = false;
        } finally {
          c.loading = false;
        }
      },
      async runTextConv(allowLoss) {
        const c = this.textConv;
        if (c.busy) return;
        const paths = allowLoss ? c.lost.map((x) => x.path) : c.paths;
        if (c.output === 'overwrite' && !await this.askFor({
          icon: '🔤', title: T('Overwrite the file'), subject: c.rows.map((r) => r.name).slice(0, 5).join(', ') + (c.rows.length > 5 ? ' …' : ''),
          input: false, danger: true, body: T('The files are written again in the new form, in place. The old form is not kept.'), confirm: T('Overwrite'),
        })) return;
        c.busy = true;
        c.progress = '';
        try {
          const r = await this.textConvCall({ action: 'convert', paths, encFrom: c.from, encTo: c.to, newline: c.newline, bom: c.bom, output: c.output, allowLoss });
          const said = [];
          if (r.done) said.push(T('Converted: {n}', { n: r.done }));
          if (r.skipped) said.push(T('Already in that form: {n}', { n: r.skipped }));
          const replaced = (r.results || []).filter((x) => x.replaced && x.replaced.length);
          if (replaced.length) said.push(T('Written as "?": {chars}', { chars: [...new Set(replaced.flatMap((x) => x.replaced))].join(' ') }));
          c.lost = allowLoss ? [] : (r.lost || []);
          const otherErrors = (r.errors || []).filter((m) => !c.lost.some((x) => m.startsWith(x.name + ':')));
          if (otherErrors.length) this.fail(otherErrors.join(' / '));
          else if (said.length) this.note(said.join(' '));
          if (c.side === 'remote' && this.filesData) this.browse(this.filesData.path);
          if (c.side === 'local' && this.localData) this.browseLocal(this.localData.path);
          if (!c.lost.length) c.open = false;
        } catch (e) {
          this.fail(e);
        } finally {
          c.busy = false;
        }
      },
      encodingLabel(e) {
        const lang = {
          'Shift_JIS': T('Japanese'), 'EUC-JP': T('Japanese'), 'ISO-2022-JP': T('Japanese'), GB18030: T('Simplified Chinese'), Big5: T('Traditional Chinese'),
          'EUC-KR': T('Korean'), 'Windows-1252': T('Western European'), 'ISO-8859-1': T('Western European'), 'Windows-1251': T('Cyrillic'), 'KOI8-R': T('Russian'),
        }[e];
        if (e === 'ASCII') return 'ASCII (' + T('letters and digits only') + ')';
        return lang ? e + ' (' + lang + ')' : (e || '');
      },
      newlineLabel(n) {
        return { lf: 'LF', crlf: 'CRLF', cr: 'CR', mixed: T('Mixed'), none: T('None') }[n] || n || '';
      },
      opBit(who, bit) {
        const m = String(this.fileOp.mode || '').padStart(4, '0');
        return /^[0-7]{4}$/.test(m) && (Number(m[who + 1]) & bit) !== 0;
      },
      setOpBit(who, bit, on) {
        if (!/^[0-7]{3,4}$/.test(this.fileOp.mode)) this.fileOp.mode = '000';
        const m = this.fileOp.mode.padStart(4, '0').split('');
        const d = on ? (Number(m[who + 1]) | bit) : (Number(m[who + 1]) & ~bit);
        m[who + 1] = String(d);
        const out = m.join('');
        this.fileOp.mode = out[0] === '0' ? out.slice(1) : out;
      },
      async confirmFileOp() {
        const f = this.fileOp;
        if (f.busy) return;
        let body = null;
        if (f.kind === 'copy' || f.kind === 'move') {
          if (!String(f.dest).trim()) return;
          body = { action: f.kind, paths: f.paths, dest: String(f.dest).trim() };
        } else if (f.kind === 'compress') {
          body = { action: 'compress', paths: f.paths, format: f.format, name: String(f.name).trim(), where: f.where, dest: String(f.where === 'server' ? f.dest : f.ncDest).trim() };
        } else if (f.kind === 'extract') {
          if (this.extractBlocked) return;
          const single = this.archiveSingle(f.rows[0].name);
          body = { action: 'extract', paths: f.paths, dest: String(f.dest).trim(), into: f.into, onExists: single ? 'ask' : f.onExists };
        } else if (f.kind === 'chmod') {
          if (!/^[0-7]{3,4}$/.test(String(f.mode).trim())) { this.note(T('That is not a permission number.')); return; }
          body = { action: 'chmod', paths: f.paths, mode: String(f.mode).trim(), recurse: f.recurse ? f.applyTo : '' };
        }
        if (!body) return;
        f.busy = true;
        f.progress = '';
        try {
          const r = await this.doFileOp(body, f.at);
          if (r) f.open = false;
        } finally {
          f.busy = false;
        }
      },
      /**
       * Send one piece of work, and settle a clash of names if there is one.
       *
       * The server does nothing while a name is taken and lists the clashes;
       * the reader chooses once, and the same work is sent again with that
       * choice. Whatever was skipped or refused is said, not swallowed.
       */
      async doFileOp(body, at = this.filesAt()) {
        let r;
        try {
          r = await this.runFileOp(body, undefined, at);
          if (r.conflicts && r.conflicts.length) {
            const choice = await this.askClash(r.conflicts, ['overwrite', 'rename', 'skip']);
            if (!choice) return null;
            r = await this.runFileOp({ ...body, onExists: choice }, undefined, at);
          }
        } catch (e) {
          this.fail(e);
          return null;
        }
        const said = [];
        if (body.action === 'copy' && r.done) said.push(T('Copied: {n}', { n: r.done }));
        if (body.action === 'move' && r.done) said.push(T('Moved: {n}', { n: r.done }));
        if (body.action === 'compress' && r.done) said.push(T('{name} was made.', { name: r.name }) + ' ' + (r.where === 'nextcloud' ? T('In your Nextcloud files: {path}', { path: r.path }) : r.path));
        if (body.action === 'chmod' && r.done) said.push(T('Permissions changed: {n}', { n: r.done }));
        if (body.action === 'extract' && r.done) said.push(T('Extracted into {path}: {n}', { path: r.path || '~', n: r.done }));
        if (r.skipped) said.push(T('Skipped: {n}', { n: r.skipped }));
        if (r.errors && r.errors.length) said.push(r.errors.join(' / '));
        // What failed stays up like any other error; a clean result fades.
        if (said.length && r.errors && r.errors.length) this.fail(said.join(' '));
        else if (said.length) this.note(said.join(' '));
        if (this.filesData) this.browse(this.filesData.path);
        if (body.where === 'nextcloud' && this.localData) this.browseLocal(this.localData.path);
        return r;
      },
      /** The work, streamed: progress lines while it runs, then the outcome. */
      async runFileOp(body, signal = undefined, at = this.filesAt()) {
        const res = await fetch(BASE + 'api/files/op', {
          signal,
          method: 'POST',
          headers: { 'Content-Type': 'application/json', requesttoken: TOKEN },
          credentials: 'same-origin',
          body: JSON.stringify(this.fileTarget(body, at)),
        });
        if (!res.ok || !res.body) {
          let why = '';
          try { why = (await res.json()).error || ''; } catch (err) { /* not JSON */ }
          throw new Error(why || T('The server did not answer.'));
        }
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let rest = '';
        let outcome = null;
        let failure = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          rest += decoder.decode(value, { stream: true });
          const lines = rest.split('\n');
          rest = lines.pop() || '';
          for (const line of lines) {
            if (!line.trim()) continue;
            let said = null;
            try { said = JSON.parse(line); } catch (err) { continue; }
            if (said.stage === 'progress') this.fileOp.progress = said.name || '';
            else if (said.stage === 'error') failure = said.message || T('Failed');
            else if (said.stage === 'done') outcome = said;
          }
        }
        if (failure) throw new Error(failure);
        if (!outcome) throw new Error(T('The server did not answer.'));
        return outcome;
      },
      askClash(items, choices, offerAll = false) {
        this.clash = { open: true, items, choices, choice: choices[0], offerAll, all: false };
        return new Promise((settle) => { this.clashSettle = settle; });
      },
      clashClose(answer) {
        const settle = this.clashSettle;
        this.clashSettle = null;
        this.clash.open = false;
        if (settle) settle(answer);
      },
      clashLabel(choice) {
        return {
          overwrite: T('Overwrite'), newer: T('Overwrite if this one is newer'), size: T('Overwrite if the size differs'),
          resume: T('Resume (send only the rest)'), rename: T('Keep both, under a new name'), skip: T('Skip'),
        }[choice] || choice;
      },
      clashSide(size, modified) {
        const parts = [];
        if (size !== null && size !== undefined) parts.push(this.fmtBytes(size));
        if (modified) parts.push(this.ago(modified));
        return parts.join(' · ') || '—';
      },
      async newRemoteFile() {
        if (!this.filesData) return;
        const at = this.filesAt();
        const dir = this.filesData.path;
        const name = await this.askFor({ icon: '📄', title: T('New file'), label: T('Name for the new file'), confirm: T('Create') });
        if (!name) return;
        await this.doFileOp({ action: 'newfile', paths: [this.joinPath(dir, name)] }, at);
      },
      async deleteMany(rows) {
        // Settled before anything is asked or deleted: the reader may be in
        // another folder, or on another server, long before the last one is gone.
        const at = this.filesAt();
        const dir = this.filesData.path;
        const says = [T('Delete {n} items from the server?', { n: rows.length })];
        if (rows.some((r) => r.directory)) says.push(T('Folders go with everything inside them.'));
        says.push(T('This cannot be undone.'));
        if (!await this.askFor({ icon: '🗑️', title: T('Delete'), subject: rows.map((r) => r.name).slice(0, 5).join(', ') + (rows.length > 5 ? ' …' : ''), input: false, danger: true, body: says.join(' '), confirm: T('Delete') })) return;
        const failed = [];
        for (const row of rows) {
          try {
            await api('files/manage', { method: 'POST', body: JSON.stringify(this.fileTarget({ action: row.directory ? 'rmdir' : 'delete', path: this.joinPath(dir, row.name) }, at)) });
          } catch (e) {
            failed.push(row.name + ': ' + String((e && e.message) || e));
          }
        }
        if (failed.length) this.note(failed.join(' / '));
        if (!this.filesData) return;
        if (this.filesData.path === dir) this.remotePicked = {};
        this.browse(this.filesData.path);
      },
      async chownMany(action, rows) {
        const at = this.filesAt();
        const dir = this.filesData.path;
        const owner = action === 'chown';
        const who = await this.askFor({ icon: '👤', title: owner ? T('Change owner') : T('Change group'), subject: T('{n} chosen', { n: rows.length }), label: owner ? T('New owner') : T('New group') });
        if (!who) return;
        const failed = [];
        for (const row of rows) {
          try {
            await api('files/manage', { method: 'POST', body: JSON.stringify(this.fileTarget({ action, path: this.joinPath(dir, row.name), extra: who.trim() }, at)) });
          } catch (e) {
            failed.push(row.name + ': ' + String((e && e.message) || e));
          }
        }
        if (failed.length) this.note(failed.join(' / '));
        if (this.filesData) this.browse(this.filesData.path);
      },
      /** Take the password for this page, then show the folder again as root. */
      async useSudo() {
        if (!this.validSudoUser) return;
        this.sudoUser = String(this.sudoUser).trim();
        this.sudoPassword = this.sudoDraft;
        this.sudoDraft = '';
        this.sudoAt = this.filesAt();
        this.sudoOn = true;
        this.startRootWatch();
        // Acting as somebody starts in their home ("~": www-data's /var/www),
        // and stopping goes back to where the reader was: the other account's
        // home is often one the signed-in account may not read.
        const from = this.filesPath || '';
        // A refused password, or an account sudo may not become, shows its
        // reason and puts the box back rather than leaving the screen claiming
        // to act as somebody it is not.
        if (!await this.browse('~')) {
          this.stopRootWatch();
          this.sudoOn = false;
          this.sudoPassword = '';
          return;
        }
        this.sudoFrom = from;
      },
      async saveRootIdle() {
        const n = Math.max(0, Math.min(120, Number(this.settings.rootIdleMinutes) || 0));
        this.settings = { ...this.settings, rootIdleMinutes: n };
        this.startRootWatch();
        try {
          await api('settings', { method: 'POST', body: JSON.stringify({ settings: { rootIdleMinutes: n } }) });
        } catch (e) { this.fail(e); }
      },
      /**
       * Let root lapse when nobody is there.
       *
       * The password is never on disk, but it stays usable for as long as the
       * page is open — and a page left open on an unlocked screen is somebody
       * else's root. The clock is reset by working in NetBase, not by the
       * browser merely being in front: a tab left on this screen while its
       * owner is elsewhere is exactly the case this is for.
       */
      startRootWatch() {
        this.stopRootWatch();
        const mins = Number(this.settings.rootIdleMinutes) || 0;
        if (!this.sudoOn || mins <= 0) { this.rootLeft = 0; return; }
        this.rootTouched = Date.now();
        this.rootLeft = mins;
        this.rootTimer = setInterval(() => {
          const left = mins - (Date.now() - this.rootTouched) / 60000;
          this.rootLeft = Math.max(0, Math.ceil(left));
          if (left <= 0) {
            this.stopRootWatch();
            this.sudoPassword = '';
            this.sudoOn = false;
            this.asRoot = false;
            this.note(T('Stopped acting as {user} after {n} minutes with nothing touched. Enter the password again to continue.', { user: this.sudoUser, n: mins }));
            this.browse(this.leaveSudo());
          }
        }, 5000);
      },
      stopRootWatch() {
        if (this.rootTimer) { clearInterval(this.rootTimer); this.rootTimer = null; }
        this.rootLeft = 0;
      },
      /** Anything done in NetBase counts as being there. */
      touchRoot() {
        if (this.sudoOn) this.rootTouched = Date.now();
      },
      /** Give it up now rather than when the page closes. */
      forgetSudo() {
        this.stopRootWatch();
        this.sudoPassword = '';
        this.sudoOn = false;
        this.asRoot = false;
        this.browse(this.leaveSudo());
      },
      /** The folder to go back to once nobody is being acted as. */
      leaveSudo() {
        const back = this.sudoFrom || this.filesPath || '';
        this.sudoFrom = '';
        return back;
      },
      /** Turning it off drops the password with it. */
      rootToggled() {
        if (!this.asRoot) { this.stopRootWatch(); this.sudoOn = false; this.sudoPassword = ''; this.sudoDraft = ''; this.browse(this.leaveSudo()); }
      },
      /**
       * A new protocol, without throwing away what was typed.
       *
       * Filling in the usual port and sign-in for the protocol is a kindness to
       * somebody who has not touched those fields — FTP answers on 21 with its
       * own encryption, SSH and its two file protocols on 22. It is the
       * opposite for somebody who has: a server reached over SCP on 10022 with
       * a key is the same machine over SFTP, and putting the port back to 22
       * and the sign-in back to a password sent them to the start again for no
       * reason. So a field is moved only while it still holds the default that
       * was put there for the protocol being left; anything typed in is left
       * where it is.
       *
       * Two things are not preferences and have to follow the protocol. FTP's
       * encryption choices and SSH's are different things under one name, so
       * crossing that line resets it. And FTP has no notion of a key at all —
       * the connection is made from the host and the port alone — so moving to
       * it returns the sign-in to a password rather than sending a key path to
       * a protocol with nowhere to put it.
       *
       * Called with nothing (the screen setting itself up) it fills all three
       * in, which is what it always did.
       */
      adhocKindChanged(previous = '') {
        const ftp = this.adhoc.kind === 'ftp';
        const wasFtp = previous === 'ftp';
        const fresh = previous === '';
        if (fresh || Number(this.adhoc.port) === (wasFtp ? 21 : 22)) {
          this.adhoc.port = ftp ? 21 : 22;
        }
        if (fresh || wasFtp !== ftp) {
          this.adhoc.mode = ftp ? 'none' : 'ssh';
        }
        if (fresh || ftp) {
          this.adhoc.authType = 'password';
        }
      },
      /**
       * Switch between typing the server in and choosing a saved one.
       *
       * Whichever is left behind stops being the target, so the open folder
       * goes with it; what was typed is kept, so coming back costs nothing.
       */
      setFilesMode(mode) {
        if (this.filesMode === mode) return;
        this.filesMode = mode;
        this.filesPick = '';
        this.adhocActive = false;
        this.filesConn = 0;
        this.leaveServer();
        this.transferNote = '';
      },
      /**
       * One list, three kinds of entry.
       *
       * A saved connection is the target outright. A device or a recent
       * address only names the machine — there are no credentials behind it —
       * so it fills the typed form and the screen moves there, which is where
       * the rest of the details have to be given anyway.
       */
      /**
       * The type decides the protocol and the list at once.
       *
       * Changing it lets go of whatever was chosen: a connection saved for FTP
       * is not a thing SCP can open, so carrying the choice across would offer
       * a server that cannot answer.
       */
      filesKindPicked() {
        // Which protocol is being left, so the defaults it put in can be told
        // apart from anything typed over them.
        const previous = this.adhoc.kind;
        this.adhoc.kind = this.filesKind;
        this.filesPick = '';
        this.filesConn = 0;
        this.adhocActive = false;
        this.leaveServer();
        this.adhocKindChanged(previous);
      },
      filesPicked() {
        const value = String(this.filesPick || '');
        if (value.startsWith('c')) {
          // Chosen, not opened. The SSH screen does not sign in the moment a
          // name is picked either, and a listing is a connection: it should
          // wait for the button that says so.
          this.filesConn = Number(value.slice(1)) || 0;
          this.adhocActive = false;
          this.leaveServer();
          return;
        }
        if (value) {
          this.filesMode = 'type';
          this.filesPick = '';
          this.filesConn = 0;
          this.adhoc.host = value;
          this.rememberHost(value);
        }
      },
      /** Connect to whichever of the two the reader chose. */
      /**
       * Open whichever of the two was chosen.
       *
       * The one entry point for connecting, so the screen cannot end up
       * showing a folder for a server nobody asked it to open.
       */
      /**
       * Open both sides at once.
       *
       * The left pane is the reader's own files and needs no connection, but
       * it was starting empty and staying that way until somebody thought to
       * press Refresh — which made the two-pane layout look broken on arrival.
       * It opens at the folder downloads land in, so what has just been
       * received is on screen where it went.
       */
      filesConnect() {
        this.browseLocal(this.filesTarget || '', true);
        if (this.filesSaved) {
          this.adhocActive = false;
          return this.browse(this.adhoc.path || '', this.filesHere());
        }
        return this.quickConnect();
      },
      async quickConnect() {
        this.filesConn = 0;
        this.adhocActive = true;
        // The folder on screen may be another server's, read with what the form said before.
        if (this.filesData && !this.sameServer(this.filesData.at, this.filesHere())) this.leaveServer();
        await this.browse(this.adhoc.path || '', this.filesHere());
        if (!this.filesData) this.adhocActive = false;
      },
      disconnect() { this.stopRootWatch(); this.sudoOn = false; this.sudoFrom = ''; this.sudoPassword = ''; this.asRoot = false; this.adhocActive = false; this.filesConn = 0; this.filesPick = ''; this.leaveServer(); this.transferNote = ''; },
      /** Hand the one-off details to the editor so they can be named and kept. */
      saveAdhoc() {
        this.openConn(null, this.adhoc.kind);
        this.connForm = { ...this.connForm, ...this.adhoc, id: 0, name: this.adhoc.host, privateKey: '' };
      },

      // ---------------------------------------------------------------- panes
      /**
       * One ordering, used by both panes.
       *
       * They are the same kind of list and have to feel the same: folders
       * above files whichever column is sorted, and names compared the way a
       * person reads them rather than by character code.
       */
      sortRows(rows, how) {
        const dir = how.desc ? -1 : 1;
        rows.sort((a, b) => {
          if (!!a.directory !== !!b.directory) return a.directory ? -1 : 1;
          let v = 0;
          if (how.by === 'size') v = (a.size || 0) - (b.size || 0);
          else if (how.by === 'modified') v = (a.modified || 0) - (b.modified || 0);
          else v = String(a.name).localeCompare(String(b.name), undefined, { numeric: true, sensitivity: 'base' });
          return v * dir;
        });
        return rows;
      },
      sortLocal(by) {
        if (this.localSort.by === by) { this.localSort = { by, desc: !this.localSort.desc }; return; }
        this.localSort = { by, desc: false };
      },
      localSortClass(by) {
        return this.localSort.by === by ? (this.localSort.desc ? 'sorted desc' : 'sorted asc') : '';
      },
      /**
       * The reader's own files, one folder of them.
       *
       * $create is set only when the screen opens at the folder downloads land
       * in. That folder is made by the first download in any case, so refusing
       * to show it beforehand put a red banner on every connection until
       * something had been received. Walking the tree never creates anything.
       */
      async browseLocal(path, create = false) {
        const r = await this.guarded('local', () => api('nc-files?' + qs({ path: path || '', create: create ? 1 : 0 })));
        if (!r) return;
        this.localData = r;
        this.localPath = r.path;
        this.localPicked = {};
        this.localAnchor = '';
        if (this.syncBrowse && !this.syncing) await this.mirror('local', r.path);
        return r;
      },
      /**
       * Clicking a row, the way a file manager means it.
       *
       * Plain click picks one. Ctrl adds or removes. Shift takes everything
       * between here and the last row touched — which is how a run of files is
       * chosen without clicking every one of them.
       */
      pickRow(side, entry, event) {
        const picked = side === 'local' ? this.localPicked : this.remotePicked;
        const rows = side === 'local' ? this.sortedLocal : this.sortedFiles;
        const anchor = side === 'local' ? this.localAnchor : this.remoteAnchor;
        const next = {};
        if (event && event.shiftKey && anchor) {
          const names = rows.map((r) => r.name);
          const from = names.indexOf(anchor);
          const to = names.indexOf(entry.name);
          if (from >= 0 && to >= 0) {
            const [a, b] = from < to ? [from, to] : [to, from];
            for (let i = a; i <= b; i++) next[names[i]] = true;
          } else {
            next[entry.name] = true;
          }
        } else if (event && (event.ctrlKey || event.metaKey)) {
          Object.assign(next, picked);
          if (next[entry.name]) delete next[entry.name]; else next[entry.name] = true;
        } else {
          next[entry.name] = true;
        }
        if (side === 'local') {
          this.localPicked = next;
          if (!event || !event.shiftKey) this.localAnchor = entry.name;
        } else {
          this.remotePicked = next;
          this.filePicked = entry.name;
          if (!event || !event.shiftKey) this.remoteAnchor = entry.name;
        }
      },
      /** Everything, or nothing, on one side. */
      pickAll(side) {
        const rows = side === 'local' ? this.sortedLocal : this.sortedFiles;
        const picked = side === 'local' ? this.localPicked : this.remotePicked;
        const all = {};
        if (Object.keys(picked).length !== rows.length) {
          rows.forEach((r) => { all[r.name] = true; });
        }
        if (side === 'local') this.localPicked = all; else this.remotePicked = all;
      },
      pickedRows(side) {
        const rows = side === 'local' ? this.sortedLocal : this.sortedFiles;
        const picked = side === 'local' ? this.localPicked : this.remotePicked;
        return rows.filter((r) => picked[r.name]);
      },

      /**
       * Dragging a row, and dropping it on the other side.
       *
       * The row being dragged joins whatever is already picked on that side —
       * dragging one of five chosen files sends all five, which is what every
       * file manager does and what anyone dragging expects. Dropping on the
       * side a thing came from does nothing, quietly: a file cannot be sent to
       * where it already is, and saying so would be noise.
       */
      startFileDrag(side, entry, event) {
        const picked = side === 'local' ? this.localPicked : this.remotePicked;
        if (!picked[entry.name]) {
          this.pickRow(side, entry, null);
        }
        if (event && event.dataTransfer) {
          event.dataTransfer.effectAllowed = 'copy';
          // The payload is only for other applications; inside this page the
          // side is what matters, and that is remembered here.
          event.dataTransfer.setData('text/plain', entry.name);
        }
        this.dragFrom = side;
      },
      dropOnLocal() {
        if (this.dragFrom !== 'remote') { this.dragFrom = ''; return; }
        this.dragFrom = '';
        this.enqueue('remote');
      },
      dropOnRemote() {
        if (this.dragFrom !== 'local') { this.dragFrom = ''; return; }
        this.dragFrom = '';
        this.enqueue('local');
      },

      // ------------------------------------------------------------ the queue
      /**
       * Put the chosen rows in the queue, and start it if it is not running.
       *
       * A folder going up is one job that walks; a folder coming down is one
       * job that arrives as a ZIP, which is what the far end can actually be
       * asked for. Files are one job each, so one failure does not take the
       * rest of them with it.
       */
      enqueue(side) {
        if (!this.filesData) return;
        const rows = this.pickedRows(side);
        if (!rows.length) return;
        const at = this.filesAt();
        for (const row of rows) {
          this.queue.push({
            at,
            id: ++this.windowSeq,
            direction: side === 'local' ? 'up' : 'down',
            folder: !!row.directory,
            name: row.name,
            local: side === 'local' ? row.path : this.filesTarget,
            remote: side === 'local' ? (this.filesData.path || '/') : this.joinPath(this.filesData.path, row.name),
            state: 'waiting', done: 0, total: row.size || 0, rate: 0, left: null, error: '',
          });
        }
        if (side === 'local') this.localPicked = {}; else this.remotePicked = {};
        this.runQueue();
      },
      /** One job after another, until there are none left. */
      async runQueue() {
        if (this.queueBusy) return;
        this.queueBusy = true;
        try {
          for (;;) {
            const job = this.queue.find((j) => j.state === 'waiting');
            if (!job) break;
            job.state = 'running';
            try {
              if (!job.onExists && this.queuePolicy) job.onExists = this.queuePolicy;
              await this.runJob(job);
              // A name already taken: nothing was sent. The reader chooses,
              // for this one or for the rest of the queue, and it goes again.
              if (job.exists) {
                const choices = job.exists.directory
                  ? ['overwrite', 'newer', 'size', 'rename', 'skip']
                  : ['overwrite', 'newer', 'size', 'resume', 'rename', 'skip'];
                const choice = await this.askClash([job.exists], choices, true);
                if (!choice) throw new DOMException('stopped', 'AbortError');
                if (this.clash.all) this.queuePolicy = choice;
                job.onExists = choice;
                job.exists = null;
                await this.runJob(job);
              }
              job.state = 'done';
            } catch (e) {
              // Pressing Stop is not a failure, and the browser's own wording
              // for an aborted stream ("BodyStreamBuffer was aborted") is not
              // something to show anybody. A transfer the reader stopped says
              // so, plainly, and without a warning sign.
              const aborted = (e && (e.name === 'AbortError' || /abort/i.test(String(e.message || ''))));
              job.state = aborted ? 'stopped' : 'failed';
              job.error = aborted ? '' : String((e && e.message) || e);
            }
            this.queueDone.unshift(job);
            this.queue = this.queue.filter((j) => j !== job);
            if (this.queueDone.length > 40) this.queueDone.length = 40;
          }
        } finally {
          this.queueBusy = false;
          this.queueStop = null;
          this.queuePolicy = '';
          if (this.filesData) this.browse(this.filesData.path);
          if (this.localData) this.browseLocal(this.localData.path);
        }
      },
      /**
       * One transfer, drawn while it runs.
       *
       * The server reports in NDJSON — one JSON object to a line — for the same
       * reason the speed test does: it is the simplest thing that survives a
       * proxy, and a half-written last line is simply not parsed.
       */
      async runJob(job) {
        // A folder coming down is the ZIP path, which is not a stream.
        if (job.direction === 'down' && job.folder) {
          const r = await api('files/download', {
            method: 'POST',
            body: JSON.stringify(this.fileTarget({ path: job.remote, target: job.local, folder: true }, job.at)),
          });
          if (r.truncated || r.unread) job.note = this.zipShort(r);
          job.done = r.bytes || 0;
          job.total = r.bytes || 0;
          return;
        }
        const controller = new AbortController();
        this.queueStop = () => controller.abort();
        const body = this.fileTarget({
          direction: job.direction,
          remote: job.remote,
          local: job.local,
          target: job.direction === 'down' ? job.local : this.filesTarget,
          folder: job.folder,
          onExists: job.onExists || 'ask',
          keepTime: !!this.settings.filesKeepTime,
          // KB/s. Not "limit": Nextcloud itself holds a parameter of that name to 1–500.
          rate: Number(job.direction === 'up' ? this.settings.filesLimitUp : this.settings.filesLimitDown) || 0,
        }, job.at);
        const res = await fetch(BASE + 'api/files/transfer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', requesttoken: TOKEN },
          credentials: 'same-origin',
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        if (!res.ok || !res.body) throw new Error(T('The transfer could not be started'));
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let rest = '';
        let failure = '';
        let answered = false;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          rest += decoder.decode(value, { stream: true });
          const lines = rest.split('\n');
          rest = lines.pop() || '';
          for (const line of lines) {
            if (!line.trim()) continue;
            let said = null;
            try { said = JSON.parse(line); } catch (err) { continue; }
            if (said.stage === 'error') { failure = said.message || T('Failed'); continue; }
            if (said.stage === 'start') { job.total = said.total || 0; job.name = said.name || job.name; }
            if (said.stage === 'progress') {
              job.done = said.done || 0;
              if (said.total) job.total = said.total;
              job.rate = said.bytesPerSecond || 0;
              job.left = said.secondsLeft;
            }
            if (said.stage === 'exists') { answered = true; job.exists = said; }
            if (said.stage === 'done') {
              answered = true;
              job.done = (said.bytes || 0) + (said.resumedAt || 0) || job.done;
              job.total = job.total || job.done;
              job.skipped = !!said.skipped;
              job.resumedAt = said.resumedAt || 0;
            }
          }
        }
        if (failure) throw new Error(failure);
        // Cut off in the middle, by a time limit there for one: not done.
        if (!answered) throw new Error(T('The server did not answer.'));
      },
      stopQueue() {
        if (this.queueStop) this.queueStop();
        this.queue = this.queue.filter((j) => j.state === 'running');
      },
      clearQueueDone() { this.queueDone = []; },
      /** Put failed or stopped transfers back in the queue, to go again from the start of the question. */
      retryJobs(jobs) {
        for (const j of jobs) {
          this.queue.push({ ...j, id: ++this.windowSeq, state: 'waiting', done: 0, rate: 0, left: null, error: '', note: '', exists: null, onExists: '', skipped: false, resumedAt: 0 });
        }
        this.queueDone = this.queueDone.filter((j) => !jobs.includes(j));
        this.runQueue();
      },
      async saveFilesOptions() {
        const settings = {
          filesKeepTime: this.settings.filesKeepTime ? '1' : '0',
          filesLimitDown: Math.max(0, Number(this.settings.filesLimitDown) || 0),
          filesLimitUp: Math.max(0, Number(this.settings.filesLimitUp) || 0),
        };
        try { await api('settings', { method: 'POST', body: JSON.stringify({ settings }) }); } catch (e) { this.fail(e); }
      },
      /** How far along, as a percentage, for the bar. */
      jobPercent(job) {
        if (!job.total) return job.state === 'done' ? 100 : 0;
        return Math.max(0, Math.min(100, Math.round((job.done / job.total) * 100)));
      },
      /** "3.4 MB/s · 8 s left", or as much of it as is known. */
      jobRate(job) {
        const parts = [];
        if (job.rate) parts.push(this.fmtBytes(job.rate) + '/s');
        if (job.left !== null && job.left !== undefined) parts.push(T('{n} s left', { n: job.left }));
        return parts.join(' · ');
      },

      // ------------------------------------------------------- text in a window
      /**
       * Open a file for reading, and for editing if that is what is wanted.
       *
       * It arrives as text in whatever encoding it was written in — Shift_JIS
       * and EUC-JP are still everywhere on Japanese servers — and is handed
       * back the same way, so saving does not quietly rewrite the file into
       * something the far end can no longer read.
       */
      async openText(entry) {
        const path = this.joinPath(this.filesData.path, entry.name);
        const at = this.filesAt();
        const r = await this.guarded('text', () => api('files/read', { method: 'POST', body: JSON.stringify(this.textQuery(path, at)) }));
        if (!r) return;
        const offset = (this.textWins.length % 6) * 26;
        this.textWins.push(keepWhole({
          // Saved back to where it was read from, whatever is connected by then.
          at, where: this.serverName(at),
          id: ++this.windowSeq, path: r.path, name: r.name, text: r.text, original: r.text,
          encoding: r.encoding, newline: r.newline, bytes: r.bytes, saving: false, note: '',
          z: ++this.windowTop,
          x: this.narrow ? 0 : Math.max(20, Math.round(window.innerWidth / 2 - 420) + offset),
          y: this.narrow ? 0 : 80 + offset,
          w: this.narrow ? window.innerWidth : Math.min(840, window.innerWidth - 60),
          h: this.narrow ? window.innerHeight : Math.min(620, window.innerHeight - 140),
        }));
      },
      /**
       * The body of a request to read one file: the connection and the path.
       *
       * Sent as JSON by POST, never as a query string: the one-off connection's
       * password and the sudo password are in here, and in the address they
       * ended up in the web server's log (review 2026-10-04, high 1).
       */
      textQuery(path, at) {
        return this.fileTarget({ path }, at);
      },
      serverName(at) {
        const c = at.id ? this.connById(at.id) : at.connection;
        return (c && (c.name || c.host)) || '';
      },
      textChanged(w) { return w.text !== w.original; },
      async saveText(w) {
        w.saving = true;
        w.note = '';
        // What is typed while this is on its way is not saved by it.
        const sent = w.text;
        try {
          const body = this.fileTarget({ path: w.path, text: sent, encoding: w.encoding, newline: w.newline }, w.at);
          delete body.folder;
          const r = await api('files/text', { method: 'POST', body: JSON.stringify(body) });
          w.original = sent;
          w.bytes = r.bytes;
          w.note = T('Saved · {size}', { size: this.fmtBytes(r.bytes) });
          if (this.filesData) this.browse(this.filesData.path);
        } catch (e) {
          w.note = String((e && e.message) || e);
        } finally {
          w.saving = false;
        }
      },
      async reloadText(w) {
        if (!await this.mayLoseText(w)) return;
        const r = await this.guarded('text', () => api('files/read', { method: 'POST', body: JSON.stringify(this.textQuery(w.path, w.at)) }));
        if (!r) return;
        w.text = r.text;
        w.original = r.text;
        w.encoding = r.encoding;
        w.newline = r.newline;
        w.bytes = r.bytes;
        w.note = '';
      },
      async closeText(w) {
        if (!await this.mayLoseText(w)) return;
        this.textWins = this.textWins.filter((x) => x.id !== w.id);
      },
      /** Ask before text that was typed and not saved is given up. */
      async mayLoseText(w) {
        if (!this.textChanged(w)) return true;
        return !!await this.askFor({
          icon: '📄', title: T('Unsaved changes'), subject: w.name, input: false, danger: true, above: true,
          body: T('What was typed since the last save will be lost.'), confirm: T('Discard the changes'),
        });
      },
      /**
       * What to ask the far end for one folder, whichever way it was reached.
       *
       * Kept apart from browse() because the delete question needs the same
       * listing to count what is inside, and must not disturb the view while
       * it asks.
       */
      listQuery(path, at = this.filesAt()) {
        // The body of a POST, as JSON, for the same reason as textQuery(): the
        // passwords in it must not go into the address (review 2026-10-04, high 1).
        return this.fileTarget({ path: path || '' }, at);
      },
      async browse(path, at = this.filesAt()) {
        if (!this.filesConn && !this.adhocActive) { this.filesData = null; return; }
        this.touchRoot();
        const turn = this._browseTurn = (this._browseTurn || 0) + 1;
        const body = JSON.stringify(this.listQuery(path, at));
        const r = await this.guarded('browse', () => api('files/list', { method: 'POST', body }));
        if (!r) return null;
        // Something else was opened, or the server left, since this was asked.
        if (turn !== this._browseTurn) return r;
        r.at = at;
        this.filesData = r;
        this.filesPath = r.path;
        if (this.syncBrowse && !this.syncing) await this.mirror('remote', r.path);
        return r;
      },
      /**
       * Bring one row back into the reader's own Nextcloud files.
       *
       * A folder comes back as a single ZIP, built on this server: see the note
       * on downloadFolder. The far end is not asked to have zip or tar.
       */
      async downloadFile(entry) {
        if (entry && entry.directory) return this.downloadFolder(entry);
        const r = await this.guarded('dl', () => api('files/download', { method: 'POST', body: JSON.stringify(this.fileTarget({ path: this.joinPath(this.filesData.path, entry.name), target: this.filesTarget })) }));
        if (r) this.transferNote = T('{name} saved to {folder} ({size})', { name: r.name, folder: this.filesTarget || '/', size: this.fmtBytes(r.bytes) });
      },
      async downloadFolder(entry) {
        const path = this.joinPath(this.filesData.path, entry.name);
        const r = await this.guarded('dl', () => api('files/download', {
          method: 'POST',
          body: JSON.stringify(this.fileTarget({ path, target: this.filesTarget, folder: true })),
        }));
        if (!r) return;
        this.transferNote = T('{name} saved to {folder} ({size}, {n} files)', {
          name: r.name, folder: this.filesTarget || '/', size: this.fmtBytes(r.bytes), n: r.files,
        });
        if (r.truncated || r.unread) this.note(this.zipShort(r));
      },
      /** What a folder fetched as one ZIP is without, in words. */
      zipShort(r) {
        return [r.truncated ? T('The folder was larger than one download allows, so only part of it was taken.') : '',
          r.unread ? T('{n} files could not be read and are not in the ZIP file.', { n: r.unread }) : ''].filter(Boolean).join(' ');
      },
      /**
       * Ask for one line of text, or for a plain yes, and wait for the answer.
       * The browser's own prompt() and confirm() are not used anywhere: they
       * stop the page dead in an embedded window, and no test can answer them.
       * Hands back what was typed, true for a bare yes, or null if cancelled.
       */
      askFor(options) {
        if (this.askSettle) this.askClose(null);
        this.ask = {
          open: true, icon: '', title: '', subject: '', body: '', label: '',
          value: '', confirm: T('Save'), danger: false, input: true, ...options,
        };
        this.$nextTick(() => {
          const box = this.$refs.askBox;
          if (box) { box.focus(); box.select(); }
        });
        return new Promise((settle) => { this.askSettle = settle; });
      },
      /** Close the box and hand the answer to whoever is waiting for it. */
      askClose(answer) {
        const settle = this.askSettle;
        this.askSettle = null;
        this.ask.open = false;
        if (settle) settle(answer);
      },
      askOk() {
        if (!this.ask.input) { this.askClose(true); return; }
        const value = String(this.ask.value || '').trim();
        if (value) this.askClose(value);
      },
      async fileAction(action, entry) {
        const at = this.filesAt();
        const dir = this.filesData.path;
        let path = entry ? this.joinPath(dir, entry.name) : '';
        let extra = '';
        if (action === 'mkdir') {
          const name = await this.askFor({
            icon: '📁', title: T('New folder'),
            label: T('Name for the new folder'), confirm: T('Create'),
          });
          if (!name) return;
          path = this.joinPath(dir, name);
        } else if (action === 'rename') {
          const name = await this.askFor({
            icon: entry.directory ? '📁' : '📄', title: T('Rename'), subject: entry.name,
            label: T('New name'), value: entry.name,
          });
          if (!name || name === entry.name) return;
          extra = this.joinPath(dir, name);
        } else if (action === 'chmod') {
          // The far end reads this as octal, so it is asked for as octal, and
          // the box starts at what the file has now rather than at a guess.
          const now = String(entry.permissions || '').replace(/^0+/, '') || '644';
          const mode = await this.askFor({
            icon: '🔒', title: T('Change permissions'), subject: entry.name,
            label: T('New permissions, in the usual numbers (for example 0755)'), value: now,
          });
          if (!mode) return;
          if (!/^[0-7]{3,4}$/.test(mode.trim())) { this.note(T('That is not a permission number.')); return; }
          extra = mode.trim();
        } else if (action === 'chown' || action === 'chgrp') {
          // A name, not a number: chown takes either, and a name is what the
          // person doing this actually knows. The far end refuses anything it
          // does not recognise, which is the right place for that judgement.
          const owner = action === 'chown';
          const who = await this.askFor({
            icon: '👤', title: owner ? T('Change owner') : T('Change group'), subject: entry.name,
            label: owner ? T('New owner') : T('New group'),
            value: owner ? (entry.owner || '') : '',
          });
          if (!who) return;
          extra = who.trim();
        } else if (action === 'touch') {
          // Nothing to ask: setting the time to now is the whole of it.
          extra = '';
        } else {
          // A folder takes everything under it. The question says so, and says
          // how much, so that pressing Delete on a name is never a surprise.
          // The count is read first: if the folder cannot be read, nothing is
          // deleted rather than deleted blind.
          let inside = 0;
          if (action === 'rmdir') {
            const held = await this.guarded('fileact', () => api('files/list', { method: 'POST', body: JSON.stringify(this.listQuery(path, at)) }));
            if (!held) return;
            inside = (held.entries || []).length;
          }
          const says = [T('Delete {name} from the server?', { name: entry.name })];
          if (inside > 0) says.push(T('Everything inside it goes too: {n} items.', { n: inside }));
          says.push(T('This cannot be undone.'));
          if (!await this.askFor({
            icon: '🗑️', title: T('Delete'), subject: entry.name, input: false, danger: true,
            body: says.join(' '), confirm: T('Delete'),
          })) {
            return;
          }
        }
        const r = await this.guarded('fileact', () => api('files/manage', { method: 'POST', body: JSON.stringify(this.fileTarget({ action, path, extra }, at)) }));
        if (r && this.filesData) this.browse(this.filesData.path);
      },

      // ---- SSH / Telnet / NTP ----
      async runSsh() {
        this.rememberHost(this.sshHostNow);
        this.sshResult = await this.guarded('ssh', () => api('probe/ssh?' + qs({ host: this.sshHostNow, port: this.sshPortNow || 22, authMethods: this.sshAuthMethods ? 1 : 0 }))); },
      // Telnet answers on 23 unless the reader has named a Telnet port here.
      async runTelnet() { this.telnetResult = await this.guarded('telnet', () => api('probe/telnet?' + qs({ host: this.sshHostNow, port: this.sshAdhoc.kind === 'telnet' ? (this.sshPortNow || 23) : 23 }))); },
      async runNtp() { this.ntpResult = await this.guarded('ntp', () => api('probe/ntp?' + qs({ host: this.ntpHost }))); },

      dnsFlags(answer) {
        const flags = [];
        if (answer.authoritative) flags.push('AA');
        if (answer.truncated) flags.push('TC');
        if (answer.recursionAvailable) flags.push('RA');
        if (answer.authenticated) flags.push('AD');
        return flags.join(' ') || '—';
      },
      async runDnsQuery() { this.dnsQueryResult = await this.guarded('dnsq', () => api('dns/query?' + qs({ host: this.dnsHost, type: this.dnsType, server: this.dnsServer, dnssec: this.dnsDnssec ? 1 : 0 }))); },
      async runDnsCompare() { this.dnsCompareResult = await this.guarded('dnsc', () => api('dns/compare?' + qs({ host: this.dnsHost, type: this.dnsType }))); },
      async runDnsTrace() { this.dnsTraceResult = await this.guarded('dnst', () => api('dns/trace?' + qs({ host: this.dnsHost, type: this.dnsType }))); },
      async runAxfr() { this.axfrResult = await this.guarded('axfr', () => api('dns/axfr?' + qs({ zone: this.axfrZone, nameserver: this.axfrServer }))); },
      async runTlsVersions() { this.tlsVersionsResult = await this.guarded('tlsver', () => api('tools/tls-versions?' + qs({ host: this.tlsHost, port: this.tlsPort }))); },
      // NETBASE-STORE-REMOVED: runTcpPing and runMtu
//       async runTcpPing() { this.tcpPingResult = await this.guarded('tcpping', () => api('tools/tcp-ping?' + qs({ host: this.pingHost, port: this.tcpPingPort || 443 }))); },
//       async runMtu() { this.mtuResult = await this.guarded('mtu', () => api('tools/mtu?' + qs({ host: this.pingHost }))); },
      async runSplit() {
        const cidr = this.addressOf(this.splitAddress) || this.splitCidr || this.subnetInput;
        if (!cidr) { this.note(T('Fill in an address first.')); return; }
        this.splitResult = await this.guarded('split', () => api('tools/subnet-split?' + qs({ cidr, prefix: this.splitPrefix })));
      },
      async runAggregate() {
        // Either the rows, or whatever was typed instead of them.
        const input = this.aggregateFreeText
          ? this.aggregateInput
          : this.ipRows.map((row) => this.addressOf(row)).filter(Boolean).join(', ');
        if (!input) { this.note(T('Fill in at least one network first.')); return; }
        this.aggregateResult = await this.guarded('aggregate', () => api('tools/subnet-aggregate?' + qs({ input })));
      },
      // ---- choosing a file or folder from the user's own Nextcloud files ----
      pickFile(title, onPick, foldersOnly = false, start = '') {
        this.picker = { open: true, title, path: '', parent: null, entries: [], foldersOnly, onPick, remote: false };
        this.pickerOpen(start);
      },
      /** The same chooser, walking the server's folders instead of Nextcloud's. */
      pickRemoteFolder(start, onPick) {
        this.picker = { open: true, title: 'Choose a folder on the server', path: '', parent: null, entries: [], foldersOnly: true, onPick, remote: true, at: this.fileOp.open && this.fileOp.at ? this.fileOp.at : this.filesAt() };
        this.pickerOpen(start || (this.filesData ? this.filesData.path : '') || '');
      },
      async pickerOpen(path) {
        if (this.picker.remote) {
          const got = await this.guarded('picker', () => api('files/list', { method: 'POST', body: JSON.stringify(this.listQuery(path, this.picker.at)) }));
          if (!got) return;
          this.picker.path = got.path;
          this.picker.parent = got.parent || null;
          this.picker.entries = (got.entries || [])
            .filter((e) => e.directory && (this.showHidden || !String(e.name).startsWith('.')))
            .map((e) => ({ ...e, path: this.joinPath(got.path, e.name) }));
          return;
        }
        const r = await this.guarded('picker', () => api('nc-files?' + qs({ path: path || '', foldersOnly: this.picker.foldersOnly ? 1 : 0 })));
        if (!r) return;
        this.picker.path = r.path;
        this.picker.parent = r.parent;
        this.picker.entries = r.entries;
      },
      pickerChoose(path) {
        const pick = this.picker.onPick;
        this.picker.open = false;
        if (pick) pick(path);
      },

      /**
       * A console for the saved connection, in a window.
       *
       * It used to fill the screen as a modal, which meant closing it to look
       * at anything else. A window can be pushed aside, and several can stand
       * open at once — one per device, which is how this work actually goes.
       */
      /**
       * Run one line on a saved connection and show what came back.
       *
       * This and runSshPreset were bound to the buttons beside the command box
       * but never existed. Vue does nothing at all for a click bound to a method
       * it has not got — no error, no warning — so the button looked dead while
       * the console beside it worked perfectly.
       *
       * The two have separate endpoints: a typed line goes to ssh/run, a chosen
       * question to ssh/preset. They are not interchangeable — ssh/run takes no
       * preset, and sending one there would have been a second dead button.
       */
      /**
       * Whichever machine is named above, in the shape the server wants.
       *
       * A saved connection travels as its id and nothing else — its password
       * stays on the server. One typed in here travels as its details, which is
       * the same road the file transfer panel has always used.
       */
      sshWhere(extra) {
        return this.sshSaved
          ? { id: this.sshSaved.id, connection: {}, ...extra }
          : { id: 0, connection: { ...this.sshAdhoc }, ...extra };
      },
      async runSshCommand() {
        if (!this.sshCanRun || !this.sshCommand) return;
        this.sshRunResult = await this.guarded('sshrun', () => api('ssh/run', {
          method: 'POST',
          body: JSON.stringify(this.sshWhere({ command: this.sshCommand })),
        }));
      },
      /** The same, for one of the ready-made questions in the list above. */
      async runSshPreset() {
        if (!this.sshCanRun || !this.sshPreset) return;
        this.sshRunResult = await this.guarded('sshrun', () => api('ssh/preset', {
          method: 'POST',
          body: JSON.stringify(this.sshWhere({ preset: this.sshPreset })),
        }));
      },
      /**
       * A console on the machine named above.
       *
       * Telnet asks who you are inside the window, so it needs nothing from
       * here; SSH signs in first, with what was saved or what was typed. The
       * three cards became one, so there is one way to open a console now.
       */
      openConsoleHere() {
        if (!this.sshHostNow) return;
        if (this.sshSaved) {
          const conn = this.sshSaved;
          const w = this.openTerminal('ssh', conn.host, conn.port || 22);
          w.user = conn.username || '';
          w.cwd = (conn.options && conn.options.path) || '';
          w.conn = conn.id;
          return;
        }
        const a = this.sshAdhoc;
        if (a.kind === 'telnet') {
          this.openTerminal('telnet', a.host, a.port || 23);
          return;
        }
        const w = this.openTerminal('ssh', a.host, a.port || 22, {
          username: a.username, authType: a.authType,
          secret: a.secret, privateKeyPath: a.privateKeyPath, passphrase: a.passphrase,
        });
        w.user = a.username || '';
      },
      saveSshAdhoc() {
        this.openConn(null, 'ssh');
        this.connForm = { ...this.connForm, ...this.sshAdhoc, id: 0, name: this.sshAdhoc.host, privateKey: '' };
      },

      async runDns() { this.dnsResult = await this.guarded('dns', () => api('tools/dns?' + qs({ host: this.dnsHost, types: this.dnsWanted }))); },
      async runWhois() { this.whoisResult = await this.guarded('whois', () => api('tools/whois?' + qs({ query: this.whoisQuery }))); },
      // Check one or more names for availability. A whois lookup per name says
      // whether the registry has a record; no record (with a clear "no match")
      // is a free domain. Done one at a time so a registry is not hammered.
      // Fetch the tier sizes once, so the radios can show how many endings each
      // covers.
      async loadAvailTiers() {
        if (Object.keys(this.availTiers).length) return;
        try { this.availTiers = await api('tools/avail-tiers'); } catch (e) { /* optional */ }
      },
      // Check the label across the chosen tier. The server does the whole tier
      // (DNS/RDAP/WHOIS with the registries' rate limits) and returns a mark per
      // ending: ○ free, × taken, △ likely free, ? undetermined.
      async runAvailability() {
        const base = this.availBase;
        if (!base) return;
        const tier = this.availTier;
        const cls = (m) => (m === '○' ? 'free' : (m === '×' ? 'taken' : (m === '△' ? 'maybe' : 'unknown')));
        this.busy.avail = true;
        this.availResults = [];
        this.availProgress = { done: 0, total: this.availTiers[tier] || 0 };
        const LIMIT = 24;
        let offset = 0;
        const ask = () => api('tools/avail-check?' + qs({ label: base, tier, offset, limit: LIMIT }));
        try {
          for (;;) {
            // One window at a time, so results appear and the bar moves instead
            // of the whole tier arriving at once after a long wait.
            let r;
            try {
              r = await ask();
            } catch (e) {
              // A transient hiccup (or a brief rate-limit on a long "all" sweep)
              // should not throw away the whole run: wait, try the same window
              // once more, and if it still fails, stop with what we have.
              await new Promise((res) => setTimeout(res, 1500));
              try { r = await ask(); }
              catch (e2) { this.note(T('Stopped early — {done} of {total} checked', { done: this.availProgress.done, total: this.availProgress.total })); break; }
            }
            if (r.total) this.availProgress.total = r.total;
            const rows = (r.results || []).map((x) => ({ domain: x.fqdn, tld: x.tld, mark: x.mark, cls: cls(x.mark), note: x.note || '', why: x.why || '', via: x.via || '', whois: null }));
            this.availResults = this.availResults.concat(rows);
            // Advance by the server's authoritative next index when it gives one,
            // so paging stays aligned even if a window returns fewer rows than its
            // raw size (deduped); fall back to the row count otherwise.
            offset = (typeof r.next === 'number' && r.next > offset) ? r.next : offset + rows.length;
            this.availProgress.done = this.availProgress.total ? Math.min(offset, this.availProgress.total) : offset;
            if (r.done || rows.length === 0) break;
          }
        } catch (e) { this.fail(e); } finally { this.busy.avail = false; }
      },
      /**
       * What the mark beside a domain actually means, in words.
       *
       * The check itself answers in the vocabulary of the protocol it used —
       * "HTTP 404", "WHOIS undecided" — which says nothing to somebody looking
       * for a domain to buy. This turns the answer into what it means for them,
       * and says where it came from, with the technical reason kept on a second
       * line for anyone who wants it.
       */
      availTitle(r) {
        if (!r) return '';
        const via = r.via || '';
        const by = via === 'DNS'
          ? T('the name servers published for it')
          : (via ? T('the registry at {host}', { host: via }) : '');
        const where = by ? T(' Checked against {by}.', { by }) : '';
        let head;
        switch (r.why) {
          case 'free-rdap':
          case 'free-whois':
            head = T('Free to register: the registry has no record of this name.') + where;
            break;
          case 'taken-rdap':
          case 'taken-whois':
            head = T('Already registered.') + where + ' ' + T('Use the Whois button to see who holds it.');
            break;
          case 'taken-dns':
            head = T('Already registered: the name has name servers, which only a registered domain has.');
            break;
          case 'maybe-free':
            head = T('Probably free: the registry could not be reached, but the name has no name servers — a registered domain almost always has them.');
            break;
          case 'limited':
            head = T('Not determined: the registry limited or refused the query. That says nothing about whether the name is free — try again in a few minutes.');
            break;
          case 'timeout':
          case 'unreachable':
            head = T('Not determined: the registry did not answer in time.') + where;
            break;
          case 'no-service':
            head = T('Not determined: this ending publishes no lookup service, so it cannot be checked from here. Ask a registrar that sells it.');
            break;
          case 'not-checked':
            head = T('Not checked: the search ran out of time before it reached this ending. Narrow the endings and run it again.');
            break;
          default:
            head = T('Not determined.') + where;
        }
        return r.note ? head + '\n(' + r.note + ')' : head;
      },
      // Show a taken domain's registration in the Whois panel below (fetched on
      // demand — the availability pass does not carry the full record).
      async showWhoisFor(row) {
        if (!row) return;
        this.whoisQuery = row.domain;
        if (!row.whois) { try { row.whois = await this.guarded('whois', () => api('tools/whois?' + qs({ query: row.domain }))); } catch (e) { return; } }
        this.whoisResult = row.whois;
      },
      // NETBASE-STORE-REMOVED: runPing, runTrace and runPorts
//       async runPing() {
//         this.rememberHost(this.pingHost); this.pingResult = await this.guarded('ping', () => api('tools/ping?' + qs({ host: this.pingHost }))); },
//       async runTrace() { this.traceResult = await this.guarded('trace', () => api('tools/traceroute?' + qs({ host: this.pingHost }))); },
//       async runPorts() {
//         this.rememberHost(this.portHost);
//         // The server understands "22,80,8000-8100"; sending the text as typed
//         // keeps ranges intact.
//         this.portResult = await this.guarded('ports', () => api('tools/ports?' + qs({ host: this.portHost, spec: this.portList })));
//       },
      async runTls() { this.tlsResult = await this.guarded('tls', () => api('tools/tls?' + qs({ host: this.tlsHost, port: this.tlsPort }))); },
      async runHttp() { this.httpResult = await this.guarded('http', () => api('tools/http?' + qs({ url: this.tlsHost }))); },
      async runSubnet() {
        const cidr = this.subnetFreeText ? this.subnetInput : this.addressOf(this.calcAddress);
        if (!cidr) { this.note(T('Fill in an address first.')); return; }
        this.rememberHost(cidr);
        this.subnetResult = await this.guarded('subnet', () => api('tools/subnet?' + qs({ cidr })));
      },
      // ---- an address, in the four numbers it is made of -------------------
      octetBox(group, col) {
        return document.querySelector('.ip-box[data-group="' + group + '"][data-col="' + col + '"]');
      },
      focusOctet(group, col, atEnd) {
        const box = this.octetBox(group, col);
        if (!box) return;
        box.focus();
        this.$nextTick(() => {
          if (atEnd) box.setSelectionRange(box.value.length, box.value.length);
          else box.select();
        });
      },
      typeOctet(row, index, event) {
        let value = String(event.target.value || '').replace(/[^0-9]/g, '').slice(0, 3);
        if (value !== '' && Number(value) > 255) value = '255';
        row.octets[index] = value;
        this.$nextTick(() => { event.target.value = value; });
        // Three digits can only be one number, so move along.
        const group = event.target.getAttribute('data-group');
        if (value.length === 3 && index < 3) this.focusOctet(group, index + 1, false);
      },
      octetKey(row, group, index, event, run) {
        if (event.key === '.' || event.key === ' ') {
          event.preventDefault();
          // Three digits already moved the caret on by themselves; the dot that
          // follows would otherwise skip a box and leave a hole.
          if (event.target.value !== '' && index < 3) this.focusOctet(group, index + 1, false);
          return;
        }
        if (event.key === 'Backspace' && event.target.value === '' && index > 0) {
          event.preventDefault();
          row.octets[index - 1] = '';
          this.focusOctet(group, index - 1, true);
          return;
        }
        if (event.key === 'ArrowLeft' && event.target.selectionStart === 0 && index > 0) {
          event.preventDefault();
          this.focusOctet(group, index - 1, true);
        }
        if (event.key === 'ArrowRight' && event.target.selectionStart === event.target.value.length && index < 3) {
          event.preventDefault();
          this.focusOctet(group, index + 1, false);
        }
        if (event.key === 'Enter' && typeof run === 'function') run();
      },
      /** A whole address pasted into any box fills the row. */
      pasteAddress(row, event) {
        const text = ((event.clipboardData || window.clipboardData).getData('text') || '').trim();
        const match = text.match(/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\s*\/\s*(\d{1,2}))?/);
        if (!match) return;
        event.preventDefault();
        row.octets = [1, 2, 3, 4].map((n) => String(Math.min(255, Number(match[n]))));
        if (match[5] !== undefined) row.prefix = Math.min(32, Number(match[5]));
      },
      addressOf(row) {
        return row.octets.every((o) => o !== '') ? row.octets.join('.') + '/' + row.prefix : '';
      },
      addIpRow(index) {
        const rows = [...this.ipRows];
        rows.splice(index + 1, 0, { octets: ['', '', '', ''], prefix: 24 });
        this.ipRows = rows;
        this.$nextTick(() => this.focusOctet('agg' + (index + 1), 0, false));
      },
      removeIpRow(index) {
        if (this.ipRows.length < 2) return;
        const rows = [...this.ipRows];
        rows.splice(index, 1);
        this.ipRows = rows;
      },
      /** The chooser fills the boxes, not just a text field. */
      pickIntoAddress(target, event) {
        const value = event.target.value;
        event.target.value = '';
        if (!value) return;
        const match = value.match(/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\s*\/\s*(\d{1,2}))?/);
        if (!match) { this.subnetFreeText = true; this.subnetInput = value; return; }
        this[target].octets = [1, 2, 3, 4].map((n) => String(Math.min(255, Number(match[n]))));
        if (match[5] !== undefined) this[target].prefix = Math.min(32, Number(match[5]));
        this.rememberHost(value);
      },

      /** Choosing from the list fills the field beside it and runs nothing. */
      pickInto(field, event) {
        const value = event.target.value;
        if (!value) return;
        this[field] = value;
        event.target.value = '';
        this.rememberHost(value);
      },
      rememberHost(value) {
        const host = String(value || '').trim();
        if (!host) return;
        const list = [host, ...this.recentHosts.filter((h) => h !== host)].slice(0, 12);
        this.recentHosts = list;
        // Per browser, not per account: it is a convenience, not a setting.
        try { localStorage.setItem('netbase-recent-hosts', JSON.stringify(list)); } catch (e) { /* private window */ }
      },

      // ---- the six boxes of a MAC address ---------------------------------
      async runMac() {
        if (!this.macReady) { this.macResult = null; return; }
        this.macResult = await this.guarded('mac', () => api('tools/mac?' + qs({ mac: this.macQuery })));
      },
      hasTool(id) {
        if (!this.requirements) return false;
        const c = this.requirements.components.find((x) => x.id === id);
        return !!(c && c.present);
      },
      installFor(id) {
        if (!this.requirements) return '';
        const c = this.requirements.components.find((x) => x.id === id);
        if (!c) return '';
        const lines = [];
        if (c.install) lines.push(c.install + '   # ' + this.requirements.packageManagerLabel);
        else c.allInstall.forEach((a) => lines.push(a.command + '   # ' + a.label));
        if (c.after) lines.push('', T(c.after));
        return lines.join('\n');
      },
      fmtRate(bps) {
        if (!bps || bps < 1) return '0 bps';
        if (bps < 1000) return Math.round(bps) + ' bps';
        if (bps < 1000000) return (bps / 1000).toFixed(1) + ' kbps';
        if (bps < 1000000000) return (bps / 1000000).toFixed(2) + ' Mbps';
        return (bps / 1000000000).toFixed(2) + ' Gbps';
      },
      spark(values) {
        if (!values || !values.length) return '';
        const max = Math.max(1, ...values);
        const step = 300 / Math.max(1, values.length - 1);
        return values.map((v, i) => (i * step).toFixed(1) + ',' + (58 - (v / max) * 56).toFixed(1)).join(' ');
      },
      barWidth(ms, total) {
        const pct = total > 0 ? Math.max(1, (ms / total) * 100) : 0;
        return pct.toFixed(1) + '%';
      },
      toggleLive() {
        if (this.liveTimer) { clearInterval(this.liveTimer); this.liveTimer = null; this.liveOn = false; return; }
        this.liveOn = true;
        this.lastCounters = null;
        this.liveTimer = setInterval(() => this.tickCounters(), 1000);
        this.tickCounters();
      },
      async tickCounters() {
        let now;
        const timer = this.liveTimer;
        // A slow server is asked again only once it has answered.
        if (!timer || this._ticking === timer) return;
        this._ticking = timer;
        try { now = await api('bench/counters'); } catch (e) {
          // Stopped here, and only if it is still this run: it may have been
          // switched off, or off and on again, in the meantime.
          if (this.liveTimer && this.liveTimer === timer) { this.toggleLive(); this.fail(e); }
          return;
        } finally { if (this._ticking === timer) this._ticking = null; }
        if (this.liveTimer !== timer) return;
        const names = Object.keys(now.interfaces).filter((n) => n !== 'lo');
        this.liveIfaces = names;
        if (!this.liveIface || !names.includes(this.liveIface)) {
          // Default to whichever interface has moved the most traffic.
          this.liveIface = names.sort((a, b) => now.interfaces[b].rx - now.interfaces[a].rx)[0] || '';
        }
        const prev = this.lastCounters;
        this.lastCounters = now;
        const cur = now.interfaces[this.liveIface];
        if (!cur) return;
        this.liveErrors = cur.rxErrors + cur.txErrors + cur.rxDropped + cur.txDropped;
        if (!prev || !prev.interfaces[this.liveIface]) return;
        const dt = Math.max(0.2, now.at - prev.at);
        const rx = Math.max(0, (cur.rx - prev.interfaces[this.liveIface].rx)) * 8 / dt;
        const tx = Math.max(0, (cur.tx - prev.interfaces[this.liveIface].tx)) * 8 / dt;
        this.liveNow = { rx, tx };
        this.liveRx.push(rx); this.liveTx.push(tx);
        if (this.liveRx.length > 60) { this.liveRx.shift(); this.liveTx.shift(); }
      },
      /**
       * Measure the line, and show it happening.
       *
       * The server reports a sample many times a second while it transfers,
       * one JSON object to a line, so the reading is drawn as it is taken
       * rather than appearing all at once at the end.
       */
      async runSpeed() {
        if (this.busy.speed) return;
        this.busy.speed = true;
        this.speedResult = null;
        this.speedLive = { running: true, phase: 'start', down: [], up: [] };
        this.$nextTick(() => this.drawSpeed());
        try {
          const response = await fetch(BASE + 'api/bench/speedtest-live', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', requesttoken: TOKEN },
            credentials: 'same-origin',
            body: JSON.stringify({ megabytes: this.speedSize, upload: this.speedUpload, via: this.speedVia }),
          });
          if (!response.ok || !response.body) throw new Error(T('Could not connect'));
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let rest = '';
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            rest += decoder.decode(value, { stream: true });
            const lines = rest.split('\n');
            rest = lines.pop();
            for (const line of lines) {
              if (!line.trim()) continue;
              let sample = null;
              try { sample = JSON.parse(line); } catch (e) { continue; }
              this.takeSpeedSample(sample);
            }
          }
        } catch (e) {
          this.fail(e);
        } finally {
          this.speedLive.running = false;
          this.busy.speed = false;
        }
      },
      /** One reading from the measurement, as it arrives. */
      takeSpeedSample(sample) {
        const phase = sample && sample.phase;
        if (phase === 'start') {
          this.speedLive.down = [];
          this.speedLive.up = [];
        } else if (phase === 'down' || phase === 'up') {
          this.speedLive[phase].push({ seconds: sample.seconds, mbps: sample.mbps });
          this.drawSpeed();
        } else if (phase === 'done') {
          this.speedResult = sample;
          this.drawSpeed();
        } else if (phase === 'error') {
          this.note(sample.error || T('Could not connect'));
        }
        // Anything else is a phase this version does not know about; ignoring
        // it keeps an older browser working against a newer server.
        this.speedLive.phase = phase || '';
      },
      /**
       * Draw what has been measured so far.
       *
       * Down and up happen one after the other, so they share a single run of
       * time with a dividing line between them: that way a slow start, a
       * stall, or a line that fades under load is visible, which an average
       * at the end can never show.
       */
      drawSpeed() {
        const box = this.$refs.speedCanvas;
        const canvas = Array.isArray(box) ? box[0] : box;
        if (!canvas) return;
        const down = this.speedLive.down;
        const up = this.speedLive.up;
        const width = canvas.clientWidth || 600;
        const height = 160;
        const ratio = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.ceil(width * ratio);
        canvas.height = Math.ceil(height * ratio);
        canvas.style.height = height + 'px';
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.clearRect(0, 0, width, height);

        const shift = down.length ? down[down.length - 1].seconds : 0;
        const every = [...down.map((s) => ({ x: s.seconds, y: s.mbps })), ...up.map((s) => ({ x: shift + s.seconds, y: s.mbps }))];
        if (!every.length) return;
        const maxX = Math.max(1, ...every.map((p) => p.x));
        const maxY = Math.max(1, ...every.map((p) => p.y));
        const left = 46;
        const foot = 16;
        const px = (x) => left + (width - left - 8) * (x / maxX);
        const py = (y) => (height - foot) - (height - foot - 12) * (y / maxY);

        ctx.strokeStyle = 'rgba(127,127,127,.3)';
        ctx.lineWidth = 1;
        for (const y of [0, maxY]) {
          ctx.beginPath();
          ctx.moveTo(left, py(y));
          ctx.lineTo(width - 8, py(y));
          ctx.stroke();
        }
        if (down.length && up.length) {
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(px(shift), 8);
          ctx.lineTo(px(shift), height - foot);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        const trace = (list, colour, offset) => {
          if (!list.length) return;
          ctx.strokeStyle = colour;
          ctx.lineWidth = 2;
          ctx.beginPath();
          list.forEach((s, i) => {
            const x = px(offset + s.seconds);
            const y = py(s.mbps);
            if (i) { ctx.lineTo(x, y); } else { ctx.moveTo(x, y); }
          });
          ctx.stroke();
        };
        trace(down, '#2970e2', 0);
        trace(up, '#2e9e4f', shift);

        ctx.fillStyle = 'rgba(127,127,127,.95)';
        ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(Math.round(maxY) + ' Mbps', 2, py(maxY) + 4);
        ctx.fillText('0', 2, py(0) + 4);
        ctx.fillText(maxX.toFixed(1) + ' s', width - 42, height - 3);
      },
      /** The speed test to a saved connection, read as it streams. */
      async runXferSpeed() {
        if (!this.xferId || this.busy.xfer) return;
        this.busy.xfer = true;
        this.xferResult = null;
        this.xferLive = '';
        const controller = new AbortController();
        this.xferStop = () => controller.abort();
        try {
          const res = await fetch(BASE + 'api/bench/transfer', {
            signal: controller.signal,
            method: 'POST',
            headers: { 'Content-Type': 'application/json', requesttoken: TOKEN },
            credentials: 'same-origin',
            body: JSON.stringify({ id: this.xferId, megabytes: this.xferMb, folder: this.xferFolder }),
          });
          if (!res.ok || !res.body) {
            let why = '';
            try { why = (await res.json()).error || ''; } catch (err) { /* not JSON */ }
            throw new Error(why || T('The server did not answer.'));
          }
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let rest = '';
          let outcome = null;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            rest += decoder.decode(value, { stream: true });
            const lines = rest.split('\n');
            rest = lines.pop() || '';
            for (const line of lines) {
              if (!line.trim()) continue;
              let said = null;
              try { said = JSON.parse(line); } catch (err) { continue; }
              if (said.stage === 'progress') {
                const pc = said.total ? Math.floor(said.done / said.total * 1000) / 10 : 0;
                const rate = said.seconds > 0 ? said.done / said.seconds : 0;
                const left = rate > 0 ? Math.round((said.total - said.done) / rate) : null;
                this.xferLive = (said.direction === 'up' ? T('Sending') : T('Receiving')) + ' ' + pc + '% · '
                  + this.fmtBytes(said.done) + ' / ' + this.fmtBytes(said.total) + ' · ' + said.mbps + ' Mbps'
                  + (left !== null ? ' · ' + T('about {time} left', { time: this.fmtDuration(left) }) : '');
              } else if (said.stage === 'error') {
                outcome = { error: said.message || T('Failed') };
              } else if (said.stage === 'done') {
                outcome = said;
              }
            }
          }
          this.xferResult = outcome || { error: T('The server did not answer.') };
        } catch (e) {
          const aborted = e && (e.name === 'AbortError' || /abort/i.test(String(e.message || '')));
          this.xferResult = aborted ? { stopped: true } : { error: String((e && e.message) || e) };
        } finally {
          this.busy.xfer = false;
          this.xferLive = '';
          this.xferStop = null;
        }
      },
      /** Break the test off. The server notices the closed request, stops, and removes its file. */
      stopXferSpeed() {
        if (this.xferStop) this.xferStop();
      },
      /** 75 s → "1 min 15 s"; an hour and more in hours and minutes. */
      fmtDuration(seconds) {
        const s = Math.max(0, Math.round(seconds));
        if (s < 60) return T('{n} s', { n: s });
        if (s < 3600) return T('{m} min {s} s', { m: Math.floor(s / 60), s: s % 60 });
        return T('{h} h {m} min', { h: Math.floor(s / 3600), m: Math.floor((s % 3600) / 60) });
      },
      async runIperf() {
        this.iperfResult = await this.guarded('iperf', () => api('bench/iperf', {
          method: 'POST',
          body: JSON.stringify({ host: this.iperfHost, port: this.iperfPort, seconds: this.iperfSeconds, reverse: this.iperfReverse }),
        }));
      },
      async runDnsBench() { this.dnsBench = await this.guarded('dnsbench', () => api('bench/dns?' + qs({ rounds: 2 }))); },
      async runTiming() { this.timingResult = await this.guarded('timing', () => api('bench/http?' + qs({ url: this.timingUrl }))); },
      // NETBASE-STORE-REMOVED: runPath (mtr)
//       async runPath() { this.pathResult = await this.guarded('path', () => api('tools/path?' + qs({ host: this.pingHost }))); },
      openSysInfo() {
        this.sysInfo = true;
        if (this.allowed('server') && !this.serverResult) this.runServer();
      },
      async runServer() { this.serverResult = await this.guarded('server', () => api('tools/server')); },
      // NETBASE-STORE-REMOVED: runNmap
//       async runNmap() {
//         const targets = this.nmapTargets.split(/[\s,]+/).filter(Boolean);
//         this.nmapResult = await this.guarded('nmap', () => api('nmap', {
//           method: 'POST',
//           body: JSON.stringify({ targets, preset: this.nmapPreset, extra: this.nmapExtra ? [this.nmapExtra] : [] }),
//         }));
//       },
      /** Everything the tab in front of you has found, gathered as plain text. */
      resultBundle() {
        const named = (label, value) => (value ? { label, value } : null);
        const parts = {
          devices: () => [named(T('Devices'), this.shownDevices.length ? this.devicesAsText() : null)],
          dns: () => [
            named(T('Records'), this.dnsResult), named(T('Any type, any resolver'), this.dnsQueryResult),
            named(T('Resolver comparison'), this.dnsCompareResult), named(T('Delegation trace'), this.dnsTraceResult),
            named(T('Zone transfer'), this.axfrResult),
          ],
          whois: () => [named(T('Whois'), this.whoisResult), named(T('Free-domain search'), this.availResults.length ? this.availAsText() : null)],
          // NETBASE-STORE-REMOVED: ping and ports results
//           ping: () => [
//             named(T('Ping'), this.pingResult), named(T('Traceroute'), this.traceResult),
//             named(T('TCP ping'), this.tcpPingResult), named('MTU', this.mtuResult),
//           ],
//           ports: () => [named(T('Ports'), this.portResult)],
          tls: () => [
            named(T('Certificate'), this.tlsResult), named(T('TLS versions'), this.tlsVersionsResult),
            named('HTTP', this.httpResult),
          ],
          subnet: () => [
            named(T('Subnet'), this.subnetResult), named(T('Split'), this.splitResult),
            named(T('Aggregate'), this.aggregateResult), named(T('MAC address'), this.macResult),
          ],
          bench: () => [
            named(T('Internet speed'), this.speedResult), named(T('LAN throughput'), this.iperfResult),
            named(T('DNS resolvers'), this.dnsBench), named(T('Where the time goes'), this.timingResult),
            // NETBASE-STORE-REMOVED: path quality result
//             named(T('Path quality'), this.pathResult),
          ],
          mail: () => [
            named(T('Domain policy'), this.mailAudit), named(T('Server test'), this.mailProbeResult),
            named(T('Open relay'), this.relayResult), named(T('Blocklists'), this.blResult),
            named(T('Test message'), this.sendResult), named(T('Mailbox'), this.mailboxResult),
          ],
          files: () => [named(T('Listing'), this.filesData)],
          ssh: () => [
            named(T('SSH'), this.sshResult), named('Telnet', this.telnetResult),
            named(T('Command'), this.sshRunResult),
            named(T('Console'), this.terms.length ? this.terms.map((w) => w.lines.map((l) => l.text).join('\n')).join('\n\n') : null),
          ],
          ntp: () => [named(T('Clock check'), this.ntpResult)],
          // NETBASE-STORE-REMOVED: nmap results
//           nmap: () => [named('nmap', this.nmapResult)],
        };
        const found = (parts[this.tab] ? parts[this.tab]() : []).filter(Boolean);
        if (!found.length) return null;

        const asText = (value) => {
          if (typeof value === 'string') return value;
          // Whois is a conversation with several servers; its own words are
          // worth more than the shape NetBase parsed them into.
          if (value && Array.isArray(value.chain) && value.chain.length) {
            return value.chain.map((step) => '— ' + step.server + ' —\n' + (step.response || '')).join('\n\n');
          }
          if (value && typeof value.output === 'string' && value.output.trim()) {
            const rest = { ...value };
            delete rest.output;
            return value.output.trimEnd() + '\n\n' + JSON.stringify(rest, null, 2);
          }
          return JSON.stringify(value, null, 2);
        };
        const when = new Date();
        const pad = (n) => String(n).padStart(2, '0');
        const stampText = when.getFullYear() + '-' + pad(when.getMonth() + 1) + '-' + pad(when.getDate())
          + ' ' + pad(when.getHours()) + ':' + pad(when.getMinutes());
        const head = 'NetBase — ' + T(this.currentTab.label) + '  (' + stampText + ')';
        const body = found.map((p) => '## ' + p.label + '\n' + asText(p.value)).join('\n\n');
        const file = 'netbase-' + this.tab + '-' + when.getFullYear() + pad(when.getMonth() + 1) + pad(when.getDate())
          + '-' + pad(when.getHours()) + pad(when.getMinutes()) + '.txt';
        return { name: file, text: head + '\n\n' + body + '\n' };
      },
      devicesAsText() {
        // What a person wrote goes with the list, as in the CSV (NCC #34): where it is
        // and the notes — each kept to one cell, so a tab or a line break in a note
        // cannot shift the columns.
        const cell = (v) => String(v == null ? '' : v).replace(/[\t\r\n]+/g, ' ').trim();
        const rows = this.shownDevices.map((d) => [
          d.online ? '●' : '○', d.ip, d.name || '', d.mac || '', this.vendorText(d) || '',
          d.type ? this.typeText(d.type) : '', (d.ports || []).join(' '),
          d.location, d.room, d.mount, d.notes,
        ].map(cell).join('\t'));
        return ['status\tip\tname\tmac\tvendor\ttype\tports\tlocation\troom\tmount\tnotes', ...rows].join('\n');
      },
      /** The free-domain results as text — the rows on screen (after the two
       *  show/hide switches), each as "<mark> <domain>", with a header noting how
       *  many of the total are shown. */
      availAsText() {
        const rows = this.availShown;
        const lines = rows.map((r) => r.mark + '\t' + r.domain + ((r.cls === 'maybe' || r.cls === 'unknown') && r.note ? '\t' + r.note : ''));
        const head = T('{shown} of {total} shown', { shown: rows.length, total: this.availResults.length });
        return head + '\n' + lines.join('\n');
      },
      /** Text onto the clipboard, whichever way this browser allows. */
      async copyText(text, said) {
        if (!text) return;
        await this.toClipboard(text);
        this.note(said || T('Copied'));
      },
      /** The clipboard alone, with nothing said about it anywhere. */
      async toClipboard(text) {
        try {
          await navigator.clipboard.writeText(text);
        } catch (e) {
          // Clipboard permission is not always given; a selection always is.
          const box = document.createElement('textarea');
          box.value = text;
          document.body.appendChild(box);
          box.select();
          document.execCommand('copy');
          box.remove();
        }
      },
      async copyResult() {
        const bundle = this.resultBundle();
        if (bundle) await this.copyText(bundle.text);
      },
      /**
       * Everything known about one device, as lines a person can paste into a
       * ticket or a stock list. The same rows the drawer shows, in the same
       * order, so what is copied is what was on the screen.
       */
      deviceLines(device) {
        if (!device) return [];
        const extra = device.extra || {};
        const rows = [
          [T('Name'), device.label || device.hostname || device.ip],
          [T('IPv4'), device.ip],
          [T('MAC address'), device.mac || ''],
          [T('Vendor'), this.vendorText(device)],
          [T('Reported name'), device.hostname || ''],
          [T('Workgroup'), device.workgroup || ''],
          [T('Type'), device.type ? this.typeText(device.type) : ''],
          [T('Open ports'), (device.ports || []).join(', ')],
          [T('Found by'), (device.sources || []).join(', ')],
          [T('First seen'), stamp(device.firstSeen)],
          [T('Last seen'), stamp(device.lastSeen)],
          ['mDNS', extra.mdns || ''],
          [T('Reverse DNS'), extra.rdns || ''],
          ['SSDP', extra.ssdp || ''],
          ...WHERE_FIELDS.map((f) => [T(f.label), device[f.key] || '']),
          [T('Notes'), device.notes || ''],
        ];
        return rows.filter((r) => String(r[1]).trim() !== '');
      },
      copyDevice(device) {
        const lines = this.deviceLines(device);
        if (!lines.length) return;
        const width = Math.max(...lines.map((r) => r[0].length));
        const text = lines.map((r) => r[0].padEnd(width) + '  ' + r[1]).join('\n');
        this.copyText(text, T('The whole record is on the clipboard'));
      },
      /** One row on its own: the value, not the label, because that is what gets pasted. */
      copyField(label, value) {
        this.copyText(String(value == null ? '' : value).trim(), T('{field} copied', { field: label }));
      },
      /** What the buttons at the right of the title do, by name: the menu a phone has in their place. */
      resultActions() {
        const none = !this.hasResult;
        const out = [];
        if (this.tab === 'devices') {
          if (this.allowed('scan')) out.push({ icon: '✎', label: T('Edit named'), run: () => this.openRegEditor() });
          out.push({ icon: '⤓', label: T('Download as a file') + ' (CSV)', disabled: !this.shownDevices.length, run: () => this.exportCsv() }, { sep: true });
        }
        out.push(
          { icon: '⧉', label: T('Copy'), disabled: none, run: () => this.copyResult() },
          { icon: '⤓', label: T('Download as a file') + (this.tab === 'devices' ? ' (TXT)' : ''), disabled: none, run: () => this.downloadResult() },
          { icon: '💾', label: T('Save it to your Nextcloud files'), disabled: none, run: () => this.saveResultToFiles() },
        );
        return out;
      },
      openResultMenu(event) {
        const r = event.currentTarget.getBoundingClientRect();
        this.ctxmOpen(r.right - 290, r.bottom + 4, '', this.resultActions());
      },
      downloadResult() {
        const bundle = this.resultBundle();
        if (!bundle) return;
        const blob = new Blob([bundle.text], { type: 'text/plain;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = bundle.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      },
      async saveResultToFiles() {
        const bundle = this.resultBundle();
        if (!bundle) return;
        try {
          const saved = await api('save', {
            method: 'POST',
            body: JSON.stringify({ name: bundle.name, content: bundle.text, folder: 'NetBase' }),
          });
          this.note(T('Saved to {path}', { path: saved.path }));
        } catch (e) { this.fail(e); }
      },
      exportCsv() {
        // What a person wrote is part of the list too (NCC #34): the name they gave it,
        // its tags and its notes.
        const head = ['name', 'label', 'hostname', 'ip', 'mac', 'vendor', 'type', 'ports', 'workgroup', 'tags', 'location', 'room', 'mount', 'notes', 'firstSeen', 'lastSeen', 'online'];
        const rows = this.shownDevices.map((d) => [
          d.name, d.label, d.hostname, d.ip, d.mac, this.vendorText(d), d.type, d.ports.join(' '), d.workgroup,
          (d.tags || []).join(' '), d.location, d.room, d.mount, d.notes, stamp(d.firstSeen), stamp(d.lastSeen), d.online ? 'yes' : 'no',
        ]);
        // A name a device gave itself ("=HYPERLINK(...)") must not become a formula when the
        // file is opened in a spreadsheet (review C8).
        const esc = (v) => {
          let t = String(v == null ? '' : v);
          if (/^[=+\-@\t\r]/.test(t)) t = "'" + t;
          return '"' + t.replace(/"/g, '""') + '"';
        };
        const csv = [head, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
        const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'netbase-devices.csv';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      },
    },
    watch: {
      scanTargets() { this.queueAdvice(); },
      pace() { this.queueAdvice(); },
      scanWhat() { this.queueAdvice(); },
      // A well-known port already says which protocol it speaks, so the
      // choice is made for the person typing — and left editable.
      openPort(value) {
        const scheme = WEB_PORTS[Number(value)];
        if (scheme) this.openScheme = scheme;
      },
      // Each device gets an empty box rather than the last one's number.
      // Only when it is a different device. Re-reading the list hands back a
      // fresh object for the same row, and clearing the panel on that would
      // wipe the answer the moment it arrived.
      selected(now, before) {
        if (now && before && now.id === before.id) return;
        this.openPort = ''; this.openScheme = 'http';
        // A search still going belongs to its own device, which shows it again.
        if (!this.deep.busy && !(now && now.id === this.deep.id)) this.deep = { id: 0, busy: '', percent: 0, note: '', pages: [] };
      },
      // The registry is bundled and the answer is local, so there is no reason
      // to make anyone press a button once the prefix is there.
      macQuery(value) {
        clearTimeout(this.macTimer);
        if (value.length < 6) { this.macResult = null; return; }
        this.macTimer = setTimeout(() => this.runMac(), 250);
      },
      tab(value) {
        // A notice belongs to the tool that raised it. Leaving a tab clears it,
        // so a result or an error from one tool is never left sitting over
        // another — and "scan finished" does not follow the eye onto Whois.
        clearTimeout(this.noteTimer);
        this.banner = null;
        // Saved connections are shared by the mail and file tabs; fetch them the
        // first time either one is opened.
        if (value === 'whois') this.loadAvailTiers();
        if ((value === 'files' || value === 'mail' || value === 'ssh' || (value === 'bench' && this.allowed('files'))) && !this.connections.length) this.loadConnections();
        if (value === 'files' && this.filesConn && !this.filesData) this.browse('');
        // Polling counters from a tab nobody is looking at is just noise.
        if (value !== 'bench' && this.liveTimer) this.toggleLive();
      },
    },
    unmounted() {
      if (this.liveTimer) clearInterval(this.liveTimer);
      window.removeEventListener('message', this.onWindowMessage);
      window.removeEventListener('resize', this.onViewportResize);
      LOW_TOUCH.removeEventListener('change', this.onViewportResize);
      const root = document.getElementById('netbase-root');
      if (root) root.removeEventListener('contextmenu', this.onRootCtxMenu);
      if (root) for (const ev of ROOT_ACTIONS) root.removeEventListener(ev, this.onRootAction, true);
      window.removeEventListener('keydown', this.onCtxKey);
      window.removeEventListener('scroll', this.ctxmClose, true);
    },
    mounted() {
      rootProxy = this;
      // The sort column and direction the person last chose for the device list.
      try {
        const s = JSON.parse(localStorage.getItem('netbase.sort') || 'null');
        if (s && s.key) { this.sortKey = String(s.key); this.sortDir = s.dir === -1 ? -1 : 1; }
      } catch (e) { /* private window or nothing saved */ }
      window.addEventListener('message', this.onWindowMessage);
      window.addEventListener('resize', this.onViewportResize);
      // Safari answers with the old value while it is still resizing.
      LOW_TOUCH.addEventListener('change', this.onViewportResize);
      const root = document.getElementById('netbase-root');
      // The right button is NetBase's own everywhere inside the app (the terminal
      // keeps its own); Escape or a scroll puts the menu away.
      if (root) root.addEventListener('contextmenu', this.onRootCtxMenu);
      // A button pressed, Enter in a field, a choice in a list or a drop starts
      // the next task; see onRootAction.
      if (root) for (const ev of ROOT_ACTIONS) root.addEventListener(ev, this.onRootAction, true);
      window.addEventListener('keydown', this.onCtxKey);
      window.addEventListener('scroll', this.ctxmClose, true);
      if (root && root.dataset.theme) this.settings.theme = root.dataset.theme;
      this.applyTheme();
      this.watchNcTheme();
      this.load();
      this.aiLoad();
    },
  });

  const mount = () => {
    const el = document.getElementById('netbase-root');
    if (el) app.mount(el);
  };
  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', mount); } else { mount(); }
}());
