"""Optional StatusNotifierItem. Never hide the window if the shell has no host."""
from gi.repository import Gio, GLib

WATCHER = "org.kde.StatusNotifierWatcher"
ITEM = "org.kde.StatusNotifierItem"
PATH = "/StatusNotifierItem"
XML = """<node><interface name="org.kde.StatusNotifierItem">
  <property name="Category" type="s" access="read"/>
  <property name="Id" type="s" access="read"/>
  <property name="Title" type="s" access="read"/>
  <property name="Status" type="s" access="read"/>
  <property name="IconName" type="s" access="read"/>
  <property name="IconThemePath" type="s" access="read"/>
  <property name="ItemIsMenu" type="b" access="read"/>
  <property name="Menu" type="o" access="read"/>
  <method name="Activate"><arg type="i" direction="in"/><arg type="i" direction="in"/></method>
  <method name="SecondaryActivate"><arg type="i" direction="in"/><arg type="i" direction="in"/></method>
  <method name="ContextMenu"><arg type="i" direction="in"/><arg type="i" direction="in"/></method>
</interface></node>"""


class Tray:
    def __init__(self, app, icons):
        self.app, self.active, self.host = app, False, None
        self.props = {"Category": "ApplicationStatus", "Id": "cozy-harness", "Title": "Cozy Harness",
                      "Status": "Active", "IconName": "dev.cozyharness.Linux", "IconThemePath": str(icons),
                      "ItemIsMenu": False, "Menu": "/NO_DBUSMENU"}
        self.bus = app.get_dbus_connection()
        if self.bus:
            info = Gio.DBusNodeInfo.new_for_xml(XML).interfaces[0]
            self.registration = self.bus.register_object(PATH, info, self.click, self.get, None)
            self.watch = Gio.bus_watch_name_on_connection(self.bus, WATCHER, Gio.BusNameWatcherFlags.NONE,
                                                          self.appeared, self.gone)

    def get(self, conn, sender, path, interface, key):
        kind = {"ItemIsMenu": "b", "Menu": "o"}.get(key, "s")
        return GLib.Variant(kind, self.props[key])

    def click(self, conn, sender, path, interface, method, args, reply):
        self.app.activate()
        reply.return_value(None)

    def appeared(self, bus, name, owner):
        self.host = owner
        bus.call(owner, "/StatusNotifierWatcher", WATCHER, "RegisterStatusNotifierItem",
                 GLib.Variant("(s)", (PATH,)), None, Gio.DBusCallFlags.NONE, 3000, None, self.ready, owner)

    def ready(self, bus, result, owner):
        try:
            bus.call_finish(result)
            self.active = self.host == owner
        except GLib.Error:
            self.active = False

    def gone(self, bus, name):
        if self.active and not self.app.window.get_visible():
            self.app.window.present()
        self.active, self.host = False, None

    def close(self):
        if self.bus:
            Gio.bus_unwatch_name(self.watch)
            self.bus.unregister_object(self.registration)
