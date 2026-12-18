"""Package the single verified Mac app in the updater's stored-only ZIP format."""
import re
import os
import sys
import subprocess
from zipfile import ZIP_STORED, ZipFile, ZipInfo
from pathlib import Path

def package(app, target):
    app = Path(app).absolute()
    if app.name != 'CozyHarness.app' or app.is_symlink():
        raise ValueError("Unexpected bundle")
    subprocess.run(["codesign","--verify","--deep","--strict",str(app)],check=True)
    binaries = {"Contents/MacOS/CozyHarness", "Contents/Helpers/cozy-harness"}
    seen = set()
    private = re.compile(rb'-----BEGIN [A-Z ]*PRIVATE KEY|sk-[0-9a-zA-Z_-]{24,}|ghp_[0-9a-zA-Z]{32,}')
    parts = []
    for p in sorted(app.rglob("*")):
        if p.is_symlink():
            raise ValueError("Bundle contains a link")
        if p.is_dir():
            continue
        name = p.relative_to(app).as_posix()
        if not p.is_file() or not name.isascii() or any(x.startswith('.') for x in Path(name).parts) or name.endswith('.map'):
            raise ValueError("Unexpected file " + name)
        data = p.read_bytes()
        if private.search(data) or (str(Path.home()) + "/").encode() in data:
            raise ValueError("Review private material in " + name)
        if os.access(p,os.X_OK):
            seen.add(name)
        parts.append((p, app.name + "/" + name))
    if seen != binaries:
        raise ValueError("Unexpected executables " + str(seen ^ binaries))
    with ZipFile(target, "w", compression=ZIP_STORED, allowZip64=False) as z:
        for p,name in parts:
            entry = ZipInfo.from_file(p,name)
            # Normalize Unix permissions, including Xcode's owner-only staple.
            entry.external_attr = (0o100755 if os.access(p,os.X_OK) else 0o100644) << 16
            z.writestr(entry,p.read_bytes())
    print("Stored ZIP:",len(parts),"regular files")

if __name__ == "__main__":
    package(*sys.argv[1:])
