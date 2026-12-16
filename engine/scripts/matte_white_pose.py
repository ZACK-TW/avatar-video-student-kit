#!/usr/bin/env python3
"""
matte_white_pose.py
零依賴外緣 Flood-Fill 白底去背工具（專用於 live2d char/ 或 AI 生成白底多姿態人物插畫）。

設計重點：
  - 僅從四邊外框連通區域開始 Flood-Fill 去背，遇到深色線稿即停止，
    100% 完整保留人物內部的白色 T 恤、眼白與淺米色衣物！
  - 針對與透明外緣相接的 1px 淺色毛邊做溫和 Anti-Alias Feathering，
    在深色／朱紅／松綠滿版底色上完全無白邊光暈。

用法：
  python scripts/matte_white_pose.py <srcImageOrDir> --out <outFileOrDir> [--thresh 242] [--compact]
"""
import argparse
from collections import deque
import json
from pathlib import Path
from PIL import Image


def matte_white_bg(src_path: Path, dst_path: Path, thresh: int = 242, chroma_tol: int = 16, feather: bool = True):
    im = Image.open(src_path).convert("RGBA")
    w, h = im.size
    px = im.load()
    visited = bytearray(w * h)
    q = deque()

    def is_bg(r: int, g: int, b: int) -> bool:
        return r >= thresh and g >= thresh and b >= thresh and (max(r, g, b) - min(r, g, b)) <= chroma_tol

    for x in range(w):
        for y in (0, h - 1):
            r, g, b, _ = px[x, y]
            if is_bg(r, g, b):
                idx = y * w + x
                if not visited[idx]:
                    visited[idx] = 1
                    q.append((x, y))

    for y in range(h):
        for x in (0, w - 1):
            r, g, b, _ = px[x, y]
            if is_bg(r, g, b):
                idx = y * w + x
                if not visited[idx]:
                    visited[idx] = 1
                    q.append((x, y))

    removed = 0
    while q:
        cx, cy = q.popleft()
        px[cx, cy] = (255, 255, 255, 0)
        removed += 1
        for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
            if 0 <= nx < w and 0 <= ny < h:
                idx = ny * w + nx
                if not visited[idx]:
                    r, g, b, _ = px[nx, ny]
                    if is_bg(r, g, b):
                        visited[idx] = 1
                        q.append((nx, ny))

    if feather:
        for y in range(1, h - 1):
            for x in range(1, w - 1):
                r, g, b, a = px[x, y]
                if a == 0:
                    continue
                if (px[x - 1, y][3] == 0 or px[x + 1, y][3] == 0 or
                        px[x, y - 1][3] == 0 or px[x, y + 1][3] == 0):
                    lum = (r + g + b) / 3.0
                    if lum > 225:
                        new_a = int(max(0, min(255, (248.0 - lum) / 23.0 * 255.0)))
                        px[x, y] = (r, g, b, new_a)

    dst_path.parent.mkdir(parents=True, exist_ok=True)
    im.save(dst_path, "PNG", optimize=True)
    return {
        "src": str(src_path),
        "out": str(dst_path),
        "width": w,
        "height": h,
        "bgRatio": round(removed / float(max(1, w * h)), 4),
    }


def main():
    ap = argparse.ArgumentParser(description="外緣 Flood-Fill 白底人物姿態去背工具")
    ap.add_argument("input", help="單張圖片路徑或包含多張白底姿態圖的資料夾")
    ap.add_argument("--out", required=True, help="輸出透明 PNG 檔路徑或目標資料夾")
    ap.add_argument("--thresh", type=int, default=242, help="白底亮度門檻（預設 242）")
    ap.add_argument("--chroma-tol", type=int, default=16, help="白底色偏容許值（預設 16）")
    ap.add_argument("--no-feather", action="store_true", help="停用 1px 邊緣柔化")
    ap.add_argument("--compact", action="store_true", help="精簡單行輸出")
    args = ap.parse_args()

    src = Path(args.input)
    out = Path(args.out)
    results = []

    if src.is_dir():
        out.mkdir(parents=True, exist_ok=True)
        exts = {".jpg", ".jpeg", ".png", ".webp"}
        files = sorted([p for p in src.iterdir() if p.is_file() and p.suffix.lower() in exts])
        for f in files:
            dst = out / f"{f.stem}.png"
            results.append(matte_white_bg(f, dst, args.thresh, args.chroma_tol, not args.no_feather))
    else:
        dst = out if out.suffix.lower() == ".png" else (out / f"{src.stem}.png")
        results.append(matte_white_bg(src, dst, args.thresh, args.chroma_tol, not args.no_feather))

    if args.compact:
        for r in results:
            print(f"[MATTE OK] {Path(r['out']).name} | {r['width']}x{r['height']} | bg={r['bgRatio']*100:.1f}%")
    else:
        print(json.dumps({"count": len(results), "files": results}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
