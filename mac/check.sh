#!/bin/sh
# macOS local verification. No Apple account, live AI, or login-item changes.
set -eu
cd "$(dirname "$0")/.."
export PATH="$HOME/.bun/bin:$PATH"
OUT=dist/mac-11
APP="$OUT/build/CozyHarness.app"
sh mac/build.sh
plutil -lint "$APP/Contents/Info.plist"
# Local ad-hoc integrity only. Developer ID and notarization require verify-release.py.
codesign --verify --deep --strict "$APP"
for exe in "$APP/Contents/MacOS/CozyHarness" "$APP/Contents/Helpers/cozy-harness"; do
  test "$(lipo -archs "$exe")" = arm64
  xcrun vtool -show-build "$exe" | grep -Eq 'minos 13\.0$'
  codesign --verify --strict "$exe"
  test -z "$(codesign -d --entitlements - "$exe" 2>/dev/null)"
  codesign -dvv "$exe" 2>&1 | grep -q 'runtime'
done
VERSION="$(bun -e 'console.log(require("./package.json").version)')"
test "$("$APP/Contents/Helpers/cozy-harness" --version)" = "$VERSION"
test "$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$APP/Contents/Info.plist")" = "$VERSION"
test -s "$APP/Contents/Resources/Cozy.icns"
python3 -B mac/test-helper.py "$APP" "$@"
python3 -B mac/smoke.py "$APP"
swiftc -D COZY_TEST -target arm64-apple-macosx13.0 -parse-as-library mac/Checks.swift mac/CozyHarnessBar.swift mac/Desktop/*.swift -o "$OUT/checks"
python3 -B mac/package.py "$APP" "$OUT/test.zip"
"$OUT/checks" "$OUT/test.zip" --check-integrity
