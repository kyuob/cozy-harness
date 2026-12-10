#!/usr/bin/env python3
"""Ingest downloaded empty stages and 2x2 sprite sheets from _inbox/ into themes/<id>/.

  <theme>_bg.png                    -> stage/bg.webp (2720x1530)
  <theme>_<species>_2x2.png         -> sheets/<species>_2x2.webp
  <theme>_<species>_<state>_2x2.png -> sheets/<species>_<state>_2x2.webp  (wired as spriteSheets.<species>.states.<state>)

Then theme.json spriteSheets is rewired; custom fps and existing state sheets are kept.
"""
import json
import os
from collections import deque
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
INBOX = ROOT / "_inbox"
THEMES_DIR = ROOT / "themes"

DEFAULT_FPS = {
    "cat": 1.3,
    "fox": 1.35,
    "bunny": 1.35,
    "bear": 1.2,
    "dog": 1.35,
    "redpanda": 1.3,
    "otter": 1.2,
}

SPECIES = ("cat", "fox", "bunny", "bear", "dog", "redpanda", "otter")
STATES = ("thinking", "working", "requires_action", "delegating", "done", "error")
STAGE_SIZE = (2720, 1530)

FALLBACK_MAP = {
    "dog": "fox",
    "redpanda": "cat",
    "otter": "bear",
}


def strip_white_bg_if_opaque(arr: np.ndarray) -> np.ndarray:
    """If an image has no transparency (opaque white background), flood-fill remove connected near-white exterior and unmix white fringe."""
    if (arr[:, :, 3] < 245).sum() > arr.shape[0] * arr.shape[1] * 0.05:
        return arr
    h, w, _ = arr.shape
    rgb = arr[:, :, :3].astype(np.int16)
    is_bg_color = (
        (rgb[:, :, 0] > 234)
        & (rgb[:, :, 1] > 234)
        & (rgb[:, :, 2] > 234)
        & (np.max(rgb, axis=2) - np.min(rgb, axis=2) < 20)
    )
    visited = np.zeros((h, w), dtype=bool)
    q = deque()
    for x in range(w):
        for y in (0, h - 1):
            if is_bg_color[y, x] and not visited[y, x]:
                visited[y, x] = True
                q.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if is_bg_color[y, x] and not visited[y, x]:
                visited[y, x] = True
                q.append((y, x))
    while q:
        cy, cx = q.popleft()
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            ny, nx = cy + dy, cx + dx
            if 0 <= ny < h and 0 <= nx < w and not visited[ny, nx] and is_bg_color[ny, nx]:
                visited[ny, nx] = True
                q.append((ny, nx))

    alpha = np.where(visited, 0, 255).astype(np.uint8)
    dilated_bg = visited.copy()
    for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
        shifted = np.roll(np.roll(visited, dy, axis=0), dx, axis=1)
        dilated_bg |= shifted
    bright_fringe = dilated_bg & (~visited) & (np.mean(rgb, axis=2) > 215)
    alpha[bright_fringe] = 0

    a_im = Image.fromarray(alpha, "L").filter(ImageFilter.GaussianBlur(0.55))
    a_arr = np.array(a_im, dtype=np.uint8)
    a_arr[(visited | bright_fringe) & (a_arr < 72)] = 0

    out = arr.copy()
    semi = (a_arr > 0) & (a_arr < 252)
    if semi.any():
        af = a_arr[semi].astype(np.float32) / 255.0
        rgb_f = out[:, :, :3].astype(np.float32)
        denom = np.maximum(af, 0.35)[:, None]
        unmixed = (rgb_f[semi] - (1.0 - af[:, None]) * 255.0) / denom
        rgb_f[semi] = np.clip(unmixed, 0, 255)
        out[:, :, :3] = np.round(rgb_f).astype(np.uint8)

    out[:, :, 3] = a_arr
    return out


