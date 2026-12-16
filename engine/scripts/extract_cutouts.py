#!/usr/bin/env python3
"""extract_cutouts.py - 靜態插畫 Sheet 自動去背、Despill 去毛邊與切件工具（純 NumPy + Pillow）。

靈感源自 xikhar/papercraft (MIT) 的 extract_cutouts.py，針對 ZANDCLASS_01 路徑 A（使用者素材）
與路徑 B（AI 生成統一畫風靜態配圖 Sheet）前處理打造：
  - 支援單底色圖（自動取四角中位數色、magenta、green、或任意 #RRGGBB）或已具透明通道之 PNG
  - 從四邊邊界 flood-fill 去背，可選 --punch-holes 清除內部封閉底色孔洞
  - 邊緣溢色還原（Despill）與柔和 alpha 過渡，消除粉紅／綠／灰鑲邊毛刺
  - 8 連通分島並依自然閱讀順序（由上至下分列、由左至右）排序輸出透明 PNG + JSON 清單

用法範例：
  python scripts/extract_cutouts.py sheet.png --out assets/cutouts --key auto --despill 2 --sheet-preview --json
  python scripts/extract_cutouts.py sheet.png --out assets/cutouts --key "#FF00FF" --names hero,tree,bird
"""

from __future__ import annotations

import argparse
import collections
import json
import math
import sys
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw, ImageFont


NAMED_KEYS = {
    "magenta": (255, 0, 255),
    "green": (0, 255, 0),
    "white": (255, 255, 255),
    "black": (0, 0, 0),
}


def parse_key_color(key: str, rgb: np.ndarray) -> np.ndarray:
    k = key.strip().lower()
    if k == "auto":
        h, w, _ = rgb.shape
        b = max(4, min(16, min(h, w) // 20))
        corners = np.concatenate([
            rgb[:b, :b].reshape(-1, 3),
            rgb[:b, -b:].reshape(-1, 3),
            rgb[-b:, :b].reshape(-1, 3),
            rgb[-b:, -b:].reshape(-1, 3),
        ], axis=0)
        return np.median(corners, axis=0).astype(np.float64)
    if k in NAMED_KEYS:
        return np.array(NAMED_KEYS[k], dtype=np.float64)
    s = k.lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) == 6:
        return np.array([int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16)], dtype=np.float64)
    raise ValueError(f"無效 --key 色碼: {key}")


def border_flood_mask(candidate: np.ndarray) -> np.ndarray:
    """從圖片四條邊界出發的 4-連通 BFS，標記真正連通到外部的背景像素。"""
    h, w = candidate.shape
    bg = np.zeros((h, w), dtype=bool)
    q = collections.deque()

    for x in range(w):
        if candidate[0, x]:
            bg[0, x] = True
            q.append((0, x))
        if candidate[h - 1, x] and not bg[h - 1, x]:
            bg[h - 1, x] = True
            q.append((h - 1, x))
    for y in range(1, h - 1):
        if candidate[y, 0] and not bg[y, 0]:
            bg[y, 0] = True
            q.append((y, 0))
        if candidate[y, w - 1] and not bg[y, w - 1]:
            bg[y, w - 1] = True
            q.append((y, w - 1))

    while q:
        cy, cx = q.popleft()
        if cy > 0 and candidate[cy - 1, cx] and not bg[cy - 1, cx]:
            bg[cy - 1, cx] = True
            q.append((cy - 1, cx))
        if cy + 1 < h and candidate[cy + 1, cx] and not bg[cy + 1, cx]:
            bg[cy + 1, cx] = True
            q.append((cy + 1, cx))
        if cx > 0 and candidate[cy, cx - 1] and not bg[cy, cx - 1]:
            bg[cy, cx - 1] = True
            q.append((cy, cx - 1))
        if cx + 1 < w and candidate[cy, cx + 1] and not bg[cy, cx + 1]:
            bg[cy, cx + 1] = True
            q.append((cy, cx + 1))
    return bg


