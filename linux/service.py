"""Supervise one authenticated loopback helper per desktop session."""
import os
import secrets
import selectors
import signal
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PROVIDERS = {"claude": "Claude Code", "codex": "Codex", "agy": "Antigravity"}


class Service:
    def __init__(self, base, selected):
        selection = ",".join(key for key in PROVIDERS if key in selected) or "none"
        self.key = secrets.token_hex(32)
        self.origin = None
        self.selection = selection
        env = {k: v for k, v in os.environ.items() if k in {
            "HOME", "USER", "LOGNAME", "PATH", "SHELL", "LANG", "LC_ALL", "DISPLAY", "WAYLAND_DISPLAY",
            "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME", "XDG_STATE_HOME", "XDG_DATA_HOME", "XAUTHORITY",
            "DBUS_SESSION_BUS_ADDRESS", "TERM"}}
        env.update(HOST="127.0.0.1", COZY_LINUX_DESKTOP="1", COZY_APP_ACCESS=self.key,
                   COZY_APP_PROVIDERS=selection, COZY_HARNESS_ROOT=str(ROOT),
                   COZY_HARNESS_PARENT_PID=str(os.getpid()),
                   COZY_HARNESS_STATE_PATH=str(base / f"cards-{selection}.json"))
        self.process = subprocess.Popen(
            [str(ROOT / "cozy-harness")], cwd=ROOT, env=env, stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, start_new_session=True, bufsize=0)

    def connect(self):
        with selectors.DefaultSelector() as selector:
            selector.register(self.process.stdout, selectors.EVENT_READ)
            if selector.select(20):
                line = self.process.stdout.readline(64).decode("ascii").strip()
                if line.startswith("COZY_READY ") and line[11:].isdigit() and 0 < int(line[11:]) <= 65535:
                    self.origin = "http://127.0.0.1:" + line[11:]
                    return self.origin
        raise RuntimeError("No ready signal")

    def page(self, lang):
        return f"{self.origin}/?desktop=1&linux=1&lang={lang}#cozy={self.key}"

    def close(self):
        if self.process.poll() is None:
            try:
                os.killpg(self.process.pid, signal.SIGTERM)
                self.process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                os.killpg(self.process.pid, signal.SIGKILL)
                self.process.wait()
            except ProcessLookupError:
                self.process.wait()
        self.process.stdout.close()
