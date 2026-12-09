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

1. Create `themes/<your-theme-id>/` (lowercase alphanumeric, `-`, `_`, max 32 chars).
2. Add `theme.json` (`schemaVersion: 1`, `id` matching the folder name) using [themes/buffet/theme.json](themes/buffet/theme.json) as a reference.
3. **Open-Plan Single-Hall Rule:** Design your diorama as one open hall wrapped by outer walls with a central hub table (like Buffet, Co-Working Loft, Skyport Terminal, and Botanical Library). Avoid interior partition walls or maze-like sub-rooms so 2.5D depth sorting and walkways stay crisp and natural.
4. Include:
   - `stage/bg.webp` (16:9 diorama stage)
   - `cast/*.webp` (transparent character sprites)
   - `deliverables/*.webp` (transparent completed item sprites)
   - Optional `stage/fg/*.webp` full-canvas foreground occlusion layers (`occluders[]` + `hubDepthY`)
   - Optional `walkGraph` (`nodes` + `edges`) on open floor walkways
   - `CREDITS.md` documenting asset provenance and license
5. Keep the total theme pack size under **8 MB**.
6. Run `bun run theme:validate` and visually check corridors/depth lines at `http://127.0.0.1:4318/?debug=stage`.
