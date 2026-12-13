# Contributing to Cozy Harness

Thanks for your interest in contributing! Pull requests for new 2.5D diorama theme packs, transcript decoders, and UI/engine improvements are welcome.

## Development Setup

```sh
bun install
bun run dev
```

Before opening a PR, run the full check suite:

```sh
bun run theme:validate
bun run typecheck
bun run build
bun test tests
```

## Adding a New Theme Pack

1. Scaffold from an existing pack: `bun run theme:new <your-theme-id> --from library` (lowercase letters, digits, `-`, max 32 chars). This keeps zones, anchors, hub slots and sheets so the theme runs right away.
2. Drop new art into `_inbox/`: `<id>_bg.png` (16:9 empty diorama, no characters painted in) and `<id>_<species>_2x2.png` 2×2 four-frame sheets (optional state sheets `<id>_<species>_<state>_2x2.png`), then run `bun run theme:ingest` (needs `pip install pillow numpy`).
3. Edit `theme.json`: name, icon, zone labels, and `zones.*.anchors` / `hubSlots` at the spots where feet touch open floor (anchors at least `0.04` apart). Optionally add `walkable` floor polygons and `colliders` (draw furniture down to its legs) so dragged characters snap onto the floor.
4. Check placement with `bun run theme:preview <id> --grid` (writes `_preview/<id>.png`).
5. Fill in `CREDITS.md` with asset provenance and license, and keep the pack under **8 MB**.
6. Run `bun run theme:validate` and visually inspect anchors/zones at `http://127.0.0.1:4318/?debug=stage`.

## Publishing a beta to npm

From the repository root, publish with the `beta` tag first. Promote the same version to `latest` only after publication succeeds. When giving a maintainer the release command, use the literal version from `package.json` in place of `<version>`.

```sh
npm publish --tag beta && npm dist-tag add cozy-harness@<version> latest
```

Replace `<version>` before running the command. Verify both tags with `npm view cozy-harness dist-tags`. If the version was already published, check its tags and add only the missing tag.