def keep_main_component(arr: np.ndarray, alpha_thresh: int = 16) -> np.ndarray:
    """Keep only the largest connected component (character body) in a cell, stripping detached watermarks/specks."""
    h, w, _ = arr.shape
    mask = arr[:, :, 3] > alpha_thresh
    if not mask.any():
        return arr

    labels = np.zeros((h, w), dtype=np.int32)
    cur_label = 0
    sizes: list[int] = [0]
    for y in range(h):
        for x in range(w):
            if mask[y, x] and labels[y, x] == 0:
                cur_label += 1
                q = deque([(y, x)])
                labels[y, x] = cur_label
                sz = 0
                while q:
                    cy, cx = q.popleft()
                    sz += 1
                    for dy in (-1, 0, 1):
                        ny = cy + dy
                        if ny < 0 or ny >= h:
                            continue
                        for dx in (-1, 0, 1):
                            nx = cx + dx
                            if 0 <= nx < w and mask[ny, nx] and labels[ny, nx] == 0:
                                labels[ny, nx] = cur_label
                                q.append((ny, nx))
                sizes.append(sz)

    if cur_label <= 1:
        return arr

    main_label = int(np.argmax(sizes[1:]) + 1)
    keep = labels == main_label
    keep_dil = keep.copy()
    for _ in range(2):
        nxt = keep_dil.copy()
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            s = np.roll(np.roll(keep_dil, dy, axis=0), dx, axis=1)
            if dy == -1:
                s[-1, :] = False
            elif dy == 1:
                s[0, :] = False
            if dx == -1:
                s[:, -1] = False
            elif dx == 1:
                s[:, 0] = False
            nxt |= s
        keep_dil = nxt

    out = arr.copy()
    out[~keep_dil, 3] = 0
    return out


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


def find_foot_row(alpha: np.ndarray, min_opaque_px: int = 6) -> int:
    """Find the lowest row with at least min_opaque_px pixels having alpha >= 128."""
    row_counts = (alpha >= 128).sum(axis=1)
    rows = np.where(row_counts >= min_opaque_px)[0]
    if len(rows):
        return int(rows[-1])
    ys = np.where(alpha > 8)[0]
    return int(ys[-1]) if len(ys) else alpha.shape[0] - 1


