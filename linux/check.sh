#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
for f in linux/*.sh linux/launch linux/postinst linux/prerm; do bash -n "$f"; done
python3 -B -c 'import ast,pathlib
for script in pathlib.Path("linux").glob("*.py"):
    ast.parse(script.read_text(), filename=str(script))'
python3 -B linux/test_board.py
bun run typecheck
bun run theme:validate
bun test ./tests/*.test.ts
git diff --check
