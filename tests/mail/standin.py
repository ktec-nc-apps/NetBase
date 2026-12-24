"""A mail server that says what it is told to, for the tests.

  python3 standin.py CONVERSATION.json

The file holds {"greeting": "...", "answers": [["regex", "reply"], ...]}: every
line a client sends is answered with the reply of the first regex it matches
(CR LF is added at the end). It listens on a free port of the loopback, prints
the number, and writes the lines it was sent to CONVERSATION.json.log.
"""
import json, re, socket, sys, threading

with open(sys.argv[1], encoding="utf-8") as f:
    plan = json.load(f)
log = open(sys.argv[1] + ".log", "w", encoding="utf-8", buffering=1)
answers = [(re.compile(rx, re.I), reply) for rx, reply in plan["answers"]]


def serve(s):
    try:
        s.sendall(plan["greeting"].encode() + b"\r\n")
        data = False
        for raw in s.makefile("rb"):
            line = raw.rstrip(b"\r\n").decode("utf-8", "replace")
            log.write(line + "\n")
            if data and line != ".":
                continue
            data = False
            for rx, reply in answers:
                if rx.search(line):
                    s.sendall(reply.encode() + b"\r\n")
                    data = reply.startswith("354")
                    if re.match(r"(\w+ LOGOUT|QUIT)$", line, re.I):
                        return
                    break
    except OSError:
        pass
    finally:
        s.close()


listen = socket.create_server(("127.0.0.1", 0))
print(listen.getsockname()[1], flush=True)
while True:
    threading.Thread(target=serve, args=(listen.accept()[0],), daemon=True).start()