def process_sheet(src_path: Path, dst_path: Path, cell_size: int = 256, gutter: int = 14) -> None:
    src = Image.open(src_path).convert("RGBA")
    arr_full = strip_white_bg_if_opaque(np.array(src))
    src = Image.fromarray(arr_full, "RGBA")
    sw, sh = src.size
    cw, ch = sw // 2, sh // 2
    inner = cell_size - gutter * 2

    cells: list[tuple[Image.Image, int]] = []
    max_w, max_h = 1, 1
    for r in range(2):
        for c in range(2):
            crop = src.crop((c * cw, r * ch, (c + 1) * cw, (r + 1) * ch))
            arr = keep_main_component(np.array(crop), alpha_thresh=16)
            ys, xs = np.where(arr[:, :, 3] > 8)
            if len(xs):
                x0, x1, y0, y1 = int(xs.min()), int(xs.max()) + 1, int(ys.min()), int(ys.max()) + 1
                sub_arr = arr[y0:y1, x0:x1]
                foot_rel = find_foot_row(sub_arr[:, :, 3], min_opaque_px=6)
                # Trim stray faint pixels below the foot line
                y1_eff = min(sub_arr.shape[0], foot_rel + 3)
                sub_arr = sub_arr[:y1_eff, :]
                sub = Image.fromarray(sub_arr, "RGBA")
                max_w = max(max_w, sub.width)
                max_h = max(max_h, sub.height)
                cells.append((sub, foot_rel))
            else:
                cells.append((crop, crop.height - 1))

    scale = min(inner / max_w, inner / max_h)
    target_foot_y = cell_size - gutter - 1
    out = np.zeros((cell_size * 2, cell_size * 2, 4), dtype=np.uint8)
    for idx, (sub, _foot_rel) in enumerate(cells):
        r, c = divmod(idx, 2)
        nw = max(1, int(round(sub.width * scale)))
        nh = max(1, int(round(sub.height * scale)))
        resized = sub.resize((nw, nh), Image.Resampling.LANCZOS)
        r_arr = np.array(resized)
        foot_after = find_foot_row(r_arr[:, :, 3], min_opaque_px=6)
        if foot_after + 2 < nh:
            r_arr[foot_after + 2 :, :, 3] = 0
            resized = Image.fromarray(r_arr, "RGBA")
            nh_eff = foot_after + 2
        else:
            nh_eff = nh
        canvas = Image.new("RGBA", (cell_size, cell_size), (0, 0, 0, 0))
        px = (cell_size - nw) // 2
        py = target_foot_y - foot_after
        if py < 2:
            py = 2
        if py + nh_eff > cell_size - 2:
            py = cell_size - 2 - nh_eff
        canvas.paste(resized, (px, py))
        arr = np.array(canvas)
        arr[arr[:, :, 3] < 4, 3] = 0
        semi = (arr[:, :, 3] > 0) & (arr[:, :, 3] < 240)
        if semi.any():
            bright = semi & (arr[:, :, :3].mean(axis=2) > 225)
            if bright.any():
                arr[bright, 3] = np.minimum(arr[bright, 3], 4)
                arr[arr[:, :, 3] <= 4, 3] = 0
        out[r * cell_size : (r + 1) * cell_size, c * cell_size : (c + 1) * cell_size] = alpha_bleed(arr, iters=12)

    dst_path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(out, "RGBA").save(dst_path, "WEBP", quality=90, method=6, exact=True)
    print(f"Sheet -> {dst_path} ({dst_path.stat().st_size} bytes)")


def remove_corner_sparkle(im: Image.Image) -> Image.Image:
    """Seamlessly heal the bottom-right corner sparkle watermark on 1664x936 stages using feathered left-neighbor cloning."""
    w, h = im.size
    arr = np.array(im, dtype=np.float32)
    x0, y0, x1, y1 = int(w * 0.925), int(h * 0.870), int(w * 0.985), int(h * 0.975)
    pw, ph = x1 - x0, y1 - y0
    src_x0 = max(0, x0 - pw - 10)
    src_patch = arr[y0:y1, src_x0 : src_x0 + pw].copy()
    border_top = arr[max(0, y0 - 4) : y0, x0:x1].mean(axis=(0, 1)) - arr[max(0, y0 - 4) : y0, src_x0 : src_x0 + pw].mean(axis=(0, 1))
    border_bot = arr[y1 : min(h, y1 + 4), x0:x1].mean(axis=(0, 1)) - arr[y1 : min(h, y1 + 4), src_x0 : src_x0 + pw].mean(axis=(0, 1))
    delta = 0.5 * (border_top + border_bot)
    src_patch = np.clip(src_patch + delta[None, None, :], 0, 255)
    yy, xx = np.mgrid[0:ph, 0:pw]
    ny = (yy - ph * 0.5) / (ph * 0.44)
    nx = (xx - pw * 0.5) / (pw * 0.44)
    dist = np.sqrt(nx * nx + ny * ny)
    mask = np.clip((1.0 - dist) / 0.35, 0.0, 1.0)[:, :, None]
    arr[y0:y1, x0:x1] = arr[y0:y1, x0:x1] * (1.0 - mask) + src_patch * mask
    return Image.fromarray(np.round(arr).astype(np.uint8), "RGB")


def process_bg(src_path: Path, dst_path: Path) -> None:
    im = Image.open(src_path).convert("RGB")
    if im.size != STAGE_SIZE:
        im = im.resize(STAGE_SIZE, Image.Resampling.LANCZOS)
    im = remove_corner_sparkle(im)
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    im.save(dst_path, "WEBP", quality=86, method=6)
    print(f"Stage -> {dst_path} ({dst_path.stat().st_size} bytes)")


