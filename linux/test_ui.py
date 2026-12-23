"""Exercise installed GTK widgets and rendered WebGL in a disposable X11 session."""
import json
import os
import subprocess
import sys
import time
import traceback
from pathlib import Path

sys.path.insert(0, "/usr/lib/cozy-harness")
from desktop import Cozy, Gio, GLib, LOGIN, board, login_enabled, set_login
from tray import ITEM, PATH, WATCHER

out = Path(sys.argv[1]).resolve()
root = Path.home() / "Cozy Studio"
root.mkdir()
for i, status in enumerate(["complete", "done", "active", "closed"]):
    board.atomic_json(root / f".ai-state/goals/{i}/goal.json", {"status": status})
board.atomic_json(root / ".cozy/dashboard.json", {"version": 1, "widgets": [
    {"type": "number", "title": "Reviews", "source": "data/demo.json", "field": "reviews"}]})
board.atomic_json(root / ".cozy/data/demo.json", {"reviews": 6})
board.atomic_json(root / ".cozy/data/services.json", {"last_run": time.time(), "services": {"Studio": {"status": "ok"}}})
subprocess.run(["git", "init", "-q", str(root)], check=True)
app = Cozy()
app.lang = "ko"
errors = []
complete = False


def fail(*args):
    errors.append(True)
    traceback.print_exception(*args)
    app.quit()


sys.excepthook = fail


def shot(name):
    subprocess.run(["import", "-window", "root", str(out / (name + ".png"))], check=True, timeout=10)
    print("PASS capture", name, flush=True)


def steps():
    global complete
    results = []

    def js(script):
        def finished(view, result):
            results.append(view.evaluate_javascript_finish(result).to_string())
        app.view.evaluate_javascript(script, -1, None, None, None, finished)

    for language in ("ko", "en"):
        for _ in range(100):
            if app.view:
                js("""JSON.stringify([!!document.querySelector('#kitchen-canvas')?.getContext('webgl2'),
                    document.querySelectorAll('#theme-bar [data-theme]').length,
                    document.querySelector('#stat-chefs')?.textContent.includes('✅'),
                    document.querySelector('#btn-lang')?.textContent, location.hash])""")
                while not results:
                    yield 100
                state = json.loads(results.pop())
                if state == [True, 5, True, language.upper(), ""]:
                    break
            yield 300
        else:
            shot(language + "-failed")
            raise RuntimeError("WebGL, client or locale did not initialize")
        yield 2600
        shot(language + "-room")
        if language == "ko":
            for name in ("airport", "coworking", "library", "studio", "buffet"):
                js("document.querySelector('[data-theme=" + name + "]').click();'clicked'")
                while not results:
                    yield 100
                assert results.pop() == "clicked"
                yield 1300
                js("document.querySelector('#theme-bar .active')?.dataset.theme")
                while not results:
                    yield 100
                assert results.pop() == name
            print("PASS five theme transitions")
        app.activate_action("board", None)
        if not app.roots:
            app.register(str(root))
        while app.scanning:
            yield 100
        assert app.snapshot["done"] == 2 and app.snapshot["checked"] == 4
        assert app.snapshot["widgets"] == [("Reviews", "6")]
        assert app.stack.get_visible_child_name() == "board"
        yield 900
        shot(language + "-board")
        app.activate_action("preferences", None)
        yield 600
        shot(language + "-settings")
        if language == "ko":
            previous = app.worker.process
            app.language.set_selected(1)
            app.login_check.set_active(True)
            app.apply()
            assert previous.poll() is not None and app.lang == "en"
            assert app.login_check.get_active() and login_enabled()
            set_login(False)
            assert not LOGIN.exists()
            LOGIN.write_text("# managed elsewhere")
            set_login(False)
            assert LOGIN.read_text() == "# managed elsewhere"
            print("PASS login opt-in, removal and external entry preservation")
            yield 600
    assert board.obj(app.settings)["language"] == "en"
    assert app.selected == []
    # Only the watcher is synthetic. Exercise actual registration, activation and loss.
    bus = app.get_dbus_connection()
    xml = """<node><interface name="org.kde.StatusNotifierWatcher">
        <method name="RegisterStatusNotifierItem"><arg type="s" direction="in"/></method>
        </interface></node>"""
    info = Gio.DBusNodeInfo.new_for_xml(xml).interfaces[0]
    def register(conn, sender, path, interface, method, params, reply):
        assert params.unpack() == (PATH,)
        reply.return_value(None)
    registration = bus.register_object("/StatusNotifierWatcher", info, register, None, None)
    owner = Gio.bus_own_name_on_connection(bus, WATCHER, Gio.BusNameOwnerFlags.NONE, None, None)
    for _ in range(40):
        if app.tray.active:
            break
        yield 100
    assert app.tray.active
    app.background = True
    app.window.close()
    yield 150
    assert not app.window.get_visible()
    bus.call(bus.get_unique_name(), PATH, ITEM, "Activate", GLib.Variant("(ii)", (0, 0)),
             None, Gio.DBusCallFlags.NONE, 3000, None, None)
    yield 600
    assert app.window.get_visible()
    app.window.close()
    Gio.bus_unown_name(owner)
    yield 600
    bus.unregister_object(registration)
    assert app.window.get_visible() and not app.tray.active and not app.on_close()
    print("PASS tray registration, D-Bus activation, recovery and no-tray fallback")
    complete = True
    app.quit()


sequence = steps()


def tick():
    try:
        delay = next(sequence)
        GLib.timeout_add(delay, tick)
    except StopIteration:
        pass
    except Exception:
        fail(*sys.exc_info())
    return False


GLib.timeout_add(700, tick)
app.run(["cozy-harness-desktop"])
assert complete and not errors and app.worker is None
print("PASS installed GTK and WebKit session")