def dilate_mask(mask: np.ndarray, iters: int = 1) -> np.ndarray:
    m = mask.copy()
    for _ in range(iters):
        p = np.pad(m, 1, mode="constant", constant_values=False)
        m = (
            p[:-2, :-2] | p[:-2, 1:-1] | p[:-2, 2:]
            | p[1:-1, :-2] | p[1:-1, 1:-1] | p[1:-1, 2:]
            | p[2:, :-2] | p[2:, 1:-1] | p[2:, 2:]
        )
    return m


def despill_edges(rgba: np.ndarray, bg_mask: np.ndarray, key_rgb: np.ndarray, tol: float, radius: int) -> np.ndarray:
    """針對背景交界 radius 像素內的前景邊緣，還原被底色混合汙染的 RGB 與柔和 alpha。"""
    out = rgba.copy().astype(np.float64)
    if radius <= 0:
        return out.astype(np.uint8)

    fg_mask = ~bg_mask
    ring = dilate_mask(bg_mask, radius) & fg_mask
    core_fg = fg_mask & (~ring)

    rgb = out[..., :3]
    dist = np.linalg.norm(rgb - key_rgb[None, None, :], axis=-1)

    # Estimate clean local foreground color by diffusing core_fg outward
    clean_rgb = np.where(core_fg[..., None], rgb, 0.0)
    weight = core_fg.astype(np.float64)
    for _ in range(radius + 2):
        pw = np.pad(weight, 1, mode="edge")
        pc = np.pad(clean_rgb, ((1, 1), (1, 1), (0, 0)), mode="edge")
        w_sum = (
            pw[:-2, 1:-1] + pw[2:, 1:-1] + pw[1:-1, :-2] + pw[1:-1, 2:]
            + 0.5 * (pw[:-2, :-2] + pw[:-2, 2:] + pw[2:, :-2] + pw[2:, 2:])
        )
        c_sum = (
            pc[:-2, 1:-1] + pc[2:, 1:-1] + pc[1:-1, :-2] + pc[1:-1, 2:]
            + 0.5 * (pc[:-2, :-2] + pc[:-2, 2:] + pc[2:, :-2] + pc[2:, 2:])
        )
        fill = (weight < 1e-6) & (w_sum > 1e-6)
        clean_rgb = np.where(fill[..., None], c_sum / np.maximum(w_sum[..., None], 1e-6), clean_rgb)
        weight = np.where(fill, 1.0, weight)

    # Soft alpha ramp & color unmixing on edge ring
    soft_hi = max(tol * 1.85, tol + 28.0)
    ramp = np.clip((dist - tol * 0.85) / max(soft_hi - tol * 0.85, 1.0), 0.0, 1.0)
    # Apply despill only where edge pixel is close to key color or on the 1px fringe
    near_key = ring & (dist < soft_hi)
    valid_clean = weight > 0.5

    new_alpha = np.where(near_key, out[..., 3] * ramp, out[..., 3])
    blend = np.where(near_key & valid_clean, np.clip(1.0 - ramp * 0.65, 0.25, 1.0), 0.0)
    new_rgb = rgb * (1.0 - blend[..., None]) + clean_rgb * blend[..., None]

    out[..., :3] = np.clip(new_rgb, 0.0, 255.0)
    out[..., 3] = np.clip(new_alpha, 0.0, 255.0)
    return out.astype(np.uint8)


def find_islands(fg_mask: np.ndarray, min_pixels: int) -> list[dict[str, Any]]:
    """8-連通物件切割，回傳各物件 bbox 與二值遮罩。"""
    h, w = fg_mask.shape
    visited = np.zeros((h, w), dtype=bool)
    islands: list[dict[str, Any]] = []

    ys, xs = np.nonzero(fg_mask)
    for y0, x0 in zip(ys.tolist(), xs.tolist()):
        if visited[y0, x0]:
            continue
        q = collections.deque([(y0, x0)])
        visited[y0, x0] = True
        pts_y = []
        pts_x = []
        min_y = max_y = y0
        min_x = max_x = x0

        while q:
            cy, cx = q.popleft()
            pts_y.append(cy)
            pts_x.append(cx)
            if cy < min_y: min_y = cy
            if cy > max_y: max_y = cy
            if cx < min_x: min_x = cx
            if cx > max_x: max_x = cx

            y_lo = max(0, cy - 1)
            y_hi = min(h - 1, cy + 1)
            x_lo = max(0, cx - 1)
            x_hi = min(w - 1, cx + 1)
            for ny in range(y_lo, y_hi + 1):
                for nx in range(x_lo, x_hi + 1):
                    if fg_mask[ny, nx] and not visited[ny, nx]:
                        visited[ny, nx] = True
                        q.append((ny, nx))

        area = len(pts_y)
        if area < min_pixels:
            continue
        sub_h = max_y - min_y + 1
        sub_w = max_x - min_x + 1
        local_mask = np.zeros((sub_h, sub_w), dtype=bool)
        local_mask[np.array(pts_y) - min_y, np.array(pts_x) - min_x] = True
        islands.append({
            "bbox": (min_x, min_y, max_x + 1, max_y + 1),
            "cx": 0.5 * (min_x + max_x),
            "cy": 0.5 * (min_y + max_y),
            "h": sub_h,
            "w": sub_w,
            "area": area,
            "mask": local_mask,
        })
    return islands