def parse_sheet_name(base: str):
    """'<theme>_<species>[_<state>]' -> (theme, species, state|None) for an existing theme folder, else None."""
    for tdir in sorted(THEMES_DIR.iterdir(), key=lambda p: -len(p.name)):
        prefix = tdir.name + "_"
        if not tdir.is_dir() or not base.startswith(prefix):
            continue
        rest = base[len(prefix):]
        for sp in SPECIES:
            if rest == sp:
                return tdir.name, sp, None
            if rest.startswith(sp + "_") and rest[len(sp) + 1:] in STATES:
                return tdir.name, sp, rest[len(sp) + 1:]
    return None


def main() -> None:
    if not INBOX.is_dir():
        print("No _inbox directory found.")
        return
    files = sorted(os.listdir(INBOX))
    touched_themes: set[str] = set()

    for fname in files:
        low = fname.lower()
        if not low.endswith((".png", ".webp", ".jpg", ".jpeg")):
            continue
        stem = os.path.splitext(low)[0]
        src = INBOX / fname

        # Match <theme>_bg
        if stem.endswith("_bg"):
            tid = stem[:-3]
            tdir = THEMES_DIR / tid
            if tdir.is_dir():
                process_bg(src, tdir / "stage" / "bg.webp")
                touched_themes.add(tid)
                continue

        # Match <theme>_<species>_2x2 or <theme>_<species>_<state>_2x2
        if stem.endswith("_2x2"):
            parsed = parse_sheet_name(stem[:-4])
            if parsed:
                tid, sp, state = parsed
                name = f"{sp}_{state}_2x2.webp" if state else f"{sp}_2x2.webp"
                process_sheet(src, THEMES_DIR / tid / "sheets" / name)
                touched_themes.add(tid)
            else:
                print(f"Skipped {fname}: expected <theme>_<species>[_<state>]_2x2 with a known theme, species and state")

    # Wire spriteSheets in theme.json for every theme that has sheets/, preserving custom fps
    for tid in sorted(touched_themes):
        tdir = THEMES_DIR / tid
        sdir = tdir / "sheets"
        if not sdir.is_dir():
            continue
        files_here = set(os.listdir(sdir))
        avail = {sp: f"sheets/{sp}_2x2.webp" for sp in SPECIES if f"{sp}_2x2.webp" in files_here}
        if not avail:
            continue
        tj_path = tdir / "theme.json"
        with open(tj_path, "r", encoding="utf-8") as f:
            tj = json.load(f)
        prev_sheets = tj.get("spriteSheets") or {}
        sheets_cfg = {}
        first_src = next(iter(avail.values()))
        for sp in SPECIES:
            src_rel = avail.get(sp) or avail.get(FALLBACK_MAP.get(sp, "")) or first_src
            prev = prev_sheets.get(sp, {})
            prev_fps = prev.get("fps")
            sheets_cfg[sp] = {
                "src": src_rel,
                "cols": 2,
                "rows": 2,
                "fps": prev_fps if isinstance(prev_fps, (int, float)) else DEFAULT_FPS[sp],
            }
            states = {k: v for k, v in (prev.get("states") or {}).items() if (tdir / v.get("src", "")).is_file()}
            for st in STATES:
                if f"{sp}_{st}_2x2.webp" in files_here:
                    states[st] = {"src": f"sheets/{sp}_{st}_2x2.webp", "cols": 2, "rows": 2}
            if states:
                sheets_cfg[sp]["states"] = states
        tj["spriteSheets"] = sheets_cfg
        with open(tj_path, "w", encoding="utf-8") as f:
            json.dump(tj, f, ensure_ascii=False, indent=2)
            f.write("\n")
        print(f"Updated {tj_path} with {len(avail)} unique sheets ({list(avail.keys())})")


if __name__ == "__main__":
    main()
