#!/usr/bin/env python3
"""color_calib.py - 4x2 sRGB 編碼色域校準驗證與社群短影音安全區覆蓋工具（純 NumPy + Pillow + FFmpeg）。

靈感源自 xikhar/papercraft (MIT) 的 capture.py：
  1. check-ffmpeg : 產生 4×2 ZANDCLASS_01 礦物色塊校準圖，經本機 FFmpeg 以 BT.709 H.264 編碼再解回 RGB，
                    量測每個色塊的 RGB 通道偏移與 CIEDE2000 色差，驗證算片管線無 Gamma / 色彩矩陣跑色。
  2. safe-overlay : 於任意預覽靜圖疊加非破壞性半透明 9:16 社群平台 UI 安全區標線（reels / tiktok / shorts / all），
                    直觀確認標題與字幕避開平台右側互動鈕與底部文案區。

用法範例：
  python scripts/color_calib.py check-ffmpeg --json
  python scripts/color_calib.py safe-overlay preview_9x16.png --safe reels --out preview_safe.png
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

# Reuse exact CIEDE2000 & Lab math from sibling look_qa.py
sys.path.insert(0, str(Path(__file__).resolve().parent))
from look_qa import ciede2000, hex_to_rgb01, rgb01_to_lab


# 8 representative ZANDCLASS_01 + neutral/mineral calibration patches (4 cols x 2 rows)
CALIB_PATCHES = [
    ("kinari_bg", "#F2EFE6"),
    ("torinoko", "#E6DFD2"),
    ("sumi_ink", "#353936"),
    ("indigo", "#536775"),
    ("terracotta", "#A98477"),
    ("sage", "#87917C"),
    ("straw", "#B5A17B"),
    ("night_ink", "#17191C"),
]

SAFE_SPECS = {
    "reels": {"top": 0.14, "bottom": 0.22, "left": 0.05, "right": 0.15, "color": (210, 68, 92)},
    "tiktok": {"top": 0.12, "bottom": 0.24, "left": 0.05, "right": 0.16, "color": (40, 180, 175)},
    "shorts": {"top": 0.13, "bottom": 0.22, "left": 0.05, "right": 0.15, "color": (215, 130, 45)},
}


def make_calib_image(patch_w: int = 160, patch_h: int = 160) -> Image.Image:
    w, h = patch_w * 4, patch_h * 2
    arr = np.zeros((h, w, 3), dtype=np.uint8)
    for idx, (_, hx) in enumerate(CALIB_PATCHES):
        r, c = divmod(idx, 4)
        rgb_u8 = np.round(hex_to_rgb01(hx) * 255.0).astype(np.uint8)
        arr[r * patch_h : (r + 1) * patch_h, c * patch_w : (c + 1) * patch_w] = rgb_u8
    return Image.fromarray(arr, mode="RGB")


def cmd_check_ffmpeg(args: argparse.Namespace) -> int:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise SystemExit("找不到 ffmpeg，無法執行色域校準檢查。")

    pw, ph = 160, 160
    tmp = Path(tempfile.mkdtemp(prefix="pv-calib-"))
    try:
        src_png = tmp / "calib_src.png"
        mp4 = tmp / "calib_bt709.mp4"
        dec_png = tmp / "calib_dec.png"

        make_calib_image(pw, ph).save(src_png)
        enc_cmd = [
            ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
            "-loop", "1", "-t", "0.2", "-i", str(src_png),
            "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
            "-c:v", "libx264", "-crf", str(args.crf), "-preset", "fast",
            "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "iec61966-2-1",
            "-color_range", "tv",
            "-movflags", "+faststart",
            str(mp4),
        ]
        p1 = subprocess.run(enc_cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if p1.returncode != 0:
            raise SystemExit(f"FFmpeg 編碼失敗: {p1.stderr.decode('utf-8', 'ignore')}")

        dec_cmd = [
            ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
            "-i", str(mp4), "-frames:v", "1", str(dec_png),
        ]
        p2 = subprocess.run(dec_cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if p2.returncode != 0 or not dec_png.is_file():
            raise SystemExit(f"FFmpeg 解碼失敗: {p2.stderr.decode('utf-8', 'ignore')}")

        with Image.open(dec_png) as dim:
            dec_arr = np.asarray(dim.convert("RGB"), dtype=np.float64)

        results = []
        max_ch_drift = 0.0
        max_de = 0.0
        margin = 32
        for idx, (name, hx) in enumerate(CALIB_PATCHES):
            r, c = divmod(idx, 4)
            y0, y1 = r * ph + margin, (r + 1) * ph - margin
            x0, x1 = c * pw + margin, (c + 1) * pw - margin
            meas_rgb255 = dec_arr[y0:y1, x0:x1].mean(axis=(0, 1))
            exp_rgb01 = hex_to_rgb01(hx)
            exp_rgb255 = exp_rgb01 * 255.0
            drift = float(np.max(np.abs(meas_rgb255 - exp_rgb255)))
            de = float(ciede2000(rgb01_to_lab(meas_rgb255 / 255.0), rgb01_to_lab(exp_rgb01)))
            max_ch_drift = max(max_ch_drift, drift)
            max_de = max(max_de, de)
            results.append({
                "patch": name,
                "expectedHex": hx,
                "measuredRgb": [int(round(v)) for v in meas_rgb255],
                "maxChannelDrift": round(drift, 2),
                "deltaE": round(de, 3),
            })

        ok = (max_ch_drift <= args.max_drift) and (max_de <= args.max_de)
        payload = {
            "status": "PASS" if ok else "WARN",
            "crf": args.crf,
            "maxChannelDrift": round(max_ch_drift, 2),
            "maxDeltaE": round(max_de, 3),
            "limits": {"maxChannelDrift": args.max_drift, "maxDeltaE": args.max_de},
            "patches": results,
        }

        if args.json:
            print(json.dumps(payload, ensure_ascii=False, indent=None if args.compact else 2))
        else:
            print(f"=== BT.709 sRGB COLOR CALIBRATION [{payload['status']}] maxDrift={payload['maxChannelDrift']}/255 maxDE={payload['maxDeltaE']} ===")
            for item in results:
                print(f"  {item['patch']:12s} {item['expectedHex']} -> rgb{tuple(item['measuredRgb'])}  drift={item['maxChannelDrift']:4.1f}  dE={item['deltaE']:.3f}")

        return 0 if (ok or not args.strict) else 1
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def cmd_safe_overlay(args: argparse.Namespace) -> int:
    src = Path(args.image)
    if not src.is_file():
        raise SystemExit(f"找不到圖片: {src}")

    keys = ["reels", "tiktok", "shorts"] if args.safe == "all" else [args.safe]
    with Image.open(src) as im:
        base = im.convert("RGBA")

    w, h = base.size
    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    font = ImageFont.load_default()

    # Draw union danger bands gently, then crisp border per requested platform
    for idx, k in enumerate(keys):
        spec = SAFE_SPECS[k]
        col = spec["color"]
        x0 = int(round(w * spec["left"]))
        x1 = int(round(w * (1.0 - spec["right"])))
        y0 = int(round(h * spec["top"]))
        y1 = int(round(h * (1.0 - spec["bottom"])))

        if idx == 0:
            shade = (col[0], col[1], col[2], 52)
            draw.rectangle([0, 0, w, y0], fill=shade)
            draw.rectangle([0, y1, w, h], fill=shade)
            draw.rectangle([0, y0, x0, y1], fill=shade)
            draw.rectangle([x1, y0, w, y1], fill=shade)

        draw.rectangle([x0, y0, x1, y1], outline=(col[0], col[1], col[2], 235), width=max(2, w // 360))
        draw.text((x0 + 8, y0 + 6 + idx * 16), f"SAFE: {k.upper()} ({x1 - x0}x{y1 - y0})", fill=(col[0], col[1], col[2], 255), font=font)

    merged = Image.alpha_composite(base, overlay).convert("RGB")
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    merged.save(out)

    if args.json:
        print(json.dumps({"image": str(src), "out": str(out), "safe": args.safe, "size": [w, h]}, ensure_ascii=False))
    else:
        print(f"[safe-overlay] 已輸出安全區檢視圖 ({args.safe}) -> {out}")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="4x2 sRGB BT.709 色域校準驗證與短影音安全區覆蓋工具")
    sub = ap.add_subparsers(dest="cmd")

    p_chk = sub.add_parser("check-ffmpeg", help="驗證本機 FFmpeg BT.709 編碼對 ZANDCLASS_01 色塊無偏色")
    p_chk.add_argument("--crf", type=int, default=16, help="測試編碼 CRF（預設 16）")
    p_chk.add_argument("--max-drift", type=float, default=5.0, help="允許最大單通道 RGB 偏移（0..255，預設 5.0）")
    p_chk.add_argument("--max-de", type=float, default=2.5, help="允許最大 CIEDE2000 色差（預設 2.5）")
    p_chk.add_argument("--json", action="store_true")
    p_chk.add_argument("--compact", action="store_true")
    p_chk.add_argument("--strict", action="store_true")

    p_safe = sub.add_parser("safe-overlay", help="於預覽圖疊加 Reels / TikTok / Shorts 平台安全區")
    p_safe.add_argument("image", help="輸入預覽圖片")
    p_safe.add_argument("--safe", default="reels", choices=["reels", "tiktok", "shorts", "all"])
    p_safe.add_argument("--out", required=True, help="輸出疊圖路徑")
    p_safe.add_argument("--json", action="store_true")

    args = ap.parse_args()
    if args.cmd == "check-ffmpeg":
        return cmd_check_ffmpeg(args)
    if args.cmd == "safe-overlay":
        return cmd_safe_overlay(args)
    ap.print_help()
    return 1


if __name__ == "__main__":
    sys.exit(main())
