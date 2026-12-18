"""Throwaway pty bridge, Python 3 standard library only.
Run: python3 -I bridge.py COLS ROWS PROGRAM [ARGS...]
Bytes on stdin go to the program's terminal, its output goes to stdout. fd 3 takes lines "COLS ROWS" to resize.
The first line on stderr is "child PID". When stdin closes or this gets SIGTERM, the program gets SIGHUP.
"""
import fcntl
import os
import pty
import select
import signal
import struct
import sys
import termios

cols, rows = int(sys.argv[1]), int(sys.argv[2])
command = sys.argv[3:]


def set_size(fd, cols, rows):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


pid, master = pty.fork()
if pid == 0:
    set_size(0, cols, rows)  # the child's stdin is the terminal
    os.environ["TERM"] = "xterm-256color"
    os.environ["COLORTERM"] = "truecolor"
    os.execvp(command[0], command)

sys.stderr.write(f"child {pid}\n")
sys.stderr.flush()


def stop(*_):
    try:
        os.kill(pid, signal.SIGHUP)
    except ProcessLookupError:
        pass
    try:
        os.waitpid(pid, 0)
    except ChildProcessError:
        pass
    os._exit(0)


signal.signal(signal.SIGTERM, stop)
signal.signal(signal.SIGHUP, stop)
pending = b""
watched = [0, 3, master]
while True:
    ready, _, _ = select.select(watched, [], [])
    if master in ready:
        try:
            data = os.read(master, 65536)
        except OSError:
            data = b""
        if not data:
            break
        while data:
            data = data[os.write(1, data) :]
    if 0 in ready:
        data = os.read(0, 65536)
        if not data:
            stop()
        while data:
            data = data[os.write(master, data) :]
    if 3 in ready:
        more = os.read(3, 4096)
        if not more:
            watched.remove(3)  # the resize pipe closed, the rest still works
            continue
        pending += more
        *lines, pending = pending.split(b"\n")
        if lines:
            c, r = lines[-1].split()
            set_size(master, int(c), int(r))  # the kernel sends SIGWINCH to the program

try:
    _, status = os.waitpid(pid, 0)
    code = os.waitstatus_to_exitcode(status)
except ChildProcessError:
    code = 0
sys.stderr.write(f"exit {code}\n")
sys.stderr.flush()
