#!/usr/bin/env python3
"""A small FTP server for tests/transfer_safety_test.php. Standard library only.

    ftpd.py ROOT PORT CONTROL

Serves the folder ROOT on 127.0.0.1 to anybody, one thread per connection.
CONTROL is a JSON file read before every command; its keys make the server
misbehave the way real ones do:

    list    "fail": the folder cannot be listed; "dos": lines in DOS form
    mlsd    false: MLSD is not known
    size    false: SIZE is not known
    rnto    number of renames to refuse from now on
    retr    bytes to send before the data connection breaks off
    stor    bytes to take before the data connection breaks off
    quiet   true: a file that could not be written whole is still "226 complete"
"""
import json, os, posixpath, socket, socketserver, sys, time

ROOT, PORT, CONTROL = sys.argv[1], int(sys.argv[2]), sys.argv[3]


def control():
    try:
        with open(CONTROL) as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def spend(key):
    c = control()
    if c.get(key, 0) > 0:
        c[key] -= 1
        with open(CONTROL, 'w') as f:
            json.dump(c, f)
        return True
    return False


class Session(socketserver.StreamRequestHandler):
    def say(self, line):
        self.wfile.write((line + '\r\n').encode())

    def real(self, path):
        full = posixpath.normpath(posixpath.join(self.cwd, path or '.'))
        return full, os.path.join(ROOT, full.lstrip('/'))

    def data(self):
        s, _ = self.passive.accept()
        self.passive.close()
        return s

    def handle(self):
        self.cwd, self.rest, self.passive, self.source = '/', 0, None, None
        self.say('220 test server')
        for raw in self.rfile:
            word, _, arg = raw.decode().rstrip('\r\n').partition(' ')
            word = word.upper()
            try:
                f = getattr(self, 'do_' + word, None)
                if f is None:
                    self.say('502 not known')
                elif f(arg) is False:
                    return
            except OSError as e:
                self.say('550 ' + (e.strerror or 'failed'))

    def do_USER(self, a): self.say('331 password')
    def do_PASS(self, a): self.say('230 in')
    def do_TYPE(self, a): self.say('200 ok')
    def do_SYST(self, a): self.say('215 UNIX Type: L8')
    def do_NOOP(self, a): self.say('200 ok')
    def do_PWD(self, a): self.say('257 "%s"' % self.cwd)

    def do_QUIT(self, a):
        self.say('221 bye')
        return False

    def do_CWD(self, a):
        full, here = self.real(a)
        if not os.path.isdir(here):
            return self.say('550 no such folder')
        self.cwd = full
        self.say('250 ok')

    def do_PASV(self, a):
        self.passive = socket.create_server(('127.0.0.1', 0))
        p = self.passive.getsockname()[1]
        self.say('227 passive (127,0,0,1,%d,%d)' % (p >> 8, p & 255))

    def listing(self, arg, line):
        c = control()
        if c.get('list') == 'fail':
            self.data().close()
            return self.say('550 permission denied')
        _, here = self.real(arg)
        names = sorted(os.listdir(here))
        self.say('150 here it comes')
        s = self.data()
        s.sendall(''.join(line(n, os.stat(os.path.join(here, n))) + '\r\n' for n in names).encode())
        s.close()
        self.say('226 done')

    def do_LIST(self, a):
        def line(n, st):
            isdir = (st.st_mode & 0o170000) == 0o040000
            if control().get('list') == 'dos':
                return '12-23-26  10:00AM %20s %s' % ('<DIR>' if isdir else st.st_size, n)
            return '%srw-r--r-- 1 u g %d Dec 23 10:00 %s' % ('d' if isdir else '-', st.st_size, n)
        self.listing('' if a.startswith('-') else a, line)

    def do_MLSD(self, a):
        if control().get('mlsd') is False:
            return self.say('500 not known')

        def line(n, st):
            isdir = (st.st_mode & 0o170000) == 0o040000
            return 'type=%s;size=%d;modify=%s;UNIX.mode=%04o; %s' % (
                'dir' if isdir else 'file', st.st_size, time.strftime('%Y%m%d%H%M%S', time.gmtime(st.st_mtime)), st.st_mode & 0o7777, n)
        self.listing(a, line)

    def do_SIZE(self, a):
        if control().get('size') is False:
            return self.say('500 not known')
        _, here = self.real(a)
        if not os.path.isfile(here):
            return self.say('550 no such file')
        self.say('213 %d' % os.path.getsize(here))

    def do_REST(self, a):
        self.rest = int(a)
        self.say('350 from there')

    def do_RETR(self, a):
        _, here = self.real(a)
        with open(here, 'rb') as f:
            f.seek(self.rest)
            self.rest = 0
            left = control().get('retr')
            self.say('150 here it comes')
            s = self.data()
            while chunk := f.read(8192 if left is None else min(8192, left)):
                s.sendall(chunk)
                if left is not None:
                    left -= len(chunk)
            s.close()
        self.say('226 done' if left is None else '426 broken off')

    def do_STOR(self, a):
        _, here = self.real(a)
        c = control()
        left, short = c.get('stor'), False
        f = open(here, 'r+b' if self.rest and os.path.exists(here) else 'wb', buffering=0)
        f.seek(self.rest)
        self.rest = 0
        self.say('150 send it')
        s = self.data()
        while chunk := s.recv(8192):
            if left is not None:
                chunk = chunk[:left]
                left -= len(chunk)
                if not chunk:
                    short = True
                    break
            try:
                while chunk and not short:
                    chunk = chunk[f.write(chunk):]
            except OSError:
                short = True
        s.close()
        f.close()
        self.say('226 done' if not short or c.get('quiet') else '452 no space, or broken off')

    def do_DELE(self, a):
        os.unlink(self.real(a)[1])
        self.say('250 gone')

    def do_MKD(self, a):
        os.mkdir(self.real(a)[1])
        self.say('257 "%s"' % a)

    def do_RMD(self, a):
        os.rmdir(self.real(a)[1])
        self.say('250 gone')

    def do_RNFR(self, a):
        self.source = self.real(a)[1]
        self.say('350 to what?' if os.path.lexists(self.source) else '550 no such file')

    def do_RNTO(self, a):
        to = self.real(a)[1]
        # Counted for the name itself, not for the names files are set aside under.
        if '.netbase-' not in to and '.netbase-' not in self.source and spend('rnto'):
            return self.say('550 refused')
        os.rename(self.source, to)
        self.say('250 ok')

    def do_SITE(self, a):
        parts = a.split(' ', 2)
        if parts[0].upper() == 'CHMOD':
            os.chmod(self.real(parts[2])[1], int(parts[1], 8))
        self.say('200 ok')


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


Server(('127.0.0.1', PORT), Session).serve_forever()
