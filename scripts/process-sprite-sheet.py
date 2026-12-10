#!/usr/bin/env python3
"""Normalize a 2x2 sprite sheet PNG/WebP to 512x512 RGBA WebP with >=14px cell gutter and RGB alpha-bleed."""
import sys
import numpy as np
from PIL import Image


def alpha_bleed(rgba: np.ndarray, iters: int = 12) -> np.ndarray:
    out = rgba.copy()
    rgb = out[:, :, :3].astype(np.float32)
    alpha = out[:, :, 3]
    valid = alpha > 4
    for _ in range(iters):
        if valid.all():
            break
        acc = np.zeros_like(rgb)
        cnt = np.zeros(alpha.shape, dtype=np.float32)
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1), (-1, -1), (-1, 1), (1, -1), (1, 1)):
            v = np.roll(np.roll(valid, dy, axis=0), dx, axis=1)
            r = np.roll(np.roll(rgb, dy, axis=0), dx, axis=1)
            if dy == -1:
                v[-1, :] = False
            elif dy == 1:
                v[0, :] = False
            if dx == -1:
                v[:, -1] = False
            elif dx == 1:
                v[:, 0] = False
            acc += r * v[:, :, None]
            cnt += v.astype(np.float32)
        fill = (~valid) & (cnt > 0)
        if not fill.any():
            break
        rgb[fill] = acc[fill] / cnt[fill, None]
        valid[fill] = True
    out[:, :, :3] = np.clip(np.round(rgb), 0, 255).astype(np.uint8)
    return out


def process_sheet(src_path: str, dst_path: str, cell_size: int = 256, gutter: int = 14) -> None:
    src = Image.open(src_path).convert("RGBA")
    sw, sh = src.size
    cw, ch = sw // 2, sh // 2
    inner = cell_size - gutter * 2

    # First pass: find uniform scale across all 4 cells so character size never wobbles
    cells = []
    max_w, max_h = 1, 1
    for r in range(2):
        for c in range(2):
            crop = src.crop((c * cw, r * ch, (c + 1) * cw, (r + 1) * ch))
            arr = np.array(crop)
            # If opaque white/near-white background without alpha, leave to caller; otherwise use alpha bbox
            ys, xs = np.where(arr[:, :, 3] > 8)
            if len(xs):
                x0, x1, y0, y1 = int(xs.min()), int(xs.max()) + 1, int(ys.min()), int(ys.max()) + 1
                sub = crop.crop((x0, y0, x1, y1))
                max_w = max(max_w, x1 - x0)
                max_h = max(max_h, y1 - y0)
                cells.append(sub)
            else:
                cells.append(crop)

    scale = min(inner / max_w, inner / max_h)
    out = np.zeros((cell_size * 2, cell_size * 2, 4), dtype=np.uint8)
    for idx, sub in enumerate(cells):
        r, c = divmod(idx, 2)
        nw = max(1, int(round(sub.width * scale)))
        nh = max(1, int(round(sub.height * scale)))
        resized = sub.resize((nw, nh), Image.Resampling.LANCZOS)
        canvas = Image.new("RGBA", (cell_size, cell_size), (0, 0, 0, 0))
        px = (cell_size - nw) // 2
        py = cell_size - gutter - nh  # bottom-align feet consistently across all 4 frames
        canvas.paste(resized, (px, py))
        arr = np.array(canvas)
        arr[arr[:, :, 3] < 4, 3] = 0
        out[r * cell_size : (r + 1) * cell_size, c * cell_size : (c + 1) * cell_size] = alpha_bleed(arr, iters=12)

    Image.fromarray(out, "RGBA").save(dst_path, "WEBP", quality=90, method=6, exact=True)
    print(f"Processed {src_path} -> {dst_path} ({cell_size*2}x{cell_size*2}, gutter={gutter}px)")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print("Usage: process-sprite-sheet.py <input.png|webp> <output.webp>", file=sys.stderr)
        sys.exit(1)
    process_sheet(sys.argv[1], sys.argv[2])
