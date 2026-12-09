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
3. **Living Diorama Mode (Recommended):** Set `"mode": "living"` in `stage` to paint 5–8 seated/working animal specialists directly into `stage/bg.webp` and map up to 12 workstation anchors for clean, zero-clipping live activity effects (workstation glow, floating sparkles, alert halos, and central hub beacons). Both open-plan halls and multi-zone studio layouts work cleanly in Living Diorama mode.
4. Include:
   - `stage/bg.webp` (16:9 diorama stage)
   - `cast/*.webp` (transparent character sprites)
   - `deliverables/*.webp` (transparent completed item sprites)
   - Optional `stage/fg/*.webp` full-canvas foreground occlusion layers (`occluders[]` + `hubDepthY`)
   - Optional `walkGraph` (`nodes` + `edges`) on open floor walkways
   - `CREDITS.md` documenting asset provenance and license
5. Keep the total theme pack size under **8 MB**.
6. Run `bun run theme:validate` and visually check corridors/depth lines at `http://127.0.0.1:4318/?debug=stage`.
