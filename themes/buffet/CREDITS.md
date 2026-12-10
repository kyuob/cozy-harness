# Theme Pack Credits — Sunlit Atrium Buffet (`buffet`)

- **License:** MIT (same as `cozy-harness`)
- **Stage (`stage/bg.webp`):** 2720×1530 miniature isometric sunlit atrium buffet diorama, AI-generated (Gemini image generation) specifically for `cozy-harness`, then resized and converted locally.
- **Sprite sheets (`sheets/*_2x2.webp`):** 2×2 four-frame animal staff sheets (`bear`, `bunny`, `cat`, `fox`), AI-generated (Gemini image generation), then alpha-matted, foot-aligned and padded with 14px gutters by `scripts/ingest-inbox.py`.
- **Species sheets (`dog`, `redpanda`, `otter`):** AI-generated (OpenAI image generation via Codex) using this theme's existing sheets as a style reference, then processed by `scripts/ingest-inbox.py` the same way.
- **Shared sheets:** none — all seven species have their own sheet.
- **Foreground occluders (`stage/fg/*.webp`):** `front_dimsum.webp`, `front_korean.webp`, `front_sushi.webp`, `hub_table.webp` — cut from the original `stage/bg.webp` pixels with a hand-tuned alpha mask.
- **No third-party trademarks:** all characters, props and architecture are original designs with no third-party IP or brand marks.
