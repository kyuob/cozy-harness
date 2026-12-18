"""Exercise only the bundled helper with a temporary home. Never call real AI services."""
import os
import time
from pathlib import Path
import selectors
import socket
import subprocess
import sys
import tempfile

app = Path(sys.argv[1]).resolve()
exe = app / "Contents/Helpers/cozy-harness"
for busy in (False, True):
    with tempfile.TemporaryDirectory() as folder, socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        if busy:
            sock.listen()
        else:
            sock.close()
        env = dict(HOME=folder, TMPDIR=folder, PATH="/usr/bin:/bin", HOST="127.0.0.1",
                   COZY_HARNESS_ROOT=str(app / "Contents/Resources"), PORT=str(port),
                   COZY_APP_PROVIDERS="none", COZY_HARNESS_PARENT_PID=str(os.getpid()))
        with subprocess.Popen([exe], env=env, cwd=folder, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as child:
            try:
                with selectors.DefaultSelector() as sel:
                    sel.register(child.stdout, selectors.EVENT_READ)
                    assert sel.select(10), "no startup signal"
                    line = child.stdout.readline().decode()
                    assert line.startswith("COZY_READY "), "unexpected signal"
                    bound = int(line.split()[1])
                    assert (bound != port) == busy and 0 < bound <= 65535
                    listeners = subprocess.check_output(["/usr/sbin/lsof","-nP","-a","-p",str(child.pid),
                                                         "-iTCP:"+str(bound),"-sTCP:LISTEN"], text=True)
                    assert "127.0.0.1:" + str(bound) in listeners
                if not busy and "--soak" in sys.argv:
                    samples = []
                    start = time.monotonic()
                    for _ in range(37):
                        assert child.poll() is None
                        samples.append(int(subprocess.check_output(["ps","-p", str(child.pid), "-o","rss="])))
                        if len(samples) < 37:
                            time.sleep(5)
                    assert samples[-1] - min(samples) < 128 * 1024, "Review memory growth"
                    print("soak seconds", round(time.monotonic()-start), "RSS KiB first/last/max", samples[0], samples[-1], max(samples))
            finally:
                if child.poll() is None:
                    child.terminate()
                child.wait(timeout=8)
            assert child.returncode == 0
        assert not (Path(folder)/".cozy-harness").exists()
        print("private helper start/stop OK, occupied port", busy)

# Let a short-lived parent exit normally without notifying its child.
with tempfile.TemporaryDirectory() as folder, socket.socket() as sock:
    sock.bind(('127.0.0.1',0))
    env.update(HOME=folder, TMPDIR=folder, PORT=str(sock.getsockname()[1]))
    sock.close()
    with subprocess.Popen(['/bin/sleep','1']) as owner:
        env['COZY_HARNESS_PARENT_PID'] = str(owner.pid)
        with subprocess.Popen([exe],env=env,cwd=folder,stdout=subprocess.PIPE,stderr=subprocess.PIPE) as child:
            try:
                owner.wait(timeout=3)
                assert child.wait(timeout=8) == 0 and b'COZY_READY ' in child.stdout.read()
            finally:
                if child.poll() is None:
                    child.terminate()
    print('Parent disappearance cleanup OK')
