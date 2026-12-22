"""Check the final download and the private Xcode receipt. Never prints signer or job IDs."""
from pathlib import Path
import hashlib
import json
import warnings
import plistlib
import re
import subprocess
import sys
import tempfile
import time
import uuid
import zipfile

root = Path(__file__).resolve().parents[1]
out = root / "dist/mac-11"
version = json.loads((root / 'package.json').read_text())['version']
archive = out / "download" / f"CozyHarness-{version}-arm64.zip"
submissions = out / "apple/CozyHarness.xcarchive/Submissions"
helper = "Contents/Helpers/cozy-harness"
main = "Contents/MacOS/CozyHarness"

def require(value, info):
    if not value:
        raise SystemExit("FAIL: " + info)

def run(*args, timeout=90):
    result = subprocess.run(args, cwd=root, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                            encoding="utf-8", errors="replace", timeout=timeout)
    require(result.returncode == 0, Path(args[0]).name + " " + str(args[1]).split("/")[-1])
    return result.stdout

def field(text, key):
    match = re.search(r"^" + key + "=(.+)$", text, re.M)
    require(match, "missing signature field " + key)
    return match.group(1).strip()

def validate_receipt():
    reports = []
    for path in submissions.rglob('*.json'):
        if path.stat().st_size > 5000000:
            continue
        obj = json.loads(path.read_bytes())
        if isinstance(obj,dict) and "jobId" in obj and "statusCode" in obj:
            reports.append(obj)
    require(len(reports) == 1, "expected one notary result")
    receipt = reports[0]
    require(receipt["status"] == "Accepted" and receipt["statusCode"] == 0 and not receipt.get("issues"),
            "review Apple submission issues")
    return {e["cdhash"].lower() for e in receipt["ticketContents"] if e.get("cdhash")}

def filelist(app):
    files = {}
    for path in app.rglob("*"):
        require(not path.is_symlink(), "linked file")
        if path.is_file():
            files[str(path.relative_to(app))] = (hashlib.sha256(path.read_bytes()).digest(), path.stat().st_mode & 0o7777)
    return files

def exercise_reader(folder):
    base = "CozyHarness.app/Contents/"
    fixture = folder / "case.zip"
    for i, paths in enumerate([
        [base+"../escape"], ["/"+base+"outside"], [base+"bad\\path"], [base+"./a"],
        [base+"item",base+"item"], [base+"double//item"], [base+"zip64"]
    ]):
        with zipfile.ZipFile(fixture,"w") as z, warnings.catch_warnings():
            warnings.simplefilter('ignore',UserWarning)
            for path in paths:
                with z.open(path, 'w', force_zip64=path.endswith("zip64")) as dest:
                    dest.write(b"test")
        result = subprocess.run([out/"checks", "--extract-to",fixture,folder/f"reject{i}"],timeout=10)
        require(result.returncode == 2,"unexpected reader result")
    # Central directory permissions are deliberately ignored. No link or execution bit may survive.
    with zipfile.ZipFile(fixture,"w") as z:
        for filename,mode in [("link",0o120777), ("text",0o100755)]:
            item = zipfile.ZipInfo(base + filename)
            item.external_attr = mode << 16
            z.writestr(item, "target")
    dest = folder/"safe"
    run(out/"checks","--extract-to",fixture,dest)
    for filename in ("link","text"):
        path = dest/(base+filename)
        require(path.is_file() and not path.is_symlink() and not path.stat().st_mode & 0o111, "unsafe type or mode")
    print("Updater rejected unsafe paths, duplicates and ZIP64. Link and execution flags ignored.")

