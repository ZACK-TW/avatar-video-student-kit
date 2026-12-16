#!/usr/bin/env python3
"""ab_sheet.py - 盲測 A/B/C 視覺對比聯絡表與局部放大檢視工具（僅依賴 Python 標準庫 + Pillow）。

靈感源自 xikhar/papercraft (MIT) 的 ab_sheet.py：
將參考圖與候選圖（或舊版與新版）以固定種子亂數排列，於中性灰底 (#808080) 僅標註 A, B, C...，
並將「代號 ↔ 實際檔名」的答案對照表另外存成獨立 JSON，避免 AI Agent 或人類審片因檔名先入為主。
可選配 --crop x,y,w,h（可重複多次，支援 0..1 歸一化座標或像素座標）在下方附加同步放大細節列。

用法範例：
  python scripts/ab_sheet.py old.png new.png --out qa/ab_01.png
  python scripts/ab_sheet.py --ref target.png v1.png v2.png --crop 0.2,0.2,0.25,0.25 --out qa/ab_detail.png
"""

from __future__ import annotations

import argparse
import json
import math
import random
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def load_font(size: int) -> ImageFont.ImageFont:
    candidates = [
        "C:/Windows/Fonts/consolab.ttf",
        "C:/Windows/Fonts/arialbd.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
    ]
    for p in candidates:
        if Path(p).is_file():
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()


def parse_crop(spec: str) -> tuple[float, float, float, float]:
    parts = [float(x.strip()) for x in spec.split(",")]
    if len(parts) != 4:
        raise ValueError(f"--crop 格式需為 x,y,w,h，收到: {spec}")
    return parts[0], parts[1], parts[2], parts[3]


def crop_region(img: Image.Image, spec: tuple[float, float, float, float]) -> Image.Image:
    w, h = img.size
    x, y, cw, ch = spec
    if max(x, y, cw, ch) <= 1.0:
        x0 = int(round(x * w))
        y0 = int(round(y * h))
        x1 = int(round((x + cw) * w))
        y1 = int(round((y + ch) * h))
    else:
        x0, y0, x1, y1 = int(round(x)), int(round(y)), int(round(x + cw)), int(round(y + ch))
    x0 = max(0, min(w - 1, x0))
    y0 = max(0, min(h - 1, y0))
    x1 = max(x0 + 1, min(w, x1))
    y1 = max(y0 + 1, min(h, y1))
    return img.crop((x0, y0, x1, y1))


def fit_to_height(img: Image.Image, target_h: int) -> Image.Image:
    w, h = img.size
    target_w = max(1, int(round(w * (target_h / float(h)))))
    return img.resize((target_w, target_h), Image.Resampling.LANCZOS)


