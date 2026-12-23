"""Linux desktop entry point. Run through cozy-harness-desktop with isolated Python."""
import os
import signal
import sys
import threading
import time
from datetime import date
from pathlib import Path
from urllib.parse import urlsplit

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Gdk", "4.0")
gi.require_version("WebKit", "6.0")
from gi.repository import Gdk, Gio, GLib, Gtk, Pango, WebKit

sys.path.insert(0, str(Path(__file__).resolve().parent))
import board
from service import PROVIDERS, ROOT, Service
from tray import Tray

APP_ID = "dev.cozyharness.Linux"
ICONS = ROOT.parent.parent / "share/icons/hicolor/128x128/apps"
LOGIN = Path(GLib.get_user_config_dir()) / "autostart" / (APP_ID + ".desktop")
LOGIN_ENTRY = """[Desktop Entry]
Type=Application
Name=Cozy Harness
Exec=/usr/bin/cozy-harness-desktop
TryExec=/usr/bin/cozy-harness-desktop
Icon=dev.cozyharness.Linux
"""


def login_enabled():
    """Do not take ownership of an entry written by a desktop settings tool."""
    if not os.path.lexists(LOGIN):
        return False
    try:
        if board.read(LOGIN, 4096) == LOGIN_ENTRY:
            return True
    except (OSError, ValueError, RuntimeError):
        pass
    return None


def set_login(enabled):
    current = login_enabled()
    if current is None or enabled == current:
        return
    if enabled:
        LOGIN.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
        with LOGIN.open("x", encoding="utf-8") as stream:
            stream.write(LOGIN_ENTRY)
    else:
        LOGIN.unlink()


def box(horizontal=False, spacing=12):
    return Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL if horizontal else Gtk.Orientation.VERTICAL,
                   spacing=spacing)


def label(text, style="", wrap=False):
    widget = Gtk.Label(label=str(text), xalign=0, wrap=wrap)
    if style:
        widget.add_css_class(style)
    if not wrap:
        widget.set_ellipsize(Pango.EllipsizeMode.END)
    return widget


def button(text, callback, style=""):
    widget = Gtk.Button(label=text)
    if style:
        widget.add_css_class(style)
    widget.connect("clicked", lambda *_: callback())
    return widget


def page(body):
    for side in ("start", "end", "bottom", "top"):
        getattr(body, "set_margin_" + side)(26)
    scroll = Gtk.ScrolledWindow(vexpand=True, hexpand=True)
    scroll.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)
    scroll.set_child(body)
    return scroll


def clear(container):
    while container.get_first_child():
        container.remove(container.get_first_child())