def verify(app, approved, smoke):
    skill = "cozy-dashboard-builder"
    for item in ("SKILL.md","agents/openai.yaml","references/schema.json","references/metrics.json","references/layout.json"):
        require((app/"Contents/Resources"/skill/item).read_bytes()==(root/"skills"/skill/item).read_bytes(),"builder resources differ")
    info = plistlib.loads((app / 'Contents/Info.plist').read_bytes())
    require(info["CFBundleIdentifier"] == "dev.cozyharness.menubar" and
            info["CFBundleShortVersionString"] == version and info["CFBundleVersion"] == "114" and
            info["LSMinimumSystemVersion"] == "13.0",
            "unexpected bundle identity, target or version")
    teams = set()
    hashes = set()
    for executable in [main, helper]:
        binary = app / executable
        target = app if executable == main else binary
        run("codesign","--verify","--deep","--strict",target)
        signature = run("codesign","-dvvv",target)
        require("Authority=Developer ID Application:" in signature and "runtime" in signature
                and "Timestamp=" in signature, "expected timestamped hardened Developer ID signature")
        teams.add(field(signature,"TeamIdentifier"))
        hashes.add(field(signature,"CDHash").lower())
        require(run("lipo","-archs",binary).strip()=="arm64", "unexpected architecture")
        require(re.search(r'minos 13\.0$',run("xcrun","vtool","-show-build",binary),re.M), "wrong minimum OS")
        ent = subprocess.run(["codesign","-d","--entitlements","-",target],capture_output=True)
        require(ent.returncode == 0 and (ent.stdout.strip() in (b"", b"[Dict]") or
                (ent.stdout.startswith((b"<?xml",b"bplist")) and not plistlib.loads(ent.stdout))),
                "review entitlements")
    require(len(teams)==1 and len(hashes)==2 and hashes.issubset(approved), "app and helper ticket/identity mismatch")
    run("xcrun","stapler","validate",app)
    run('xattr', '-w', 'com.apple.quarantine', f'0083;{int(time.time()):x};CozyLocalCheck;{uuid.uuid4()}',app)
    verdict = run("spctl","--assess","--type","execute","-vv",app)
    require('source=Notarized Developer ID' in verdict, "expected a notarized Gatekeeper verdict")
    run("syspolicy_check","distribution",app)
    print("Apple accepted with no issues. Both IDs covered, stapled app and Gatekeeper OK.")
    if smoke:
        for script in ["mac/test-helper.py","mac/smoke.py"]:
            print(run(sys.executable,"-B",script,app).rstrip())

if __name__ == '__main__':
    ticket = validate_receipt()
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    manifest = archive.parent / 'SHA256SUMS'
    source = archive.parent / f"CozyHarness-{version}-source.zip"
    source_digest = hashlib.sha256(source.read_bytes()).hexdigest()
    require(manifest.read_text().splitlines() == [digest + "  " + archive.name, source_digest + "  " + source.name],
            "app or source digest mismatch")
    prefix = f"CozyHarness-{version}/"
    with zipfile.ZipFile(source) as src:
        paths = set()
        for entry in src.infolist():
            parts = entry.filename.split("/")[1:]
            require(entry.filename.startswith(prefix) and len(parts) > 0 and not any(
                part in ("", ".", "..", ".git", ".ai-state", "dist", "public", "node_modules")
                or part.startswith(".env") for part in parts), "unexpected source path")
            filename = root.joinpath(*parts)
            require(filename.resolve() == filename and filename.is_file() and entry.filename not in paths,
                    "unexpected source file or duplicate")
            require(entry.file_size == filename.stat().st_size and src.read(entry)==filename.read_bytes(),
                    "source and workspace differ")
            paths.add(entry.filename)
        for required in ["LICENSE","bun.lock","mac/build.sh","mac/Desktop/BoardView.swift",
                         "skills/cozy-dashboard-builder/SKILL.md","docs/RELEASE-1.1.md"]:
            require(prefix + required in paths,"source package incomplete")
    print("Matched app and source digests and",len(paths),"source files")
    with tempfile.TemporaryDirectory() as folder:
        folder = Path(folder)
        exercise_reader(folder)
        with zipfile.ZipFile(archive) as z:
            names = set()
            for f in z.infolist():
                path = f.filename
                require(path.startswith("CozyHarness.app/Contents/") and path.isascii() and
                        not any(p in ("", ".", "..") for p in path.split("/")) and
                        "\\" not in path and ":" not in path and path.lower() not in names and
                        f.compress_type == zipfile.ZIP_STORED and (f.external_attr>>16) & 0o170000 == 0o100000,
                        "invalid bundle entry")
                mode = 0o755 if path in {"CozyHarness.app/"+main,"CozyHarness.app/"+helper} else 0o644
                require((f.external_attr>>16) & 0o7777 == mode, "unexpected ZIP mode")
                names.add(path.lower())
            require(z.testzip() is None, "bad CRC")
        run("ditto","-x","-k",archive,folder)
        run(out/"checks", "--extract-to",archive,folder/"update")
        app = folder/"CozyHarness.app"
        update = folder/"update"/app.name
        require(filelist(app) == filelist(update),"updater content or mode drift")
        print("Ditto and update reader agree on bytes and modes. SHA-256 OK.")
        verify(app,ticket,True)
        verify(update,ticket,False)
    print(run(out/"checks",archive,"--check-integrity").rstrip())
