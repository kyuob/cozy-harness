#!/bin/sh
# Build dist/CozyHarness.app (menu bar app + bundled server). Local, ad-hoc signed — not notarized.
set -e
cd "$(dirname "$0")/.."
export PATH="$HOME/.bun/bin:$PATH"
bun run compile
ARCH=$(uname -m); [ "$ARCH" = "x86_64" ] && ARCH=x64
SRV="dist/cozy-harness-darwin-$ARCH"
APP="dist/CozyHarness.app"
VERSION=$(bun -e 'console.log(require("./package.json").version)')
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
swiftc -O -parse-as-library -o "$APP/Contents/MacOS/CozyHarness" mac/CozyHarnessBar.swift 2>/dev/null \
  || swiftc -O -o "$APP/Contents/MacOS/CozyHarness" mac/CozyHarnessBar.swift
cp -R "$SRV/." "$APP/Contents/Resources/"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Cozy Harness</string>
  <key>CFBundleIdentifier</key><string>dev.cozyharness.menubar</string>
  <key>CFBundleExecutable</key><string>CozyHarness</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>$VERSION</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
codesign --force --deep -s - "$APP" >/dev/null 2>&1 || true
echo "✅ $APP ($(du -sh "$APP" | cut -f1))"
