<?php

declare(strict_types=1);

return [
	'routes' => [
		['name' => 'page#index', 'url' => '/', 'verb' => 'GET'],

		// a device's own web interface, served on this origin so it can be shown
		// in a window; the path mirrors the device's so relative links work
		['name' => 'api#saveResult', 'url' => '/api/save', 'verb' => 'POST'],
		['name' => 'api#proxyTicket', 'url' => '/api/proxy/ticket', 'verb' => 'POST'],
		['name' => 'api#proxyShown', 'url' => '/api/proxy/shown', 'verb' => 'POST'],
		// Compatibility mode for one device (administrators).
		['name' => 'api#proxyCompatOn', 'url' => '/api/proxy/compat', 'verb' => 'POST'],
		['name' => 'api#proxyCompatOff', 'url' => '/api/proxy/compat', 'verb' => 'DELETE'],
		// A device window's Diagnose button: start, and finish with what was seen.
		['name' => 'api#deviceDiag', 'url' => '/api/proxy/diag', 'verb' => 'POST'],
		['name' => 'proxy#open', 'url' => '/proxy/{token}/{path}', 'verb' => 'GET', 'requirements' => ['path' => '.*'], 'defaults' => ['path' => '']],
		['name' => 'proxy#open', 'url' => '/proxy/{token}/{path}', 'verb' => 'POST', 'postfix' => 'post', 'requirements' => ['path' => '.*'], 'defaults' => ['path' => '']],
		// A device page may speak any method its own interface uses.
		['name' => 'proxy#open', 'url' => '/proxy/{token}/{path}', 'verb' => 'PUT', 'postfix' => 'put', 'requirements' => ['path' => '.*'], 'defaults' => ['path' => '']],
		['name' => 'proxy#open', 'url' => '/proxy/{token}/{path}', 'verb' => 'PATCH', 'postfix' => 'patch', 'requirements' => ['path' => '.*'], 'defaults' => ['path' => '']],
		['name' => 'proxy#open', 'url' => '/proxy/{token}/{path}', 'verb' => 'DELETE', 'postfix' => 'delete', 'requirements' => ['path' => '.*'], 'defaults' => ['path' => '']],
		['name' => 'proxy#open', 'url' => '/proxy/{token}/{path}', 'verb' => 'HEAD', 'postfix' => 'head', 'requirements' => ['path' => '.*'], 'defaults' => ['path' => '']],
		['name' => 'proxy#open', 'url' => '/proxy/{token}/{path}', 'verb' => 'OPTIONS', 'postfix' => 'options', 'requirements' => ['path' => '.*'], 'defaults' => ['path' => '']],

		// the AI assistant, through AI-Hub (modelled on EditBase, 2026-10-04)
		['name' => 'ai#status', 'url' => '/api/ai/status', 'verb' => 'GET'],
		['name' => 'ai#ask', 'url' => '/api/ai/ask', 'verb' => 'POST'],
		['name' => 'ai#result', 'url' => '/api/ai/result/{id}', 'verb' => 'GET'],
		['name' => 'ai#forget', 'url' => '/api/ai/forget', 'verb' => 'POST'],
		['name' => 'ai#saveAdmin', 'url' => '/api/ai/admin', 'verb' => 'POST'],
		['name' => 'ai#saveWidth', 'url' => '/api/ai/width', 'verb' => 'POST'],

		// status & settings
		['name' => 'api#status', 'url' => '/api/status', 'verb' => 'GET'],
		['name' => 'api#getSettings', 'url' => '/api/settings', 'verb' => 'GET'],
		['name' => 'api#setSettings', 'url' => '/api/settings', 'verb' => 'POST'],
		['name' => 'api#saveWake', 'url' => '/api/settings/wake', 'verb' => 'POST'],

		// languages
		['name' => 'api#getI18n', 'url' => '/api/i18n/{lang}', 'verb' => 'GET'],

		// device inventory
		['name' => 'api#devices', 'url' => '/api/devices', 'verb' => 'GET'],
		// Add one device by its address, for one a scan cannot find (no port
		// open to probe, or NetBase in a container that sees only its bridge).
		['name' => 'api#addDevice', 'url' => '/api/devices', 'verb' => 'POST'],
		['name' => 'api#updateDevice', 'url' => '/api/devices/{id}', 'verb' => 'PATCH'],
		['name' => 'api#deleteDevice', 'url' => '/api/devices/{id}', 'verb' => 'DELETE'],
		// Ping one device from the list. The device is named by its id, not by
		// an address, so there is no way to aim this anywhere but at a row the
		// list already holds — and the service refuses anything off-link.
		['name' => 'api#pingDevice', 'url' => '/api/devices/{id}/ping', 'verb' => 'POST'],

		// scanning
		['name' => 'api#scanAdvice', 'url' => '/api/scan/advice', 'verb' => 'GET'],
		['name' => 'api#scanStart', 'url' => '/api/scan', 'verb' => 'POST'],
		['name' => 'api#scanStep', 'url' => '/api/scan/{id}/step', 'verb' => 'POST'],
		['name' => 'api#scanCancel', 'url' => '/api/scan/{id}', 'verb' => 'DELETE'],
		['name' => 'api#scanHistory', 'url' => '/api/scans', 'verb' => 'GET'],
		['name' => 'api#arpFlush', 'url' => '/api/arp-flush', 'verb' => 'POST'],
		['name' => 'api#diagnose', 'url' => '/api/diagnose', 'verb' => 'POST'],

		// tools
		['name' => 'api#whois', 'url' => '/api/tools/whois', 'verb' => 'GET'],
		['name' => 'api#availTiers', 'url' => '/api/tools/avail-tiers', 'verb' => 'GET'],
		['name' => 'api#availCheck', 'url' => '/api/tools/avail-check', 'verb' => 'GET'],
		['name' => 'api#dns', 'url' => '/api/tools/dns', 'verb' => 'GET'],
		['name' => 'api#reverse', 'url' => '/api/tools/reverse', 'verb' => 'GET'],
		// NETBASE-STORE-REMOVED: ping, traceroute and the port check
// 		['name' => 'api#ping', 'url' => '/api/tools/ping', 'verb' => 'GET'],
// 		['name' => 'api#traceroute', 'url' => '/api/tools/traceroute', 'verb' => 'GET'],
// 		['name' => 'api#ports', 'url' => '/api/tools/ports', 'verb' => 'GET'],
		['name' => 'api#tls', 'url' => '/api/tools/tls', 'verb' => 'GET'],
		['name' => 'api#http', 'url' => '/api/tools/http', 'verb' => 'GET'],
		['name' => 'api#subnet', 'url' => '/api/tools/subnet', 'verb' => 'GET'],
		['name' => 'api#macLookup', 'url' => '/api/tools/mac', 'verb' => 'GET'],
		['name' => 'api#wol', 'url' => '/api/tools/wol', 'verb' => 'POST'],
		['name' => 'api#serverInfo', 'url' => '/api/tools/server', 'verb' => 'GET'],

		// benchmarks
		['name' => 'api#counters', 'url' => '/api/bench/counters', 'verb' => 'GET'],
		['name' => 'api#speedTest', 'url' => '/api/bench/speedtest', 'verb' => 'POST'],
		['name' => 'api#dnsBenchmark', 'url' => '/api/bench/dns', 'verb' => 'GET'],
		['name' => 'api#httpTiming', 'url' => '/api/bench/http', 'verb' => 'GET'],
		['name' => 'api#iperf', 'url' => '/api/bench/iperf', 'verb' => 'POST'],
		// NETBASE-STORE-REMOVED: path quality (mtr)
// 		['name' => 'api#pathQuality', 'url' => '/api/tools/path', 'verb' => 'GET'],

		// requirements
		['name' => 'api#requirements', 'url' => '/api/requirements', 'verb' => 'GET'],

		// saved connections (FTP / SFTP / mail accounts)
		['name' => 'api#connections', 'url' => '/api/connections', 'verb' => 'GET'],
		['name' => 'api#saveConnection', 'url' => '/api/connections', 'verb' => 'POST'],
		['name' => 'api#updateConnection', 'url' => '/api/connections/{id}', 'verb' => 'PUT'],
		['name' => 'api#deleteConnection', 'url' => '/api/connections/{id}', 'verb' => 'DELETE'],
		['name' => 'api#testConnection', 'url' => '/api/connections/{id}/test', 'verb' => 'POST'],
		// Connections live in RegiBase, in a collection the account owns. These
		// say where that is, which field means what, and carry the master
		// password that unseals them — for this browser session only.
		['name' => 'api#connSetup', 'url' => '/api/connections/setup', 'verb' => 'GET'],
		['name' => 'api#connUnlock', 'url' => '/api/connections/unlock', 'verb' => 'POST'],
		['name' => 'api#connLock', 'url' => '/api/connections/lock', 'verb' => 'POST'],
		['name' => 'api#connMapping', 'url' => '/api/connections/mapping', 'verb' => 'POST'],
		['name' => 'api#connCollection', 'url' => '/api/connections/collection', 'verb' => 'POST'],

		// the user's own Nextcloud files, for the picker
		['name' => 'api#nextcloudFiles', 'url' => '/api/nc-files', 'verb' => 'GET'],
		['name' => 'api#ncFilesOp', 'url' => '/api/nc-files/op', 'verb' => 'POST'],

		// file transfer
		// Listing and reading go by POST like the rest: the one-off connection's
		// password and the sudo password travel in the body, where a GET put
		// them in the address and so in the web server's access log and the
		// browser's history (review 2026-10-04, high 1).
		['name' => 'api#filesList', 'url' => '/api/files/list', 'verb' => 'POST'],
		['name' => 'api#filesDownload', 'url' => '/api/files/download', 'verb' => 'POST'],
		['name' => 'api#filesUpload', 'url' => '/api/files/upload', 'verb' => 'POST'],
		['name' => 'api#filesManage', 'url' => '/api/files/manage', 'verb' => 'POST'],
		['name' => 'api#filesOp', 'url' => '/api/files/op', 'verb' => 'POST'],
		['name' => 'api#benchTransfer', 'url' => '/api/bench/transfer', 'verb' => 'POST'],
		// A transfer, reported while it runs, so the browser can draw a bar
		// rather than a spinner that says nothing.
		['name' => 'api#filesTransfer', 'url' => '/api/files/transfer', 'verb' => 'POST'],
		// Reading a file is a POST under its own address, since /api/files/text
		// by POST is already the save (same reason as the listing above).
		['name' => 'api#filesText', 'url' => '/api/files/read', 'verb' => 'POST'],
		['name' => 'api#filesSaveText', 'url' => '/api/files/text', 'verb' => 'POST'],

		// mail
		['name' => 'api#mailAudit', 'url' => '/api/mail/audit', 'verb' => 'GET'],
		['name' => 'api#mailProbe', 'url' => '/api/mail/probe', 'verb' => 'GET'],
		['name' => 'api#mailBlocklist', 'url' => '/api/mail/blocklist', 'verb' => 'GET'],
		['name' => 'api#mailRelayTest', 'url' => '/api/mail/relay', 'verb' => 'POST'],
		['name' => 'api#mailSend', 'url' => '/api/mail/send', 'verb' => 'POST'],
		['name' => 'api#mailLogin', 'url' => '/api/mail/login', 'verb' => 'POST'],
		['name' => 'api#mailMessages', 'url' => '/api/mail/messages', 'verb' => 'POST'],
		['name' => 'api#mailMessage', 'url' => '/api/mail/message', 'verb' => 'POST'],
		['name' => 'api#mailAttachment', 'url' => '/api/mail/attachment', 'verb' => 'POST'],
		['name' => 'api#mailCompose', 'url' => '/api/mail/compose', 'verb' => 'POST'],
		['name' => 'api#mailAction', 'url' => '/api/mail/action', 'verb' => 'POST'],

		// device web page preview
		['name' => 'api#preview', 'url' => '/api/preview', 'verb' => 'GET'],
		// a picture of the page a device window is showing
		['name' => 'api#windowShot', 'url' => '/api/window/shot', 'verb' => 'GET'],
		// one device, asked about itself
		['name' => 'api#devicePorts', 'url' => '/api/device/ports', 'verb' => 'POST'],
		['name' => 'api#deviceWeb', 'url' => '/api/device/web', 'verb' => 'POST'],

		// SSH commands
		['name' => 'api#sshRun', 'url' => '/api/ssh/run', 'verb' => 'POST'],
		['name' => 'api#sshPreset', 'url' => '/api/ssh/preset', 'verb' => 'POST'],
		['name' => 'api#sshShell', 'url' => '/api/ssh/shell', 'verb' => 'POST'],
		// A terminal: one long request holds the connection and streams what
		// the server says; the other three carry keystrokes, a new window
		// shape, and the decision to hang up.
		['name' => 'api#ptyOpen', 'url' => '/api/ssh/pty', 'verb' => 'POST'],
		['name' => 'api#ptyType', 'url' => '/api/ssh/pty/type', 'verb' => 'POST'],
		['name' => 'api#ptySize', 'url' => '/api/ssh/pty/size', 'verb' => 'POST'],
		['name' => 'api#ptyClose', 'url' => '/api/ssh/pty/close', 'verb' => 'POST'],

		// A shell on this server itself. Opening it is gated: administrators
		// only, and on an online instance a six-digit code emailed to the
		// administrator has to be typed back first. The terminal that follows
		// is the same streaming design as the SSH one above.
		// The speed test, reported while it runs so the browser can draw it.
		['name' => 'api#speedTestLive', 'url' => '/api/bench/speedtest-live', 'verb' => 'POST'],

		// A font this server has, handed to the browser so a terminal can be
		// drawn in it. The id comes from the list; a path never does.
		['name' => 'api#font', 'url' => '/api/font/{id}', 'verb' => 'GET'],

		['name' => 'api#shellBegin', 'url' => '/api/shell/begin', 'verb' => 'POST'],
		['name' => 'api#shellVerify', 'url' => '/api/shell/verify', 'verb' => 'POST'],
		['name' => 'api#shellOpen', 'url' => '/api/shell/pty', 'verb' => 'POST'],
		['name' => 'api#shellType', 'url' => '/api/shell/pty/type', 'verb' => 'POST'],
		['name' => 'api#shellSize', 'url' => '/api/shell/pty/size', 'verb' => 'POST'],
		['name' => 'api#shellClose', 'url' => '/api/shell/pty/close', 'verb' => 'POST'],

		// What was done in a terminal, read back afterwards. Recording is off
		// until somebody says how many steps to keep, and what is kept belongs
		// to the account that did the work — there is no reading anyone else's.
		['name' => 'api#termLogSessions', 'url' => '/api/termlog', 'verb' => 'GET'],
		['name' => 'api#termLogRead', 'url' => '/api/termlog/read', 'verb' => 'GET'],
		['name' => 'api#termLogForget', 'url' => '/api/termlog/forget', 'verb' => 'POST'],

		// DNS in depth
		['name' => 'api#dnsQuery', 'url' => '/api/dns/query', 'verb' => 'GET'],
		['name' => 'api#dnsCompare', 'url' => '/api/dns/compare', 'verb' => 'GET'],
		['name' => 'api#dnsTrace', 'url' => '/api/dns/trace', 'verb' => 'GET'],
		['name' => 'api#dnsZoneTransfer', 'url' => '/api/dns/axfr', 'verb' => 'GET'],

		// deeper checks on the existing tools
		['name' => 'api#tlsVersions', 'url' => '/api/tools/tls-versions', 'verb' => 'GET'],
		// NETBASE-STORE-REMOVED: TCP ping and path MTU
// 		['name' => 'api#tcpPing', 'url' => '/api/tools/tcp-ping', 'verb' => 'GET'],
// 		['name' => 'api#mtuDiscover', 'url' => '/api/tools/mtu', 'verb' => 'GET'],
		['name' => 'api#subnetSplit', 'url' => '/api/tools/subnet-split', 'verb' => 'GET'],
		['name' => 'api#subnetAggregate', 'url' => '/api/tools/subnet-aggregate', 'verb' => 'GET'],

		// service probes
		['name' => 'api#probeSsh', 'url' => '/api/probe/ssh', 'verb' => 'GET'],
		['name' => 'api#probeTelnet', 'url' => '/api/probe/telnet', 'verb' => 'GET'],
		// a line typed at a device over telnet
		['name' => 'api#telnetRun', 'url' => '/api/telnet/run', 'verb' => 'POST'],
		['name' => 'api#probeNtp', 'url' => '/api/probe/ntp', 'verb' => 'GET'],

		// NETBASE-STORE-REMOVED: nmap
// 		// nmap
// 		['name' => 'api#nmapScan', 'url' => '/api/nmap', 'verb' => 'POST'],
	],
];
