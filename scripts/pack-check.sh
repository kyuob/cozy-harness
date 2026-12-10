#!/bin/sh
# Dry-run the npm package and fail if required files are missing or junk is included.
set -e
cd "$(dirname "$0")/.."
export PATH="$HOME/.bun/bin:$PATH"
bun run build >/dev/null
out=$(npm pack --dry-run --json --ignore-scripts 2>/dev/null)
echo "$out" | python3 -c '
import json,sys
p=json.load(sys.stdin)[0]; files={f["path"] for f in p["files"]}
need=["bin/cozy-harness.ts","src/server/index.ts","public/index.html","public/main.js","themes/library/theme.json","themes/library/sheets/otter_2x2.webp","scripts/cozy-hook.ts","package.json"]
miss=[n for n in need if n not in files]
junk=[f for f in files if f.startswith(("_inbox","docs/internal","dist/","tests/","node_modules")) or "__pycache__" in f]
print(p["name"]+"@"+p["version"], "files", len(files), "size", p["size"], "unpacked", p["unpackedSize"])
if miss or junk: print("missing",miss,"junk",junk[:5]); sys.exit(1)
print("ok")'
