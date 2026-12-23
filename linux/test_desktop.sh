#!/bin/bash
# Only run inside an isolated Xvfb display on the CI runner.
set -euo pipefail
test -n "$DISPLAY"
out="$PWD/dist/linux"
home=$(mktemp -d)
trap 'rm -rf "$home"' EXIT
export HOME=$home XDG_STATE_HOME="$home/state" XDG_CONFIG_HOME="$home/config" XDG_CACHE_HOME="$home/cache"
export XDG_DATA_HOME="$home/data" XDG_RUNTIME_DIR="$home/runtime" GDK_BACKEND=x11
mkdir -m700 "$XDG_RUNTIME_DIR"
export LIBGL_ALWAYS_SOFTWARE=1 WEBKIT_DISABLE_DMABUF_RENDERER=1
openbox > /dev/null 2>&1 &
sleep 1
glxinfo -B | grep -E 'renderer string|OpenGL version string'
smoke() {
  "$@" &
  local pid=$!
  local win
  win=$(timeout 30 xdotool search --sync --onlyvisible --name '^Cozy Harness$' | head -1)
  xdotool windowactivate --sync "$win"
  sleep 4
  xdotool key --clearmodifiers ctrl+2
  sleep 1
  xdotool key --clearmodifiers ctrl+q
  timeout 16 tail --pid="$pid" -f /dev/null
  wait "$pid"
}
smoke /usr/bin/cozy-harness-desktop
echo 'PASS DEB launcher, dashboard shortcut and quit'
smoke /opt/cozy-harness/CozyHarness-x86_64.AppImage --appimage-extract-and-run
echo 'PASS AppImage extract-and-run launcher and quit'
/opt/cozy-harness/test-ui "$out"
test "$(find "$out" -name '*.png' | wc -l)" = 6
for file in "$out"/*.png; do
  colors=$(convert "$file" -resize 480x -format %k info:)
  test "$colors" -gt 120
done
if pgrep -u "$(id -u)" -f '^/[^ ]*/lib/cozy-harness/cozy-harness$'; then exit 1; fi
echo 'PASS screenshot checks and service cleanup'
