"""Run this build alone in menu-bar demo mode. Never operates an existing instance."""
from pathlib import Path
import os, socket, subprocess as sp, sys, tempfile, time

app = Path(sys.argv[1]).resolve()
with tempfile.TemporaryDirectory() as home:
    with socket.socket() as probe:
        probe.bind(('127.0.0.1',0))
        port = probe.getsockname()[1]
    env = dict(HOME=home, TMPDIR=home, CFFIXED_USER_HOME=home, PATH='/usr/bin:/bin',
               COZY_HARNESS_PORT=str(port), LANG='en_US.UTF-8')
    proc = sp.Popen([app/'Contents/MacOS/CozyHarness', '-welcome1', 'YES', '-barOnly', 'YES',
                     '-connections', '()', '-autoUpdate', 'NO', '-ApplePersistenceIgnoreState', 'YES',
                     '--skip-launch-update-check'],
                    cwd=home, env=env, stdout=sp.DEVNULL, stderr=sp.DEVNULL)
    def children():
        return sp.run(['/usr/bin/pgrep','-P',str(proc.pid),'-x','cozy-harness'],
                      stdout=sp.PIPE, text=True).stdout.split()
    try:
        for _ in range(60):
            assert proc.poll() is None
            owned = children()
            if owned:
                status = sp.run(['/usr/sbin/lsof','-nP','-a','-p',owned[0],'-iTCP:'+str(port),'-sTCP:LISTEN'],
                                capture_output=True, text=True)
                if '127.0.0.1:' + str(port) in status.stdout:
                    break
            time.sleep(.2)
        else:
            raise RuntimeError('No owned child listener')
        time.sleep(3)
        assert proc.poll() is None and children() == owned and len(owned) == 1
    finally:
        if proc.poll() is None:
            proc.terminate()
        proc.wait(timeout=12)
    time.sleep(1)
    assert proc.returncode == 0
    assert sp.run(['/bin/ps','-p',owned[0]],capture_output=True).returncode != 0
    assert sp.run(['/usr/sbin/lsof','-nP','-iTCP:'+str(port),'-sTCP:LISTEN'],capture_output=True).returncode == 1
    print('Isolated menu app lifecycle and child teardown OK')
