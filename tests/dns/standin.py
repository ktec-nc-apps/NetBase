#!/usr/bin/env python3
"""
Stand-in name servers for tests/dns_answers_test.php, one behaviour to an
address, on port 53 of the loopback of a network namespace of its own. The
messages are put together here, byte by byte from RFC 1035 4.1, so that the app
is not tested against its own idea of them.
"""
import selectors, socket, struct, sys, time

NOERROR, SERVFAIL, NXDOMAIN, REFUSED = 0, 2, 3, 5


def name(n):
    return b"".join(bytes([len(p)]) + p.encode() for p in n.split(".")) + b"\0"


def rr(owner, kind, data):
    return name(owner) + struct.pack(">HHIH", kind, 1, 300, len(data)) + data


def a(owner, ip):
    return rr(owner, 1, socket.inet_aton(ip))


def soa(zone):
    return rr(zone, 6, name("ns1." + zone) + name("hostmaster." + zone) + struct.pack(">5I", 1, 2, 3, 4, 5))


def reply(query, rcode, answers=()):
    end = 12
    while query[end]:
        end += query[end] + 1
    question = query[12:end + 5]
    return query[:2] + struct.pack(">HHHHH", 0x8180 | rcode, 1, len(answers), 0, 0) + question + b"".join(answers)


def asked(query):
    labels, at = [], 12
    while query[at]:
        labels.append(query[at + 1:at + 1 + query[at]].decode())
        at += query[at] + 1
    return ".".join(labels), struct.unpack(">H", query[at + 1:at + 3])[0]


def udp(host, query):
    who, _ = asked(query)
    if host == "127.0.0.2":
        return reply(query, REFUSED)
    if host in ("127.0.0.3", "127.0.0.4"):
        time.sleep(0.02)
        return reply(query, NOERROR, [a(who, "192.0.2.1")])
    if host == "127.0.0.5":
        time.sleep(0.02)
        return reply(query, NOERROR, [a(who, "192.0.2.99")])
    if host == "127.0.0.6":
        return reply(query, SERVFAIL)
    return None  # 127.0.0.7 says nothing


def tcp(host, query):
    zone, _ = asked(query)
    if host == "127.0.0.3":  # hands its zone over: SOA first and last (RFC 5936 2.2)
        return reply(query, NOERROR, [soa(zone), a("www." + zone, "192.0.2.1"), soa(zone)])
    if host == "127.0.0.4":  # no error, and no zone either
        return reply(query, NOERROR)
    return reply(query, REFUSED)


sel = selectors.DefaultSelector()
for n in range(2, 8):
    host = f"127.0.0.{n}"
    u = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    u.bind((host, 53))
    sel.register(u, selectors.EVENT_READ, ("udp", host))
    if n < 7:
        t = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        t.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        t.bind((host, 53))
        t.listen(8)
        sel.register(t, selectors.EVENT_READ, ("tcp", host))
print("ready", flush=True)
while True:
    for key, _ in sel.select():
        kind, host = key.data
        if kind == "udp":
            query, peer = key.fileobj.recvfrom(4096)
            answer = udp(host, query)
            if answer:
                key.fileobj.sendto(answer, peer)
        else:
            conn, _ = key.fileobj.accept()
            conn.settimeout(3)
            try:
                size = struct.unpack(">H", conn.recv(2))[0]
                answer = tcp(host, conn.recv(size))
                conn.sendall(struct.pack(">H", len(answer)) + answer)
            except (OSError, struct.error):
                pass
            conn.close()