def main() -> int:
    ap = argparse.ArgumentParser(description="盲測 A/B/C 視覺對比聯絡表產生器（含獨立答案 JSON）")
    ap.add_argument("images", nargs="+", help="欲比較的候選圖片（1 張以上；搭配 --ref 時可為 1 張）")
    ap.add_argument("--ref", default="", help="選填：參考目標圖，會與候選圖一併亂數混排")
    ap.add_argument("--out", required=True, help="輸出聯絡表 PNG/JPG 路徑")
    ap.add_argument("--key", default="", help="答案對照 JSON 路徑（預設為 <out>.key.json）")
    ap.add_argument("--cols", type=int, default=0, help="每列圖數（預設為全部並排，最多 4 欄）")
    ap.add_argument("--height", type=int, default=420, help="主圖列高度（像素，預設 420）")
    ap.add_argument("--crop", action="append", default=[], help="局部細節放大區 x,y,w,h（0..1 或像素，可重複指定）")
    ap.add_argument("--crop-height", type=int, default=260, help="細節放大列高度（預設 260）")
    ap.add_argument("--seed", type=int, default=2026, help="固定隨機種子（確保可重現）")
    ap.add_argument("--json", action="store_true", help="於 stdout 印出精簡 JSON（不含答案洩漏，僅回報路徑與張數）")
    args = ap.parse_args()

    entries: list[dict[str, str]] = []
    if args.ref:
        rp = Path(args.ref)
        if not rp.is_file():
            raise SystemExit(f"找不到參考圖: {rp}")
        entries.append({"role": "reference", "path": str(rp.resolve()), "name": rp.name})

    for raw in args.images:
        p = Path(raw)
        if not p.is_file():
            raise SystemExit(f"找不到圖片: {p}")
        entries.append({"role": "candidate", "path": str(p.resolve()), "name": p.name})

    if len(entries) < 2:
        raise SystemExit("至少需要 2 張圖（含 --ref）才能建立盲測對比表。")

    rng = random.Random(args.seed)
    order = list(range(len(entries)))
    rng.shuffle(order)

    labeled = []
    loaded: list[Image.Image] = []
    for idx, orig_idx in enumerate(order):
        label = chr(ord("A") + idx) if idx < 26 else f"I{idx + 1}"
        item = dict(entries[orig_idx])
        item["label"] = label
        labeled.append(item)
        with Image.open(item["path"]) as im:
            loaded.append(im.convert("RGB"))

    n = len(loaded)
    cols = args.cols if args.cols > 0 else min(n, 4)
    rows = math.ceil(n / cols)
    pad = 20
    header_h = 34
    bg_color = (128, 128, 128)
    badge_bg = (34, 36, 40)
    badge_fg = (242, 239, 230)

    main_tiles = [fit_to_height(im, args.height) for im in loaded]
    cell_w = max(t.size[0] for t in main_tiles)
    cell_h = args.height + header_h

    crop_specs = [parse_crop(s) for s in args.crop]
    crop_rows_tiles: list[list[Image.Image]] = []
    for spec in crop_specs:
        row_t = []
        for im in loaded:
            sub = crop_region(im, spec)
            # Fit inside cell_w x crop_height preserving aspect
            scale = min(cell_w / float(sub.size[0]), args.crop_height / float(sub.size[1]))
            nw = max(1, int(round(sub.size[0] * scale)))
            nh = max(1, int(round(sub.size[1] * scale)))
            row_t.append(sub.resize((nw, nh), Image.Resampling.NEAREST if scale >= 2.0 else Image.Resampling.LANCZOS))
        crop_rows_tiles.append(row_t)

    total_w = pad + cols * (cell_w + pad)
    total_h = pad + rows * (cell_h + pad)
    if crop_rows_tiles:
        crop_row_count_per_spec = math.ceil(n / cols)
        total_h += len(crop_rows_tiles) * (crop_row_count_per_spec * (args.crop_height + header_h + pad) + 12)

    canvas = Image.new("RGB", (total_w, total_h), bg_color)
    draw = ImageDraw.Draw(canvas)
    font = load_font(20)
    small_font = load_font(15)

    for idx, tile in enumerate(main_tiles):
        r, c = divmod(idx, cols)
        x = pad + c * (cell_w + pad)
        y = pad + r * (cell_h + pad)
        draw.rectangle([x, y, x + cell_w, y + header_h], fill=badge_bg)
        draw.text((x + 12, y + 6), f"{labeled[idx]['label']}", fill=badge_fg, font=font)
        ox = x + (cell_w - tile.size[0]) // 2
        canvas.paste(tile, (ox, y + header_h))

    cur_y = pad + rows * (cell_h + pad)
    for s_idx, row_tiles in enumerate(crop_rows_tiles):
        cur_y += 12
        for idx, tile in enumerate(row_tiles):
            r, c = divmod(idx, cols)
            x = pad + c * (cell_w + pad)
            y = cur_y + r * (args.crop_height + header_h + pad)
            draw.rectangle([x, y, x + cell_w, y + header_h], fill=badge_bg)
            draw.text((x + 12, y + 8), f"{labeled[idx]['label']} · Crop #{s_idx + 1}", fill=badge_fg, font=small_font)
            ox = x + (cell_w - tile.size[0]) // 2
            oy = y + header_h + (args.crop_height - tile.size[1]) // 2
            canvas.paste(tile, (ox, oy))
        cur_y += math.ceil(n / cols) * (args.crop_height + header_h + pad)

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)

    key_path = Path(args.key) if args.key else out_path.with_suffix(out_path.suffix + ".key.json")
    key_payload = {
        "sheet": str(out_path.resolve()),
        "seed": args.seed,
        "crops": args.crop,
        "mapping": labeled,
    }
    key_path.write_text(json.dumps(key_payload, ensure_ascii=False, indent=2), encoding="utf-8")

    if args.json:
        print(json.dumps({
            "sheet": str(out_path),
            "keyFile": str(key_path),
            "count": n,
            "labels": [x["label"] for x in labeled],
        }, ensure_ascii=False))
    else:
        print(f"[ab_sheet] 盲測表已輸出 -> {out_path} ({n} 張：{', '.join(x['label'] for x in labeled)})")
        print(f"[ab_sheet] 答案對照檔 -> {key_path}（審片完成前請勿開啟）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