def sort_reading_order(islands: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if len(islands) <= 1:
        return islands
    # Group into rows based on vertical overlap / median height
    by_y = sorted(islands, key=lambda it: it["cy"])
    rows: list[list[dict[str, Any]]] = []
    for it in by_y:
        placed = False
        for row in rows:
            row_cy = sum(r["cy"] for r in row) / len(row)
            row_h = max(r["h"] for r in row)
            if abs(it["cy"] - row_cy) <= 0.55 * max(row_h, it["h"]):
                row.append(it)
                placed = True
                break
        if not placed:
            rows.append([it])
    rows.sort(key=lambda r: min(x["bbox"][1] for x in r))
    ordered = []
    for row in rows:
        row.sort(key=lambda x: x["bbox"][0])
        ordered.extend(row)
    return ordered


def save_preview_sheet(cutouts: list[tuple[str, Image.Image]], dst: Path) -> None:
    n = len(cutouts)
    if n == 0:
        return
    cols = min(n, 4)
    rows = math.ceil(n / cols)
    cell = 260
    header = 28
    pad = 16
    w = pad + cols * (cell + pad)
    h = pad + rows * (cell + header + pad)
    canvas = Image.new("RGB", (w, h), (138, 138, 138))
    draw = ImageDraw.Draw(canvas)

    # Checkerboard tile
    sq = 12
    chk = Image.new("RGB", (cell, cell), (205, 205, 205))
    cd = ImageDraw.Draw(chk)
    for y in range(0, cell, sq):
        for x in range(0, cell, sq):
            if ((x // sq) + (y // sq)) % 2 == 0:
                cd.rectangle([x, y, x + sq - 1, y + sq - 1], fill=(175, 175, 175))

    font = ImageFont.load_default()
    for idx, (name, im) in enumerate(cutouts):
        r, c = divmod(idx, cols)
        x = pad + c * (cell + pad)
        y = pad + r * (cell + header + pad)
        draw.rectangle([x, y, x + cell, y + header], fill=(34, 36, 40))
        draw.text((x + 8, y + 7), f"{idx + 1:02d} {name}", fill=(242, 239, 230), font=font)
        tile = chk.copy()
        scale = min((cell - 16) / float(im.width), (cell - 16) / float(im.height))
        nw = max(1, int(round(im.width * scale)))
        nh = max(1, int(round(im.height * scale)))
        resized = im.resize((nw, nh), Image.Resampling.LANCZOS)
        ox = (cell - nw) // 2
        oy = (cell - nh) // 2
        tile.paste(resized, (ox, oy), resized)
        canvas.paste(tile, (x, y + header))

    canvas.save(dst)


def main() -> int:
    ap = argparse.ArgumentParser(description="插畫 Sheet 自動去背、Despill 去毛邊與切件輸出工具")
    ap.add_argument("input", help="輸入插畫圖檔（PNG/JPG/WEBP）")
    ap.add_argument("--out", required=True, help="輸出切件資料夾")
    ap.add_argument("--key", default="auto", help="底色模式：auto | magenta | green | white | #RRGGBB")
    ap.add_argument("--tol", type=float, default=55.0, help="底色 RGB 容差（預設 55）")
    ap.add_argument("--despill", type=int, default=2, help="邊緣去溢色半徑像素（預設 2，0 為關閉）")
    ap.add_argument("--min-area", type=float, default=0.004, help="最小物件面積比例（預設 0.004）")
    ap.add_argument("--pad", type=int, default=12, help="每張切件四周透明留白像素（預設 12）")
    ap.add_argument("--names", default="", help="自訂切件名稱，逗號分隔（依閱讀順序套用）")
    ap.add_argument("--punch-holes", action="store_true", help="一併挖空物件內部符合底色的封閉孔洞")
    ap.add_argument("--sheet-preview", action="store_true", help="在輸出目錄額外產生 _preview_sheet.png 檢查表")
    ap.add_argument("--json", action="store_true", help="於 stdout 輸出切件清單 JSON")
    args = ap.parse_args()

    src = Path(args.input)
    if not src.is_file():
        raise SystemExit(f"找不到輸入圖片: {src}")

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    with Image.open(src) as im:
        rgba = np.asarray(im.convert("RGBA"), dtype=np.uint8).copy()

    h, w, _ = rgba.shape
    alpha = rgba[..., 3]
    has_existing_alpha = bool(np.any(alpha < 250))

    if has_existing_alpha and args.key.strip().lower() == "auto":
        bg_mask = alpha < 20
        key_rgb = np.array([242.0, 239.0, 230.0])
    else:
        rgb_f = rgba[..., :3].astype(np.float64)
        key_rgb = parse_key_color(args.key, rgb_f)
        dist = np.linalg.norm(rgb_f - key_rgb[None, None, :], axis=-1)
        cand = dist <= args.tol
        bg_mask = cand if args.punch_holes else border_flood_mask(cand)
        rgba[bg_mask, 3] = 0
        if args.despill > 0:
            rgba = despill_edges(rgba, bg_mask, key_rgb, args.tol, args.despill)

    fg_mask = rgba[..., 3] > 24
    min_px = max(16, int(round(h * w * args.min_area)))
    islands = sort_reading_order(find_islands(fg_mask, min_px))

    custom_names = [n.strip() for n in args.names.split(",") if n.strip()]
    results = []
    preview_items: list[tuple[str, Image.Image]] = []

    for idx, isl in enumerate(islands):
        x0, y0, x1, y1 = isl["bbox"]
        sub = rgba[y0:y1, x0:x1].copy()
        # Keep only pixels belonging to this island (dilated by 1px for anti-aliased edge)
        keep = dilate_mask(isl["mask"], 1)
        sub[~keep, 3] = 0

        pad = max(0, args.pad)
        out_arr = np.zeros((sub.shape[0] + 2 * pad, sub.shape[1] + 2 * pad, 4), dtype=np.uint8)
        out_arr[pad : pad + sub.shape[0], pad : pad + sub.shape[1]] = sub
        out_im = Image.fromarray(out_arr, mode="RGBA")

        base_name = custom_names[idx] if idx < len(custom_names) else f"piece_{idx + 1:02d}"
        out_file = out_dir / f"{base_name}.png"
        out_im.save(out_file)
        preview_items.append((base_name, out_im))
        results.append({
            "index": idx + 1,
            "name": base_name,
            "file": str(out_file),
            "width": out_im.width,
            "height": out_im.height,
            "bbox": [x0, y0, x1, y1],
            "areaPx": isl["area"],
        })

    preview_path = None
    if args.sheet_preview and preview_items:
        preview_path = out_dir / "_preview_sheet.png"
        save_preview_sheet(preview_items, preview_path)

    manifest = {
        "source": str(src),
        "outDir": str(out_dir),
        "key": args.key,
        "keyRgb": [int(round(v)) for v in key_rgb],
        "count": len(results),
        "preview": str(preview_path) if preview_path else None,
        "pieces": results,
    }
    (out_dir / "cutouts.manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    if args.json:
        print(json.dumps(manifest, ensure_ascii=False))
    else:
        print(f"[extract_cutouts] 自 {src.name} 切出 {len(results)} 件透明素材 -> {out_dir}")
        for r in results:
            print(f"  {r['index']:02d}. {r['name']}.png ({r['width']}x{r['height']}, bbox={r['bbox']})")
        if preview_path:
            print(f"  預覽聯絡表: {preview_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