class Cozy(Gtk.Application):
    def __init__(self):
        super().__init__(application_id=APP_ID)
        self.base = Path(GLib.get_user_state_dir()) / "cozy-harness"
        self.base.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.settings = self.base / "settings.json"
        prefs = board.obj(self.settings) or {}
        self.lang = prefs.get("language")
        if self.lang not in ("ko", "en"):
            self.lang = "ko" if GLib.get_language_names()[0].startswith("ko") else "en"
        self.selected = [key for key in PROVIDERS if isinstance(prefs.get("providers"), list)
                         and key in prefs["providers"]]
        folders = prefs.get("folders")
        self.roots = [p for p in folders if isinstance(p, str) and os.path.isabs(p) and "\0" not in p][:12] if isinstance(folders, list) else []
        self.window = self.view = self.worker = self.tray = None
        self.scanning = self.exiting = False
        self.snapshot = None
        self.period = 7
        self.recorded = {}
        self.retry_at = {}
        self.background = prefs.get("background") is True

    def t(self, ko, en):
        return ko if self.lang == "ko" else en

    def save(self):
        board.atomic_json(self.settings, dict(language=self.lang, providers=self.selected,
                                             folders=self.roots, background=self.background))

    def do_startup(self):
        Gtk.Application.do_startup(self)
        Gtk.Window.set_default_icon_name(APP_ID)
        theme = Gtk.IconTheme.get_for_display(Gdk.Display.get_default())
        theme.add_search_path(str(ICONS))
        css = Gtk.CssProvider()
        css.load_from_path(str(ROOT / "desktop.css"))
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
        for name, key, action in (("room", "1", lambda: self.show("room")),
                                  ("board", "2", lambda: self.show("board")),
                                  ("preferences", "comma", lambda: self.show("prefs")),
                                  ("quit", "q", self.quit)):
            item = Gio.SimpleAction.new(name, None)
            item.connect("activate", lambda *_, cb=action: cb())
            self.add_action(item)
            self.set_accels_for_action("app." + name, ["<Control>" + key])
        for sig in (signal.SIGINT, signal.SIGTERM):
            GLib.unix_signal_add(GLib.PRIORITY_DEFAULT, sig, self.quit)

    def do_activate(self):
        if not self.window:
            self.window = Gtk.ApplicationWindow(application=self, title="Cozy Harness",
                                                default_width=1200, default_height=790)
            self.window.connect("close-request", self.on_close)
            self.tray = Tray(self, ICONS)
            self.layout()
            GLib.timeout_add_seconds(60, self.daily)
            GLib.timeout_add_seconds(2, self.monitor)
            self.daily()
        self.window.present()

    def on_close(self, *_):
        if self.background and self.tray.active:
            self.window.set_visible(False)
            return True
        return False

    def do_shutdown(self):
        self.exiting = True
        self.stop()
        if self.tray:
            self.tray.close()
        Gtk.Application.do_shutdown(self)

    def layout(self):
        t = self.t
        if not self.window.get_realized():
            bar = Gtk.HeaderBar()
            self.window.set_titlebar(bar)
        else:
            bar = self.window.get_titlebar()
            for item in self.header_items:
                bar.remove(item)
        brand = box(True, 8)
        brand.append(Gtk.Image.new_from_icon_name(APP_ID))
        brand.append(label("Cozy Harness", "brand"))
        bar.pack_start(brand)
        self.mode = button(t("도구 연결", "Connect tools") if not self.selected else
                           t("연결된 도구", "Connected tools") + f" · {len(self.selected)}", lambda: self.show("prefs"))
        bar.pack_end(self.mode)
        self.header_items = [brand, self.mode]
        self.stack = Gtk.Stack()
        self.room = box()
        self.room.set_vexpand(True)
        self.room.set_hexpand(True)
        self.stack.add_titled(self.room, "room", t("디오라마", "Diorama"))
        self.board_body = box(spacing=18)
        self.stack.add_titled(page(self.board_body), "board", t("대시보드", "Dashboard"))
        self.stack.add_titled(self.preferences(), "prefs", t("설정", "Settings"))
        bar.set_title_widget(Gtk.StackSwitcher(stack=self.stack))
        self.stack.connect("notify::visible-child-name", self.switched)
        self.window.set_child(self.stack)
        self.render()
        self.start()

    def show(self, name):
        self.stack.set_visible_child_name(name)

    def switched(self, *_):
        if self.stack.get_visible_child_name() == "board" and self.roots:
            self.scan()

    def preferences(self):
        t = self.t
        pane = box(spacing=16)
        pane.set_halign(Gtk.Align.CENTER)
        pane.set_size_request(540, -1)
        pane.append(label(t("내 작업 환경", "Your workspace"), "title"))
        pane.append(label(t("선택한 도구의 최근 작업 기록을 이 PC에서 읽어 카드로 저장합니다.\n모두 해제하면 예시 작업만 표시합니다.",
                            "Selected tools share recent activity with local cards on this computer.\nLeave all tools off to explore the demo."), "hint", True))
        self.checks = {}
        for key, name in PROVIDERS.items():
            self.checks[key] = Gtk.CheckButton(label=name, active=key in self.selected)
            pane.append(self.checks[key])
        pane.append(label(t("실제 AI 회의를 승인하면 질문과 선택한 자료가 각 서비스로 전송될 수 있고 사용료가 발생할 수 있습니다.",
                            "Approving a live meeting may send your question and selected files to the providers and incur charges."), "hint", True))
        pane.append(Gtk.Separator())
        row = box(True)
        row.append(label(t("언어", "Language")))
        self.language = Gtk.DropDown.new_from_strings(["한국어", "English"])
        self.language.set_selected(0 if self.lang == "ko" else 1)
        row.append(self.language)
        pane.append(row)
        self.tray_check = Gtk.CheckButton(label=t("트레이가 있으면 창을 닫아도 계속 실행", "Keep running on close when a tray is available"),
                                          active=self.background)
        pane.append(self.tray_check)
        self.login_check = None
        if ROOT == Path("/usr/lib/cozy-harness"):
            enabled = login_enabled()
            self.login_check = Gtk.CheckButton(label=t("로그인할 때 자동으로 시작", "Start when I sign in"),
                                              active=enabled is True, sensitive=enabled is not None)
            if enabled is None:
                self.login_check.set_tooltip_text(t("시스템 시작 프로그램 설정에서 관리하세요.",
                                                    "Manage this entry in your desktop startup settings."))
            pane.append(self.login_check)
        pane.append(label(t("Ctrl+1 디오라마    Ctrl+2 대시보드    Ctrl+Q 종료",
                            "Ctrl+1 Diorama    Ctrl+2 Dashboard    Ctrl+Q Quit"), "hint"))
        actions = box(True)
        actions.append(button(t("저장하고 다시 연결", "Save and reconnect"), self.apply, "suggested-action"))
        actions.append(button(t("앱 종료", "Quit"), self.quit))
        pane.append(actions)
        pane.append(label("Cozy Harness for Linux · " + (ROOT / "VERSION").read_text().strip(), "hint"))
        self.pref_error = label("", "bad")
        pane.append(self.pref_error)
        return page(pane)

    def apply(self):
        previous = self.lang, self.selected, self.background
        self.lang = ("ko", "en")[self.language.get_selected()]
        self.selected = [k for k, check in self.checks.items() if check.get_active()]
        self.background = self.tray_check.get_active()
        prior_login = login_enabled()
        try:
            if self.login_check and self.login_check.get_sensitive():
                set_login(self.login_check.get_active())
            self.save()
        except OSError:
            self.lang, self.selected, self.background = previous
            self.pref_error.set_text(self.t("설정을 저장할 수 없습니다.", "Couldn't save preferences."))
            if self.login_check and prior_login is not None:
                try:
                    set_login(prior_login)
                except OSError:
                    self.pref_error.set_text(self.t("로그인 설정을 확인하세요.", "Check your startup settings."))
            return
        self.stop()
        self.layout()

    def stop(self):
        if self.view:
            self.view.stop_loading()
            if self.view.get_parent():
                self.room.remove(self.view)
            self.view = None
        if self.worker:
            worker, self.worker = self.worker, None
            worker.close()

    def message(self, text, retry=False):
        clear(self.room)
        pane = box()
        pane.set_halign(Gtk.Align.CENTER)
        pane.set_valign(Gtk.Align.CENTER)
        pane.set_vexpand(True)
        pane.append(label(text, "brand", True))
        if retry:
            pane.append(button(self.t("다시 시도", "Try again"), self.start))
        else:
            spin = Gtk.Spinner(spinning=True)
            pane.append(spin)
        self.room.append(pane)

    def failed(self, worker):
        if worker is self.worker and not self.exiting:
            self.stop()
            self.message(self.t("디오라마를 열 수 없습니다. 그래픽 설정을 확인하세요.",
                                "Could not open the diorama. Check your graphics settings."), True)
        return False

    def monitor(self):
        if self.worker and self.worker.process.poll() is not None:
            self.failed(self.worker)
        return not self.exiting

    def start(self):
        self.message(self.t("작업실을 여는 중…", "Opening the studio…"))
        try:
            self.worker = Service(self.base, self.selected)
        except OSError:
            self.failed(None)
            return
        threading.Thread(target=self.wait_for_service, args=(self.worker,), daemon=True).start()

    def wait_for_service(self, worker):
        try:
            worker.connect()
            GLib.idle_add(self.attach, worker)
        except (OSError, ValueError, RuntimeError):
            GLib.idle_add(self.failed, worker)

    def attach(self, worker):
        if worker is not self.worker or self.exiting:
            return False
        view = WebKit.WebView(network_session=WebKit.NetworkSession.new_ephemeral())
        view.set_vexpand(True)
        view.set_hexpand(True)
        view.get_settings().set_enable_webgl(True)
        view.connect("decide-policy", self.policy)
        view.connect("permission-request", self.deny)
        view.connect("web-process-terminated", lambda *_: GLib.idle_add(self.failed, worker))
        view.connect("load-failed", lambda *_: bool(GLib.idle_add(self.failed, worker)))
        clear(self.room)
        self.room.append(view)
        self.view = view
        view.load_uri(worker.page(self.lang))
        GLib.timeout_add_seconds(40, self.health, view, worker)
        return False

    def health(self, view, worker):
        if self.view == view:
            script = "!!document.querySelector('#theme-bar button') && !!document.querySelector('canvas')?.getContext('webgl2')"
            def done(browser, result):
                try:
                    if browser.evaluate_javascript_finish(result).to_boolean():
                        return
                except GLib.Error:
                    pass
                if browser == self.view:
                    self.failed(worker)
            view.evaluate_javascript(script, -1, None, None, None, done)
        return False

    @staticmethod
    def deny(view, request):
        request.deny()
        return True

    def policy(self, view, decision, kind):
        if kind == WebKit.PolicyDecisionType.NAVIGATION_ACTION:
            uri = decision.get_navigation_action().get_request().get_uri()
            if self.worker and self.worker.origin and uri.startswith(self.worker.origin + "/") and urlsplit(uri).path == "/":
                return False
        elif kind == WebKit.PolicyDecisionType.RESPONSE:
            response = decision.get_response()
            if self.worker and response.get_uri().startswith(self.worker.origin + "/") and decision.is_mime_type_supported():
                return False
        decision.ignore()
        return True

    def choose(self):
        picker = Gtk.FileChooserNative.new(self.t("프로젝트 폴더 선택", "Choose project folder"), self.window,
                                           Gtk.FileChooserAction.SELECT_FOLDER, self.t("등록", "Add"), self.t("취소", "Cancel"))
        def selected(dialog, response):
            try:
                if response == Gtk.ResponseType.ACCEPT and dialog.get_file():
                    self.register(dialog.get_file().get_path())
            finally:
                dialog.destroy()
        picker.connect("response", selected)
        picker.show()

    def register(self, path):
        try:
            root = str(board.folder(path))
        except (TypeError, ValueError, OSError, RuntimeError):
            self.notice.set_text(self.t("홈 폴더 전체나 링크 대신 프로젝트 폴더를 선택하세요.",
                                        "Choose a project folder directly. Home, root and links are excluded."))
            return
        self.set_roots([root] + [p for p in self.roots if p != root])

    def set_roots(self, roots):
        if len(roots) > 12:
            self.notice.set_text(self.t("폴더는 12개까지 등록할 수 있습니다.", "You can save up to 12 folders."))
            return
        old, self.roots = self.roots, roots
        try:
            self.save()
        except OSError:
            self.roots = old
            self.notice.set_text(self.t("설정을 저장할 수 없습니다.", "Couldn't save preferences."))
            return
        self.snapshot = None
        self.render()
        self.scan()

    def daily(self):
        if self.roots and not self.scanning:
            due = board.due(self.roots, self.recorded, self.retry_at, date.today(), time.monotonic())
            if due:
                self.scan(due)
        return not self.exiting

    def scan(self, pending=None):
        if not self.roots or self.scanning:
            return
        roots = pending or self.roots[:1]
        visible = self.roots[0]
        self.scanning = True
        if visible in roots:
            self.notice.set_text(self.t("확인 중…", "Checking…"))
        def task():
            results = {}
            day = date.today()
            for path in roots:
                if self.exiting:
                    return
                try:
                    results[path] = board.scan(path, self.base, day)
                except (ValueError, OSError, RuntimeError):
                    results[path] = None
            GLib.idle_add(self.finished, results, day, visible)
        threading.Thread(target=task, daemon=True).start()

    def finished(self, results, day, visible):
        self.scanning = False
        if self.exiting or not self.roots:
            return False
        for root, data in results.items():
            if data and len(data["verified"]) == 4:
                self.recorded[root] = day
                self.retry_at.pop(root, None)
            else:
                self.retry_at[root] = time.monotonic() + 900
        if self.roots[0] not in results:
            if self.roots[0] != visible:
                self.scan()
            return False
        self.snapshot = results[self.roots[0]]
        self.render()
        if self.snapshot is None:
            self.notice.set_text(self.t("폴더를 읽거나 기록을 저장할 수 없습니다.", "Could not read the folder or save its history."))
        return False

    def render(self):
        t, body = self.t, self.board_body
        clear(body)
        header = box(True)
        title = label(t("프로젝트 대시보드", "Project dashboard"), "title")
        title.set_hexpand(True)
        header.append(title)
        header.append(button(t("폴더 추가", "Add folder"), self.choose, "suggested-action"))
        body.append(header)
        self.notice = label("", "warn", True)
        if not self.roots:
            intro = box()
            intro.add_css_class("tile")
            intro.append(label(t("폴더 하나로 시작하세요", "Start with one folder"), "section"))
            intro.append(label(t("목표, Git 변경 사항, 서비스와 위젯을 확인합니다. 앱이 실행 중이면 등록한 폴더의 활동을 매일 기록합니다.",
                                 "See goals, Git changes, services and widgets. While the app is running it saves daily totals for each folder."), "hint", True))
            body.append(intro)
            body.append(self.notice)
            return
        tools = box(True)
        roots = Gtk.DropDown.new_from_strings([Path(p).name for p in self.roots])
        roots.set_tooltip_text(self.roots[0])
        def switch(control, _):
            i = control.get_selected()
            if 0 < i < len(self.roots):
                self.set_roots([self.roots[i]] + self.roots[:i] + self.roots[i+1:])
        roots.connect("notify::selected", switch)
        tools.append(roots)
        path = label(self.roots[0], "hint")
        path.set_hexpand(True)
        tools.append(path)
        tools.append(button(t("새로고침", "Refresh"), self.scan))
        tools.append(button(t("등록 해제", "Remove folder"), lambda: self.set_roots(self.roots[1:])))
        body.append(tools)
        body.append(self.notice)
        data = self.snapshot
        if not data:
            return
        partial = set(("done", "active", "changed", "projects")) - data["verified"].keys()
        if partial:
            self.notice.set_text(t("일부 항목만 확인했습니다. 불완전한 집계는 일별 기록과 비교에서 제외합니다.",
                                   "Partial results. Incomplete totals are excluded from history and comparisons."))
        metrics = Gtk.Grid(column_spacing=12, row_spacing=12, column_homogeneous=True)
        body.append(metrics)
        def card(i, name, value, note="", style=""):
            cell = box(spacing=6)
            cell.add_css_class("tile")
            cell.append(label(name, "hint"))
            num = label(value, "metric")
            if style:
                num.add_css_class(style)
            cell.append(num)
            if note:
                cell.append(label(note, "hint"))
            metrics.attach(cell, i % 3, i // 3, 1, 1)

        total = data["total"]
        checked = data["checked"]
        note = t("종료 ", "Closed ") + str(data["closed"])
        if "done" in partial:
            note = t("확인한 목표 ", "Goals checked ") + f"{checked} / {total if total is not None else '—'}"
        card(0, t("완료한 목표", "Completed goals"), f"{data['done']:,} / {checked:,}" if checked or total == 0 else "—", note)
        card(1, t("진행 중인 작업", "Active assignments"), data["active"])
        card(2, t("디스크 여유", "Free disk space"), data["space"][0], style=data["space"][1])
        card(3, t("프로젝트 폴더", "Project folders"), data["projects"])
        known = sum(flag is not None for _, flag in data["repos"])
        count = data["changed"] if known or "changed" not in partial else "—"
        card(4, t("변경된 저장소", "Changed repositories"), count,
             t("확인한 저장소 ", "Checked ") + f"{known} / {len(data['repos'])}")
        delta = data["changes"][self.period]
        card(5, t(f"{self.period}일 전 대비 완료", f"Completed vs {self.period} days ago"),
             f"{delta:+,}" if delta is not None else "—",
             t("비교할 기록이 없습니다", "No comparable record") if delta is None else "")
        row = box(True)
        row.append(label(t("비교 기간", "Compare with"), "hint"))
        def period(n):
            self.period = n
            self.render()
        for n in (7, 14, 30):
            row.append(button(t(f"{n}일 전", f"{n} days ago"), lambda n=n: period(n),
                              "suggested-action" if n == self.period else ""))
        body.append(row)
        states = {"ok": t("정상", "Online"), "fail": t("장애", "Down"), "unknown": t("미확인", "Unknown")}
        def group(name, rows, empty):
            panel = box(spacing=10)
            panel.add_css_class("tile")
            panel.set_hexpand(True)
            panel.set_valign(Gtk.Align.START)
            panel.append(label(name, "section"))
            if not rows:
                panel.append(label(empty, "hint", True))
            for title, value in rows or []:
                item = box(True)
                desc = label(title)
                desc.set_hexpand(True)
                desc.set_tooltip_text(title)
                item.append(desc)
                item.append(label(states.get(value, value), "bad" if value == "fail" else ""))
                panel.append(item)
            return panel
        lower = box(True)
        lower.set_homogeneous(True)
        git = [(name, t("확인 불가", "Unavailable") if flag is None else
                t("변경 있음", "Changed") if flag else t("깨끗함", "Clean")) for name, flag in data["repos"]]
        lower.append(group("Git", git, t("저장소가 없습니다.", "No repositories.")))
        lower.append(group(t("서비스", "Services"), data["services"], t("연결된 보고서가 없습니다.", "No service report.")))
        lower.append(group(t("내 위젯", "My widgets"), data["widgets"],
                           t("위젯 구성을 확인하세요.", "Check widget settings.") if data["widgets"] is None
                           else t("등록된 위젯이 없습니다.", "No widgets yet.")))
        body.append(lower)


if __name__ == "__main__":
    os.umask(0o077)
    sys.exit(Cozy().run(sys.argv))
