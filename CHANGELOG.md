# Changelog

All notable changes to NetBase are documented here.

## 0.9.33 — 2026-12-28

Devices in groups, and a clearer view of what each device is and where it is.

### Added

- The list and the cards of devices can be grouped by type, place, room, or where they are installed. Each group has a heading with an icon and the number of devices.
- The list can also be sorted by place, room, and where the device is installed.

### Improved

- Type, place, room, and where a device is installed are shown as labels with icons. In the list they are beside the name. On a card, the type is in a band at the top, and the cards are a little taller.

### Fixed

- Three type names were misspelled in Japanese.

## 0.9.32 — 2026-12-28

Device windows: a menu that opened new browser windows, and a "Loading…" that kept coming back.

### Fixed

- On some devices whose page is built from frames, a click in the menu opened a new browser window. The page now opens in the frame beside the menu. Seen on a Buffalo switch (BSL-WS-G2116M).
- "Loading…" no longer covers a device's page each time the page reloads something by itself, which the same switch does every ten seconds. It is still shown after a click.

### Improved

- The bar about compatibility mode takes less room, and is blue instead of yellow.

## 0.9.31 — 2026-12-27

Photos for the AI assistant, taken with a phone, and a better screen on a tablet. Nothing changes on a computer.

### Added

- On a smartphone or tablet, the AI assistant has a button to choose photos, up to four at a time.
- On a tablet, each device and file has a ⋯ button that opens its menu, as on a smartphone.

### Fixed

- On a tablet, windows open where all of them can be seen. Their close button could be off the right edge of the screen.
- On a tablet, the list of devices and the files fit the screen. A long file name goes on in a second line.
- On a tablet held sideways, the list of tools waits behind ☰ while the AI assistant is open, and leaves its room to the work.

## 0.9.30 — 2026-12-26

The menu of a device can be opened on every smartphone. Nothing changes on a computer's full-size window.

### Added

- **Devices:** on a smartphone, each device has a ⋯ button, in the list and on the cards. It opens the menu that a right-click opens on a computer, with "Ping this device". An iPhone had no way to this menu.

### Fixed

- The AI assistant no longer speaks of Ctrl+V and dragging on a smartphone or tablet.

## 0.9.29 — 2026-12-26

NetBase on a smartphone: easier to read and to use, upright and on its side. Nothing changes on a computer's full-size window.

### Improved

- **The list of devices is on the screen.** The settings of the scan filled it, and no device was to be seen. They are folded away under "⚙ Settings", with "Clear the ARP table", what to scan and "Add by address". Each device has its name, addresses and open ports in view, and the ports are large enough for a finger.
- **Files:** each file has a ⋯ button for what a right-click does on a computer, and shows its size and date.
- **Buttons that were off the screen** are on it: "Open" and "Delete" of the recorded sessions, and the fields for editing the devices with a name.
- **The buttons at the top** are in one ⋯ menu, with their names. Two of them had the same icon.
- **On its side,** dialogs fill the screen and the menu shows all tools at once.
- **Mail:** the message opened comes into view. It was below the list.
- Buttons and fields are larger, and an iPhone no longer enlarges the page when a field is touched.
- **Administration settings:** the explanations have the width of the screen.

## 0.9.28 — 2026-12-25

### Fixed

- **Sign-in page of FortiGate firewalls:** it said that the page was not found. It is shown.

## 0.9.27 — 2026-12-25

Fixes for the windows of devices, and for passwords, mail and checks. **Please update.**

### Security

- Security fixes.

### Fixed

- **Device windows: a "no" is a no.** Where a device's page asked first ("Restart now?") and the button opened another part of the window, the answer "Cancel" was not heeded and the page went on.
- **Device windows: links and buttons that had done nothing since 0.9.26 work again,** and more pages are shown whole without compatibility mode. Pages made of frames, pages with addresses of their own and pages with a panel of ports are drawn as they are without NetBase. The help texts of ASUS routers appear.
- **Passwords kept in RegiBase.** They are read and saved correctly in a collection shared together with its passwords, and after the master password was changed NetBase asks for it again. Before, a password saved in either case could not be opened any more. Changing the type of a saved connection keeps its values.
- **File transfer.** Over SCP, files whose names hold certain characters, among them the kanji 内, 共, 全, 先 and 入, are listed with their whole names; they were missing from the list or shown with a name cut short. A transfer that breaks off at the server is shown as failed. An archive that was cut short is no longer opened as if it were whole, and a .bz2 made by several processors is read to its end.
- **Mail.** A search with very many hits no longer leaves out the newest. Names with a comma stay with their address, a message without a header of its own keeps its first paragraph, and a notice sent ahead of the answer is not taken for a refused sign-in.
- **Checks that said more than they knew.** A blocklist, name server, time server or registry that does not answer is said to give no answer, instead of being counted as "not listed", "different", "correct" or "free". SPF records that point to another one are followed, and DKIM keys without a version are found.
- **Calculators.** `10.0.0.0/255.255.255.0` is understood, `10.0.0.0/` is no longer every address, and combining a range that starts at 0.0.0.0 gives that range.
- **Scanning.** A device with a great many open ports no longer ends the scan. `occ netbase:scan` lists only what it scanned, and returns an error when the scan breaks off. It no longer leaves a warning in the log.
- **PHP 8.1 and 8.2:** tools that run a command on the server reported a failure every time, and the speed test stopped at the upload.

## 0.9.26 — 2026-12-23

Security fixes, and fixes for file transfer, mail and scanning. **Please update.**

**Before you update:** a device's page now runs apart from Nextcloud. Pages built from frames (some older routers, switches and printers) stay empty until an administrator turns on **compatibility mode** for that device; the window says so and has the button. Turn it on only for a device you trust: its page can then act with the Nextcloud permissions of whoever opens it.

### Security

- Security fixes. phpseclib is now 3.0.60.

### Changed

- **Device windows.** A link to another device asks before it is opened. A page that tries to leave the window is brought back, and NetBase says so. Passwords, cookies and page data NetBase remembers for a device are dropped when it has not been opened for 90 days. A window ends as soon as the account is disabled or may no longer use the tool. A saved picture of a page no longer shows parts loaded from other sites.
- **Turning on compatibility mode, and changing how Wake-on-LAN is sent (the method or the command),** ask for the administrator's password. Waking a device asks for nothing, as before.
- **Opening a shell from a public address** always needs the code sent by e-mail.
- **File transfer.** Renaming to a name that is already taken is refused. Replacing a file in Nextcloud needs room for the old and the new one together, and is refused before it starts if there is not enough.
- **Terminal.** Several pasted lines wait for Enter, in shells that support it.
- Forgetting a device, and closing an editor with unsaved changes, ask first. Choosing another mail account closes the open mailbox. A scan that has not moved for five minutes is ended.

### Fixed

- **A transfer that broke off, or did not fit on the disk, was shown as done.** What arrived is now compared with what was sent, and the file that was to be replaced is kept when the new one is not complete. Files that could not be read are counted when a folder is downloaded as a ZIP.
- **Deleting, moving, replying, saving and changing owners could reach the wrong place** when another server, account or folder was chosen in the meantime. They now go to the one the list was read from.
- **A stopped or broken-off scan left devices offline** that it had not looked at yet. They are online again, and one lost request no longer ends a scan.
- **Device windows.** Scripts and stylesheets a device sends without a type, or as plain text, work (a Canon PRO-10 here). Links to an address that begins like the device's own (192.168.1.1 and 192.168.1.10) are told apart. Background pictures are shown. Servers whose addresses contain `/index.php/` work.
- **Saving the list of named devices** says which ones could not be saved, and no longer overwrites what somebody else changed meanwhile.

## 0.9.25 — 2026-12-19

An unnamed Buffalo access point is recognised as one.

### Fixed

- **A Buffalo WAPM-1266R (and kin) with no name given was listed as a "Server".** A routine scan sees SSH, telnet and a web page on it (its management page on port 22401 is outside the common list), and with nothing else to go by it fell through to "Server" on the open SSH port; only a name typed in ("WAPM-1266R") made it an access point. A Buffalo device with SSH and telnet and a web page, and with no DNS service (a router), file sharing (a NAS) or SNMP (a managed switch), is now an access point. A type picked by hand is, as always, left alone.

## 0.9.24 — 2026-12-18

A sweep of a large range no longer overflows the kernel's neighbour table, so a device that answers ARP but is never talked to is listed; the hint before a sweep says how long it takes.

### Added

- **The hint before a sweep says how long it takes.** Under the scan settings, as soon as the range is typed (or the speed changed), a sweep that takes more than a minute shows how long — about 6 minutes for a /16 on the usual neighbour table of 1024 entries — and what an administrator can run to make it quicker (a larger table). It replaces the old warning ("the kernel will log overflow warnings"), which was no longer true and appeared only once the scan had begun. In all 22 languages.
- **A sweep that could not ask for every address says so.** If the kernel's neighbour table stayed full even after the slice was done again, the notice that ends the scan tells how many addresses may not have been asked for, and suggests scanning again or enlarging the table. Before, this was in the diagnosis only.

### Fixed

- **A sweep of a /16 listed hardly more than the gateway.** NetBase probed 1500 addresses a second in slices of 512. An address that does not answer keeps its entry in the kernel's neighbour table for about 3.4 seconds, so five thousand entries were wanted at once where the usual limit is 1024: the kernel found the table full tens of thousands of times, threw out entries before they could be read and did not ask for the addresses that found no room. Here a second router of the same make, idle and never talked to, was never listed. A slice now takes at most 40 % of the table, the sweep keeps to the pace the table drains at (75 % of it over those 3.4 seconds; with the usual limit a /16 takes about five minutes, with a larger one it is as quick as before), and a slice that still finds the table full is done again, smaller, after the kernel has taken the failed entries back; the diagnosis says when the table stayed full. The hint is still there: a larger table (`net.ipv4.neigh.default.gc_thresh3`) makes a big sweep quicker.
- **A printer's network chip dropped the ARP requests of a sweep.** They went out 256 at a time; a Brother printer here answered none of them, not even the retries, which the kernel sends bunched the same way. Sent 64 at a time it answered only the retry, a second late; sent 16 at a time, it answered the first request. They now go out 16 at a time. A device already on file was found anyway by the connection test that follows a sweep; one not yet on file was missed.

## 0.9.23 — 2026-12-16

