"""Check the staged Windows Store app and its unsigned MSIX using only Python 3."""
import argparse
import base64
import hashlib
from pathlib import Path
import struct
from urllib.parse import unquote
import xml.etree.ElementTree as ET
import zipfile

WINDOWS = Path(__file__).resolve().parents[1]
STORE = WINDOWS / "out/store/app"
NS = {
    "": "http://schemas.microsoft.com/appx/manifest/foundation/windows10",
    "uap": "http://schemas.microsoft.com/appx/manifest/uap/windows10",
    "d": "http://schemas.microsoft.com/appx/manifest/desktop/windows10",
    "r": "http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities",
}


def check(condition, message):
    if not condition:
        raise ValueError(message)


def verify_manifest(data):
    root = ET.fromstring(data)
    version = ET.parse(WINDOWS / "Directory.Build.props").findtext("PropertyGroup/Version")
    identity = root.find("Identity", NS)
    check(identity.attrib == {
        "Name": "kyuob.CozyHarness",
        "Publisher": "CN=650BE76E-AECB-485B-8D57-08ABA21C3098",
        "ProcessorArchitecture": "x64",
        "Version": version.split("-")[0] + ".0",
    }, "Store identity or version mismatch")
    check(root.findtext("Properties/PublisherDisplayName", namespaces=NS) == "kyuob", "Publisher name")
    check(root.findtext("Properties/DisplayName", namespaces=NS) == "Cozy Harness", "App name")
    check({r.get("Language") for r in root.findall("Resources/Resource", NS)} == {"ko-KR", "en-US"}, "Languages")
    target = root.find("Dependencies/TargetDeviceFamily", NS)
    check(target.get("Name") == "Windows.Desktop" and target.get("MinVersion") == "10.0.22000.0", "Windows 11")
    caps = root.find("Capabilities", NS)
    check(len(caps) == 1 and caps.find("r:Capability", NS).get("Name") == "runFullTrust", "Capabilities")
    app, = root.findall("Applications/Application", NS)
    extension, = app.findall("Extensions/*", NS)
    for entry in (app, extension):
        check(entry.get("Executable") == "CozyHarness.exe" and
              entry.get("EntryPoint") == "Windows.FullTrustApplication", "Unexpected executable")
    check(extension.get("Category") == "windows.startupTask" and
          extension.find("d:StartupTask", NS).get("Enabled") == "false", "Startup must be opt-in")
    visual = app.find("uap:VisualElements", NS)
    for size in (44, 50, 150):
        logo = (root.findtext("Properties/Logo", namespaces=NS) if size == 50
                else visual.get(f"Square{size}x{size}Logo"))
        check(logo == f"StoreImages\\Logo{size}.png", "Logo reference")
        png = (STORE / logo.replace("\\", "/")).read_bytes()
        check(png[:8] == b"\x89PNG\r\n\x1a\n" and struct.unpack(">II", png[16:24]) == (size, size), logo)
    print("PASS Store identity, version", identity.get("Version"), "languages, startup, capability and logos")


def verify_channel(path, store):
    host = (path / "CozyHarness.dll").read_bytes()
    for marker in ("ms-windows-store://downloadsandupdates", "ms-settings:startupapps",
                   "CozyHarness.Store", "mailto:kyuob@kyuob.com", "WINDOWS-STORE.md#privacy"):
        check((marker.encode("utf-16le") in host) == store, f"Store marker mismatch in {path.name}: {marker}")
    for marker in ("https://api.github.com/repos/kyuob/cozy-harness/releases", "CurrentVersion\\Run"):
        check((marker.encode("utf-16le") in host) != store, f"Direct channel mismatch: {marker}")
    check((b"InstallOnExit" in host) != store, "Installer channel mismatch")
    check((path / "AppxManifest.xml").exists() == store, "Unexpected manifest state")
    print("PASS compiled channel", "Microsoft Store" if store else "direct download")


def verify_files():
    files = {}
    for path in STORE.rglob("*"):
        check(not path.is_symlink(), "Link in package")
        if not path.is_file():
            continue
        name = path.relative_to(STORE).as_posix()
        check(not path.name.startswith(".") and path.suffix.lower() not in {
            ".pfx", ".pem", ".cer", ".key", ".pdb", ".map", ".log", ".jsonl", ".zip", ".msix", ".user"
        }, f"Unexpected payload {name}")
        files[name] = path
    check(len({name.casefold() for name in files}) == len(files), "Case collision")
    exes = {name for name in files if name.lower().endswith(".exe")}
    check(exes == {"CozyHarness.exe", "CozyService.exe", "createdump.exe"}, f"Unexpected executables {exes}")
    for name in exes:
        with files[name].open("rb") as stream:
            stream.seek(60)
            stream.seek(int.from_bytes(stream.read(4), "little"))
            check(stream.read(6) == b"PE\0\0\x64\x86", f"Expected x64 {name}")
    for name in ("WebView2Loader.dll", "assets/public/main.js", "assets/public/index.html",
                 "assets/cozy-dashboard-builder/SKILL.md", "licenses/CozyHarness.txt", "licenses/Bun.md",
                 "licenses/Three.txt", "licenses/Microsoft.Web.WebView2-NOTICE.txt",
                 "licenses/Microsoft.Web.WebView2-LICENSE.txt", "licenses/runtimepack.Microsoft.NETCore.App.Runtime.win-x64-LICENSE.TXT",
                 "licenses/runtimepack.Microsoft.NETCore.App.Runtime.win-x64-THIRD-PARTY-NOTICES.TXT",
                 "licenses/runtimepack.Microsoft.WindowsDesktop.App.Runtime.win-x64-LICENSE"):
        check(name in files and files[name].stat().st_size, f"Missing file {name}")
    return files


def verify_package(package, files):
    with zipfile.ZipFile(package) as archive:
        parts = {unquote(i.filename): i for i in archive.infolist()}
        check(len(parts) == len(archive.infolist()) and
              parts.keys() == files.keys() | {"[Content_Types].xml", "AppxBlockMap.xml"}, "MSIX contents mismatch")
        ET.fromstring(archive.read("[Content_Types].xml"))
        blockmap = ET.fromstring(archive.read("AppxBlockMap.xml"))
        check(blockmap.get("HashMethod") == "http://www.w3.org/2001/04/xmlenc#sha256", "Block hash algorithm")
        entries = {item.get("Name").replace("\\", "/"): item for item in blockmap}
        check(len(blockmap) == len(entries) and entries.keys() == files.keys(), "Block map contents mismatch")
        for name, path in files.items():
            entry = entries[name]
            check(int(entry.get("Size")) == path.stat().st_size == parts[name].file_size, f"Size mismatch {name}")
            with archive.open(parts[name]) as packed, path.open("rb") as original:
                for block in entry.findall("{*}Block"):
                    data = original.read(65536)
                    check(data and data == packed.read(65536), f"Bytes mismatch {name}")
                    check(hashlib.sha256(data).digest() == base64.b64decode(block.get("Hash")), f"Bad hash {name}")
                check(not original.read(1) and not packed.read(1), f"Incomplete block map {name}")
    print(f"PASS unsigned MSIX, all {len(files)} files and SHA-256 blocks match")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--package", type=Path, required=True)
    parser.add_argument("--compare-direct", action="store_true")
    args = parser.parse_args()
    verify_manifest((STORE / "AppxManifest.xml").read_bytes())
    verify_channel(STORE, True)
    if args.compare_direct:
        verify_channel(WINDOWS / "out/app", False)
    verify_package(args.package, verify_files())
