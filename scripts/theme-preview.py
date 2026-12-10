#!/usr/bin/env python3
"""Preview a theme pack the way the app draws it: stage + frame 0 of the sprite sheets at every anchor.

usage: python3 scripts/theme-preview.py <theme-id> [--grid] [--no-occ] [--crop x0,y0,x1,y1] [--out file.png]

  --grid   also draw a 5% grid, walkable floor (green), colliders (red) and anchor/hub dots
  --crop   normalized crop box, e.g. 0.2,0.4,0.8,0.9
Output defaults to _preview/<theme-id>.png (git-ignored). Needs Pillow.
"""
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
SPECIES = ["cat", "fox", "bunny", "bear", "dog", "redpanda", "otter"]
BASE_H = 1.18 / 9  # sprite plane height as a fraction of stage height (matches diorama-scene.ts)
FOOT_PAD = 0.0226  # transparent margin below the feet in a 256px cell


def main() -> None:
    args = sys.argv[1:]
    if not args or args[0].startswith("-"):
        print(__doc__)
        sys.exit(1)
    tid = args[0]
    tdir = ROOT / "themes" / tid
    d = json.loads((tdir / "theme.json").read_text(encoding="utf-8"))
    bg = Image.open(tdir / d["stage"]["bg"]).convert("RGBA")
    W, H = bg.size
    sheets = d.get("spriteSheets") or {}

    items = []
    k = 0
    for zn, z in d["zones"].items():
        for i, a in enumerate(z.get("anchors", [])):
            items.append(("a", a["y"], zn, i, a, SPECIES[k % len(SPECIES)]))
            k += 1
    if "--no-occ" not in args:
        for o in d.get("occluders", []):
            items.append(("o", o["depthY"] + 1e-6, o))
    items.sort(key=lambda it: it[1])

    labels = []
    for it in items:
        if it[0] == "o":
            o = it[2]
            im = Image.open(tdir / o["src"]).convert("RGBA")
            rx, ry, rw, rh = o.get("rect", [0, 0, 1, 1])
            im = im.resize((round(rw * W), round(rh * H)))
            bg.alpha_composite(im, (round(rx * W), round(ry * H)))
            continue
        _, _, zn, i, a, sp = it
        spec = sheets.get(sp) or next(iter(sheets.values()), None)
        px = round(BASE_H * H * a.get("scale", 1))
        cx, fy = a["x"] * W, a["y"] * H
        if spec:
            sheet = Image.open(tdir / spec["src"]).convert("RGBA")
            cw, ch = sheet.width // spec["cols"], sheet.height // spec["rows"]
            cell = sheet.crop((0, 0, cw, ch)).resize((px, px))
            if a.get("facing") == "left":
                cell = cell.transpose(Image.FLIP_LEFT_RIGHT)
            top = fy - FOOT_PAD * px - (1 - FOOT_PAD) * px
            bg.alpha_composite(cell, (round(cx - px / 2), round(top)))
        labels.append((cx, fy, f"{zn[:3]}{i}"))

    dr = ImageDraw.Draw(bg)
    lw = max(2, W // 800)
    if "--grid" in args:
        for n in range(1, 20):
            col = (255, 0, 255) if n % 2 == 0 else (0, 200, 255)
            x, y = n * 0.05 * W, n * 0.05 * H
            dr.line([(x, 0), (x, H)], fill=col, width=1)
            dr.line([(0, y), (W, y)], fill=col, width=1)
            dr.text((x + 3, 3), str(n * 5), fill=(255, 0, 0))
            dr.text((3, y + 3), str(n * 5), fill=(255, 0, 0))

        def poly(p, col):
            pts = [(px_ * W, py_ * H) for px_, py_ in p]
            dr.line(pts + [pts[0]], fill=col, width=lw * 2)

        for p in d.get("walkable", []):
            poly(p, (0, 220, 0))
        for c in d.get("colliders", []):
            poly(c["poly"], (255, 0, 0))
    for h in d.get("hubSlots", []):
        x, y = h["x"] * W, h["y"] * H
        dr.ellipse([x - 6, y - 6, x + 6, y + 6], outline=(0, 90, 255), width=lw)
    for x, y, s in labels:
        dr.ellipse([x - 4, y - 4, x + 4, y + 4], fill=(255, 0, 0))
        dr.text((x + 6, y - 4), s, fill=(255, 0, 0))

    if "--crop" in args:
        x0, y0, x1, y1 = map(float, args[args.index("--crop") + 1].split(","))
        bg = bg.crop((int(x0 * W), int(y0 * H), int(x1 * W), int(y1 * H)))
    out = Path(args[args.index("--out") + 1]) if "--out" in args else ROOT / "_preview" / f"{tid}.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    bg.convert("RGB").save(out)
    print(out)


if __name__ == "__main__":
    main()