The device search also finds a device by its type (GitHub issue #7).

### Added

- **Search by device type.** The search box above the devices now also matches the type: its code (`printer`), the name the page shows for it in your language (`Drucker`), and, for a custom type, its own text. The hint in the box says so ("Filter by name, IP, MAC, vendor or type"), in all 22 languages. Thanks to phantomias42 for the suggestion.

## 0.9.22 — 2026-12-02

A card's note shows once when you point at it (GitHub issue #5).

### Fixed

- **In card view, pointing at a note (📝) or a place (📍) showed it twice.** The card opens its own popup with the whole note, and the line also carried the browser's tooltip, which appeared on top of the popup. The lines on a card no longer carry the tooltip; the popup shows them in full, as before. The list view keeps the tooltip, since it has no popup.

## 0.9.21 — 2026-11-20

The record of a diagnosed scan keeps its promise, and can be kept across pages (GitHub issue #4).

### Fixed

- **The record of a diagnosed scan ("What the scan did") held device names and whole MAC addresses, though it says it holds neither.** Lines added since 0.9.14 (a container back under a new MAC address, a row taken back by its name, the names asked of new devices) wrote them out, and the record is made to be pasted into a report. Device names now show as labels (name-1, name-2 …), the same label for the same name all through one record, and a MAC address shows only its first three bytes (06:75:9b:xx:xx:xx), which is what tells a random address from a real one. The page's own texts now say so.

### Added

- **Settings > Diagnose the scan: "Keep the last scan record while I visit other pages".** The record is shown once, when the scan ends, and was lost as soon as you went to another page of Nextcloud and came back. Switched on, it is kept in this browser tab (session storage) until the tab is closed, and the "What the scan did" button opens it again. It stays in this browser, never on the server, under your user name, and is cleared when the option is switched off. Off unless you switch it on.

## 0.9.20 — 2026-11-20

The record of a diagnosed scan can no longer be lost by a stray click (GitHub issue #4).

### Fixed

- **The "What the scan did" window closed when you clicked outside it, and there was no way to get it back.** It is shown once, when the scan ends, so a click beside it (or a selection dragged past the edge of the text) before you had copied it meant running the scan again. It now closes only with its Close button or the cross. After "Diagnose the scan", a "What the scan did" button next to the option opens the last record again, until the page is loaded again.

## 0.9.19 — 2026-11-19

The gateway keeps its ports when its MAC address changes (GitHub issue #4).

### Fixed

- **The gateway lost its ports at a refresh, until the next port scan.** A Docker network's gateway (the address this server leaves by) can show up under a new MAC address and, having no name, was not told from a new device by its name: its row was folded into a new one, and only what a person wrote on it (notes, picked type) went along. Its ports and its first sighting now go with it too. If another router has taken the address, the next port scan replaces the ports.

## 0.9.18 — 2026-11-18

A container comes back with its ports after a restart that shuffled the addresses (GitHub issue #4).

### Fixed

- **After a reboot that shuffled the containers' addresses, a container could come back with no ports until the next port scan.** When its row was taken back by its name, only what a person wrote on it (name, notes, picked type) went with it. Its ports and its first sighting now go with it too, also when nothing was written on the row. A machine that merely took over the address keeps nothing of the old one.

## 0.9.17 — 2026-11-11

Containers keep what was written on them when a restart moves them to other addresses (GitHub issue #3).

### Fixed

- **A container lost its type picked by hand, its notes and its name when Nextcloud took its address.** When the Nextcloud container started again on an address another container had held, NetBase wrote this server's own row over that container's row: the type, the notes and the name went to this server, and the container came back as a new device with a guessed type ("Server machine"). This server's row now moves with it, and never takes the row of a device with another MAC address.
- **A container that started again on a free address showed twice.** Its row stayed on the old address, offline, and a new, unnamed row appeared on the new one. When a device with a random MAC address turns up on a new address, NetBase now asks for its name; a device with the same name whose old MAC address is no longer in the ARP table is the same device, and its row moves to the new address. If the old MAC address still shows in the ARP table right after the restart, the two rows become one at the next scan.
- **This server's row stayed on an address it had left**, shown as online.

（日本語）
再起動でコンテナのアドレスが変わっても、書き込んだ内容がそのコンテナに残るようにしました（GitHub の Issue #3）。

### 修正

- **Nextcloud が別のコンテナのアドレスを使うと、そのコンテナの手で選んだ種類・メモ・名前が失われていました。** Nextcloud のコンテナが、別のコンテナが使っていたアドレスで起動し直すと、NetBase はそのコンテナの行を、このサーバー自身の行で上書きしていました。種類・メモ・名前はこのサーバーの行に移り、コンテナは種類を推測された（「Server machine」など）新しい機器として現れていました。このサーバーの行はサーバーと一緒に移るようにし、MAC アドレスの違う機器の行を取らないようにしました。
- **空いていたアドレスで起動し直したコンテナが、2 つの行に分かれていました。** 元の行は古いアドレスにオフラインのまま残り、新しいアドレスには名前のない行ができていました。乱数の MAC アドレスの機器が新しいアドレスに現れたら、名前を問い合わせるようにしました。同じ名前で、古い MAC アドレスが ARP テーブルから消えている機器は同じ機器とみなし、その行を新しいアドレスへ移します。再起動の直後で古い MAC アドレスが ARP テーブルにまだ残っている場合は、次のスキャンで 2 つの行を 1 つにまとめます。
- **このサーバーの行が、離れたアドレスに残り**、オンラインとして表示されていました。

## 0.9.16 — 2026-11-10

### Added

- **Environment report, for problem reports.** The admin settings have a new "Environment report" section, and there is a command, `occ netbase:diagnose`. The report shows what the server runs in (native, Docker, Podman, AIO, snap), which networks it sees, what it may do (programs, sockets, capabilities), the ARP table now, and the state of the device records. Made again after restarting containers, it also shows what changed between the two reports: a new MAC address under the same name, an address now held by another device, a name that moved to another address. The last part says whether what is seen comes from how containers behave or points to a fault of NetBase. Nothing is scanned or changed. The last half of MAC addresses and public addresses is hidden unless you choose otherwise, so the report can be pasted into a GitHub issue as it is. Administrators only.

（日本語）

### 追加

- **問題の報告に付ける「環境の報告」。** 管理者設定に「環境の報告」の欄を足し、コマンド `occ netbase:diagnose` も用意しました。報告には、サーバーが動いている環境（ネイティブ・Docker・Podman・AIO・snap）、見えているネットワーク、できること（使えるプログラム・ソケット・権限）、今の ARP テーブル、機器の記録の状態が出ます。コンテナを起動し直した後にもう一度作ると、2 回の報告の間で変わったことも出ます。同じ名前で MAC アドレスだけ変わった、アドレスが別の機器に移った、名前が別のアドレスへ移った、の 3 つです。最後に、見えている現象がコンテナの動きによるものか、NetBase の不具合を指しているかを書きます。スキャンはせず、記録も変えません。MAC アドレスと公開アドレスの後半は、指定しない限り隠すので、そのまま GitHub の Issue に貼れます。管理者だけが使えます。

## 0.9.15 — 2026-11-09

### Changed

- **The scan buttons are grouped with their own settings.** "Refresh devices" and "Clear the ARP table" sit in one box with what they use: what to scan, asking devices for their names, multicast discovery and reverse DNS. "Port scan" sits in another box with the ports to try and the wait for an answer. Before, all the buttons stood in one row and the settings below them, so it was hard to tell which setting belonged to which button. "Diagnose the scan", "Add by address" and the view switch are under the two boxes.

（日本語）

### 変更

- **スキャンのボタンを、それぞれの設定と一緒にまとめました。** 「機器一覧を更新」と「ARPテーブルをクリア」は、使う設定（スキャン対象・機器に名前を問い合わせる・マルチキャスト探索・逆引きDNS）と一緒に 1 つの枠に入れました。「ポートスキャン」は、調べるポートと応答を待つ時間と一緒に、別の枠に入れました。これまではボタンが 1 列に並び、設定がその下にまとめて置かれていたため、どの設定がどのボタンのものか分かりにくくなっていました。「調査の経過を記録」「アドレスで追加」と表示の切り替えは、2 つの枠の下に置きました。

## 0.9.14 — 2026-11-09

Containers are now told apart by their names, not only by their MAC addresses (GitHub issue #3).

Docker Engine 28 and later, and Podman, give a container a new random MAC address each time it starts, and a restart may hand it another container's address. NetBase told devices apart by MAC address alone, so a restarted container looked like a new device.

### Fixed

- **After "Port scan", restarted containers showed as new, unnamed devices.** When an address answers with a MAC address never seen before, NetBase now asks for its name at once — the DNS of a container network answers in milliseconds — and a device that gives the same name as before keeps its row, with its name, type, notes and ports; only the MAC address is updated. Until now the name was asked only by "Scan the network", so after "Port scan" the containers lost what had been written on them until the next full scan.
- **When restarted containers traded addresses, one container's ports were written on another's row.** NetBase now reads the ARP table again after checking which devices answer, so it knows which device is at each address before it writes any ports.
- **The first scan after a restart could still see the old MAC address.** Linux keeps sending to the MAC address it has on file for about eight seconds before it asks the network again, so a restarted container did not answer and looked gone. Devices whose MAC address may change and that kept silent are now checked once more at the end of the scan, and are found on their new MAC address. Only those devices are checked again, so this adds at most about nine seconds, and only when there is such a device.
- **Where the `ip` command is missing (as in the Nextcloud container image), a device that had gone could still show as online.** An ARP table entry the kernel had given up on still showed the old MAC address and was counted as a device present now. Such entries are now ignored.

### Changed

- **Which devices are told apart by name.** Devices with a random MAC address (containers, and phones using a private address), and devices whose type is set to "Container" by hand. A MAC address burned into a network card does not change, so another MAC address there is still another machine, even with the same name — two devices both called "raspberrypi" stay apart. A name made from the address itself (such as 192-168-1-5.example.net) stays with the address whoever holds it, so it is not used to tell devices apart.

（日本語）
コンテナを、MAC アドレスだけでなく名前でも見分けるようにしました（GitHub の Issue #3）。

Docker Engine 28 以降と Podman は、コンテナを起動するたびに新しい MAC アドレスを乱数で割り当てます。起動し直したときに、別のコンテナが使っていたアドレスになることもあります。NetBase は MAC アドレスだけで機器を見分けていたため、起動し直したコンテナを新しい機器と取り違えていました。

### 修正

- **「ポートスキャン」の後、起動し直したコンテナが名前のない新しい機器になっていました。** あるアドレスから見たことのない MAC アドレスで応答があったら、その場で名前を問い合わせるようにしました。コンテナのネットワークの DNS なら数ミリ秒で答えます。前と同じ名前なら同じ機器として扱い、名前・種類・メモ・ポートはそのまま残し、MAC アドレスだけを更新します。これまでは「ネットワークをスキャン」でしか名前を問い合わせなかったため、「ポートスキャン」の後は、次に全体をスキャンするまで、コンテナに書いた内容が見えなくなっていました。
- **起動し直したコンテナどうしでアドレスが入れ替わると、別のコンテナのポートが書き込まれていました。** 応答の確認の後に ARP 表を読み直し、どのアドレスにどの機器がいるかを確かめてから、ポートを書き込むようにしました。
- **起動し直した直後の 1 回目のスキャンでは、古い MAC アドレスが残っていることがありました。** Linux は、記録している MAC アドレスに 8 秒ほど送り続けてから、ネットワークに問い合わせ直します。その間はコンテナが応答せず、無くなったように見えていました。今は、MAC アドレスが変わり得る機器のうち応答しなかったものを、スキャンの最後にもう一度確かめ、新しい MAC アドレスで見つけます。確かめ直すのはこうした機器だけなので、増える時間は長くて 9 秒ほどで、該当する機器があるときだけです。
- **`ip` コマンドが無い環境（Nextcloud のコンテナイメージなど）で、無くなった機器がオンラインのまま表示されることがありました。** カーネルが見切りを付けた ARP 表の項目にも古い MAC アドレスが残っており、それを今いる機器として数えていました。今は、こうした項目を数えません。

### 変更

- **名前で見分ける機器。** MAC アドレスが乱数の機器（コンテナや、プライベートアドレスを使うスマートフォン）と、種類を手で「コンテナ」にした機器です。ネットワークカードに焼き込まれた MAC アドレスは変わらないので、そこに別の MAC アドレスが現れたら、名前が同じでも別の機械として扱います。たとえば「raspberrypi」という名前の機器が 2 台あっても、1 台にはまとめません。また、「192-168-1-5.example.net」のようにアドレスから作られた名前は、そのアドレスに誰がいても変わらないので、見分けには使いません。

## 0.9.13 — 2026-11-08

Fixes to "Port scan" after containers are restarted, reported on GitHub (issue #3).

### Fixed

- **"Port scan" skipped devices that were not in the ARP table.** The button reads the ARP table and checks the devices on file, but a device that answered that check was only marked online and never had its ports checked. Right after a restart the ARP table is nearly empty, so a port scan found nothing and the ports came back only after several tries. Every device in the range that answers now has its ports checked on the first run.
- **"Port scan" checked devices outside the range.** Devices beyond a router that answered were port-scanned even when the range chosen did not include them, so a port scan of 172.19.0.0/16 spent most of its 48 minutes on 192.168.100.x. The port scan now keeps to the range it was asked for.
- **The default gateway lost its name when its MAC address changed.** A device that comes back on the same address with another MAC is treated as a different device, which is right for containers that trade addresses on a restart. But the address this server leaves its network by is the same router or host whatever MAC answers for it — a Docker bridge gets a new MAC when its network is created again — so the name, notes, tags, place and hand-picked type written on it now stay with it.

（日本語）
コンテナを起動し直した後の「ポートスキャン」の不具合を直しました。GitHub の Issue #3 で報告されたものです。

### 修正

- **「ポートスキャン」が、ARP 表に載っていない機器を調べていませんでした。** このボタンは ARP 表を読み、記録済みの機器に応答があるかを確かめます。ところが、応答があった機器にはオンラインの印を付けるだけで、ポートを調べていませんでした。起動し直した直後は ARP 表がほとんど空のため、何度か繰り返すまでポートが出てきませんでした。今は、範囲内で応答した機器はすべて、1 回目でポートを調べます。
- **「ポートスキャン」が、範囲外の機器まで調べていました。** ルーターの向こうで応答した機器は、選んだ範囲に入っていなくてもポートを調べていました。たとえば 172.19.0.0/16 のポートスキャンでは、48 分のほとんどを 192.168.100.x に使っていました。今は、指定した範囲の中だけを調べます。
- **既定のゲートウェイの MAC アドレスが変わると、付けた名前が消えていました。** 同じアドレスに別の MAC で戻ってきた機器は、別の機器として扱います。起動し直すとアドレスが入れ替わるコンテナには、これが正しい扱いです。ただ、このサーバーがネットワークの外へ出る出口（ゲートウェイ）は、MAC が変わっても同じルーターかホストです。Docker のブリッジは、ネットワークを作り直すと MAC が変わります。そこで、ゲートウェイに書いた名前・メモ・タグ・場所・手で選んだ種類は、MAC が変わってもそのまま残すようにしました。

## 0.9.12 — 2026-11-08

The AI assistant can now keep the device list itself.

### Added

- **The AI assistant can read and change the device list** (with AI-Hub). Ask it, for example, to name a device, put it in a room, give it a type or tags, mark it known, set its Wake-on-LAN MAC, add a device by its address, or remove one, and it does so; it can also search the whole list, not only what was on the screen. It acts with the asking person's own NetBase rights: reading the list takes "Devices", changing it takes "Scanning", as on the page, and the list on the screen reloads as soon as the answer comes. It changes NetBase's record only — it never scans, pings, wakes or sends anything to a device — and a device's notes are never read or written by it, since people keep passwords in them. Removing a device cannot be undone, so it asks before removing more than one. In the administration settings, "What it may read and change" has a new choice, "Change the device list", off until the administrator turns it on.
- **"What was actually done" under the assistant's answer** (with AI-Hub 0.1.7): each change it made — devices added, changed or removed, with their names — is listed from the call itself, not from the assistant's words, with ✗ for one that failed.

### Changed

- The administrator's tools of the assistant (shell, SSH, reading RegiBase) are now marked as administrator tools for AI-Hub 0.1.7: they run only when "admin" is also allowed for NetBase in AI-Hub's settings.
- NetBase is listed in the App Store's AI category as well.
- **Translations reviewed in every language.** Japanese was gone through in full, and every other language line by line for wrong meanings, literal phrasing and terms used two ways — for example, in Czech "Hosts" read as guests and NVR/DVR as an answering machine. In English, the port choice "Detailed search" now reads "Detailed (more ports)", since it is the number of ports to look at, not a search.

（日本語）
AI アシスタントが、機器一覧を自分で管理できるようになりました。

### 追加

- **AI アシスタントが機器一覧を読み、変更できるようになりました**（AI-Hub を使います）。機器の名前・部屋・種類・タグの設定、「既知」のマーク、Wake-on-LAN の MAC の設定、アドレスでの機器の追加、機器の削除を頼めます。画面に出ている物だけでなく、一覧全体から探すこともできます。操作は、質問した人の NetBase の権限で行います。画面と同じく、一覧を読むには「接続機器調査」、変更するには「探索」の権限が必要です。AI が答えると、画面の一覧もすぐに新しくなります。変えるのは NetBase の記録だけで、機器を走査したり、ping を送ったり、起動したりすることはありません。機器のメモにはパスワードを書く人もいるため、AI はメモを読みも書きもしません。削除は元に戻せないので、2 台以上を消すときは先に確かめます。管理設定の「参照と変更ができるもの」に「機器一覧の変更」を足しました。管理者がオンにするまでは使えません。
- **AI の答えの下に「実際に行った操作」を出すようにしました**（AI-Hub 0.1.7 を使います）。追加・変更・削除した機器を名前つきで、AI の言葉ではなく実際の操作の記録から出します。失敗した操作には ✗ が付きます。

### 変更

- AI の管理者用のツール（シェル・SSH・RegiBase の読み取り）を、AI-Hub 0.1.7 の「管理者」の操作として扱うようにしました。AI-Hub の設定で NetBase に「管理者」も許可したときだけ動きます。
- App Store の「AI」の分類にも載るようにしました。
- **すべての言語の訳を見直しました。** 日本語は全体を、ほかの言語は 1 行ずつ、意味の誤り・直訳・用語の揺れを点検しました（たとえばチェコ語では、Hosts が「客」、NVR/DVR が「留守番電話」と読める訳でした）。英語でも、調べるポートの選択肢「Detailed search」を「Detailed (more ports)」にしました。検索ではなく、調べるポートの数の選択肢だからです。

## 0.9.7 — 2026-10-28

A fix to devices beyond the server's own network going offline on a refresh, reported on GitHub (issue #2).

### Fixed

- **A refresh that reads only the ARP table could set every device beyond a router offline.** Those devices never appear in the ARP table, so they are kept online by touching the addresses on file with a connection. That check threw its whole result away when 16 or more addresses all answered, on the thinking that only a proxy or firewall answering for everything could make everything answer. For devices already on file, all of them answering is just a healthy network: with 23 on file and 23 answering, none was taken and they all went offline until a scan of the whole network brought them back. The check now asks about a few unused addresses in each /24 as well. If those answer too, something in between is answering for them and nothing there is taken; otherwise every device that answers is kept. The scan diagnosis says which of the two it found.

（日本語）
GitHub の報告（Issue #2）を受けて、ルーターの向こうの機器が、更新のときにオフラインになる不具合を直しました。

### 修正

- **「ARPテーブルのみ」で更新すると、ルーターの向こうの機器がすべてオフラインになることがありました。** そうした機器は ARP の表に載らないため、記録してあるアドレスへ接続を試して、オンラインのままにしていました。この確認は、16 個以上のアドレスがすべて応答すると、結果をすべて捨てていました。すべてに答えるのは、プロキシやファイアウォールだけだという考えからです。しかし、すでに記録してある機器については、すべてが応答するのは、ふつうの健全なネットワークです。23 台を記録していて 23 台とも応答したのに、1 台も採用されず、ネットワーク全体を調べ直すまで、すべてがオフラインのままでした。今は、各 /24 の使っていないアドレスも数個あわせて調べます。それにも応答があれば、途中の機器が代わりに答えているとみなして、その範囲のものは採用しません。応答がなければ、応答した機器をすべてオンラインのままにします。どちらだったかは、「調査の経過を記録」の記録に書きます。

## 0.9.6 — 2026-10-26

A fix to the SSH and shell terminals, reported on GitHub (issue #1).

### Fixed

- **The shell did not follow the size of its window.** Over SSH, a new window size was never sent to the server, so a running shell kept the size it started with: the window grew, but the shell went on wrapping lines and drawing full-screen programs at the old width and height. The terminal also measured its rows and columns again only when its window was dragged or maximised, not when the browser itself was resized, and a maximised window did not follow the browser. Now, whenever the window, the browser or the text size changes, the terminal measures again and the server is told the new size.

（日本語）
GitHub の報告（Issue #1）を受けて、SSH とシェルの端末の不具合を直しました。

### 修正

- **シェルがウィンドウの大きさに追従しませんでした。** SSH では、窓の大きさが変わってもサーバーに伝えていなかったため、動いているシェルは最初の大きさのままでした。窓を広げても、行の折り返しや全画面のプログラムの表示は前の幅と高さのままでした。また、行数と桁数を測り直すのは窓をドラッグしたときと最大化したときだけで、ブラウザーの大きさを変えたときは測り直さず、最大化した窓もブラウザーに合わせて変わりませんでした。今は、窓・ブラウザー・文字の大きさのどれが変わっても測り直し、新しい大きさをサーバーに伝えます。

## 0.9.5 — 2026-10-25

A way to see what a device scan does, and a fix to a type picked by hand, both from a forum report.

### Added

- **Diagnose the scan.** A new checkbox under the scan options. Tick it and the next scan records what it does, step by step: this server's own networks, how many devices in the range were set offline at the start, which addresses were asked and which answered (and how long that took), and what changed on each device in the range — online or offline, type, ports. When the scan ends, the record is shown, ready to copy into a report. Device names and MAC addresses are left out. The checkbox turns itself off after one scan.

### Fixed

- **A type picked by hand could be lost when two rows of the same device were folded into one.** NetBase folds two rows of one device into one, for example one from before it learned the device's MAC address. It carried across the name, notes and tags, but not a type picked by hand, so the next guess took its place: a NAS picked as "NAS" could turn back into "Host". The picked type is now carried across too.

（日本語）
フォーラムでの報告を受けて、機器の探索で何が行われたかを確認できる機能を追加し、手動で選んだ種別の不具合を直しました。

### 追加

- **調査の経過を記録。** 探索の設定に新しいチェックボックスを追加しました。チェックを入れておくと、次の探索が何をしたかを順に記録します。このサーバーが属するネットワーク、始めに範囲内の何台をオフラインにしたか、どのアドレスに問い合わせ、どれが応答したか（かかった時間つき）、範囲内の各機器で何が変わったか（オンラインかどうか・種別・ポート）です。探索が終わると記録を表示し、そのまま報告に貼れます。機器の名前と MAC アドレスは含めません。チェックは 1 回の探索で自動的に外れます。

### 修正

- **同じ機器の行を 1 つにまとめるとき、手動で選んだ種別が失われることがありました。** NetBase は、同じ機器の行が 2 つになると（MAC アドレスが分かる前の行が残っていた場合など）1 つにまとめます。名前・メモ・タグは引き継いでいましたが、手で選んだ種別は引き継がず、次の推測に置き換わっていました。「NAS」と選んだ NAS が「ホスト」に戻ることがありました。今は手で選んだ種別も引き継ぎます。

## 0.9.4 — 2026-10-20

Two fixes to device scanning, reported on the forum.

### Fixed

- **"Scan finished" counted the whole list.** It gave the number of devices online in the whole list, not in the range that was scanned. Since 0.9.0 a scan of one network no longer sets the devices of other networks offline, so they were counted too, and the message read as though every network had been scanned. It now says how many devices are online in the range that was scanned, and names that range. The scan itself was already limited to that range.
- **A type picked from the list was replaced at the next scan.** A type NetBase can guess by itself, such as a router or a camera, was kept only while it matched the guess: a router picked by hand could turn into "Host" at the next scan. A type picked by hand is now kept by every scan, whatever it is. Picking "Unknown" lets NetBase guess the type again. Types already replaced need picking once more.

（日本語）
フォーラムで報告いただいた、機器の探索の不具合を 2 つ直しました。

### 修正

- **「調査完了」の台数が一覧全体の数になっていました。** 調べた範囲ではなく、一覧全体のオンラインの台数を出していました。0.9.0 から、ひとつのネットワークを調べても他のネットワークの機器をオフラインにしなくなったため、その台数も数に入り、すべてのネットワークを調べたように読めました。今は、調べた範囲でオンラインの台数を、その範囲と一緒に出します。調べる範囲そのものは、もともと指定のとおりでした。
- **一覧から選んだ種別が、次の探索で置き換わった。** ルーターやカメラのように NetBase が自分で推測できる種別は、推測結果と一致している間しか保たれず、手動で選んだルーターが次の探索で「ホスト」に変わることがありました。今は、手で選んだ種別はどれでも探索で置き換えません。「不明」を選ぶと、また NetBase が推測します。すでに置き換わった種別は、もう一度選び直してください。

## 0.9.3 — 2026-10-19

The example under the terminal's environment variables now fits the person reading it.

### Changed

- **The example for the environment variables** (Settings → Terminal → SSH windows) was always "LANG=ja_JP.UTF-8". It now shows the locale of the person using NetBase: the language NetBase speaks to them, and the country from Nextcloud's region setting, or else from the browser's languages, or else the country where that language is most used — "LANG=de_DE.UTF-8" in German, for example. For a language with no country to go by, it shows "LANG=C.UTF-8", which keeps the letters of every language readable. It is only an example: nothing is sent until something is written there.

（日本語）
端末の環境変数の欄に出る例を、見ている人に合わせたものにしました。

### 変更

- **環境変数の例**（「設定」→「端末（シェルとSSH）」→「SSH ウィンドウ」）：これまではいつも「LANG=ja_JP.UTF-8」でした。今は使っている人に合わせて出します。言語は NetBase の表示言語、国は Nextcloud の「地域」の設定から、それが無ければブラウザーの言語から、それも無ければその言語が主に使われる国から取ります（ドイツ語なら「LANG=de_DE.UTF-8」）。国の決まらない言語では、どの言語の文字も読める「LANG=C.UTF-8」を出します。例を出すだけで、欄に書くまでは何も送りません。

## 0.9.2 — 2026-10-19

Terminal settings after TeraTerm's, and the colours in SSH windows.

### Added

- **Terminal settings** (Settings → Terminal), modelled on TeraTerm's setup menus: the terminal type the server is told; the character encoding both ways (UTF-8, Shift_JIS, EUC-JP, GB18030, Big5, EUC-KR and others), for an older server or device; environment variables sent with the shell, as OpenSSH's SendEnv does (a server takes only the names its AcceptEnv allows, usually LANG and LC_*); a keep-alive, so that a router or firewall does not drop a quiet connection; what Enter sends (CR or CR+LF) and what Backspace sends (DEL or BS); the lines to scroll back; and the cursor's shape and blinking.

### Fixed

- **Colours in SSH windows.** The terminal told the server it was a "vt100", the SSH library's default, which has no colours. Programs that look at the terminal type, such as htop, drew in black and white, while scripts that print their own colour codes still showed colour. It now says xterm-256color.

（日本語）
TeraTerm を手本にした端末の設定を加え、SSH ウィンドウの色の不具合を直しました。

### 追加

- **端末の設定**（「設定」→「端末」）：TeraTerm の設定メニューを手本にしました。サーバーに伝える端末の種類、古いサーバーや機器のための送受信の文字コード（UTF-8、Shift_JIS、EUC-JP、GB18030、Big5、EUC-KR など）、OpenSSH の SendEnv と同じようにシェルと一緒に送る環境変数（サーバーが受け取るのは AcceptEnv で許した名前だけで、ふつうは LANG と LC_*）、通信の無い接続をルーターやファイアウォールが切らないための合図、Enter で送る改行（CR または CR+LF）と Backspace で送る文字（DEL または BS）、スクロールバックの行数、カーソルの形と点滅を設定できます。

### 修正

- **SSH ウィンドウの色。** これまでは、SSH ライブラリの既定値のまま、色の無い「vt100」だとサーバーに伝えていました。そのため、htop のように端末の種類を見て描くソフトは白黒になり、色のエスケープシーケンスを自分で出力するスクリプトだけ色が付いていました。今は xterm-256color と伝えます。

## 0.9.1 — 2026-10-19

Translations corrected after a review, in every language but Japanese (which was corrected in 0.9.0), and two small fixes. No feature was added.

- "The whole network", one of the two choices of what a scan covers, was translated as "the network range" in most languages, and the English screen itself said "Network range". A service's banner had become a street banner, a rack PDU a household power strip, and giving up root letting go of it by hand. These and other wordings are corrected.
- In Czech, Ukrainian, Polish and Korean, RegiBase's collections are now called by the word RegiBase itself uses.
- **The well-known ports are 1 to 1023**, as IANA defines them, and the high ports 1024 to 65535. Port 1024 was counted among the well-known ports.
- The Mail page's subtitle now says that it reads and sends mail, not only that it sends a test message.

（日本語）
日本語以外のすべての言語で、翻訳の見直しを受けて訳を直しました（日本語は 0.9.0 で直しました）。あわせて小さな修正を 2 つ行いました。機能の追加はありません。

- 機器のスキャンの対象を選ぶ「ネットワーク全体」を、多くの言語で「ネットワークの範囲」と訳していました（英語の画面でも「Network range」と出ていました）。サービスのバナーを横断幕、ラック用の PDU を家庭用の電源タップ、root の解除を「手を離す」と訳していた箇所なども直しました。
- チェコ語・ウクライナ語・ポーランド語・韓国語では、RegiBase のコレクションを、RegiBase と同じ語で呼ぶようにしました。
- **ウェルノウンポートを、IANA の定めどおり 1〜1023 番にしました。** ハイポートは 1024〜65535 番です。これまでは 1024 番をウェルノウンポートに含めていました。
- メールの画面の説明を、テストメールを送るだけでなく、メールを読み書きできることが分かる文にしました。

## 0.9.0 — 2026-10-19

File transfer becomes a full file manager, the mail page becomes a basic mail client, and a device page that does not work in its window can now be diagnosed.

### Added

- **File transfer**
  - Right-click a row for what can be done with it: copy, move, compress, extract, convert, change permissions, copy its address. Several rows can be chosen at once with Ctrl and Shift.
  - **Compress and extract** ZIP, tar, tar.gz, tar.bz2, tar.xz, tar.zst, 7z, gz, bz2, xz and zst, and extract RAR. NetBase checks which tools the server has, and a format it cannot make there is shown greyed out with the reason. Where there is no shell (FTP, or an SFTP-only account), ZIP, tar, tar.gz and tar.bz2 are made and opened on the Nextcloud server instead.
  - **Convert the text encoding, line endings and BOM** of a file: UTF-8, UTF-16, Shift_JIS, EUC-JP, ISO-2022-JP, GB18030, Big5, EUC-KR, Windows-1252 and others. The current encoding is detected, characters the new one cannot hold are named before anything is written, and the result is saved under a new name unless you choose to overwrite.
  - **When a name is already taken:** overwrite, overwrite if newer, overwrite if the size differs, resume, keep both, or skip — for this file only or for all the rest.
  - Resume an interrupted transfer, retry a failed one, keep each file's date and time, and limit the speed in either direction.
  - Filter the list (* and ? work), search the server, compare the two sides, browse both sides together, keep bookmarks for each connection, and use the keyboard (Del, F2, F5, Enter, Backspace, Ctrl+A, arrows). New folder, rename and delete work on the Nextcloud side too.
  - **Change user:** act as any account on the server through sudo — root, www-data or another — including servers where sudo asks for no password. Switching opens that account's home folder, and stopping goes back to where you were. The password is used for the request only and is kept nowhere.
- **Mail server connection** (the Mail page): read mail over IMAP or POP3, with folders, search, read and unread, flags, move and delete (to the trash first). Write new messages, reply, reply to all and forward, with attachments from your Nextcloud files and Cc and Bcc; a copy is filed in Sent. Opening a message marks it as read unless that is turned off, and reading over POP3 leaves it unread on the server.
- **Transfer speed to a saved connection** (Benchmarks): send and receive from 1 MB to 1 TB to a saved SFTP, SCP or FTP server and see the real throughput, with a stop button and a check for free space first.
- **Diagnose a device page.** When a device's page comes up blank in its window, or does nothing when clicked, press Diagnose at the top right of the window, do what does not work, and press Finish. NetBase then shows what happened: the requests the server carried for the page and what came back, the device's headers that NetBase does not pass on to the browser, and the page's errors, clicks and form submissions. It holds no passwords, nothing typed into the page and none of its text, and the values after "?" in every address are hidden, so the report can be copied into a bug report as it stands.
- **Device windows say what they are doing:** "loading" after a click inside the page, for devices that take seconds to answer, and a note when a device answers with an empty page, instead of a blank window.
- **Brazilian Portuguese.** pt_BR was a copy of the European Portuguese translation; it is now written the Brazilian way (arquivo, tela, usuário, senha), and NetBase's language setting offers both.

### Fixed

- **Scanning one network no longer marks the others offline.** A scan set every device offline and brought back only those that answered, so scanning one LAN turned the devices on another LAN offline. Now only devices inside the range being scanned are affected.
- **Ports no longer disappear.** A scan replaced a device's ports with what it found that time. Now only the ports actually tried are updated, and a scan in which nothing answered keeps what was known.
- **Port 5001 opens.** Synology's HTTPS management page on port 5001 was shown greyed out in the device list and could not be opened; 5001 is now one of the common ports, like 5000.
- **Device windows:** a page whose scripts are sent compressed now loads instead of staying blank; addresses that a page's own scripts write are no longer rewritten twice; and a device that moves to another port of its own (http to https on 4444, for example) no longer counts as leaving the window.
- **Saved connections open with a newer RegiBase master key.** RegiBase 0.20.0 and later make the master key with more rounds, which NetBase did not read, so the key was refused.
- **Long transfers and commands over SCP** no longer fail after 30 seconds: the time limit now counts only silence.
- **Folders showed as empty** when sudo asked for no password.
- **Error messages from the server** are shown in your language; some were always in English.
- **The error bar** goes away when you do the next thing, instead of staying until it is closed.
- **Right-click menus** fit in the window instead of being cut off at the bottom.
- A typed-in mail account keeps its outgoing server and port; port fields show numbers of four digits or more in full; connection fields no longer run past the edge at phone width.
- **Translations:** words left in English in several languages (Test message, Subnet, the example group names), a Japanese punctuation mark in the Korean text, and Japanese terms corrected after a review (the whole network, well-known ports, high ports and others).

（日本語）
ファイル転送を本格的なファイル管理の機能にし、メールの画面では基本的なメールソフトとして読み書きできるようにしました。ウィンドウの中で正しく動かない機器の画面を調べる「診断」ボタンも追加しました。

### 追加

- **ファイル転送**
  - 行を右クリックすると、コピー、移動、圧縮、展開、変換、パーミッションの変更、アドレスのコピーができます。Ctrl や Shift を押しながら選ぶと、複数の行をまとめて扱えます。
  - **圧縮と展開**：ZIP、tar、tar.gz、tar.bz2、tar.xz、tar.zst、7z、gz、bz2、xz、zst の圧縮と展開、RAR の展開に対応しました。接続先にどのツールが入っているかを調べ、作れない形式は理由を添えて灰色で表示します。シェルが使えない接続先（FTP や SFTP 専用のアカウント）では、ZIP、tar、tar.gz、tar.bz2 を Nextcloud のサーバー側で作成・展開します。
  - **文字コード・改行コード・BOM の変換**：UTF-8、UTF-16、Shift_JIS、EUC-JP、ISO-2022-JP、GB18030、Big5、EUC-KR、Windows-1252 などに対応しています。今の文字コードを自動で判定し、変換先で表せない文字があるときは、書き込む前にその文字をお知らせします。変換した結果は、上書きを選ばない限り別の名前で保存します。
  - **同じ名前のファイルがあるとき**：上書き、新しければ上書き、サイズが違えば上書き、続きから、両方残す、飛ばす、から選べます。このファイルだけにするか、残りすべてに当てはめるかも選べます。
  - 中断した転送の再開、失敗した転送のやり直し、更新日時の保持、送信・受信それぞれの速度の上限を設定できます。
  - 一覧の絞り込み（* と ? が使えます）、サーバー内の検索、左右の比較、左右を連動させた移動（同期ブラウズ）、接続先ごとのブックマーク、キーボード操作（Del、F2、F5、Enter、Backspace、Ctrl+A、矢印キー）に対応しました。Nextcloud 側でも、新しいフォルダーの作成、名前の変更、削除ができます。
  - **ユーザーの変更**：sudo を使って、root や www-data など、接続先のどのアカウントとしても操作できます。sudo にパスワードが要らないサーバーにも対応しています。切り替えるとそのアカウントのホームフォルダーを開き、やめると元のフォルダーに戻ります。パスワードはその操作にだけ使い、どこにも保存しません。
- **メールサーバー接続**（メールの画面）：IMAP と POP3 でメールを読めるようにしました。フォルダー、検索、既読・未読、フラグ、移動、削除（まずごみ箱へ）に対応しています。新しいメールの作成、返信、全員に返信、転送もでき、Nextcloud のファイルの添付、Cc と Bcc が使えます。送ったメールは「送信済み」に保存します。開いたメールは既読になります（設定で変えられます）。POP3 で読んだメールは、サーバー上では未読のまま残ります。
- **保存済みの接続先への転送速度**（ベンチマーク）：保存済みの SFTP・SCP・FTP サーバーとの間で 1MB〜1TB のデータを送受信し、実際の速度を測ります。途中で止めることができ、始める前に空き容量も確かめます。
- **機器の画面を診断できます。** 機器の画面がウィンドウの中で真っ白になる、押しても反応しないといったときは、ウィンドウ右上の「診断」を押し、うまく動かない操作をしてから「終了」を押してください。サーバーが中継したリクエストとその応答、NetBase がブラウザーに渡さなかった機器のヘッダー、画面で起きたエラー・クリック・フォームの送信を一覧で表示します。パスワード、画面に入力した内容、画面の文章は含まれず、アドレスの「?」より後ろの値も伏せるため、結果をそのまま不具合の報告に貼り付けられます。
- **機器のウィンドウが状況を伝えるようにしました。** 応答に数秒かかる機器のために、画面の中を押した後は「読み込み中」と表示します。機器が中身の無いページを返したときは、真っ白のままにせず、そのことをお知らせします。
- **ブラジル向けポルトガル語。** pt_BR はポルトガル向けの翻訳をそのまま使っていましたが、ブラジルの言い方（arquivo、tela、usuário、senha）で書き直しました。NetBase の言語設定では両方を選べます。

### 修正

- **1 つのネットワークをスキャンしても、ほかのネットワークの機器がオフラインにならないようにしました。** これまでは、スキャンのたびにすべての機器をいったんオフラインにし、応答した機器だけを戻していたため、1 つの LAN を調べると別の LAN の機器がオフラインになっていました。今は、調べる範囲の中の機器だけが対象です。
- **ポートが消えないようにしました。** これまでは、スキャンのたびにポートの一覧をその回に見つかったものに置き換えていました。今は、実際に調べたポートだけを更新し、何も応答しなかったときは、分かっているポートをそのまま残します。
- **5001 番ポートを開けるようにしました。** Synology の HTTPS 用の管理画面（5001 番）は、機器の一覧で灰色になって開けませんでした。5000 番と同じく、よく使うポートとして扱います。
- **機器のウィンドウ**：スクリプトを圧縮して送る機器の画面が、真っ白にならずに表示されるようにしました。画面のスクリプトが書き出すアドレスを二重に書き換えないようにしました。機器が自分の別のポートへ移ったとき（http から 4444 番の https へなど）に、ウィンドウの外へ出たと判断しないようにしました。
- **新しい RegiBase のマスターキーで、保存済みの接続先が開けるようにしました。** RegiBase 0.20.0 以降はマスターキーを作るときの計算の回数を増やしていますが、NetBase がそれを読んでいなかったため、キーが正しくないと判断されていました。
- **SCP での時間のかかる転送やコマンドが、30 秒で失敗しないようにしました。** 時間の制限は、通信が途絶えた時間だけを数えます。
- sudo にパスワードが要らないサーバーで、フォルダーの中身が空に見える不具合を直しました。
- **サーバーからのエラーメッセージを、お使いの言語で表示するようにしました。** 一部は常に英語で表示されていました。
- **エラーの表示**は、閉じるまで残らず、次の操作をすると消えるようにしました。
- **右クリックのメニュー**が、下の方で切れずにウィンドウの中に収まるようにしました。
- 手入力したメールアカウントの送信サーバーとポートが保存されない不具合、ポート番号の欄で 4 桁以上の数字が切れる不具合、スマートフォンの幅で接続先の入力欄がはみ出す不具合を直しました。
- **翻訳：** いくつかの言語で英語のまま残っていた語（Test message、Subnet、グループ名の例）、韓国語の文に混じっていた日本語の記号を直しました。日本語は点検の結果を受けて用語を見直しました（「ネットワーク全体」「ウェルノウンポート」「ハイポート」など）。

## 0.8.3 — 2026-10-13

Wake-on-LAN works where NetBase cannot broadcast on the LAN itself — Nextcloud AIO and other containers, or a server on another subnet — and for devices it has never seen.

### Added

- **Type a MAC address for Wake-on-LAN.** A device that is off answers nothing, and across a router or from inside a container its MAC is never seen. It can now be typed in the device's details, or when adding a device by its address — a device that is off can be added and woken straight away. The Wake on LAN button appears for any device with a MAC, seen or typed.
- **Choose how the magic packet is sent** (Administration settings → NetBase → Wake-on-LAN): this server sends it to an address and port (the usual broadcast, a subnet's broadcast address, or a relay); a command or script runs on this server; or a command runs on a machine that is always on, through a saved SSH connection. `{mac}`, `{MAC}` and `{ip}` are filled in, and only a checked MAC and IPv4 address are ever put in.
- **A relay for containers.** `resources/wol-relay.py` runs on the host, takes magic packets on one UDP port and sends them out as a LAN broadcast. It forwards nothing else and needs only Python's standard library. See "Wake-on-LAN" in the README.

### Changed

- **Where the packet goes is the administrator's setting alone.** A request can no longer name its own broadcast address or port.
- **The icon beside a tool's title** is now the same line icon as the tool's row in the sidebar; it was still the old emoji.

（日本語）
NetBase 自身が LAN にブロードキャストを送れない環境（Nextcloud AIO などのコンテナ、別のサブネットにあるサーバー）でも、また一度も見えたことのない機器でも、Wake-on-LAN を使えるようになりました。

### 追加

- **Wake-on-LAN 用の MAC アドレスを入力できます。** 電源の切れた機器は何も応答せず、ルーターの向こうやコンテナの中からは MAC アドレスも見えません。機器の詳細や、アドレスで機器を追加するときに、MAC アドレスを入力できるようにしました。電源の切れている機器も追加でき、そのまますぐ起動できます。「Wake on LAN」ボタンは、見えた MAC か入力した MAC のある機器すべてに出ます。
- **マジックパケットの送り方を選べます**（管理者設定 → NetBase → Wake-on-LAN）。このサーバーから指定したアドレスとポートへ送る（通常のブロードキャスト、サブネットのブロードキャストアドレス、リレー）、このサーバーでコマンドやスクリプトを実行する、常時稼働しているマシンで保存済みの SSH 接続を使ってコマンドを実行する、の 3 つです。`{mac}`・`{MAC}`・`{ip}` が置き換わり、差し込まれるのは形式を検証した MAC アドレスと IPv4 アドレスだけです。
- **コンテナ向けのリレー。** `resources/wol-relay.py` はホストで動かし、1 つの UDP ポートで受けたマジックパケットを LAN への放送として送り直します。それ以外は何も通さず、Python の標準ライブラリだけで動きます。使い方は README の「Wake-on-LAN」をご覧ください。

### 変更

- **パケットの送り先は管理者の設定だけで決まります。** 画面からの要求でブロードキャストアドレスやポートを指定することはできなくなりました。
- **ツール名の横のアイコン**を、サイドバーの同じツールと同じ線画のアイコンにしました。古い絵文字のままでした。

## 0.8.2 — 2026-10-12

NetBase in a container on a bridge — Nextcloud AIO, Docker, Podman — now finds the devices on the LAN, and a device can be added by its address.

### Added

- **Devices beyond the server's own network are found.** In a container on a bridge, the LAN is not on the container's own network, so the neighbour (ARP) table NetBase reads held only the other containers and a scan of the LAN found nothing. Such addresses are now checked by whether they accept a connection on the ports devices commonly keep open — web pages, file sharing, NAS consoles, printers, Sonos, Chromecast and smart TVs, AirPlay, cameras. Choose "Network range" and type the LAN's range (for example `192.168.1.0/24`) in "Networks to scan". Across a router there is no MAC address, so no vendor either, and a device with no open port — a phone, for example — is still not found; add it by its address.
- **Add by address.** A button beside "Refresh devices" adds one device by its IP address, with a name if you like. It is checked once, so it starts out online or offline as it really is. Only addresses on the local network are taken, the same rule a scan follows. Once in the list, its own page, its port scan and ping open from it like any other device.

### Changed

- **Ping a device in a private range** beyond the server's own network, so a device found or added that way can be pinged too.

（日本語）
コンテナの中（Nextcloud AIO・Docker・Podman のブリッジ接続）で動く NetBase が LAN の機器を見つけられるようになり、アドレスを入れて機器を追加できるようになりました。

### 追加

- **サーバー自身のネットワークの外にある機器も見つけます。** ブリッジ接続のコンテナでは LAN がコンテナ自身のネットワークの外にあるため、NetBase が読む近傍（ARP）テーブルには他のコンテナしか載らず、LAN を調べても 1 台も見つかりませんでした。こうしたアドレスは、機器がよく開けているポート（Web 画面・ファイル共有・NAS の管理画面・プリンター・Sonos・Chromecast やテレビ・AirPlay・カメラ）に接続できるかどうかで確かめるようにしました。「スキャン対象」で「ネットワーク範囲指定」を選び、「調べるネットワーク」に LAN の範囲（例：`192.168.1.0/24`）を入れてください。ルーターの向こうでは MAC アドレスが分からないため、ベンダー名も出ません。ポートを一つも開けていない機器（スマートフォンなど）は見つからないので、アドレスで追加してください。
- **アドレスで追加。** 「機器一覧を更新」の横のボタンから、IP アドレス（と、必要なら名前）を入れて機器を 1 台追加できます。追加のときに一度応答を確かめるので、実際のとおりオンラインかオフラインかで載ります。受け付けるのは、調査と同じくローカルネットワークのアドレスだけです。一覧に載れば、ほかの機器と同じように Web 画面・ポートスキャン・ping を開けます。

### 変更

- **プライベートアドレスの機器にも ping を送れます。** サーバー自身のネットワークの外でも、上のようにして見つけた機器・追加した機器に ping を送れます。

## 0.8.1 — 2026-10-11

Only the Japanese text was rewritten — the README, the App Store description and the changelog — to read naturally. No feature was added or changed.
（README・App Store の説明・変更履歴の日本語の文章を、自然な日本語に差し替えただけです。機能の追加や変更はありません。）

## 0.8.0 — 2026-10-08

An AI assistant, through the new AI-Hub app, and the fixes from a review of the whole app.

### Added

- **An AI assistant, through the AI-Hub app.** A chat that knows NetBase and explains what is on the screen — a scan, a ping, a list of devices — in the person's own language. It runs nothing itself. Administration settings → NetBase → AI assistant: on or off, who may use it, what it may read. Shown only when AI-Hub is installed.
- **An assistant that may act, for administrators who switch it on.** It can suggest commands, and a command runs only after the person approves it by typing `approve` and the code shown for that very command.

### Fixed

- **Passwords no longer travel in the address.** Browsing files over FTP/SFTP sent the sudo password, the connection secret and the key passphrase in the address, where they were written to the web server's log and the browser's history. They are now sent in the body of a request. If you used the file browser before, remove those lines from your web server's access log.
- **"See the page as a picture" works again** for every user; its request lacked the permission attributes and always failed.
- **The HTTP timing and the iperf test reach only what a scan could reach.** They could be pointed at the server itself, at cloud metadata addresses, or at other protocols.
- **A terminal log no longer keeps passwords** typed at sudo, su and ssh prompts.
- **A device window connects to the address that was checked.** The name was resolved twice, so a changed DNS answer between the check and the connection could lead to another machine.
- **A device's page can no longer open other devices' windows from its own scripts.** Another device's address is followed only as a page.
- **An answer that carries a digest challenge keeps its status.** An H.VIEW / Uniview recorder answers its sign-in with a 200 that carries a `WWW-Authenticate` header, which its own page reads to work out the digest answer. NetBase dropped the header, and PHP turned the 200 into a 401, so the browser's own password box appeared over the recorder's page.
- **A failed delete or move on an SSH server that sends no exit status** no longer shows as done.

## 0.7.2 — 2026-09-28

### Fixed

- **Nothing a device's card holds is out of reach any more.** A card cut the place off
  after one line ("My Study Server roo…"), never showed the note, and kept a large empty
  gap under the icon however much was filled in. Cards now keep one size, with the details
  starting right under the icon and the address along the bottom; the name takes up to two
  lines, wrapping even in the middle of a long word, and the place and the note one line
  each. Rest the pointer on a card and everything opens beside it — maker, name, type, the
  whole place, the whole note, and every address with its MAC. On a touch screen, tap the
  card for the device's details as before. The pop-up stands out in the dark theme too.
  Thanks to @Cuello for reporting it.
- **The buttons at the top no longer slide up out of view.** When they wrapped onto a
  second row, the bar was squeezed to one row's height and the first row was pushed up
  under the Nextcloud header.

### Changed

- **The card view is divided by network.** When the devices are on more than one network,
  each network gets its own heading (such as `10.0.0.0/16`) with a line beside it, and
  its cards below, in address order. A machine on several networks — this server, with its
  LAN and its container bridges — appears under each of them with the address it has
  there. An address on a network NetBase does not know is shown under its own /24. With a
  single network, the cards are shown as before, with no heading.
- **The list/card switch sits at the top right of the scan panel** above the device list,
  instead of among the buttons at the top. On a narrow screen it sits just above the panel.

## 0.7.1 — 2026-09-27

### Fixed

- **A maker's name alone no longer decides that a device is a router.** Buffalo, TP-Link,
  NETGEAR, D-Link, ELECOM, Cisco, Ubiquiti and Allied Telesis also sell switches, NAS and
  smart plugs, so a Buffalo switch and a TP-Link Tapo plug both came out as Wi-Fi routers. A
  device is now called a router when there is a reason (it answers DNS), and model names decide
  first: switch families (Buffalo BSL/BS-GS, TP-Link TL-SG/SF, NETGEAR GS/XS, D-Link DGS/DES,
  Cisco SG/CBS, Yamaha SWX), Buffalo WAPM/WAPS access points, Tapo plugs and bulbs, and cameras
  such as eufyCam. The name you give a device counts too, since many devices announce none.
- **A Nintendo Switch is a game console,** not an L2 switch.
- **The "another network" and "Secondary network" labels are no longer cut off** in English and
  other languages with longer words; the addresses beside them stay in one column.

### Changed

- **New screenshots** of the current interface, including the card view and the device details.

## 0.7.0 — 2026-09-27

### Fixed

- **Device pages that open through the proxy now render device interfaces built from
  framesets and script-set locations.** A menu that moves a neighbouring frame with
  `parent.<frame>.location = '/…'` (RICOH Web Image Monitor) and a switch whose image is
  set in a `style="background-image:url(/…)"` written by script after load (ASUS routers)
  were not rewritten, leaving a blank pane or a missing control. Inline `on*=` handlers and
  `href="javascript:…"` are rewritten too.
- **The device list no longer shows a bare "Error".** When the page's request token has
  gone stale (a restarted session), the page fetches a fresh one and retries; a real
  refusal now shows why instead of an empty status line.
- **A note kept on a device follows the device, not the address.** When containers restart
  and swap IP addresses, a hand-typed note/name/type is carried across by host name, not by
  the address it used to hold, so it no longer lands on a different device.
- **Every download includes what a person wrote.** CSV, Copy, "Download as a file" and "Save
  the result" now carry the name, notes, tags and where the device is installed; values that
  begin with `=`, `+`, `-` or `@` are quoted in the CSV so a spreadsheet does not treat them as
  a formula, and a note with a line break or a tab stays in its own cell.
- **A tab that lost its session says so and offers a reload.** When the browser reopens with
  two NetBase tabs, both sign in again from "remember me" at the same moment and one of the two
  sessions wins; the other tab now says the session ended and has a "Reload the page" button,
  instead of failing quietly. (The race itself is Nextcloud's and happens on its own pages too.)
- **Dark mode.** The new device views follow the light and dark themes.

### Added

- **Device types you can tell apart at a glance: 81 types in 10 categories, each with its own
  icon.** Wired and Wi-Fi routers, L1/L2/L3 switches, NVR and DVR, security, digital and web
  cameras, Wi-Fi repeaters, VPN, load balancers, PLC, smart-home and energy devices and more.
  A scan now guesses more of them from names, ports and makers — media players (Chromecast,
  Fire TV, Apple TV), game consoles, smart speakers, UPS, VoIP phones and SwitchBot hubs among
  them. The type
  picker lists them by category.
- **A card view** beside the list, switched from the toolbar.
- **Where each device is installed, in three parts: place, room and position** (for example
  "1F / Guest room / Wall"). Each is picked from a list of presets or typed in; what has been
  typed once is offered again. The lists — and the type picker — show "your language - English"
  and are in English order, so an entry is in the same place in every language.
- **Proxy resilience for fragile device web servers.** Some small devices serve a few files
  and then return 5xx when a page loads all its parts at once. NetBase now limits how many
  requests it makes to one device at a time and retries a GET/HEAD that returns 5xx. All
  three values are set in the admin settings.
- **Device targets are fenced to the local network by default.** The proxy and the tools no
  longer reach this server itself (127.0.0.1, ::1) or link-local/metadata addresses
  (169.254.0.0/16) unless an administrator turns that on.

## 0.6.2 — 2026-09-17

### Changed

- **Nextcloud 35 is now supported. There are no other changes.** The supported range
  is widened from 30–34 to 30–35. The app itself is unchanged from 0.6.1: it was tested
  on Nextcloud 35 against the changes that release makes for apps, and ran without
  modification.
  （**Nextcloud 35 に対応しました。それ以外の変更はありません。** 対応範囲を 30〜34 から 30〜35 に
  広げた。アプリ本体は 0.6.1 から変わっていない。Nextcloud 35 でアプリ向けに変わった点に
  照らして試験し、修正なしで動くことを確かめた。）

## 0.6.1 — 2026-09-17

### Added

- **A device in the list can be pinged: right-click a row and ask it.** The
  answer is the packet count, the loss and the round-trip times, kept on screen
  until it is closed rather than fading like a notice — the numbers and their
  caveat are worth reading twice. A result of "nothing came back" says so
  plainly and adds that plenty of devices and firewalls ignore ping while
  answering perfectly well on a port, because a bare 100% reads as "the device
  is off" and often it is not. It reaches the local network and nothing beyond
  it, in two ways at once: the request names a device by its row rather than by
  an address, so there is no field in which to aim it at the internet, and the
  server checks the address against its own subnets before a single packet
  leaves. An address on no subnet of this server is refused rather than tried.
  （**一覧の機器に ping を送れるようにしました。行を右クリックするだけです。** 送信数・受信数・
  損失率・往復時間を、消えてしまう通知ではなく**閉じるまで残る小窓**に出す。数字と注意書きは、じっくり読んでいただきたいためです。応答がない場合は「**多くの機器やファイアウォールは
  ping を無視しつつポートには応答する**」と添える。損失 100% だけを見せると「電源が
  落ちている」と読めてしまうが、実際はそうでないことが多いからである。**外部には届かない**。
  仕掛けは二重で、①要求はアドレスではなく**機器の行を指定**するため、外部を狙う入力欄が
  そもそも無い、②サーバー側が送信前にアドレスを**自分の持つネットワークと照合**する。
  どこにも属さないアドレスは、試さずに拒否する。）

- **A machine with a foot in several networks is pinged at the address that
  means something.** Such a machine is one row per address, shown as one
  device, and the row menu hands over whichever row carries the name — which is
  not chosen for being reachable. On the development server that picked the
  container bridge over the address anyone would mean, and it could as easily
  have picked a stale address on a network the machine no longer has, which the
  server then refuses. The address is now chosen on its own merits: the routed
  networks first, primary before secondary, then an address this server merely
  has an interface on, and never one it has no interface on at all. Ties fall
  to the lowest address, so the choice does not wander between scans.
  （**複数のネットワークにつながっている機器では、ふさわしいアドレスに送るようにしました。**
  この種の機器はアドレスごとに別の行になり、一覧では1台として表示される。右クリックのメニューが使うのは「名前を持っている行」で、**届くかどうかでは選んでいませんでした**。開発機では、誰もが
  思い浮かべるアドレスではなく**コンテナのブリッジ側**が選ばれていた。条件次第では、その機械が
  すでに持たないネットワークの古いアドレスが選ばれ、サーバーに拒否されて終わることも
  あり得た。**アドレスそのものの条件で選ぶ**ようにしました。経路のあるネットワークを優先し
  （主たるものを副次より先に）、次にこのサーバーが足だけ持つネットワーク、足を持たない
  ものは**選ばない**。同順位なら小さいアドレスを採り、探索のたびに揺れないようにした。）

### Fixed

- **A device type you chose by hand no longer disappears when a container
  restarts.** Reported from an all-container estate: a type changed to
  "Container" was back to "Unknown" after the container was restarted and the
  devices refreshed. The guard that stops a scan replacing a hand-picked type
  with a guess was working; something else was undoing it. NetBase identifies a
  device by its MAC address, and a container is handed a new one every time it
  starts — podman gives it a new address as well. The machine that came back
  was, as far as NetBase could tell, a different machine. Reproduced both ways
  it plays out: where the address changed too, the old row survives offline
  with its type and a new "Unknown" appears beside it; where the address stayed,
  the old row was deleted outright and the type went with it. That deletion is
  deliberate — when a DHCP lease passes from an old PC to a new device, the old
  machine's name and type must not follow the address to its new occupant — and
  a restarted container is indistinguishable from a reassigned lease from the
  outside. So the line is drawn differently: everything the machine reported
  about itself (its ports, its names, its vendor, its history) is still dropped
  with its row, and what a person typed is carried across — the name they gave
  it, their notes and tags, and a type they picked by hand. A *guessed* type is
  still left behind, because "Printer" was the scan's opinion of the machine
  that left and says nothing about whatever holds the address now.
  （**手動で選んだ機器の種別が、コンテナの再起動で消えてしまう不具合を修正しました。** すべてを
  コンテナで運用されている方からの報告で、「コンテナ」に変えた種別が、再起動して機器を
  更新すると「不明」に戻っていた。**推測による上書きを防ぐ仕組みは正しく働いており**、
  別のものが打ち消していた。NetBase は機器を **MAC アドレス**で見分けるが、コンテナは
  起動のたびに新しい MAC を受け取る。podman ではアドレスまで変わる。戻ってきたマシンは、
  NetBase から見れば**別の機械**だった。起こり方は2通りあり、両方を再現した。アドレスも
  変わる場合は、古い行が種別を保ったままオフラインで残り、隣に新しい「不明」が現れる。
  アドレスが同じ場合は、**古い行が削除され、種別ごと消える**。この削除は意図的なもので、
  DHCP で古い PC からアドレスが別の機器へ渡ったとき、前の機器の名前や種別を新しい
  持ち主に引き継いではならないためである。そして**再起動したコンテナと、渡されたアドレスは
  外から見分けがつかない**。そこで線を引き直した。機械が自分について報告したもの
  （ポート、名前、ベンダー、履歴）は従来どおり古い行とともに捨て、**人が入力したものだけを
  引き継ぐ** — 付けた名前、メモ、タグ、そして**手動で選んだ種別**。**推測された種別は
  引き継がない**。「プリンター」は、いなくなったマシンについてのスキャンの推測にすぎず、今そのアドレスを使っている機器には当てはまらないためです。）

- **The settings screen no longer answers 500 on a confined install.** Listing
  the fonts a terminal can borrow walks the font folders, and on a confined
  install — a snap, for one — `/usr/share/fonts` is refused outright. A folder
  that cannot be opened *throws* rather than warns, and the `@` in front of it
  does nothing about a thrown error, so the exception travelled out of the font
  list, through the settings handler, and turned the whole screen into a 500.
  The walk is now guarded, and the same refusal arriving from a folder deeper
  in is caught too rather than only the opening of the top one. A font nobody
  can read is not worth a broken screen: the folder is skipped instead.
  （**限定された環境で設定画面が 500 になる不具合を修正。** 端末で使えるフォントを一覧にするために、フォント用のフォルダーをたどりますが、限定された環境 — snap などがそうである —
  では `/usr/share/fonts` が丸ごと拒否される。開けないフォルダーは**警告ではなく例外を
  投げる**ため、前に付けた `@` では抑えられない。例外はフォント一覧から設定の処理まで
  抜けていき、**画面全体が 500** になっていた。辿る処理そのものを保護し、先頭のフォルダーを
  開くときだけでなく、**途中のフォルダーから同じ拒否が来た場合も受け止める**ようにした。
  読めないフォントのために画面全体を使えなくすることはありません。そのフォルダーは飛ばします。）

## 0.6.0 — 2026-09-14

**A bigger step than 0.4.3 → 0.5.0 was. Please read the first entry before you
update: saved connections move to RegiBase, and the ones stored before this
release are gone.**
（**0.4.3 から 0.5.0 のときよりも変更点が多い版です。更新前に最初の項目を必ずお読み
ください。保存済みの接続先は RegiBase へ移り、これまでに保存したものは消えます。**）

### Changed

- **The settings dialog is wider, its tabs sit in one row, and the tabs are
  easier to tell apart.** Four tabs in a 560-pixel dialog wrapped to two rows
  with room to spare on each; the dialog is the ordinary 660 now and they fit
  in one, sharing the width and wrapping only when the names cannot be read any
  narrower. The closed tabs were a muted grey on a near-white ground, which is
  hard to separate from the panel at a glance: the ground is darker and the
  text is the ordinary text colour. Measured rather than guessed — the text now
  sits at 12.1 against its own ground where it was 4.3, and the open and closed
  states differ by 1.21 where they differed by 1.11. Five mixes were compared
  before settling on one.
  （**設定ダイアログを広げ、タブを1段にし、開いているタブと閉じているタブを見分けやすく
  しました。** 560ピクセルの幅に4つのタブは収まらず2段に折り返していましたが、各段には
  余白がありました。通常の660ピクセルに広げ、**タブが幅を分け合って1段に収まり**、名前が
  読めなくなるときだけ折り返すようにしました。閉じているタブは**白に近い地に薄い灰色の
  文字**で、ひと目ではパネルと区別がつきませんでした。地を濃くし、文字を通常の文字色に
  しています。**当てずっぽうではなく実測**しました。文字と地の比は 4.3 → **12.1**、開いているタブと閉じているタブの地色の差は 1.11 → **1.21**。5通りの濃さを比べたうえで決めています。）

- **Acting as root now lapses on its own.** The sudo password was never stored,
  but it stayed usable for as long as the page was open — and a page left open
  on an unlocked screen is somebody else's root. It is given up after a set
  time with nothing touched: ten minutes to start with, adjustable from one to
  thirty in the settings, or never for anyone who would rather decide for
  themselves. The remaining time is shown beside the notice, and "Give up root
  now" is a button rather than a line of small print. Working in NetBase resets
  the clock; merely having the tab in front of you does not, because a tab left
  on this screen while its owner is elsewhere is the case this is for.
  （**root として操作している状態が、自動で切れるようになりました。** sudo のパスワードは
  もともとどこにも保存していませんが、**画面を開いている限り使える状態が続いて**いました。
  ロックしていない PC で開いたままの画面は、そこにいる誰でも root として使えてしまいます。
  **何も操作しないまま一定時間が過ぎたら手放します**。既定は10分、設定で1〜30分から選べ、
  「自分からは手放さない」も選べます。残り時間は通知の横に表示し、「**今すぐ root 権限を解除**」
  は小さな文字の一行ではなくボタンにしました。NetBase で何か操作すれば数え直しますが、
  **画面が目の前にあるだけでは数え直しません**。持ち主が席にいないままこの画面が開かれて
  いる、という場合のための仕組みだからです。）

- **A folder can be downloaded now, as one ZIP file.** Only single files could
  be brought back; a folder had to be walked into and its files fetched one at
  a time. The archive is built on this server rather than on the far end,
  because that is the only way that works everywhere: a host reached over FTP
  has no commands at all, and even among Unix servers zip is often missing —
  the test server here has tar but no zip. Nothing has to be installed on the
  server being visited. Three limits keep one request from running away: how
  deep it walks, how many files it takes, and how many bytes in total; reaching
  one stops the walk and says so, rather than quietly handing over half a
  folder.
  （**フォルダーを、1つの ZIP ファイルとしてダウンロードできるようにしました。** これまで
  取り込めるのは単体のファイルだけで、フォルダーは中へ入って1つずつ取るしかありません
  でした。ZIP ファイルは**接続先ではなくこのサーバーで**作ります。それが唯一どこでも同じに
  動く方法だからです。FTP の相手にはそもそもコマンドがなく、Unix のサーバーでも zip は
  入っていないことが多く（この検証機も tar はあるが zip は無し）、**相手側に何も導入する
  必要がありません**。1回の要求が際限なく走らないよう、**深さ・件数・総量**の3つに上限を
  設けています。上限に達したら、たどるのを止めてその旨をお伝えします。**黙って半分だけ渡す
  ことはしません**。）

- **"Download to my files" in the right-click menu is just "Download" now.**
  What it did was plain; the wording was not.
  （**右クリックの「自分のファイルへ取り込む」を「ダウンロード」にしました。** している
  ことは単純なのに、言い方が回りくどいものでした。フォルダーでは「ZIPでダウンロード」と
  出ます。）

- **The settings dialog is tabbed too, and the tabs take one row where they
  fit.** Four groups stacked one under another made a dialog longer than the
  screen: appearance, terminal, connections and keys, and the tool order all
  had to be scrolled past to reach the last of them. They are four tabs now,
  the same ones the connection list uses. The tabs were fixed at two to a row,
  which forced a second row even where there was width to spare; they fill the
  row and wrap only when they must.
  （**設定ダイアログもタブにし、タブは収まるなら1段にしました。** 4 つのグループを縦に並べて
  いたためダイアログが画面より長くなり、外観・端末・接続先と鍵・ツールの並びのうち最後の
  ものへ行くには手前の3つを通り過ぎる必要がありました。接続先リストと同じ形の4つのタブに
  しました。タブは**2つずつの2段に固定**していましたが、幅に余裕があっても2段になって
  しまうため、**収まるだけ横に並べ、入らないときだけ折り返す**ようにしました。）

- **The connection list settings are four tabs now, two to a row.** The four
  kinds were stacked one under another, which ran the dialog well past the
  bottom of the screen: the one being worked on was never wholly in view, and
  finding the right one meant scrolling through the other three. Putting them
  behind a single selector had been worse — three of the four were invisible
  and there was no telling what was set up. The tabs say both at once: which
  one is open, and which of the others still have nowhere to keep their
  connections (a dot on the tab).
  （**接続先リストの設定を、2段のタブにしました。** 4つの種別を縦に並べていたため、
  ダイアログが画面の下へ大きくはみ出し、**作業中の種別が一度に収まらず**、目的のものを
  探すのに他の3つを通り過ぎる必要がありました。かといって1つの選択欄にまとめたときは
  もっと悪く、**4つのうち3つが見えず**、何が設定済みかも分かりませんでした。タブなら
  両方が一目で分かります。いまどれを開いているかと、**残りのどれがまだ未設定か**（タブに
  点が付きます）。）

- **Fixed: reordering the tool list stopped the whole sidebar from working.**
  Dragging a tool into a new place left Settings, System information and Open a
  shell unresponsive. They were not covered by anything and had not been
  replaced — the screen had simply stopped redrawing. The list was built by a
  `<template v-for>` holding a button *and* a conditional rule, with the key on
  the template rather than on the elements: one turn of the loop produced two
  nodes or one, so once the order changed Vue could no longer match them up. It
  threw inside its own patch ("insertBefore: parameter 1 is not of type Node"),
  abandoned the update, and never drew anything again. The error did not reach
  window.onerror, which is why it survived my checks. The list is now one
  element per item, keyed on the element, and the rule between the two groups
  is drawn by the item it belongs to.
  （**不具合修正：ツールの並び替えをすると、サイドバー全体が動かなくなっていました。**
  項目をドラッグして並び替えると、「設定」「システム情報」「シェルを開く」が**押しても
  反応しなく**なります。何かに覆われていたのでも、ボタンが作り直されていたのでもなく、
  **画面の更新そのものが止まっていました**。一覧は `<template v-for>` の中にボタンと
  条件付きの区切り線を入れ、**キーを template にだけ**付けていました。繰り返し1回が
  2要素になったり1要素になったりするため、順序が変わると Vue が要素を対応づけられず、
  自身の更新処理の中で例外を投げて（`insertBefore: parameter 1 is not of type Node`）
  **更新を放棄**していました。この例外は `window.onerror` に届かないため、私の検査を
  すり抜けていました。一覧を**1項目1要素・要素にキー**を付ける形に改め、区切り線は
  その上の項目が引くようにしました。）

- **Fixed: "act as root" did nothing for a saved SSH connection.** SCP offers
  the SSH connections because it signs in the same way — but opening one still
  went through SFTP, which has no shell behind it and cannot put a command
  through sudo. So the tick was there, the password was taken, and `/root` came
  back unreadable anyway. Which protocol the screen is set to is now sent with
  every request, and SCP opens over SCP even when the connection was saved as
  SSH.
  （**不具合修正：保存済みの SSH 接続先では「root として操作する」が効いていませんでした。**
  SCP はサインインの仕方が同じなので SSH の接続先を候補に出しますが、**開くときは SFTP を
  使って**いました。SFTP の背後にはシェルが無く、sudo を通せません。そのため、チェックを入れてパスワードも受け付けたのに、`/root` は読めないままでした。**画面でどのプロトコルを選んでいるかを毎回の要求に添える**ようにし、SSH として保存された接続先でも SCP は
  SCP で開きます。）

- **The file list works like a file manager now.** It was a table with three
  buttons on every row, and a folder could only be entered by hitting its name
  exactly. Now: a row is selected by clicking it, a folder opens on
  double-click, and the right button offers what can be done with that row —
  open, download, copy the path, rename, change permissions, delete. The
  columns sort (folders stay above files whichever one is used), ".." walks up
  from inside the list, the owner is shown, and there is a refresh button.
  （**ファイルの一覧を、ファイル管理ソフトらしい操作にしました。** これまでは各行に
  ボタンが3つ並ぶ表で、**フォルダーは名前を正確に狙わないと開けません**でした。行は
  クリックで選択、**フォルダーはダブルクリックで開き**、**右クリックでその行にできること**
  （開く・自分のファイルへ取り込む・パスをコピー・名前変更・パーミッションを変更・削除）が出ます。列は
  並べ替えられ（どの列で並べてもフォルダーが上に残ります）、一覧の中から「..」で上の階層へ
  戻れ、所有者の列と再読み込みのボタンを足しました。）

- **The master key prompt says how long the key lasts.** Where the key is asked
  for, under the box: it is held until the browser is closed, for that session
  and nothing more. Somebody typing a master key deserves to know what they are
  agreeing to before they type it, not after.
  （**マスターキーを尋ねる場所に、有効期間を明記しました。** 入力欄の下に「このマスター
  キーはブラウザーを閉じるまで有効です（このセッションのみ有効）」と出します。マスターキーを入力する前に、何に同意するのかが分かるようにするためです。）

- **Fixed: the saved list could be chosen from without the master key, and then
  would not connect.** A name and an address in RegiBase are not secret and
  read back without the key; the password and the private key are, and do not.
  So a locked list looked complete — every server there, selectable — and
  failed at the moment of use, with the key asked for only once the connection
  had already been attempted. Offering a choice that cannot be carried out is
  worse than offering none. Choosing the list now asks for the key in the place
  the list would have been — "Please enter the RegiBase master key." — on both
  the SSH screen and file transfer.
  （**不具合修正：マスターキーが無くても保存済みの一覧から選べてしまい、選んでも接続でき
  ませんでした。** RegiBase では名前やアドレスは秘密の項目ではないため鍵が無くても読め、
  パスワードや秘密鍵は読めません。そのため**一覧は完全に見え、どれでも選べるのに、使う
  段になって失敗**し、鍵を尋ねられるのは接続を試みたあとでした。**実行できない選択肢を
  差し出すのは、何も出さないより悪い**ことです。リストを選んだ時点で、一覧があった場所に
  「**RegiBaseのマスターキーを入力してください**」と出して先に尋ねるようにしました。SSH 画面と
  ファイル転送の両方です。）

- **SCP offers the SSH connections again.** Splitting the lists by type was
  right for storage but wrong for SCP at the screen: SCP signs in over SSH with
  the same account and the same key, so every connection saved as SSH is one
  SCP can open. With the lists split, sixteen saved servers became an empty
  list on a screen that could have opened any of them. SCP's list now offers
  the SSH connections as well. Where they are *stored* has not widened — that
  is still one collection per type.
  （**SCP のリストに SSH の接続先を再び出すようにしました。** 種別でリストを分けたのは
  保存先としては正しかったのですが、**画面の SCP については誤り**でした。SCP は SSH に
  同じアカウント・同じ鍵でサインインするため、**SSH として保存した接続先はすべて SCP で
  開けます**。リストを分けた結果、16件が保存されているのに一覧が空になり、開ける相手が
  1件も出なくなっていました。SCP の一覧には SSH の接続先も出します。**保存先が広がった
  わけではありません** ― 保存先は従来どおり種別ごとに1つです。）

- **The settings name the groups the way they were asked to be named.** They
  had been relabelled "SSH", "SCP", "FTP and SFTP" and "Mail (SMTP, IMAP,
  POP3)" — wording of my own, in which Telnet had quietly disappeared. They
  read "SSH / Telnet", "SCP", "FTP / SFTP" and "SMTP / IMAP / POP3" again.
  （**設定の群の名前を、ご指示どおりの括り方に戻しました。** 私が勝手に「SSH」「SCP」
  「FTP and SFTP」「Mail (SMTP, IMAP, POP3)」と付け替えており、**Telnet が消えて**
  いました。「SSH／Telnet」「SCP」「FTP／SFTP」「SMTP／IMAP／POP3」に戻しました。）

- **The SSH screen no longer repeats its own name.** It carried a heading
  reading "SSH and Telnet" directly under the menu entry that already says so —
  the only screen of the thirteen to do it, and the same words twice in the
  same glance. The heading is gone, and the styling that existed only for it
  went with it.
  （**SSH の画面で、自分の名前を繰り返すのをやめました。** 左のメニューに「SSH・Telnet」と
  書いてあるすぐ下に、同じ「SSH・Telnet」という見出しを置いていました。**13画面のうちこの
  画面だけ**で、同じ言葉が一目の中に二度あることになります。見出しを外し、その見出しの
  ためだけにあった体裁指定も併せて削除しました。）

- **FTP and SCP no longer share one list.** The storage was split by type, but
  the screen was not: one list offered every saved FTP, SFTP, SCP and SSH
  connection together, so a server saved for FTP was offered to SCP — a machine
  that cannot answer the protocol being asked for — and the fact that the two
  are kept in different collections was hidden. The type is chosen on the
  screen now, and it picks the list as well as the protocol: SCP shows the SCP
  list, FTP and SFTP share theirs, SSH keeps its own.
  （**FTP と SCP でリストを分けました。** 保存先は種別ごとに分けたのに、**画面のリストを
  分けていませんでした**。1つのリストに FTP・SFTP・SCP・SSH の保存済み接続先がすべて並び、
  **FTP 用に保存した相手が SCP の候補として出て**いました。その機器は求められた手順に
  応えられません。別のコレクションに保存されているという事実も隠れていました。画面で種別を
  選ぶようにし、**種別が手順とリストの両方を決める**形にしました。SCP は SCP の一覧、
  FTP と SFTP は共通の一覧、SSH は SSH の一覧です。）

- **Picking from the list no longer connects on its own.** On the file transfer
  screen, choosing a saved connection opened it there and then, while the SSH
  screen waited for the button that says so. Both wait now.
  （**リストから選んだだけでは接続しないようにしました。** ファイル転送の画面では保存済みを
  選んだ瞬間に接続していましたが、SSH 画面はボタンを押すまで待ちます。**両方とも待つ**ように
  揃えました。）

- **The menu entry is "File transfer" again.** It had been renamed to the list
  of protocols it speaks, which is not what it is for.
  （**メニューの項目名を「ファイル転送」に戻しました。** 扱える手順の名前を並べた表記に
  なっていましたが、それはこの画面が何をするためのものかを表していません。）

- **The file transfer screen now works the way the SSH screen does.** The two
  do the same job — name a server, then use it — and asked for it differently:
  the SSH screen put the choice first and everything under it in one card,
  while file transfer had the typing in one card and the choice in another
  below it, with the two buttons in the opposite order and the opposite
  default. Nothing was wrong with either on its own; having both was. File
  transfer now follows the SSH screen exactly — the same choice, in the same
  order, in one card, with the chosen connection shown back the same way.
  （**ファイル転送の画面を、SSH 画面と同じ操作に揃えました。** どちらも「相手を決めて
  使う」という同じ仕事なのに、**尋ね方が違っていました**。SSH 画面は選択を先頭に置いて
  その下にすべてを1枚で収めていたのに対し、ファイル転送は手入力が上のカード、選択が下の
  カードで、**ボタンの並び順も既定も逆**でした。片方だけを見れば問題はなく、**両方ある
  ことが問題**でした。ファイル転送を SSH 画面に合わせ、同じ選択・同じ順序・1枚のカードに
  し、選んだ接続先の表示の仕方も揃えました。）

- **Where connections are kept now shows every kind at once.** Separating the
  storage by kind arrived with a selector in front of it: one kind was on
  screen and the other three were not, so there was no way to see at a glance
  what was set up and what was not — and only ever one list picker, whatever
  you were looking for. All four are listed together now, each with its own
  collection and its own field assignment, each saved on its own.
  （**接続先の保存先設定で、4つの種別すべてを同時に表示するようにしました。** 種別ごとに
  保存先を分ける機能を入れた際、その前に**種別を選ぶ欄**を置いてしまいました。画面に出るのは
  1種別だけで残り3つは見えず、**何が設定済みで何が未設定かが一目で分からない**うえ、
  リスト選択も常に1つしかありませんでした。SSH・SCP・FTP/SFTP・メールを**並べて表示**し、
  それぞれに保存先コレクションと項目の割り当てを持たせ、**個別に保存**できるようにしました。）

- **The same choice of "type it in" or "pick from the list" on both screens.**
  The file transfer screen had a card for typing and a card for the saved list
  sitting one above the other, both asking for the same server with nothing to
  say which one was in use. It is one card with the same two buttons the SSH
  screen has.
  （**ファイル転送の画面にも、SSH と同じ「手入力する／リストから選ぶ」の切り替えを付けました。**
  これまでは手入力のカードと保存済みのカードが上下に並び、**どちらを使っているのかが
  分からない**まま、同じ相手を二重に尋ねていました。1枚にまとめ、SSH 画面と同じ2つのボタンで
  切り替えます。）

- **Fixed: merging the SSH screen hid the fields you type into.** Naming the
  server became one list, and "type an address below" was the first entry in
  it. Choosing a saved connection then made the typing fields disappear with
  nothing on screen to say they could come back — so they read as deleted. It
  was worst for Telnet, which is only ever typed in and never saved, and so
  looked unreachable. How the server is named is now a choice shown as one:
  **Enter it by hand** or **Pick from the list**, always visible, always
  switchable. The typed details are kept when you go to the list and back.
  （**不具合修正：SSH 画面を1枚にまとめた際、手入力欄が隠れていました。** 相手の指定を
  1つの一覧にまとめ、「下に直接入力する」をその先頭の項目にしていました。保存済みを選ぶと
  手入力欄が消え、**戻れることが画面のどこにも書かれていない**ため、消したようにしか
  見えませんでした。とくに **Telnet は手入力しかなく保存もしない**ため、接続できないように
  見えていました。相手の指定方法を**選択として画面に出す**形に改めました。「**手入力する**」と
  「**リストから選ぶ**」を常に表示し、いつでも切り替えられます。リストへ行って戻っても、
  入力済みの内容は保たれます。）

- **A folder only root can read can now be opened over SCP.** There was no way
  to elevate at all: the listing, and every rename, delete and permission
  change with it, ran as the account that signed in, so a directory belonging
  to root came back empty — indistinguishable from an empty one. Ticking **Act
  as root** asks for the sudo password on the spot, uses it for that request,
  and keeps it nowhere: not in the settings, not in RegiBase, not on disk. It
  is held in the open page and nothing else, so reloading asks again. That is
  deliberate — a password that is never written down cannot be read out of a
  stolen database.

  **What it does not cover: downloading and uploading a file.** SCP carries the
  file itself over the very input the password would have to be typed into, so
  the two cannot share a connection. Those two actions stay unelevated and the
  far end refuses them as it always did, rather than appearing to work and
  quietly returning nothing.
  （**root しか読めないフォルダーを SCP で開けるようにしました。** これまでは昇格する
  手段が一切なく、一覧も改名・削除・権限変更も**サインインした利用者のまま**実行されて
  いました。root 所有のディレクトリは**空として返り**、本当に空の場合と見分けがつきません
  でした。「**root として操作する**」を入れるとその場で sudo のパスワードを尋ね、その
  リクエストにだけ使い、**どこにも保存しません**。設定にも RegiBase にもディスクにも
  残さず、開いている画面の中だけで保持するため、再読み込みすれば再び尋ねます。**書き残さ
  ないものは、データベースを盗まれても読み出せない**という考えによるものです。

  **対象外：ファイルのダウンロードとアップロード。** SCP はファイル本体を、パスワードを
  打ち込むべき入力そのものに流すため、両立できません。この2つは昇格せず、これまでどおり
  接続先に拒否されます。**動いたように見せて黙って何も返さない**ことはしません。）

- **"Create one for me" now builds a collection shaped for the kind you asked
  for.** It made one shape for everything, so a mailbox list arrived with a
  private key field and an SSH list with a sender address — fields nobody would
  ever fill in, on every record. There is a template per kind now: SSH and SCP
  carry the key fields, FTP and SFTP carry the password ones, and mail carries
  what a mailbox actually needs. The type field offers only the types that
  collection is for, rather than all seven. The templates belong to NetBase and
  are handed to RegiBase outright, so nothing had to be added to RegiBase to
  make them possible, and a collection built by hand still works exactly as
  well — which field means what is decided by the assignment, not by these
  names.
  （**「作ってもらう」が、選んだ種別に合った形のコレクションを作るようになりました。**
  これまでは**どの種別でも同じ1つの形**を作っていたため、メールの一覧に秘密鍵の欄が、
  SSH の一覧に差出人アドレスの欄が付いてきました。**誰も埋めない欄**が全レコードに並ぶ
  状態です。種別ごとのテンプレートを用意しました。SSH と SCP は鍵の欄を、FTP・SFTP は
  パスワードの欄を、メールはメールボックスに実際に要るものだけを持ちます。種別の欄も、
  **そのコレクションが対象とする種別だけ**を選択肢に出します。テンプレートは NetBase 側に
  あり、RegiBase へはそのまま渡すだけなので、**RegiBase に何かを追加する必要はありません**。
  手作りのコレクションがこれまでどおり使えることも変わりません。どの項目が何にあたるかは、
  これらの名前ではなく割り当てが決めるためです。）

- **Each kind of connection now has its own place in RegiBase.** One collection
  held everything, which was wrong the moment the kinds diverged: SCP reuses the
  SSH credentials, but FTP is a different account on a different machine, and
  both were being read out of the same list. SSH, SCP, FTP-and-SFTP and mail
  each name their own collection and their own field assignment now. Naming the
  same collection for several kinds is expressly allowed — SSH and SCP usually
  are the same list — so separating them costs nothing to anyone who does not
  need it. Nothing moves on upgrade: a kind that has not been given a collection
  of its own still reads the single one chosen before, so the list is unchanged
  until you separate something deliberately.
  （**接続先の種別ごとに、RegiBase の保存先を分けられるようにしました。** これまでは
  すべてを1つのコレクションに入れており、種別が食い違った時点で破綻していました。SCP は
  SSH の情報をそのまま使いますが、**FTP は別の機器の別アカウント**です。それを同じ一覧から
  読んでいました。SSH・SCP・FTP/SFTP・メールが、それぞれ自分のコレクションと項目の割り当てを
  持ちます。**複数の種別に同じコレクションを指定して構いません** ― SSH と SCP はたいてい同じ
  一覧です。更新しただけでは、保存先は何も変わりません。自分のコレクションをまだ持たない種別は、
  これまでの単一の設定をそのまま読むため、**意図して分けるまで一覧は変わりません**。）

- **A record that does not say what it is, is no longer assumed to be SSH.** It
  is taken as whatever the collection it was read from is for. The old
  assumption put FTP servers in the SSH list.
  （**種別が書かれていないレコードを、SSH と決めつけるのをやめました。** 読み出した
  コレクションが何のためのものかで判断します。これまではFTPの機器がSSHの一覧に並んでいました。）

- **SFTP is no longer offered as a separate kind to create.** It is not a kind
  of FTP but a subsystem of SSH, and since a saved SSH connection is opened for
  files over SFTP already, offering it separately only asked people to decide
  something that made no difference. FTP keeps its encryption choice, which is
  the question that was actually being asked. A connection saved as SFTP before
  this still works and still shows its own kind.
  （**SFTP を、新規作成の種別としては出さないようにしました。** SFTP は FTP の一種では
  なく SSH のサブシステムです。保存済みの SSH 接続先はすでに SFTP でファイルを開くため、別々に
  出しても**違いの無い選択を迫るだけ**でした。FTP には暗号化の選択肢が残っており、実際に
  訊きたかったのはそちらです。**これまでに SFTP として保存した接続先はそのまま動き**、
  種別も SFTP のまま表示されます。）

- **The speed test now lets you choose what to measure against.** It measured
  against M-Lab and used Cloudflare only when M-Lab could not be reached at all,
  and there was no way to ask for the other one. A network that reaches one may
  not reach the other — M-Lab needs an outbound WebSocket — and two independent
  readings of the same line are worth more than one, so both are now offered:
  *Nearest (automatic)*, *M-Lab* or *Cloudflare*. Naming one means it, rather
  than quietly measuring against the other: asking for M-Lab where no M-Lab
  server answers now says so instead of handing back Cloudflare's figure under
  M-Lab's name.
  （**速度テストで、どこと測るかを選べるようにしました。** これまでは M-Lab で測り、
  M-Lab へまったく届かないときだけ Cloudflare に切り替わる仕組みで、**もう一方を指定する
  手段がありませんでした**。片方に届く回線がもう片方に届くとは限らず（M-Lab は外向きの
  WebSocket を必要とします）、同じ回線を独立した2つの物差しで測れるほうが確かなため、
  「最も近いところ（自動）」「M-Lab」「Cloudflare」から選べるようにしました。名指しした
  場合はその指定を守ります。M-Lab を指定して1台も応答しないときは、**Cloudflare の数値を
  M-Lab の名前で返すことはせず**、届かなかったとお伝えします。）

- **Fixed: the speed test reported someone else's latency.** When measuring
  against M-Lab, the throughput came from the M-Lab server but the latency and
  jitter shown beside it were timed against `speed.cloudflare.com` — a different
  network, a different distance. The two numbers on screen described two
  different paths. Latency is now timed against the very machine the throughput
  came from.
  （**不具合修正：速度テストの遅延が、別の相手のものになっていました。** M-Lab で測る
  とき、速度は M-Lab のサーバーから得ているのに、その横に並ぶ遅延とジッターは
  `speed.cloudflare.com` に対して測っていました。相手も距離も違うため、画面の数値が
  **別々の経路の話**になっていました。遅延も、速度を測ったのと同じ機器に対して計るよう
  にしました。）

- **A saved SSH connection can now be browsed for files.** Sixteen servers were
  saved here as SSH connections, and the file transfer panel offered none of
  them: it asked for a connection of type SFTP or SCP, and refused the rest
  with "this connection is not a file transfer connection". But it is the same
  machine, the same account and the same key — the only difference is which
  subsystem is asked for after the sign-in. An SSH connection now opens over
  SFTP, and over SCP for a server that offers a shell but no SFTP subsystem.
  （**保存済みの SSH 接続先で、そのままファイルを開けるようにしました。** ここには
  SSH 接続先が16件保存されていましたが、ファイル転送の一覧には**1件も出ません**でした。
  種別が SFTP か SCP のものしか受け付けず、それ以外は「転送用の接続ではない」と撥ねて
  いたためです。しかし同じ機器・同じアカウント・同じ鍵で、違うのはサインイン後にどの
  副系統を頼むかだけです。SSH の接続先は SFTP で開き、SFTP を持たない相手には SCP で
  開くようにしました。）

- **The speed test now asks which server is nearest, instead of being told.**
  M-Lab returns its candidates in an order worked out from the address the
  request came from — a guess about geography, and here it put Seoul ahead of
  Tokyo. A measurement to the wrong country reads as a slow line rather than a
  distant one. The nearest few are now asked directly, one timed connection
  each, and the quickest is used: it costs about half a second and replaces a
  guess with a measurement. On this server it moved the reading from 187 Mbps
  down to 427.
  （**速度テストの計測先を、言われるままではなく実測で選ぶようにしました。** M-Lab は
  接続元のアドレスから推定した順で候補を返しますが、ここでは**ソウルが東京より前**に
  来ていました。国の違う相手を測ると、遠いのではなく回線が遅いように見えます。上位数件へ
  実際に接続して所要時間を測り、最も速いものを使います。かかるのは約0.5秒で、推測を実測に
  置き換えられます。当サーバーでは下りの計測値が 187 Mbps から 427 Mbps になりました。）

- **SCP can now actually be used.** The protocol was added, tested and reachable
  by the server — and by nothing else: the file transfer panel offered only SFTP
  and FTP, the list of saved connections filtered SCP out, and every label still
  read "FTP and SFTP". An SCP connection could be saved and never opened. It is
  now offered wherever SFTP is.
  （**SCP が実際に使えるようになりました。** 実装と試験は済み、サーバー側では動いて
  いましたが、**画面のどこからも選べません**でした。転送画面の選択肢は SFTP と FTP
  だけ、保存済み接続先の絞り込みは SCP を落とし、名称もすべて「FTP・SFTP」のまま。
  保存はできても開けない状態でした。SFTP が使えるところでは SCP も選べます。）

- **"Which field means what" is now "Field assignment", and the master key is
  named for what it belongs to.** A heading that describes a question rather
  than naming a thing makes the reader do the work twice. "Master key" alone
  does not say whose.
  （**「どの項目が何にあたるか」を「項目の割り当て」に、「マスターキー」を
  「RegiBase参照のためのマスターキー」に改めました。** 問いかけを見出しにすると、
  読む側が二度手間になります。「マスターキー」だけでは何の鍵か分かりません。）

- **The administration settings read better in Japanese.** "Devices — read the
  device list" had been translated as "device survey", which is not what it
  does; the two buttons that set every tool at once read as fragments; and the
  wording for scanning was inconsistent with the rest of the app.
  （**管理者設定の日本語を整えました。** `Devices — read the device list` が
  「接続機器調査」と訳されていましたが、実際は一覧を見るだけです。全ツールを一括で
  切り替える2つのボタンは「すべて全利用者」のように語として立っておらず、探索まわりの
  用語も他の画面と揃っていませんでした。）

- **The settings dialog is four groups, not eleven headings.** It had grown by
  addition until the terminal's font, the shell's language and the shell's log
  sat in three separate places with the connection list wedged between them,
  and the word "language" appeared twice at the same size meaning two different
  things — the app's language and the shell's. The subjects are now *Appearance
  and language*, *Terminal (shell and SSH)*, *Connections and keys* and *The
  list of tools*, each with its own title and a rule between them, and the
  settings inside a group sit a level below it. A setting an administrator
  changes for the whole server now says so on its label, instead of looking
  like one of the reader's own.
  （**設定画面を、11 個の見出しが並ぶ形から、4 つのグループにまとめました。** 追加を重ねた結果、
  端末のフォント・シェルの言語・シェルのログ記録が3か所に分かれ、その間に接続先
  リストが挟まる並びになっていました。「言語」という同じ語が同じ大きさで2か所に出て、
  一方はアプリの言語、もう一方はシェルの言語を指していました。**外観と言語／
  端末（シェルとSSH）／接続先と鍵／ツールの並び**の4束にまとめ、束ごとに見出しと
  区切りを置き、その中の項目は一段下げました。管理者がサーバー全体に対して変える
  設定には、その旨をラベルに明示しました。）

- **NetBase now carries its own copy of phpseclib 3, under its own name.**
  Nextcloud ships only phpseclib 2, which cannot read an Ed25519 or an ECDSA
  private key and has no SCP at all. Until now the newer library arrived by
  accident — another app happened to bundle it — so whether a modern key worked
  depended on whether an unrelated app was installed, and where it was not the
  failure was quiet.

  Carrying a second copy under the same name would only have moved the problem:
  one library can answer to a name in a running PHP process, so whichever app
  loaded first would decide which copy *both* apps used, and NetBase would be
  running on a version it never shipped or tested. The copy therefore lives
  under `OCA\NetBase\Vendor\phpseclib3`, which collides with nothing. NetBase
  always uses the library it ships; every other app keeps using its own,
  untouched. Nothing needs registering — Nextcloud's own autoloader finds it.
  （**phpseclib 3 を、NetBase 専用の名前で同梱するようにしました。** Nextcloud
  本体は phpseclib 2 のみで、Ed25519 や ECDSA の秘密鍵を読めず、SCP も持って
  いません。これまで新しい版は「別のアプリがたまたま同梱していた」ために使えて
  いただけで、無関係なアプリの有無で鍵が使えるかどうかが決まっていました。

  同じ名前のまま 2 つ目を同梱しても、問題の場所が移るだけです。1つの PHP 処理の中で1つの
  名前に応えられるライブラリは1つだけで、**先に読み込まれたアプリの版が両方の
  アプリに使われます**。つまり NetBase は、同梱も試験もしていない版で動くことに
  なります。そこで `OCA\NetBase\Vendor\phpseclib3` という NetBase 専用の名前に
  改めました。衝突が起きないため、NetBase は常に自分が同梱した版で動き、他の
  アプリは自分の版のまま一切影響を受けません。登録の仕組みも不要で、Nextcloud
  本体のオートローダーがそのまま見つけます。）

- **SCP has been added to the saved connections.** A server can offer SSH
  without the SFTP subsystem, and on that machine SCP is the only way to move a
  file. SCP itself copies a named file and nothing else — no listing, no rename,
  no mkdir — so those are supplied over the shell the SSH connection already
  provides, with every argument quoted. It is offered only where this server has
  a library that can speak it.
  （**接続の種類に SCP を追加しました。** SFTP サブシステムを持たない SSH サーバーでは、
  SCP だけがファイルを送る手段になります。SCP 自体は指定したファイルを複製するだけで、
  一覧・改名・作成の機能を持たないため、それらは SSH のシェル越しに補っています（引数は
  すべて安全に括ります）。対応ライブラリがあるサーバーでのみ選択肢に現れます。）
- **Telnet is no longer a box of its own.** It was a second card asking for the
  same host and port as the one above it. The connection form now carries a type
  beside the address — SSH or Telnet — and the fields only SSH needs appear only
  for SSH.
  （**Telnet の専用枠をやめました。** すぐ上の欄と同じホストとポートを二度尋ねる作りに
  なっていました。接続フォームにアドレスと並べて種別（SSH／Telnet）を置き、SSH でしか
  使わない欄は SSH のときだけ出します。）
- **Words that explained nothing have been replaced**, and the settings screen
  reads as separate subjects again: a rule between the headings, and the long
  grey paragraphs cut to what is worth saying.
  （**意味の伝わらない言葉を入れ替え**、設定画面を読めるように整えました。「サーバーを
  調べる」→「SSHサーバーを調べる」、「サーバーを操作する」→「サーバーに接続する」、
  「接続先の保存先」→「SSH/Telnet/FTP/SFTP/SCPの接続先リスト」、「端末の記録」→
  「シェルのログ記録」。節の間に区切り線を入れ、説明文も刈り込みました。）
- **A measurement now runs for at least two seconds.** A small size could end an
  upload while the first megabytes were still sitting in the socket buffer,
  which reported the speed of the buffer rather than of the line — an upload
  came out faster than the download. The size still caps the traffic, but only
  once the measurement has had long enough to mean anything.
  （**測定は最低2秒は行うようにしました。** 小さいサイズを選ぶと、最初の数MBが送信バッファに
  入った時点で上りが終わってしまい、回線ではなくバッファの速さを報告していました（上りが
  下りより速く出る原因です）。サイズによる通信量の上限は残しつつ、意味のある長さに達する
  までは打ち切らないようにしました。）

- **Saved connections have moved into RegiBase, and the ones stored before this
  release are gone.** Please write down anything you need before updating: host,
  user name and settings can be typed again, but a password or a private key
  kept only in NetBase cannot be recovered afterwards. Nothing is migrated,
  deliberately — the old store could be read back by the server that held it,
  and carrying those secrets across would have carried that weakness with them.
  （**保存済みの接続先は RegiBase へ移行し、これまでに保存した接続先は消えます。**
  更新前に必要な情報の控えをお取りください。ホスト・ユーザー名・設定は入力し直せますが、
  NetBase にしか無いパスワードや秘密鍵は後から取り出せません。移行は意図的に行いません。
  従来の保存方式はサーバー自身が読み戻せる形だったため、そのまま持ち越すと同じ弱さを
  持ち込むことになるからです。）
- **Why the move.** A password in RegiBase is sealed in the browser with a key
  derived from a master key that is stored nowhere — not in the database, not in
  the configuration, not on disk. NetBase could not offer that on its own: its
  own store was encrypted with the instance secret, which sits on the same
  server as the data it protects. A stolen database is now a database of
  ciphertext.
  （**移行の理由**。RegiBase のパスワードはブラウザー側で暗号化され、その鍵はどこにも保存され
  ないマスターキーから導かれます。データベースにも設定にもディスクにも残りません。NetBase
  単独ではこれを提供できませんでした。従来はインスタンス秘密鍵で暗号化しており、それは
  守るべきデータと同じサーバー上にあるからです。データベースを盗まれても、そこにあるのは
  暗号文だけになります。）
- **RegiBase is now required in order to save a connection.** Without it, a
  server can still be reached by typing its details each time; nothing is
  stored, and nothing needs to be.
  （**接続先の保存には RegiBase が必要になりました。** 無い場合でも、毎回入力すれば接続は
  できます。その場合は何も保存されません。）
- **The collection is yours, and so is its shape.** NetBase does not demand a
  collection built to its own design: you say which field is the host, which is
  the password, and so on, and it adapts. A ready-made collection can be created
  for you if you would rather not build one. A password can only be matched to a
  field RegiBase itself treats as secret, so it can never be written in the
  clear. A public key is deliberately not treated as secret.
  （**コレクションの構成は自由です。** NetBase 専用の形を強いません。どの項目がホストで、
  どれがパスワードかを指定すれば、それに合わせます。用意されたコレクションを自動で作る
  こともできます。パスワードは RegiBase で秘密の項目に設定した項目にしか割り当てられないため、
  平文で書かれることはありません。公開鍵は意図的に秘匿として扱いません。）
- **The master key is asked for once per browser session** and is forgotten when
  that session ends. It is never written down on the server.
  （**マスターキーはブラウザのセッションごとに一度だけ**尋ね、セッションが切れると失われます。
  サーバー側に書き残すことはありません。）

- **The old store for saved connections has been dropped.** 0.6.0 moved
  connections into RegiBase and said that what was kept in NetBase itself would
  not come with them; the table is now gone, and so are the passwords it still
  held. That is the point of it: they were sealed with a secret kept on the same
  server as the data.
  （**接続先の旧保存領域を削除しました。** 0.6.0 で接続先は RegiBase へ移り、NetBase 側に
  残っていたものは引き継がないとお伝えしていました。そのテーブルを削除し、そこに残っていた
  パスワードも消えました。これが目的です。旧方式はデータと同じサーバーにある鍵で
  暗号化されており、守りとして弱いものでした。）
- **Errors now speak the language you read.** Everything a tool refuses to do —
  a bad host, a file that is not there, a server that would send your password in
  the clear — was written in English wherever it was raised. It is now turned
  into your own language at the one place every error passes through, and the
  messages that carry a value (a path, a host, a byte count) were rewritten so
  the value has a place to go. All twenty languages.
  （**エラーの文言を、お使いの言語で表示するようにしました。** 不正なホスト名、存在しない
  ファイル、パスワードが平文で送られる状況など、これまで英語のまま出ていた文言を、
  すべてのエラーが通る一箇所で翻訳するようにしました。パス・ホスト名・バイト数などの値を
  含む文言は、値を差し込める形に書き直しています。20言語すべてに対応。）
- **The free-domain search now says what it found, not how it asked.** Hovering a
  result used to show "HTTP 404", which is the registry's answer, not yours. It
  now says what that means — free, taken, or why it could not be decided — and
  which registry or name server answered, with the technical reason kept on a
  second line.
  （**空きドメイン検索の説明を、意味のある文に変えました。** 結果にカーソルを合わせると
  「HTTP 404」と出ていましたが、これはレジストリ側の応答で、利用者が知りたい答えではありません。空きか、使用中か、なぜ判定できなかったかを述べ、どのレジストリ／
  ネームサーバーが答えたかも示します。技術的な理由は2行目に残しています。）

- **The internet speed test now measures against M-Lab** — the measurement
  behind Google's own speed test — instead of pulling from one fixed endpoint.
  It asks where the nearest measurement server is and uses that, which is the
  difference between measuring your line and measuring the distance to somebody
  else's CDN. Nothing has to be installed: the protocol is a WebSocket, and
  NetBase speaks it directly. Where M-Lab cannot be reached at all — an instance
  with no way out, or a blocked connection — the previous HTTP test still stands
  behind it, so the tool never simply stops working.
  （**回線速度の測定を M-Lab に切り替えました。** Google の速度テストでも使われている計測基盤で、
  固定の配信元から引くのではなく、**最寄りの測定サーバーを尋ねてそこで測ります**。これは
  「自分の回線を測る」ことと「他社CDNまでの距離を測る」ことの違いです。追加の導入物は
  不要で、通信方式（WebSocket）は NetBase が直接扱います。M-Lab に到達できない環境
  （外部へ出られない・接続が塞がれている）では、従来のHTTP測定に自動で切り替わるため、
  機能が止まることはありません。）
- **The reading is presented as a guide, because that is what it is.** The figure
  moves with the server that happened to be nearest and with the time of day, so
  the panel now names the server it measured against and says so plainly.
  （**測定値は「目安」として示すようにしました。** そのときの最寄りサーバーや時間帯に
  よって値は動きます。どのサーバーで測ったかを画面に表示し、目安である旨も明記します。）
- **The size setting is now a ceiling on the traffic a run may use.** A
  measurement that runs for ten seconds on a fast line moves a great deal of
  data; on a metered connection that matters, so the chosen size stops it early.
  （**サイズ指定は「1回の測定で使う通信量の上限」になりました。** 高速回線で10秒測ると
  相応の通信量を使います。従量制の回線では無視できないため、指定したサイズで打ち切ります。）

- **The RegiBase master key is asked for when a connection is used, not in the
  settings.** It never belonged on a settings screen: a settings screen is where
  things are kept, and this is the one thing that must not be. It is now asked
  for at the moment a saved connection is needed, held for that browser session
  alone, and forgotten when the session ends. It is written nowhere — not in the
  settings, not in the database, not on disk.
  （**RegiBase のマスターキーは、設定画面ではなく接続を使う時点で尋ねるようにしました。**
  設定画面は「保存する場所」であり、マスターキーは保存してはならない唯一のものです。
  保存済み接続先が必要になった時点で入力していただき、そのブラウザのセッションの間だけ
  保持し、セッションが切れれば失われます。設定にもデータベースにもディスクにも書きません。）
- **The terminal log is a switch now, and it keeps 5,000 steps by default.** It
  was a number that started at zero, which read like a setting somebody had
  forgotten to fill in. Recording is still off until it is switched on.
  （**端末の記録はチェック式にし、既定で 5,000 ステップを保持するようにしました。** 従来は0から
  始まる数値欄で、設定し忘れのようにも見えました。記録が既定で無効である点は変わりません。）

### Added

- **A terminal can now keep a record of what was done in it.** A shell on this
  server and an SSH window are the two places in NetBase where something is done
  rather than merely looked at, and until now nothing was left afterwards to say
  what that was. One step is a line you typed together with the answer that came
  back — the answer arrives after the Return that asked for it, so the two are
  paired the way you would read them, not the way they arrive. The colours and
  cursor moves a terminal threads through its output are taken out, so what is
  kept reads as words. Two limits hold it down: a number of steps per window,
  oldest dropped first, and a number of days counted from a window's most recent
  step — so a window still in use is never cut short, and one finished with goes
  as a whole. What is kept belongs to the account that did the work: nobody else
  can read it, and it can be thrown away one session at a time or all at once.
  **Nothing is recorded until you ask for it: the number of steps starts at zero,
  and zero means keep none.**
  （【端末の記録】シェルとSSHの画面で行った操作を残せるようにしました。1ステップは、入力した
  1行と、それに返ってきた答えです。答えはEnterの後に届くため、読むときの並びで対応付けます。
  出力に混ざる色や画面制御の符号は取り除き、文字として読める形で保存します。上限は2つで、
  画面ごとの「残すステップ数」（古いものから削除）と、「残す日数」（その画面の最後の記録から
  数えます）。使用中の画面が途中で切られることはなく、日数を過ぎたものはセッションごと消えます。
  記録はその操作を行ったアカウントだけのもので、他の方は読めません。セッション単位でも一括でも
  削除できます。**初期値は「保存しない」です（ステップ数0＝何も記録しません）。**）

### Fixed

- **The "Run command" button beside a saved SSH connection did nothing.** It
  was bound to a method that did not exist — and Vue does nothing at all for a
  click bound to a method it has not got, so the button looked dead while the
  console beside it worked perfectly. The same was true of the "Run" button for
  the ready-made questions. Both now run the line and show the output, the exit
  status and how long it took.
  （**保存済み SSH 接続先の「コマンド実行」ボタンが無反応でした。** 存在しない
  メソッドに結び付けられており、Vue は未定義のメソッドへの `@click` では**何もしません**。
  そのため、隣の対話コンソールは正常に動くのにボタンだけが反応しない状態でした。プリセットの確認を選ぶ「実行」ボタンも同じ状態でした。どちらも実行し、出力・終了状態・所要時間を表示します。）

- **After an upload, the file list did not refresh.** The file arrived — it was
  the listing that stayed behind. Upload read the folder back from the path box
  rather than from the listing itself, and the box is bound to whatever the
  reader may have typed into it, so it drifts from what is on screen. Every
  other action on that panel already read it back from the listing.
  （**アップロードの後、ファイル一覧が更新されませんでした。** ファイル自体は届いており、
  一覧だけが古いままでした。アップロード処理が、一覧そのものではなく**パス入力欄**を基準に
  読み直していたためです。入力欄の値は利用者が入力した内容に連動するため、表示中の位置から
  ずれます。同じ画面の他の操作は、いずれも一覧を基準に読み直していました。）

- **whois told you nothing about a .jp domain.** Every .jp is answered by
  JPRS, which does not write `Label: value` the way most registries do. It
  writes `[Label]` and then spaces — no colon — and for an organisational
  domain it puts an index letter in front: `a. [ドメイン名]`. The Japanese
  labels had been in the patterns from the start, but every one of them
  demanded a colon that JPRS never sends, so they could not match: `.com`
  returned six or seven details and `.jp` returned none. Both of JPRS's shapes
  are now read, an organisational domain's expiry is taken from inside its
  status line (there is no separate one), and a label JPRS sends with nothing
  after it no longer becomes an empty field. The ordinary shape is untouched,
  and a test holds both to the registries' own wording.

  One line of that fix was wrong in a way worth naming. A whois server answers
  over a socket and ends its lines with CRLF; the pattern for name servers was
  anchored as if they ended with LF, so it matched nothing and a .jp domain
  came back with its dates but no name servers. The test did not catch it
  because sample text typed into a test file ends with LF alone — it passed
  while the real thing failed. The samples are sent through the same line
  endings a socket would use now, and the test fails without the fix.
  （**whois が .jp ドメインの情報を何も返していませんでした。** .jp はすべて JPRS が
  応答しますが、JPRS は多くのレジストリのような `ラベル: 値` ではなく、`[ラベル]` の
  後に**コロンを置かず空白だけ**で値を書きます。組織用ドメインでは `a. [ドメイン名]` の
  ように索引文字が前に付きます。日本語のラベルは当初から照合パターンに含めていたものの、
  **JPRS が送らないコロンを要求していた**ため一致しようがなく、`.com` では6〜7項目
  取れるのに `.jp` では0項目でした。JPRS の2つの書式を読めるようにし、組織用ドメインに
  （前の行の「組織用ドメインに」と合わせて）組織用ドメインには有効期限の行が別に無いため、状態の行から読み取り、値の無いラベルを空項目にしないようにしました。
  従来の書式には手を触れていません。レジストリの実際の応答を固定データとした検査を添えて
  います。

  なお、その修正のうち 1 行に誤りがあったため、記録しておきます。whois サーバーはソケットで
  応答し、行末は **CRLF** です。ところがネームサーバーのパターンは行末を LF だけと見なしていたため、
  **実物では1件も一致しませんでした**。日付は取れるのにネームサーバだけが空、という形です。
  検査ファイルに書いた文字列の行末は LF のみなので、**検査は合格したまま実物が失敗**して
  いました。固定データをソケットと同じ行末に通すよう改め、修正前の規則では 0 件・修正後は
  2 件になることを確かめたうえで残しています。）

- **Choosing Telnet left the port at 22.** Two methods in the same object had
  the same name. That is not an error in JavaScript — the second simply
  replaces the first — so picking Telnet ran the file-transfer panel's version,
  which set a port on a different form, and the port beside the Telnet choice
  never moved off 22.
  （**Telnet を選んでもポートが22のままでした。** 同じオブジェクトの中に同名の
  メソッドが2つあり、JavaScript では後の定義が前を置き換えます。そのため Telnet を
  選ぶとファイル転送側の処理が走り、別の入力欄のポートを書き換えていました。）

- **Entering the master key did nothing.** Saving where connections are kept
  needs the key, so it was asked for — and then the save was never retried. The
  key was accepted, the dialog closed, and the setting was unchanged, which
  from the outside is indistinguishable from the key being refused. What was
  being attempted is now remembered and carried out once the key is given. The
  settings dialog also has a box to type the key into: it had the code for one
  but no field, so the only way to be asked was to press Save and fail.
  （**マスターキーを入れても設定が保存されませんでした。** 保存には鍵が必要なので
  尋ねてはいたものの、**解錠後に保存をやり直していません**でした。鍵は通り、画面は
  閉じ、設定は変わらない——外から見れば鍵を拒否されたのと区別がつきません。何をしよう
  としていたかを覚えておき、鍵が入った時点で実行するようにしました。あわせて設定画面
  に鍵の入力欄を置きました（処理は書かれていたのに入力欄が無く、保存して失敗する以外に
  尋ねられる道がありませんでした）。）

- **The master key prompt appeared behind the dialog that asked for it.** Both
  were on the same stacking layer, and where two things share a layer the one
  written later in the page wins.
  （**マスターキーの入力画面が、それを求めた画面の後ろに隠れていました。** 同じ
  重なりの層に置かれており、層が同じときは後に書かれた方が上になるためです。）

- **Japanese: the settings dialog said something the English never did.** Its
  subtitle had been translated as "switches NetBase's *appearance* only", but
  the dialog holds the shell log, the connection list, the SSH key folder and
  the tool order, and the English says nothing about appearance. Checked across
  all twenty languages; Japanese was the only one that had drifted. Also
  corrected in Japanese: "follow the server" read as an order rather than a
  choice, the tool list called the tools "features" in its body and "tools" in
  its heading, and folder, browser and sign-in were each spelled two ways.
  （**日本語：設定画面に、英語原文にないことが書かれていました。** 副題が「NetBase
  の**見た目だけ**を切り替えます」と訳されていましたが、この画面にはシェルのログ記録・
  接続先リスト・SSH鍵の置き場所・ツールの並びまで含まれ、英語原文は見た目とは
  言っていません。20言語すべてを確認し、ずれていたのは日本語だけでした。あわせて、
  「サーバーに従う」という硬い言い回し、見出しは「ツール」なのに本文は「機能」と
  なっていた不統一、フォルダ／フォルダー・ブラウザ／ブラウザーなどの表記ゆれも
  直しました。）

- **SCP: a file's permissions were read too small, and a name with a space in
  it lost its first word.** SCP has no directory listing of its own, so one is
  read by running `ls -la` over the shell. Two mistakes were in taking that
  reply apart: the letters r, w and x already carry their own weight and were
  being shifted by their position as well, so 0640 came back as 0600; and the
  timestamp was matched by a greedy pattern that swallowed the beginning of a
  name like "report 2026.txt". Both are now covered by a test that needs no
  server.
  （**SCP で、ファイルのパーミッションが実際より小さく読まれ、空白を含む名前が先頭の語を
  失っていました。** SCP には一覧の機能が無いため `ls -la` の出力を解析していますが、その解析に 2 つの誤りがありました。r・w・x は既に桁の重みを持っているのに位置で
  さらに桁をずらしていたため 0640 が 0600 になり、また時刻の照合が貪欲だったため
  「report 2026.txt」のような名前の先頭が飲み込まれていました。どちらもサーバー
  不要の検査で押さえました。）

- **Number boxes were as wide as the panel** for a value of one to four digits,
  and the list that matches a collection's fields ran down the dialog one row at
  a time. Both are now the size of what goes in them.
  （**数値の入力欄が、1〜4桁の値に対して画面幅いっぱい**になっていた点と、コレクションの
  項目の割り当てが1行ずつ縦に延びていた点を整えました。）

## 0.5.0 — 2026-09-10

### Added

- **Clear the ARP table (optional, opt-in).** A "Clear the ARP table" button in
  the device list forgets every remembered address so a refresh shows only what
  answers now. NetBase runs unprivileged and cannot flush the kernel table itself,
  so the button stays off until an administrator installs a tiny root helper and a
  one-line sudoers rule — a "?" beside the button shows the exact script and steps
  (for bare metal/VM and for Docker/Podman with NET_ADMIN), and NetBase probes the
  helper with a harmless "--check" and switches the button on by itself once it
  works. It is clearly marked optional, with a note not to install it if the
  security trade-off (granting the web user one root command) is unwelcome.
  （【任意・オプトイン】ARPテーブルのクリア機能を追加。機器一覧の「ARPテーブルをクリア」で
  記憶したアドレスを忘れ、更新時に今応答する機器だけを表示します。NetBaseは無権限のため自身では
  消せず、管理者が小さなrootヘルパーとsudoers設定を入れるまでボタンは無効。横の「?」から
  スクリプトと手順（物理/仮想・Docker/Podman＝NET_ADMIN）を表示し、NetBaseは無害な「--check」で
  検出して自動的にボタンを有効化します。任意である旨と、セキュリティ上のトレードオフに納得
  できない場合は設置しない注意も明記。）
- **Every tool now shows when it is working.** A slim bar slides across the top of
  the panel while any request is in flight, and the button you pressed shows a
  spinner — so an operation with no progress count of its own (Whois, TLS, DNS,
  mail, SSH, NTP…) no longer looks like nothing is happening.
  （各機能の「実行中」表示を追加。リクエスト中はパネル上部に細いバーが流れ、押したボタンに
  スピナーが出ます。進捗の数値を持たない操作（Whois・TLS・DNS・メール・SSH・NTPなど）でも
  実行中だと分かります。）

- **You can now give a device your own name.** Type a name in a device's
  properties and it is shown everywhere in place of the discovered one; if a name
  was picked up from the network, that reported name stays visible in the
  properties as well. The name you give is kept against the device, so it holds
  even when the device offers no name of its own.
  （機器に自分で名前を付けられるようにしました。プロパティで入力した名前を、検出した名前の代わりにどこでも表示します。ネットワークから名前を取得できている場合は、その名前もプロパティで確認できます。付けた名前は機器ごとに保存するため、機器が自分の名前を知らせない場合でも残ります。）
- **The properties now say how a name was obtained** — NetBIOS, mDNS or reverse
  DNS — so a reported name is never mistaken for a NetBIOS name when it came from
  somewhere else.
  （プロパティに、その名前をどの方式で取得したか（NetBIOS／mDNS／逆引きDNS）を表示する
  ようにしました。取得元が分かるので、mDNSや逆引きの名前をNetBIOS名と取り違えません。）
- **In Docker or Nextcloud-AIO, the Requirements screen now shows a ready-to-use
  setup recipe.** An app cannot bundle PHP extensions, but the official Nextcloud
  image runs any script placed in `/docker-entrypoint-hooks.d/before-starting/`
  on every start. When NetBase detects it is in a container, it lists exactly what
  the base image is missing (verified on the official image: the `sockets`
  extension, and `chromium`/`iperf3`/`iproute2`) as a one-off script that survives
  image updates without a rebuild.
  （Docker・Nextcloud-AIO で動作している場合、「必要要件」画面にそのまま使える導入手順を
  表示するようにしました。アプリはPHP拡張を同梱できませんが、公式Nextcloudイメージは
  `/docker-entrypoint-hooks.d/before-starting/` に置いたスクリプトを起動のたびに実行します。
  コンテナ内と判定すると、ベースイメージに不足している要素（公式イメージで確認：`sockets`拡張と
  `chromium`/`iperf3`/`iproute2`）を、再ビルド不要で更新後も維持される一度きりのスクリプトとして
  提示します。）

- **A device that has been switched off is no longer shown as online.** Its
  entry lingers in the kernel neighbour table as STALE, keeping its old MAC, and
  /proc/net/arp cannot tell that apart from a device that is here now — so a
  powered-off machine kept a green dot. NetBase now reads the neighbour state
  (via `ip neigh`) and, without walking the whole range, confirms the addresses
  on file with a quick TCP touch: a host that is here answers a connection
  (open or refused), one that is gone stays silent and is marked offline. On a
  re-scan the online/offline column is current. (Announce-only devices — an
  Amazon Echo, say — are still kept online by what they broadcast over mDNS/SSDP
  in a normal scan.)
  （電源を切った機器がオンライン表示のままになる不具合を修正。カーネルの近隣テーブルに
  STALE として古いMACのまま残り、/proc/net/arp では今つながっている機器と区別できないため、緑の丸が
  残っていた。近隣の状態を `ip neigh` で読み、全アドレス走査はせずに、記録済みアドレスを
  短いTCP接触で確認するようにした（在席なら接続に応答＝開放でも拒否でも、不在なら無応答で
  オフライン判定）。再スキャンでオンライン/オフラインが最新になる。※mDNS/SSDPで自ら告知する
  機器（Amazon Echo等）は、通常スキャンでは告知により在席のまま維持される。）

### Removed

- **Device tags have been removed.** They could not be seen in the list and
  served little purpose; identify a device with the name you give it (above)
  instead. Notes are kept.
  （機器のタグを廃止しました。一覧に表示されず用途が薄かったためで、機器の識別は上記の
  「自分でつけた名前」で行ってください。メモは残しています。）

### Changed

- **The free-domain search can hide the taken and the could-not-check results.**
  Two slide switches (the same control the device list uses) sit over the
  results: one for taken (×) names, one for the ones that could not be checked
  (?). Undetermined names are hidden by default, so the list leads with what is
  free or clearly taken. A taken name is shown greyed out; an unchecked one is
  greyed and struck through once, with the reason in its hover tooltip — no
  English text on the row.
  （空きドメイン検索で、使用済みと調査不能のドメインを隠せるようにしました。結果の上に
  スライドスイッチを2つ（接続機器調査と同じスイッチ）置き、使用済み（×）用と調査不能（?）用を
  用意。調査不能は初期状態で非表示にし、空きと使用済みが先に見えるようにしています。使用済みは
  グレー表示、調査不能はグレー＋一重打ち消し線で示し、理由はマウスオーバーで表示します（行に
  英語は出しません）。）
- **The free-domain search shows its results in columns on a wide screen.** The
  list flows into as many columns as the width allows (roughly one per 300px), so
  a wide window shows two or three side by side and a narrow one stays a single
  list. Each ending's name always shows in full; the diagnostic note beside it is
  what gives way when space is tight.
  （空きドメイン検索の結果を、画面幅に余裕があるとき複数列で表示するようにしました。幅に応じて
  自動で2〜3列になり、狭いときは1列に戻ります。末尾（TLD）の名前は常に全部表示し、横の理由
  表示のほうを省略します。）
- **Every column in a device's address lines is now aligned.** A device with
  several addresses lays them out in fixed columns so the eye can read down them:
  the network badge leads in a fixed-width slot (sized for 副ネットワーク9 / another
  network), then the IP and MAC at their known maxima (18 and 17 characters), then
  the full vendor name in a column half the width of the OUI database's longest
  name (54 characters, wrapping if longer, never truncated), then the open ports —
  which, because everything before them is fixed-width, begin at the same column on
  every row. Several addresses on one device are separated by a thin dotted rule.
  （機器のアドレス行の各列を整列させました。複数アドレスを持つ機器では、ネットワークバッジ
  （副ネットワーク9／別ネットワークに合わせた固定幅）→IP・MAC（最大幅18・17文字）→ベンダー名
  （OUI辞書の最長の約半分＝54文字の固定幅・超過は折返し・省略なし）→開放ポート、の順に固定幅で
  並べ、ポートの先頭が全行で同じ位置から始まるようにしました。複数アドレスは細い点線で区切ります。）
- **The device scan is now two buttons: "Refresh devices" and "Port scan".**
  "Refresh devices" re-checks which devices are online without scanning ports, so
  it is fast; "Port scan" is the fuller sweep that also reads each device's open
  ports. The per-device "Scan every port" search stays in a device's own
  properties, now labelled as being for that one device.
  （機器スキャンを「機器一覧を更新」と「ポートスキャン」の2つのボタンに分けました。
  「機器一覧を更新」はポートを調べずオンライン/オフラインを再判定する高速版、「ポートスキャン」は
  各機器の開放ポートも調べる本格版です。機器ごとの全ポート調査はプロパティ内に残し、「この機器の」と
  明示しました。）
- **"Online only" is now an on/off switch** instead of a button that swapped its
  own label.
  （「オンラインのみ」を、ラベルが入れ替わるボタンから、オン/オフのスライドスイッチにしました。）
- **The scan progress is clearer.** Each step is named as it runs (reading the
  ARP table, searching for devices, asking for names, multicast discovery,
  checking ports, reverse DNS), the multicast step shows a "listening" state
  while it waits instead of appearing frozen, and the bar no longer reads as
  going backwards between steps.
  （スキャンの進捗表示を分かりやすくしました。実行中の工程名（ARPテーブル読み込み／機器を探索／
  名前を問い合わせ／マルチキャスト探索／ポート確認／逆引きDNS）を表示し、マルチキャストの受信待ちを
  「探索中」と示して固まって見えないようにし、工程が変わるたびにバーが戻って見えないようにしました。）
- **"What to scan" lists "The ARP table only" first**, before "The whole
  network".
  （「スキャン対象」で、「ARPテーブルのみ」を「ネットワーク全体」より前に並べました。）
- **A device's note is now shown in the list and is searchable.** It used to be
  visible only in the properties; now it appears under the device (one line,
  full text on hover) and the filter box matches it too, so a note like "2F
  printer" is actually useful for finding and telling devices apart.
  （機器のメモを一覧にも表示し、検索対象にしました。これまではプロパティでしか見えません
  でしたが、機器の下に1行（全文はホバー）で表示し、絞り込み欄でも一致するようにしたので、
  「2Fの複合機」のようなメモが機器の識別・検索に役立ちます。）

### Fixed

- **Mail: STARTTLS mode never sends the password in the clear.** If a server does
  not offer STARTTLS (or a network strips it), the sign-in, mailbox and send-test
  now stop with a clear message instead of falling through to plaintext AUTH.
  （メール：STARTTLSモードで平文送信しないよう修正。サーバーがSTARTTLSを提供しない（または
  経路で除去された）場合、平文認証に進まず明確なメッセージで停止します。）
- **Mail: the SPF DNS-lookup count no longer double-counts includes.** A top-level
  `include:` was counted twice, so a healthy record with a few includes could be
  reported as over the 10-lookup limit; it now counts each lookup once.
  （メール：SPFのDNSルックアップ数がincludeを二重計上する不具合を修正。正常なレコードが上限超過と誤表示されることがありました。）
- **HTTP check: an unreachable host is reported as unreachable.** A host that
  refuses the connection or times out was shown as a reachable server missing every
  security header; it now says it could not connect. A redirect's target host is
  validated too, so a page cannot bounce the fetch onto an internal address.
  （HTTP確認：到達不能なホストを「稼働中でヘッダー欠落」と誤表示せず「接続できませんでした」と
  表示。リダイレクト先ホストも検証し、内部アドレスへ飛ばされないようにしました。）
- **A registered .jp/.co.jp domain is no longer reported as free.** JPRS answers
  with a "Domain Information" block whose fields are letter-prefixed
  ("a. [Domain Name]", "p. [Name Server]"), which the registered-check did not
  recognise, so a plainly taken name (google.co.jp) — and a suspended/pending-
  delete one (granz.co.jp) — came back undecided and was then labelled likely-free.
  A [Domain Name] / [State] block now means taken; a bare "No match!!" still means
  free.
  （登録済みの .jp/.co.jp が「空き」と表示される不具合を修正。JPRSは項目名が
  「a. [Domain Name]」のように接頭辞付きで返るため登録判定に一致せず、明らかに使用中の名前
  （google.co.jp）や停止中の名前（granz.co.jp）が「空きの可能性」になっていた。[Domain Name]／
  [State] があれば使用中、「No match!!」なら空き、と正しく判定するようにした。）
- **A domain the registry throttled or refused is no longer shown as "likely
  free".** In a gTLD sweep the shared RDAP servers — Identity Digital most of all,
  which serves 100+ endings from one host and rate-limits this server outright —
  answer HTTP 429/403; those were marked △ "likely free (registry unreachable)",
  which is misleadingly optimistic. They are now honestly "?" ("could not check"),
  and a group that answers 429/403 is dropped at once so the rest of its endings
  are marked quickly instead of each waiting out a doomed retry.
  （レジストリに制限・拒否された結果を「空きの可能性」と表示しない。gTLD一括照会では
  共有RDAP（特に Identity Digital。1台で100以上の語尾を担当し当サーバーを丸ごと制限）が
  HTTP 429/403 を返すが、これを△「空きの可能性」と楽観的に表示していた。正直に「?（判定不能／
  確認できず）」とし、429/403 を返したグループは即座に打ち切って残りを素早く判定するようにした。）
- **Port scan no longer fails on a /16 (or larger) network.** The host-count
  limit that guards the address-by-address sweep was also applied in ARP-table
  mode, where there is no sweep — only the neighbour table (at most ~1024 entries)
  is touched — so "Port scan" on a common /16 LAN (65 536 addresses) was rejected
  with "Scan target exceeds the configured limit". The limit is now enforced only
  when a sweep will actually run.
  （/16 以上のネットワークでポートスキャンが失敗する不具合を修正。総当たり探索を守る
  ホスト数上限を、探索を行わないARPテーブルのみモード（近傍テーブル≒最大1024件しか触らない）
  にも適用していたため、よくある /16 のLAN（65,536アドレス）で「上限超過」で弾かれていた。
  実際に総当たりを行うときだけ上限を判定するようにしました。）
- **A port-scan step no longer logs "Undefined variable $wait".** In
  `ScanService::stepPorts()` the port budget was computed from `$wait` before the
  variable was assigned, which logged a PHP warning on every step and, reading
  null as 0.1, over-computed the budget nine-fold. `$wait` is now set before use.
  （ポートスキャンの各ステップで `Undefined variable $wait` を記録する不具合を修正。
  `stepPorts()` で `$wait` を代入前にポートの時間配分の計算に使っていたため毎回PHP警告が出て、nullを0.1と
  読み予算が9倍に膨らんでいた。使用前に定義するよう是正。）
- **A free domain in the availability search no longer shows a raw "HTTP 404".**
  The diagnostic reason (e.g. RDAP's 404 that means "not registered") was printed
  next to the ○ mark; it is now kept only as the mark's tooltip, and the visible
  reason is shown only for the uncertain cases (△ / ?).
  （空きドメイン検索で、空き（○）の行に内部的な「HTTP 404」が出る不具合を修正。判定理由
  （例：未登録を意味するRDAPの404）は○の吹き出しにのみ残し、本文の理由表示は不確定
  （△／?）の場合だけに限定した。）
- **A slow or unreachable device no longer floods the admin log with errors.**
  The device-view proxy logged every connection timeout, TLS failure or refused
  connection at error level; these are ordinary outcomes for a network tool and
  are now logged at info (the browser is still shown a problem page).
  （応答の遅い・届かない機器で管理ログがエラーで溢れる問題を解消。機器ビューのプロキシが
  接続タイムアウト・TLS失敗・接続拒否をすべてエラーレベルで記録していたが、ネットワークツールに
  とっては通常の結果のため info 級に格下げした（ブラウザには従来どおり問題ページを表示）。）
- **The DNS tool no longer fails a whole lookup when CAA is included.** CAA was
  passed to `dns_get_record()` as the wire type number 257, which PHP 8 rejects
  with a `ValueError` that the `@` operator does not suppress, so a query with CAA
  ticked errored out entirely. CAA now uses the `DNS_CAA` constant.
  （DNS調査でCAAを含めると照会全体がエラーになる不具合を修正。CAAを `dns_get_record()` に
  型番号257で渡していたため、PHP8が `ValueError` を投げ（`@`でも抑制されない）、CAA選択時に
  照会全体が落ちていた。CAAを `DNS_CAA` 定数に修正した。）
- **A notice no longer lingers on another tab or over a new scan.** The message
  bar was shared across the whole app and never cleared, so "scan finished" sat on
  the Whois and DNS tabs and over the next scan's progress, making a running scan
  look finished. A notice is now cleared when you switch tabs and when a new scan
  starts, and an informational notice fades on its own; the progress bar shows
  only while a scan is running.
  （通知が別タブや次のスキャンに残る不具合を修正。メッセージ帯が全画面共有で消えないため、
  「調査完了」がWhoisやDNSタブ、次のスキャンの進捗の上に残り、実行中なのに完了に見えていた。
  タブ切替時とスキャン開始時に通知を消し、情報通知は自動で消えるようにした。進捗バーはスキャン中のみ
  表示する。）
- **The same address no longer appears on more than one row.** A device whose MAC
  changes (a privacy address that rotates, or a lease handed to another machine)
  left a second row for the same IP. Duplicate rows are now folded into one, both
  as they are found and once at the start of every scan.
  （同じIPアドレスが一覧に複数行出る不具合を修正。MACが変わる機器（ランダム化MACの変更や、
  リースが別機に渡った場合）で同一IPの行が二重にできていた。重複行は、検出時とスキャン開始時の
  両方で1行に統合するようにした。）
- **A name no longer follows an address to a different device.** When an address
  was handed to another machine (an old PC's lease going to an Alexa), the old
  device's name could show on the new one. A name, type and ports are now kept
  only for the same device, never carried to a different MAC that later holds the
  same address.
  （アドレスが別の機器に再割り当てされたとき、旧機器の名前が新機器に残る不具合を修正。
  旧PCのリースがAlexaに渡った等の場合に旧名が表示されていた。名前・種別・ポートは同一機器に対して
  のみ保持し、同じアドレスを後から持つ別MACには引き継がないようにした。）
- **"This server" is shown on every one of the server's own addresses.** When one
  network card holds several addresses (here 10.0.0.1 and 192.168.1.250 on the
  same card), keying them by the shared MAC let only the last one keep the badge.
  Each of the server's addresses is now its own row and each is marked.
  （サーバー自身の各アドレスすべてに「このサーバー」を表示するようにした。1枚のNICが複数の
  アドレスを持つ場合（同一NICの10.0.0.1と192.168.1.250）、共有MACをキーにしていたため最後の
  1つしかバッジが付かなかった。各アドレスを独立した行にし、それぞれにバッジを付けるようにしました。）

## 0.4.4 — 2026-09-09

### Fixed

- **The "another network" badge no longer shows as a solid black box on a dark
  theme.** It took its colour from the host's `--color-warning`, which NetBase
  does not define, so it inherited Nextcloud's — a dark colour on a dark theme —
  and its fixed dark text was lost inside it. It now uses its own amber, readable
  on any theme.
  （「別ネットワーク」バッジがダークテーマで真っ黒な箱になっていた不具合を修正。背景に
  NetBase 未定義の `--color-warning` を使っていたため Nextcloud 側の暗い色を引き継ぎ、固定の
  暗い文字と重なって潰れていた。自前のアンバー配色にして、どのテーマでも読めるようにした。）

## 0.4.3 — 2026-09-09

### Fixed

- **A device page whose text is written by its own script no longer loses that
  text in a device window.** Some router and printer pages (an ASUS router's WAN
  page among them) build their labels in JavaScript, from strings that contain a
  small piece of HTML with `target="_top"` inside. The rewrite that keeps such
  links inside the window was reaching into those strings and breaking the script,
  so the page came up with its text missing. That rewrite is now applied only to
  real HTML attributes and never inside a `<script>`, so the page's own script
  runs untouched and all of its text appears.
  （機器ページが自身のスクリプトで文言を書き込む場合に、機器ウィンドウで文言が消えていた不具合を
  修正。ASUS ルーターの WAN ページ等は JavaScript の文字列内に `target="_top"` を含む HTML 断片を
  持ち、ウィンドウ内に留めるための書き換えがその文字列を壊してスクリプトが止まっていた。書き換えを
  「本物の HTML 属性」だけに限定し `<script>` 内には一切触れないようにしたため、ページのスクリプトが
  そのまま動き、全ての文言が表示される。）
- **The device-window "Screenshot" now shows its result inside the window.** A
  device window is drawn above the app's own message bar, so a "Saved as…" note —
  or the reason a picture could not be taken — was hidden behind the very window
  it was about, and looked like nothing had happened. The message now appears in
  the window itself.
  （機器ウィンドウの「画面を保存」の結果を、ウィンドウ内に表示するようにした。機器ウィンドウは
  アプリのメッセージ帯より前面に出るため、「保存しました」や失敗理由が対象ウィンドウの裏に隠れ、
  何も起きていないように見えていた。メッセージをウィンドウ内に出すようにした。）

## 0.4.2 — 2026-09-08

### Fixed

- **The internet speed test now works at the 100 MB setting.** speed.cloudflare.com
  rejects a download request for 100,000,000 bytes or more with HTTP 403, so "100 MB"
  (100 × 1,000,000) fetched nothing and no number appeared. The download for that
  endpoint is now capped just below the limit (99,999,999 bytes), and a refused
  download is reported as an error instead of a silent zero. The 5/25/50 MB settings
  were unaffected.
  （インターネット速度テストの「100 MB」で数字が出なかった不具合を修正した。
  speed.cloudflare.com は 100,000,000 バイト以上のダウンロード要求を HTTP 403 で拒否する
  ため、100 MB ちょうど（100×1,000,000）が失敗していた。当該エンドポイントのダウンロード量を
  上限直下（99,999,999 バイト）に丸め、拒否された場合は 0 ではなくエラー表示にした。
  5/25/50 MB は影響なし。）

## 0.4.1 — 2026-09-08

### Fixed

- **Fixed a bug where clicking outside a dialog while entering data made the dialog
  disappear and discarded what you had typed.** It affected the data-entry dialogs —
  the SSH sign-in dialog, the connection editor (new/edit a saved SSH/SFTP/FTP/SMTP
  connection, including its password and private key), and the Settings dialog:
  clicking the surrounding area no longer closes them, so nothing you were entering is
  lost; close them with the ✕, Cancel or Save controls. View-only and picker dialogs
  (system information, the file picker, the page/text preview and the device panel)
  keep closing on an outside click, since they hold nothing you can lose.
  （データ入力中にダイアログの外側をクリックすると、ダイアログが消えて入力が失われてしまうバグを
  修正した。対象＝SSHサインイン・接続の新規/編集（SSH/SFTP/FTP/SMTP。パスワードや秘密鍵を含む）・
  設定の各ダイアログ。外側クリックでは閉じなくなり、✕・キャンセル・保存で閉じる。閲覧/選択系
  （システム情報・ファイル選択・プレビュー・機器パネル）は失う入力がないため従来どおり。）

## 0.4.0 — 2026-09-07

Everything since 0.3.11, which is what the customer sites have been running,
gathered into one release.

### Added

- **A terminal, not a line at a time.** SSH had a box you typed one command
  into and a box the answer came back in, which is enough for `uptime` and no
  use for anything that draws a screen. There is now a real terminal: `top`,
  `vi` and `less` run in it, colours and cursor movement work, and it is
  resized by dragging the window. PHP cannot hold a connection open between
  requests, so the server keeps the session and streams it — what is typed goes
  up one batch at a time, and what comes back arrives as it is written.
- **A sign-in dialog for SSH.** Host, port, account, and either a password or a
  private key chosen from your own Nextcloud files. A default folder for keys
  can be set in Settings, so the picker opens where the keys are kept instead
  of at the top of the file tree.
- **A device on another network, sharing the same wire, is found and stays
  found.** A camera left on its factory 192.168.1.120, plugged into a
  10.0.0.0/16 network, was invisible: it is off the server's subnet, so nothing
  routes to it, and it cannot answer a question either — its reply goes to a
  gateway it does not have. What it does do is announce itself to the multicast
  group, which is carried at the level of the wire and arrives whatever the
  addresses say. NetBase now listens to that group continuously, in the
  background, so such a device appears without a scan and is not marked offline
  for failing to answer something it was never able to answer. Its details
  carry the one command that would put this server on its network, ready to
  copy, and a button that opens a terminal on this server to run it.
- **A device can be asked about itself**, from its details: every one of its
  65,535 ports, and which of the open ones actually serve a web page. The port
  scan opens 64 connections at a time rather than the sweep's 512, because
  older hardware drops the flood and is missed at 512; the web search asks each
  port for its front page rather than guessing from the number, and a port that
  answers becomes a link in the list from then on.
- **A right-click on a device offers the ways into it** — HTTP, HTTPS, FTP, SSH
  and Telnet — built from the ports it actually has open, with Properties at the
  bottom for the panel a left-click opens. Nothing speculative is listed: a port
  that is not open is not offered, and a web page only for a port NetBase knows
  serves one or has been shown to.
- **SSH and Telnet open in a window**, the same movable, resizable frame a
  device's web page uses, so several can stand open beside the device list at
  once. Port 22 and port 23 in the device details open one instead of changing
  tab — which used to close the device and leave nowhere to go back to.
- **Telnet can now be used, not merely diagnosed.** It had a probe that read
  the banner and warned about the plain text, and nothing that would let anyone
  type at a switch. The window signs in, sends a line, reads the answer and
  hangs up — a connection per line, because PHP cannot hold one open between
  requests, which is also why nothing is left open on the device in between.
  Option negotiation is refused throughout, so the device keeps talking without
  our pretending to be a terminal.
- **Zoom, fit and a screenshot in every device window**, and a row of buttons
  where a sentence explaining the window used to be: the device's own address,
  the page's text, and the clipboard into whichever field the cursor is in.
- **Copy buttons throughout the device details** — the whole record, or any one
  row of it.
- **Five depths for the port check** (15, 106, 1,024, the high ports 1025 to
  65535, and all 65,535) and five scan speeds, with the wait for a port to
  answer now a setting of its own, since that is the number which decides how
  long a scan takes. The high ports are where a maker hides an interface it
  would rather not advertise, such as the 22401 on a router here.

### Changed

- **The device list is two lines to a column** — name over address, MAC over
  vendor, type over open ports — so a row holds what used to need sideways
  scrolling. A device that has told nobody its name is written `- no name -`
  rather than left blank.
- **What to scan is chosen first and by name** — the whole network, or the ARP
  table only — and the options beneath are arranged as the steps they are.
- **The SSH page says which boxes belong together.** It does two jobs — looking
  at a server, which needs nothing, and working on one, which needs an account —
  and ran them together in five cards with three separate host fields. Each job
  now has a heading, Telnet sits with the work rather than the looking, and the
  host typed at the top can be carried down to the sign-in with a click, so the
  two are visibly the same machine.
- **The wait for a port to answer says what it buys.** The seconds alone meant
  nothing without having thought about what a silent port costs, and the "up to
  N per device" beside them was arithmetic nobody asked for. Now: quick and
  misses slow devices, the usual, or finds the slowest and takes longest.
- **Plainer words throughout**: the ARP table is called the ARP table, the scan
  speed is a rate rather than an adjective, and links are made only for ports
  NetBase can vouch for.

### Fixed

Ten of these came out of two cameras — five from one at a customer site, five
from one here — and every one of the ten was found the same way: by signing in
and then actually using the pages behind the sign-in, rather than checking that
the front page appeared and calling the window done. None of them is particular
to a camera; they would meet any device whose own web interface is built the
same way, and the second camera was still finding them after the first five
were fixed.

- **Device pages that would not open.** A device's redirect was arriving as a
  200 with a Location nobody acted on, which left Brother, Canon, Kyocera and
  Buffalo hardware showing nothing; four ASUS routers stepped outside their
  window through `history.pushState`; and a Buffalo LinkStation reloaded itself
  once a second for ever. Found by opening every device with port 80 or 443
  across the nine sites — 73 of them — of which 32 displayed at the start.
- **A relative address that climbs with `..` no longer eats the ticket.** On the
  device the climb stops at the root; under the proxy the root is several
  segments deeper, so `../script/inputrestriction.js` from `/login.html`
  arrived with the ticket gone and came back 403. The camera's login page then
  ran without a file it needed and threw `input_edit_restriction is not
  defined`. Climbs are now resolved against the page and clamped where the
  device would clamp them — in the markup, in scripts, and in what
  `document.write` writes.
- **A POST with no content type is no longer thrown away.** Device firmware
  routinely omits it, and PHP will not parse a body it has not been told the
  shape of; taking it as a form left the device receiving an empty request. The
  camera's sign-in went 403. If nothing was parsed and something was sent, what
  was sent is what goes on.
- **Nothing but a page gets the shim.** A device also answers with things read
  by script rather than shown — the camera's sign-in returns an empty body with
  a 200 — and putting our script into that made the answer unrecognisable to
  the page that asked for it.
- **The cookies a device's own page sets now reach the device.** They live on
  this server's name alongside Nextcloud's, so Nextcloud's are left out by
  name; the session above all never leaves this origin.
- **The request says which of the device's own pages it came from.** Nextcloud
  sends `no-referrer` on everything, which is right for Nextcloud and wrong
  here: this camera turns away every page after the sign-in without it. The
  window now says same-origin — the referer never leaves this server — and the
  proxy rewrites it into the device's own address before sending it on.
- **A device window no longer sends its cookies twice.** Two sets have to go to
  the device — the session it grants at the sign-in, which the server holds and
  the browser never sees, and whatever its own page set in the browser — and
  they were being sent as two separate `Cookie:` lines. A browser never does
  that, and a small device web server reads only one of the two. This camera
  read the second, which has no session in it, decided the sign-in it had
  granted a moment earlier belonged to nobody, and answered every page after it
  with a redirect back to the login screen. Both sets now go through the same
  cookie engine and leave as the one line HTTP asks for.
- **A request with an empty body no longer arrives with one.** The parameters
  Nextcloud hands over are the query string and the body merged together, and
  taking that as the body meant the address's own question came back a second
  time as form data — `POST /action/get?subject=datetime` left here carrying
  `subject=datetime` in a body 25 bytes long. That is how this camera's pages
  ask it for their current settings, and it answered 400 to every one of them:
  the sign-in screen never offered the dialog it owes a device still on its
  factory password, and the pages behind it came up on their defaults. Only
  what was actually sent as a body is sent on as one.
- **A request with nothing to send now says how much that is.** With no body,
  curl leaves out `Content-Length` altogether; a browser always writes
  `Content-Length: 0`. Given the first, this camera's web server waits for a
  body that is never coming and eventually closes the connection with nothing
  said. Every settings page asks for its current values with exactly that kind
  of empty POST, so every page came up with its fields blank or on the first
  option in each list — the time zone reading GMT-14 when the camera was set to
  GMT+08. Measured against the device directly: no `Content-Length`, no reply
  at all; `Content-Length: 0`, the settings come back. All 27 fields on the
  Date & Time page now match what the device itself shows.
- **A file whose name has a space in it is fetched.** The browser escapes the
  space, the router unescapes it, and what reaches the proxy is a real space —
  which cannot go back into a request. Three of this camera's menu icons are
  kept under names like `Video Analytics.png`, and all three were broken
  pictures while the other eleven on the page were fine. What a path may not
  carry is escaped again on the way out, and what is already fit to send,
  the percent sign included, is left alone so that a path which was never
  unescaped is not escaped twice.
- **A port a device announced is added to what is known, not put in place of
  it.** A port scan speaks for every port it tried and may rightly take one
  away; an announcement speaks for one port only — the one the device's own
  page is on. Written down as though it were the whole truth, it erased the
  rest. This camera announces port 49152 every forty-five seconds, so a scan
  that had just found eight open ports was down to that one inside a minute,
  and the web-page search that followed had nothing left to try: it never saw
  port 80, no matter how many times the scan was run.
- **A device that answers and then stops no longer holds the window empty for
  thirty seconds.** An NTT phone system at one site sends its 403 in under a
  second and then keeps the connection open without ever finishing the body.
  A connection carrying nothing at all for ten seconds is now treated as
  finished, and the window says the device answered and then stopped rather
  than showing nothing. A stream that is genuinely working — a camera, a
  download — is carrying bytes and is never caught by this.
- **The server NetBase runs on now appears in its own device list.** A machine
  never asks the network for its own MAC address, so it is never in its own ARP
  table — and NetBase, which discovers by reading that table, could see every
  device on the network except the one it was running on. Its own interfaces
  are now written down at the start of a scan, marked "this server" in the list.
- **A device out of reach is no longer marked offline for failing to answer.**
  A scan marks everything offline and then marks back what replies, which is
  right for a device that could have replied and wrong for one that never
  could. A device that has only ever been heard announcing itself — never seen
  in the ARP table — keeps its state if it has been heard from recently.
- **A radio button is drawn as a radio button.** It had no style of its own, so
  it fell through to the rule for a text box and was rendered as one: a rounded
  rectangle with twelve pixels of padding around the dot.
- **A multicast step no longer stops without a word.** `IP_ADD_MEMBERSHIP` is
  not defined in every PHP build, and naming a constant that does not exist is
  a fatal error rather than a failed call, so the step ended silently and the
  devices that only announce themselves were never heard.
- **The standing listener actually runs.** A background job registered as
  time-insensitive is held for the maintenance window, which on an instance
  with one configured means it runs between 01:00 and 05:00 and at no other
  time — so the listener that is supposed to be hearing announcements all day
  heard none. `TIME_INSENSITIVE` is 0 and `TIME_SENSITIVE` is 1, the reverse of
  what the names suggest at a glance, and the value is written once when the
  job is first registered and never revised, so the registration has to be
  removed and remade rather than merely corrected.


## 0.3.23 — 2026-09-06

### Fixed

- **The device details fit in the panel again.** Every row of the record was as
  tall as the copy button sitting in it — 45 pixels for 20 pixels of text —
  because the button kept a full button's minimum height. Over nine rows that
  was enough to push the last of the actions below the fold.
- **The address line no longer wraps.** The name and addresses could not shrink,
  so on a narrow panel the MAC fell to a second line and left the separator
  stranded between them.

### Changed

- **A port's three ways in are on one line together.** Open in a window, render
  the page, and the plain link had been laid out as a pile, so which button
  belonged to which port was a matter of counting. The device's own actions —
  scan every port, find web pages, wake on LAN, open a typed port — are now
  separated from them by a rule.

## 0.3.22 — 2026-09-06

### Changed

- **The scan options are arranged as what they are.** The four steps of a scan
  sit on one line in the order they happen — names, multicast, ports, reverse
  DNS — and the two settings that belong to the port check sit beneath it,
  indented under the choice they modify. They had all been in a single wrapping
  row, which put an unrelated checkbox between a port setting and its own box
  whenever the window was narrow.

## 0.3.21 — 2026-09-06

### Changed

- **What to scan is now chosen first, and by name.** Two radio buttons — the
  whole network, or the ARP table only — where there had been a checkbox
  buried among the options that quietly changed what Start did. The address box
  and the scan speed belong to the first of them and appear only for it.
- **The Start button says "Start scanning"**, and sits level with the box beside
  it: the field's bottom margin and the three pixels Nextcloud gives every input
  had been holding it apart.
- **A fourth depth for the port check: the well-known ports, 1 to 1024.**
  Between the 106-port list and all 65,535, which is where most of a device's
  services actually sit.

## 0.3.20 — 2026-09-06

### Changed

- **The option is called what it does: skip the address sweep.** Reading the
  ARP table and stopping there was true to the old label but of little use — no
  names, no open ports, nothing to go on. What is worth skipping is the walk
  through every address in the network, not the work that follows it. Ticked,
  the scan starts from the ARP table and whatever announces itself, and then
  asks those devices for their names and their ports exactly as it would after
  a sweep. A device that has never spoken to this server and does not announce
  itself will not be found; everything else is, in seconds rather than minutes.

### Fixed

- **The Start button sits level with the box beside it.** The field carries a
  bottom margin meant for a stacked form, which in that row lifted the box
  twelve pixels above the button — the height of the margin.

## 0.3.19 — 2026-09-06

### Fixed

- **"Read ARP table only" now reads the ARP table only.** It had been skipping
  the address sweep and nothing else, so it went on to ask every device for its
  name over NetBIOS and mDNS, send multicast discovery, open TCP connections to
  check ports, and look up reverse DNS — seventeen seconds of probing under an
  option that says "instant", and it turned up a device that was never in the
  table at all. It now reads the kernel's table and stops. The options it makes
  meaningless — names, multicast, ports, reverse DNS, and the scan speed — are
  shown as not applying while it is ticked, and are ignored if sent anyway.

## 0.3.18 — 2026-09-06

### Changed

- **It is called the ARP table.** "Neighbour table" is the kernel's own word and
  covers IPv4 ARP and IPv6 NDP together; NetBase reads `/proc/net/arp` and the
  IPv4 limits, and nothing else, so the general word was only ever a longer way
  of saying ARP. Renamed in all twenty languages.

## 0.3.17 — 2026-09-06

### Changed

- **Reading the neighbour table is on to begin with.** A scan started without
  changing anything now answers at once, out of what this server has already
  spoken to, instead of walking the addresses. Turn it off to sweep.

## 0.3.16 — 2026-09-06

### Added

- **Scan every port**, on one device, from its details. A sweep can only give
  each device a moment; a device asked on its own can be asked about all
  65,535. It is walked in slices with the progress shown, and what is found is
  written back, so the list carries it afterwards.
- **Find web pages**, beside it. Asking is the only honest way to know which
  ports serve an interface — the number is a poor guess, since a router here
  answers on 22401 and plenty of devices have nothing on 8080. Each open port
  is asked for its front page; one that replies with a status line is a web
  page whatever its number, and its title is shown beside it with a button to
  open it. A port confirmed this way becomes a link in the list from then on,
  even though it is not one of the common ports.

## 0.3.15 — 2026-09-06

### Changed

- **Only the common ports are links in the device list.** A deeper scan turns
  up numbers whose purpose nobody knows — 22401 on a router here — and the list
  treated anything not known to be something else as a web page worth trying,
  which made most of them links that led nowhere. A number NetBase cannot vouch
  for is now printed as a number. A device page on an unusual port can still be
  opened by typing it into the device window.

## 0.3.14 — 2026-09-06

### Changed

- **The scan speed no longer carries a time estimate.** It now reads simply as
  the number of probes a second it sends, with a word on the slowest and the
  fastest about what each costs.

## 0.3.13 — 2026-09-06

### Added

- **Zoom in a device window.** Twelve steps from half size to triple, with the
  current figure between them — click it to go back to 100%. Device interfaces
  are drawn for whatever screen their maker had in mind; some are unreadable in
  a window and some waste half of it. The zoom is put on the device's own page
  rather than on the frame, so the page reflows into the same window instead of
  being scaled with it, and it is kept as the window moves from page to page.
- **Fit to window**, beside the zoom and working as a toggle. It measures what
  the page actually needs and picks the factor, then measures again on every
  page the window opens. Reaching for the step buttons takes over from it.
- **Screenshot**, which saves the page as a PNG. The picture is taken by the
  server's own headless browser pointed at the window's proxy address, not at
  the device — so it goes through the same ticket and the same stored session,
  and shows the page as it is on screen rather than the login screen.

## 0.3.12 — 2026-09-06

### Changed

- **The blue line under a device window's title is now a row of buttons.** It
  used to carry a sentence explaining the window to somebody who had already
  opened it. In its place: the device's own address onto the clipboard, the
  page's text — the selection if there is one, the whole page if not — and the
  clipboard the other way, into whichever field the cursor is in. A device
  password is nearly always pasted rather than typed, and a serial number on a
  device page is otherwise copied out by hand.

## 0.3.11 — 2026-09-06

### Fixed

- **A device page could quietly step outside its window.** Three ways, all found
  by opening every device with port 80 or 443 across nine customer sites:
  `history.pushState` was handed the device's own path with the proxy's prefix
  stripped off, which moves the address without navigating — an ASUS router
  does this on its login page, and the window ended up pointing at Nextcloud's
  root; a script assigning to `location.href` was not corrected, because that
  property cannot be hooked at run time, so the assignment now goes through an
  object that can put the address right first; and as a last resort the window
  itself notices a frame that has left the proxy's path and sends it back,
  giving up after twice so a page that insists cannot bounce for ever.

### Added

- **Five scan speeds instead of two**: 200, 500, 1,500, 5,000 and 15,000 probes
  a second, each shown with the time it will take for the addresses entered.
  The ends of the list say what they cost — the slowest is the one that misses
  nothing, the fastest misses devices — because the speed is an accuracy
  setting as much as a pacing one: on a /16 with ten devices, 15,000 a second
  found six of them and 1,500 found all ten. The default is unchanged.
- **Copy buttons in the device details.** One for the whole record, laid out as
  aligned lines to paste into a ticket or a stock list, and one on every row —
  address, MAC, vendor, reported name, workgroup, open ports, how it was found,
  first and last seen, mDNS, reverse DNS, SSDP — because a single value is what
  usually needs quoting.

## 0.3.10 — 2026-09-06

### Fixed

- **A device that answers with a redirect now opens instead of showing nothing.**
  Its status was lost on the way out: Nextcloud sends "HTTP/1.1 200 OK" for the
  response before the proxy is ever asked what the device said, and under
  FastCGI that status line is what counts — so a 301 or 302 reached the browser
  as a 200 carrying a Location nobody acted on, and the window stayed blank.
  Found across the customer fleet on Brother, Canon, Kyocera and Buffalo
  hardware, all of which redirect off their own front page. The buffered path
  now sends the status line as well as the code, which the streaming path had
  been doing all along.
- **The scan speed is called the scan speed again.** It had been renamed to the
  send rate, which was not what was asked for.

## 0.3.9 — 2026-09-05

### Fixed

- **A device window no longer reloads itself for ever.** A Buffalo LinkStation
  (LS520D724) opened on port 80 reloaded about once a second and never showed
  its login page. Its own script checks that it is at its own path and, seeing
  the proxy's prefix in front of it, redirects to where it already is — which
  fails the same check on arrival. Device firmware is written on the assumption
  that it is the whole page, so it is now told what it expects to hear: the
  path with the prefix taken off, and `window.top` pointing at the device's own
  document rather than at NetBase. `window.top.setLang is not a function`, which
  this device threw on every load, is gone with it. As a last resort, a page
  that arrives at the address it is already showing three times inside ten
  seconds is not sent there a fourth; a device that refreshes itself on a timer
  is doing something reasonable and is left alone.

## 0.3.8 — 2026-09-05

### Added

- **A third depth for the port check: every port.** All 65,535, for the device
  whose interface its maker put on 30443. It is walked across as many requests
  as it takes, so no single step overruns, and it reports its progress in ports
  rather than in devices — a count of devices would not move for minutes.
- **The wait for a port to answer is now a setting**, offered as 0.3, 0.9 or
  2 seconds with what each costs on the worst device the scan can meet. It was
  fixed at 0.9 s and invisible, which was the wrong thing to hide: this is the
  number that decides how long a scan takes. A port that refuses answers
  instantly whatever it is set to; the wait is only ever spent on a port that
  says nothing, which is what a firewall and a sleeping device both look like.

### Fixed

- **The progress bar no longer says 100% while the scan is still working.** It
  counted addresses, which are finished long before the devices found at them
  are; with the whole port range selected it sat at 100% for minutes. It now
  follows whatever phase is actually running.

### Changed

- **The send rate says what it is.** It was labelled the scan speed and offered
  "fast" or "gentle" — but it sets neither the speed of the scan nor anything a
  person could picture. It is the rate the addresses are walked through, so it
  now says 1,500/s or 500/s, and the slower one is there because a wireless
  network carries broadcasts slowly.

## 0.3.7 — 2026-09-05

### Added

- **Every control in the device scan says what it does.** Hovering over the
  target field, the speed, or any of the options now explains it in a sentence.
- **A page on any port.** A device's own interface is not always on a port the
  scan noticed, so the number can now simply be typed — with HTTP or HTTPS
  beside it, filled in from the port where the port says which — and the page
  opens through this server like any other device window.

### Changed

- **The scan speed is given in seconds, not adjectives.** "Fast" and "gentle"
  described nothing on their own. The control is now called the scan speed and
  each choice carries the time it will take for the addresses actually
  entered — read from the server's own pacing, so the figure cannot drift away
  from what the scan really does.

## 0.3.6 — 2026-09-05

### Changed

- **Plainer Japanese in the device scan.** The translation used 掃引, a word
  almost nobody says out loud, where it only ever meant "look at every address
  in turn"; it now says so in ordinary words. The pace control said 高速 and
  ひかえめ, which describe nothing on their own — it is now 調べ方 with 速さ優先
  and 負荷を抑える, so the choice explains itself.

## 0.3.5 — 2026-09-05

### Added

- **A choice of depth for the port check in device discovery.** The sweep can
  now be told to look at either the common ports — the short list of fifteen
  that tells a printer from a camera without slowing the scan — or to run a
  detailed search across 106 TCP ports: web and management interfaces, remote
  access, file, mail and directory service, databases, printers, cameras and
  the ports appliances tend to sit on. The short list stays the default, and
  the detailed search takes fewer hosts per slice so each step still finishes
  inside its time budget.

## 0.3.4 — 2026-09-05

### Fixed

- **The package is now signed.** Releases up to 0.3.3 shipped without
  `appinfo/signature.json`, so Nextcloud could not verify the app and reported
  "App signature not found, skipping app integrity check" on every server. The
  release is now signed with the app's certificate and verifies cleanly. No app
  code has changed.

## 0.3.3 — 2026-09-04

### Removed
- **Ping, traceroute, the port check, TCP ping and path MTU discovery**, and the **nmap** front end with them. The Nextcloud app store review takes the view that an app which sends probes of that kind should not be installable from the store, and NetBase follows it: the tools, their tabs, their routes and the code behind them are gone from this release.

### Changed
- Everything else works as before: device discovery and the device windows, the LAN sweep and inventory, DNS, whois, TLS and HTTP, subnet and MAC, mail, FTP and SFTP, SSH and Telnet, the clock check, the benchmarks and the server view.
- The requirements page and the administration settings no longer mention `ping`, `traceroute`, `mtr` or `nmap`, and no longer ask for them to be installed.

## 0.2.0 — 2026-08-23

### Added
- **Device windows**: a web port in the device list opens that device's own interface in a window inside NetBase, fetched through the server. A link to a local address is useless from anywhere else; this is not a link but the page itself, delivered by the server that can reach it. Several windows can be open at once, and each can be moved, resized, reloaded or made to fill the screen.
  - The window is authorised by a signed ticket that names the address, the person and an expiry, so the page needs no access to Nextcloud to be shown — and, kept at arm's length like that, cannot act as the signed-in user.
  - Only addresses on this server's own networks, or hosts a scan has actually seen, can be opened. NetBase is a network tool, not an open proxy.
  - Addresses inside the page — links, stylesheets, scripts, forms, redirects, meta refreshes and the ones its own scripts build while it runs — are pointed back through the server, and the page's character set is preserved, so Japanese device interfaces read correctly.
  - A device interface built out of frames works like the device means it to: its menu fills the frame it names, `<base target>` included, and its "replace everything" links fill the window. A sandboxed page may navigate only itself, so the window's own document does the navigating on behalf of whichever frame asked.
  - A line under the window's title says whose settings page this is and that it works from anywhere — written for whoever opens the window, not for whoever built it.
  - A **?** in the window's corner lists what works here and what does not, in as many words as that takes.
  - Files can be sent to a device through the window — new firmware, a saved configuration — which is one of the things people open a device's page for.
  - Anything that is not a page passes straight through as it arrives rather than being held in memory first, so a firmware image or a backup of any size downloads, a request for part of a file is answered as one, and a camera's picture stream keeps running.
  - The window carries the whole request: any method a device interface uses, a body of its own making — JSON and the rest — and the parts of the browser's request a device may care about, including what language to answer in.
  - A device that asks for a password in the older digest way is answered too, not only the plain way.
  - An address the page builds for itself while it runs, a redirect to another device, and a link to one, all stay inside NetBase — a second device gets a window's worth of ticket of its own.
  - A device interface is opened on whatever port it sits on, not only the familiar ones. Ports that answer something other than a web page are left alone.
  - The page can reach nothing but the proxy: its scripts, styles, images, forms and requests are pinned by policy to NetBase's own proxy path, so a device page cannot call a Nextcloud endpoint even when shown in full. It also stays sandboxed against navigating anything but itself — a device that tries to break out of frames cannot take the browser with it — and its own "replace everything" links fill the window instead.
  - The device's session is kept: a sign-in cookie without an expiry is never written to a cookie file, which is exactly what a router or a printer sets, so it is stored deliberately for that person and that device. Without it the device asked for a password again on the next page.
  - A device that asks for a user name and password is answered inside the window: a browser will not show its own sign-in box in a window kept away from Nextcloud, so NetBase asks instead and keeps the answer encrypted, for that person and that device alone. When the device stops accepting it, it is dropped and asked for again.
  - The window has a back button, a front-page button and an address line that follows the page, keeping its own trail — a page held at arm's length cannot be asked where it has been.
  - Links a device aims at the whole browser (`_top`, `_parent`, `_blank`) are turned back on the window, in the markup and in whatever its scripts set later, so nothing walks out of NetBase.
- A test rig under `tests/testrig` serves everything that makes a real device interface awkward — EUC-JP without a charset header, root-relative assets, escaping targets, a redirecting login with a cookie, a frameset, `document.write`, XHR and HTTP authentication — so the windows can be checked against it.
- The tools in the sidebar can be dragged into whatever order you work in, and the order is kept for your account. Alt with the up and down arrows does the same without a mouse, and **Settings** puts the list back the way it shipped. A tool added later, or one you are granted later, appears at the end rather than disappearing.
- The sidebar's appearance and language dialog is now simply **Settings**.

### Changed
- The device list now defaults to administrators. It is not a lookup like whois or ping but the inventory of a private network — what is on it, what it answers on, what it is called — and that belongs to whoever runs the network. Every instance can still hand it to a group, or to everyone, in the app's admin settings.
- A web port is shown as a link only to an account that may open a device window; to anyone else it is plain text rather than a link that can only be refused.

## 0.3.2 — 2026-08-25

### Changed
- **NetBase works on a phone.** The tool list slides in from a button beside the title instead of standing beside the work; every row of fields stacks rather than being squeezed; a wide table keeps all its columns and slides sideways to show them; and the device list shows the name, address and open ports, with the rest a tap away in the panel that already holds it.
- A device's own settings page fills a phone's screen, below Nextcloud's header, so both the page and the way back stay in reach.
- The window's controls — back, front page, reload, fill the screen, help, close — are drawn rather than borrowed from whatever arrows and crosses the font happens to carry, so they have the same weight on every system.
- Panels and dialogues start below Nextcloud's own header instead of under it, where their title and close button used to disappear.
- The administration settings fit a phone too: the tool list keeps the name and the setting side by side, and stacks them on the narrowest screens.

## 0.3.0 — 2026-08-24

### Added
- **Keeping what you found**: every tool's results can be copied to the clipboard, downloaded as a text file, or written straight into a **NetBase** folder in your own Nextcloud files — named by tool and time, never over the top of an earlier one.
- The tools in the sidebar can be dragged into whatever order you work in; Alt with the arrow keys does the same without a mouse.
- Addresses are typed as what they are. A MAC goes into six boxes, an IPv4 address into four and a prefix: a full pair or three digits moves to the next box, backspace in an empty one steps back, and pasting a whole address fills the row. Combining networks takes a row per network, with **+** and **−**. Ranges and IPv6 keep a plain text box, one tick away.
- Beside each address field is a list of what NetBase already knows — the devices it found, this server's own networks, and what was last asked about. The clock check lists sixteen public time servers, and the DNS tools list the public resolvers by name.
- Every card in the subnet tools now says what it answers, rather than showing a box and leaving you to guess.

### Changed
- The README and the store description are organised around what each part is built on and what it is for, rather than a list of features.
- The settings list gets its own dark icon, so NetBase looks like every other entry there rather than a white gap.

## 0.1.0 — 2026-08-22

First working version.

### Added
- Privilege-free LAN discovery: neighbour-table priming and read-back, with per-device names from NetBIOS, mDNS, WS-Discovery, SSDP and reverse DNS
- Bundled IEEE MA-L / MA-M / MA-S vendor database (53,694 prefixes) with binary-search lookup and randomised-MAC detection
- Device type classification from open ports, vendor and reported names
- Device inventory with rename, type, tags, notes, first/last seen and CSV export
- Chunked scanning with live progress, so a /16 never blocks a single request
- Sweep slices and send rate sized from the kernel neighbour table and from what Wi-Fi can carry: on a /16 with ten devices, 20,000 packets/s found six of them and 1,500/s found all ten
- Neighbour-table headroom detection, with the exact sysctl command to raise it
- Tools: DNS (with SPF/DMARC), whois with IANA referral following, ping, traceroute, TCP port check with banners, TLS certificate and HTTP header inspection, subnet calculator, MAC vendor lookup, Wake-on-LAN, server network information
- Benchmarks: live per-interface throughput from the kernel counters, internet speed test with latency and jitter, LAN throughput over iperf3, a DNS resolver comparison that includes this server's own resolver, an HTTP timing breakdown and per-hop path quality over mtr
- A System information dialog in the app sidebar: this server's basics, the tools that work now, and the ones an install would unlock — with the command for this machine's package manager. Ordinary users see which capabilities are dormant, without the system details or the commands
- Mail server testing: a domain policy audit (MX with forward-confirmed reverse DNS, SPF with its DNS-lookup budget, DMARC, DKIM key sizes, MTA-STS including the policy file, TLS-RPT, BIMI, DANE/TLSA, autoconfiguration SRV records and seven public blocklists), a server test for SMTP/IMAP/POP3 with STARTTLS and certificate details, an open-relay test that stops before anything is sent, a real test message through a saved SMTP account, and a mailbox check over IMAP or POP3 — all spoken directly over stream sockets, with no ext-imap
- Open ports in the device list are links: web ports open the device's own page, and FTP, SSH and mail ports open the matching NetBase tool with the address filled in
- Show the page: with a headless Chromium installed, a device's web page is rendered on the server and shown as a picture, which also works for pages only the server can reach
- FTP and SFTP can be used without saving anything first — type the details, connect, and save to the list afterwards if you want it again
- An SSH console window: each line reconnects and carries the working directory across, so cd, ls and tail behave as expected, with command history on the arrow keys. Programs that need a real terminal cannot run there, and the window says so
- The clock check moved out of the SSH tab into one of its own, and "This server" moved into System information, which is now shown to administrators only
- SSH commands: sign in to a saved connection with a password or a private key and run a command, with presets for a system snapshot, disk usage, failed services, network configuration, listening sockets, pending updates and sign-in history
- DNS in depth: any record type (TLSA, DS, DNSKEY, SSHFP, CAA, SVCB and the rest) asked of any resolver with the reply's flags, a side-by-side comparison across the large public resolvers, a delegation trace from the root servers, and a zone-transfer test — all spoken as raw DNS rather than through PHP's resolver functions
- TLS version matrix: which of TLS 1.0 to 1.3 a server still accepts, with findings; security-header assessment on the HTTP inspector
- TCP ping for hosts that drop ICMP, and path-MTU discovery
- Subnet splitting into equal networks and aggregation of scattered addresses into the fewest CIDR blocks; port checks accept ranges and presets
- FTP and SFTP: browse a remote server and stream files both ways between it and your own Nextcloud files, with folder create/rename/delete. FTP through ext-ftp, SFTP through the phpseclib Nextcloud already ships, signing in with a password or a private key
- Saved connections, per account: the credential is encrypted with ICrypto, decrypted only for one connection, never sent back to the browser, and masked in the protocol transcripts
- SSH and Telnet probes: identification string, complete algorithm list from the KEXINIT packet, host key fingerprints, optional sign-in-method discovery, and warnings for SHA-1, CBC, RC4, DSA and undersized RSA host keys
- Clock check over NTP, reporting this server's offset against a time server
- Twenty languages: English, Japanese, German, Spanish, French, Italian, Portuguese, Russian, Chinese, Korean, Arabic, Hindi, Turkish, Indonesian, Vietnamese, Thai, Persian, Polish, Ukrainian and Czech — 677 strings each, including every finding the server writes. The language can be chosen inside NetBase, independently of Nextcloud's, and switches without reloading the page
- A per-user Theme dialog in the app sidebar: follow Nextcloud, or pin NetBase to light or dark for that account. The choice is stored on the account and painted server-side, so a reload never flashes the wrong colours
- An optional-components panel in the administration settings: every component with its state, what it enables, what happens without it, and the install command for the package manager this server actually has
- nmap front end with presets, XML result parsing and a strict argument allow-list
- Per-tool access control in Nextcloud's administration settings: each tool is set to administrators only, administrators plus named groups, or every signed-in user. Reading the device list is a separate permission from running a sweep, so the list and ping can be open to everyone while scanning stays with administrators
- The app menu entry is hidden — and the page answers 403 — for users allowed no tool at all, which is itself a setting
- occ commands `netbase:scan` and `netbase:devices`
- The NetBase mark, converted from the supplied artwork to outlines so it renders identically without the Rubik font installed: `img/app.svg` (white, for the app menu) and `img/logo.svg` (full colour, used in the sidebar and on the loading screen), cropped to the artwork and sized by height so it fills its space
- English and Japanese translations
