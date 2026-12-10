#!/bin/sh
# Full local verification used by the goal gate.
set -e
cd "$(dirname "$0")/.."
B="${BUN:-$(command -v bun || echo "$HOME/.bun/bin/bun")}"
"$B" run theme:validate
"$B" run typecheck
"$B" test tests
"$B" run build
