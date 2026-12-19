#!/bin/sh
# Build the local ad-hoc app under dist/mac-11/build/.
set -eu
cd "$(dirname "$0")/.."
export PATH="$HOME/.bun/bin:$PATH"
[ "$(uname -m)" = "arm64" ] || { echo 'Use an Apple Silicon shell without Rosetta.' >&2; exit 1; }
export MACOSX_DEPLOYMENT_TARGET=13.0
test -s mac/Cozy.icns && test -s mac/Desktop/Welcome.swift || { echo "Missing Cozy Mac resources" >&2; exit 1; }
bun run compile
SRV="dist/cozy-harness-darwin-arm64"
APP="dist/mac-11/build/CozyHarness.app"
VERSION=$(bun -e 'console.log(require("./package.json").version)')
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
mkdir -p "$APP/Contents/Helpers"
swiftc -parse-as-library -O -target "$(uname -m)-apple-macosx13.0" mac/CozyHarnessBar.swift mac/Desktop/*.swift -o "$APP/Contents/MacOS/CozyHarness"
cp "$SRV/cozy-harness" "$APP/Contents/Helpers/"
cp -R "$SRV/public" "$SRV/themes" "$APP/Contents/Resources/"
SKILL="$APP/Contents/Resources/cozy-dashboard-builder"
mkdir -p "$SKILL/references" "$SKILL/agents"
cp skills/cozy-dashboard-builder/SKILL.md "$SKILL/"
cp skills/cozy-dashboard-builder/agents/openai.yaml "$SKILL/agents/"
for item in schema layout metrics; do cp "skills/cozy-dashboard-builder/references/$item.json" "$SKILL/references/"; done
cp mac/Cozy.icns LICENSE mac/Bun-LICENSE.md "$APP/Contents/Resources/"
cp node_modules/three/LICENSE "$APP/Contents/Resources/Three-LICENSE.txt"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Cozy Harness</string>
  <key>CFBundleIconFile</key><string>Cozy.icns</string>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleLocalizations</key><array><string>en</string><string>ko</string></array>
  <key>CFBundleIdentifier</key><string>dev.cozyharness.menubar</string>
  <key>CFBundleExecutable</key><string>CozyHarness</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$VERSION</string>
  <key>CFBundleVersion</key><string>112</string>
  <key>LSMinimumSystemVersion</key><string>13.0</string>
  <key>LSUIElement</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
codesign --force --options runtime -s - "$APP/Contents/Helpers/cozy-harness"
codesign --force --options runtime -s - "$APP"
codesign --verify --deep --strict "$APP"
echo "✅ $APP ($(du -sh "$APP" | cut -f1))"
