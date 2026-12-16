#!/usr/bin/env python3
"""look_qa.py - 單幀與成片美學量化閘門（零重型依賴，僅用 Python 標準庫 + NumPy + Pillow）。

靈感源自 xikhar/papercraft (MIT) 的 measure.py，針對 programmatic-video-studio 與
ZANDCLASS_01 / ZS_001 / 電影級點雲管線客製：
  - tone     Rec.709 亮度分位 (lumaP5/P50/P95/mean)、pureBlackPct、pureWhitePct、clippedPct、meanSat、highSatPct
  - light    暗部 20% 與亮部 20% 平均色與 CIELAB 色度 (dark20Chroma / light20Chroma / warmCoolSplit)
  - paper    平坦區域帶通紙齒均方根 (toothRms) 與平坦留白占比 (flatPct)
  - palette  CIELAB 確定性 k-means 主色群 + CIEDE2000 色票偏差 (paletteDE / paletteWorst)
             支援 --profile zandclass_01 / zandclass_01_dark / zs_001 / flat / cinematic，
             或以 --palette "#rrggbb,..."、--target ref.png、--ranges custom.json 客製驗收。

用法範例：
  python scripts/look_qa.py frame.png --profile zandclass_01
  python scripts/look_qa.py out/film.mp4 --at 1,5,12 --profile zandclass_01 --compact
  python scripts/look_qa.py frame.png --target ref.png --json -
  python scripts/look_qa.py --dump-ranges zandclass_01 > my_gates.json
"""

from __future__ import annotations

import argparse
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

VIDEO_EXTS = {".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v"}
SCRIPT_DIR = Path(__file__).resolve().parent
GATES_DIR = SCRIPT_DIR.parent / "references" / "gates"


def _g(lo=None, hi=None, tol=None, low="", high=""):
    return {"min": lo, "max": hi, "tol": tol, "low": low, "high": high}


BUILTIN_PROFILES: dict[str, dict[str, Any]] = {
    "zandclass_01_dark": {
        "palette": [
            "#17191C", "#21252B", "#323841", "#536775",
            "#ECE7DC", "#9A9B90", "#C7A66B", "#B88676",
        ],
        "gates": {
            "lumaP5": _g(0.03, 0.18, 0.06, "暗部死黑，請維持夜墨松煙底 #17191C", "暗部偏灰霧"),
            "lumaP50": _g(0.06, 0.35, 0.10, "畫面幾乎全黑", "中灰偏亮，不符夜墨深底調性"),
            "lumaP95": _g(0.45, 0.94, 0.12, "主閱讀字與亮點對比不足", "亮部過曝逼近純白"),
            "pureBlackPct": _g(0.0, 1.5, 1.0, "", "純黑像素偏高，請使用 #17191C 夜墨底"),
            "pureWhitePct": _g(0.0, 0.5, 0.5, "", "純白像素過高，請改用生成紙白 #ECE7DC"),
            "clippedPct": _g(0.0, 1.5, 1.0, "", "高光／暗部裁切過高"),
            "meanSat": _g(0.03, 0.28, 0.08, "色調過於死灰", "飽和度過高（禁霓虹電光）"),
            "highSatPct": _g(0.0, 2.0, 1.5, "", "出現高飽和亮色（違反 ZAND_INK_DARK 規範）"),
            "dark20Chroma": _g(1.0, 18.0, 5.0, "暗部缺乏藍墨色溫", "暗部偏色過強"),
            "toothRms": _g(0.001, 0.045, 0.015, "夜墨背景過於塑膠平滑", "噪點過粗"),
            "paletteDE": _g(0.0, 13.0, 4.0, "", "偏離 ZAND_INK_DARK 色票"),
            "paletteWorst": _g(0.0, 20.0, 5.0, "", "存在明顯跑色區塊"),
        },
    },
    "zs_001": {
        "palette": ["#F2ECDE", "#E8DEC8", "#1B1A18", "#5C564D", "#B02E22"],
        "gates": {
            "lumaP5": _g(0.05, 0.45, 0.10, "暗部過死", "墨色重心不足"),
            "lumaP50": _g(0.60, 0.96, 0.12, "整體偏暗，缺少紙面留白", "紙底過白"),
            "pureBlackPct": _g(0.0, 0.8, 0.5, "", "檢出純黑像素"),
            "pureWhitePct": _g(0.0, 1.0, 1.0, "", "檢出純白像素"),
            "clippedPct": _g(0.0, 1.5, 1.0, "", "裁切像素過高"),
            "meanSat": _g(0.02, 0.25, 0.08, "過度無彩", "彩度過高"),
            "toothRms": _g(0.002, 0.05, 0.015, "缺乏紙紋質感", "雜訊過強"),
            "paletteDE": _g(0.0, 14.0, 4.0, "", "偏離 ZS_001 紙墨朱紅盤"),
            "paletteWorst": _g(0.0, 22.0, 5.0, "", "存在明顯跑色色塊"),
        },
    },
    "flat": {
        "palette": [],
        "gates": {
            "lumaP5": _g(0.01, 0.60, 0.10, "暗部過死", "畫面缺乏暗部對比"),
            "lumaP95": _g(0.45, 0.99, 0.10, "整體偏暗", "亮部過曝"),
            "clippedPct": _g(0.0, 2.0, 1.0, "", "過曝／裁切比例過高"),
            "meanSat": _g(0.0, 0.55, 0.12, "", "整體飽和度過高"),
        },
    },
    "cinematic": {
        "palette": [],
        "gates": {
            "lumaP5": _g(0.01, 0.25, 0.08, "暗部全死黑", "黑位偏灰"),
            "lumaP95": _g(0.40, 0.98, 0.12, "亮部缺乏層次", "高光嚴重過曝"),
            "clippedPct": _g(0.0, 2.5, 1.0, "", "高光／暗部裁切過高"),
            "meanSat": _g(0.02, 0.50, 0.12, "畫面過灰", "過度飽和"),
        },
    },
}


def load_profile(name: str) -> dict[str, Any]:
    json_path = GATES_DIR / f"{name}.json"
    if json_path.is_file():
        return json.loads(json_path.read_text(encoding="utf-8"))
    if name in BUILTIN_PROFILES:
        return {"name": name, **BUILTIN_PROFILES[name]}
    raise SystemExit(f"未知 profile: {name}（可用：zandclass_01, zandclass_01_dark, zs_001, flat, cinematic）")


def hex_to_rgb01(hex_str: str) -> np.ndarray:
    s = hex_str.strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        raise ValueError(f"無效 HEX 色碼: {hex_str}")
    return np.array([int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16)], dtype=np.float64) / 255.0


def rgb01_to_hex(rgb: np.ndarray) -> str:
    r, g, b = np.clip(np.round(rgb * 255.0), 0, 255).astype(int)
    return f"#{r:02X}{g:02X}{b:02X}"


def srgb_to_linear(c: np.ndarray) -> np.ndarray:
    return np.where(c <= 0.04045, c / 12.92, np.power(np.clip((c + 0.055) / 1.055, 0.0, None), 2.4))


def rgb01_to_lab(rgb: np.ndarray) -> np.ndarray:
    lin = srgb_to_linear(np.clip(rgb, 0.0, 1.0))
    # sRGB D65 -> XYZ
    r, g, b = lin[..., 0], lin[..., 1], lin[..., 2]
    x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047
    y = (0.2126729 * r + 0.7151522 * g + 0.0721750 * b) / 1.00000
    z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / 1.08883

    eps = 216.0 / 24389.0
    kappa = 24389.0 / 27.0

    def f(t):
        return np.where(t > eps, np.cbrt(np.clip(t, 0.0, None)), (kappa * t + 16.0) / 116.0)

    fx, fy, fz = f(x), f(y), f(z)
    L = 116.0 * fy - 16.0
    a = 500.0 * (fx - fy)
    b_ch = 200.0 * (fy - fz)
    return np.stack([L, a, b_ch], axis=-1)


def ciede2000(lab1: np.ndarray, lab2: np.ndarray) -> np.ndarray:
    """精確 CIEDE2000 色差，支援 broadcasting: lab1 (..., 3), lab2 (..., 3)。"""
    L1, a1, b1 = lab1[..., 0], lab1[..., 1], lab1[..., 2]
    L2, a2, b2 = lab2[..., 0], lab2[..., 1], lab2[..., 2]

    C1 = np.sqrt(a1 * a1 + b1 * b1)
    C2 = np.sqrt(a2 * a2 + b2 * b2)
    C_bar = 0.5 * (C1 + C2)
    C_bar7 = np.power(C_bar, 7)
    G = 0.5 * (1.0 - np.sqrt(C_bar7 / (C_bar7 + 25.0**7 + 1e-12)))

    a1p = (1.0 + G) * a1
    a2p = (1.0 + G) * a2
    C1p = np.sqrt(a1p * a1p + b1 * b1)
    C2p = np.sqrt(a2p * a2p + b2 * b2)

    h1p = np.degrees(np.arctan2(b1, a1p)) % 360.0
    h2p = np.degrees(np.arctan2(b2, a2p)) % 360.0

    dLp = L2 - L1
    dCp = C2p - C1p

    dh = h2p - h1p
    dhp = np.where(C1p * C2p == 0.0, 0.0, np.where(np.abs(dh) <= 180.0, dh, np.where(dh > 180.0, dh - 360.0, dh + 360.0)))
    dHp = 2.0 * np.sqrt(np.clip(C1p * C2p, 0.0, None)) * np.sin(np.radians(0.5 * dhp))

    L_barp = 0.5 * (L1 + L2)
    C_barp = 0.5 * (C1p + C2p)

    h_sum = h1p + h2p
    h_barp = np.where(
        C1p * C2p == 0.0,
        h_sum,
        np.where(
            np.abs(h1p - h2p) <= 180.0,
            0.5 * h_sum,
            np.where(h_sum < 360.0, 0.5 * (h_sum + 360.0), 0.5 * (h_sum - 360.0)),
        ),
    )

    T = (
        1.0
        - 0.17 * np.cos(np.radians(h_barp - 30.0))
        + 0.24 * np.cos(np.radians(2.0 * h_barp))
        + 0.32 * np.cos(np.radians(3.0 * h_barp + 6.0))
        - 0.20 * np.cos(np.radians(4.0 * h_barp - 63.0))
    )

    d_theta = 30.0 * np.exp(-np.square((h_barp - 275.0) / 25.0))
    C_barp7 = np.power(C_barp, 7)
    R_C = 2.0 * np.sqrt(C_barp7 / (C_barp7 + 25.0**7 + 1e-12))
    L_m50_sq = np.square(L_barp - 50.0)
    S_L = 1.0 + (0.015 * L_m50_sq) / np.sqrt(20.0 + L_m50_sq)
    S_C = 1.0 + 0.045 * C_barp
    S_H = 1.0 + 0.015 * C_barp * T
    R_T = -np.sin(np.radians(2.0 * d_theta)) * R_C

    return np.sqrt(
        np.clip(
            np.square(dLp / S_L)
            + np.square(dCp / S_C)
            + np.square(dHp / S_H)
            + R_T * (dCp / S_C) * (dHp / S_H),
            0.0,
            None,
        )
    )


def gaussian_blur_2d(arr: np.ndarray, sigma: float) -> np.ndarray:
    radius = max(1, int(math.ceil(3.0 * sigma)))
    x = np.arange(-radius, radius + 1, dtype=np.float64)
    k = np.exp(-0.5 * (x / sigma) ** 2)
    k /= k.sum()
    # Separable reflect-padded convolution
    pad_x = np.pad(arr, ((0, 0), (radius, radius)), mode="reflect")
    tmp = np.zeros_like(arr, dtype=np.float64)
    for idx, w in enumerate(k):
        tmp += w * pad_x[:, idx : idx + arr.shape[1]]
    pad_y = np.pad(tmp, ((radius, radius), (0, 0)), mode="reflect")
    out = np.zeros_like(arr, dtype=np.float64)
    for idx, w in enumerate(k):
        out += w * pad_y[idx : idx + arr.shape[0], :]
    return out


def kmeans_lab(lab_pts: np.ndarray, rgb_pts: np.ndarray, k: int = 8, seed: int = 42, iters: int = 18):
    rng = np.random.default_rng(seed)
    n = len(lab_pts)
    if n == 0:
        return []
    k = min(k, n)
    # Deterministic subsample for speed
    if n > 12000:
        idx = rng.choice(n, size=12000, replace=False)
        pts = lab_pts[idx]
        rgbs = rgb_pts[idx]
    else:
        pts = lab_pts
        rgbs = rgb_pts

    # k-means++ initialization
    centers = np.empty((k, 3), dtype=np.float64)
    centers[0] = pts[rng.integers(0, len(pts))]
    min_d2 = np.sum((pts - centers[0]) ** 2, axis=1)
    for c in range(1, k):
        total = float(min_d2.sum())
        if total <= 1e-12:
            centers[c] = pts[rng.integers(0, len(pts))]
        else:
            probs = min_d2 / total
            centers[c] = pts[rng.choice(len(pts), p=probs)]
        d2 = np.sum((pts - centers[c]) ** 2, axis=1)
        min_d2 = np.minimum(min_d2, d2)

    labels = np.zeros(len(pts), dtype=np.int32)
    for _ in range(iters):
        dists = np.sum((pts[:, None, :] - centers[None, :, :]) ** 2, axis=2)
        new_labels = np.argmin(dists, axis=1)
        if np.array_equal(new_labels, labels):
            break
        labels = new_labels
        for c in range(k):
            mask = labels == c
            if np.any(mask):
                centers[c] = pts[mask].mean(axis=0)

    clusters = []
    total_pts = float(len(pts))
    for c in range(k):
        mask = labels == c
        cnt = int(mask.sum())
        if cnt == 0:
            continue
        mean_rgb = rgbs[mask].mean(axis=0)
        mean_lab = pts[mask].mean(axis=0)
        clusters.append({
            "hex": rgb01_to_hex(mean_rgb),
            "share": round(cnt / total_pts, 4),
            "lab": [round(float(v), 2) for v in mean_lab],
        })
    clusters.sort(key=lambda item: item["share"], reverse=True)
    return clusters


def analyze_image(
    img: Image.Image,
    work_short: int = 720,
    palette_hexes: list[str] | None = None,
    target_clusters: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    im = img.convert("RGB")
    w, h = im.size
    short = min(w, h)
    if short > work_short:
        scale = work_short / float(short)
        im = im.resize((max(1, int(round(w * scale))), max(1, int(round(h * scale)))), Image.Resampling.LANCZOS)

    arr_u8 = np.asarray(im, dtype=np.uint8)
    rgb = arr_u8.astype(np.float64) / 255.0

    # Rec.709 luma on sRGB values
    luma = 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]
    luma_flat = luma.ravel()

    # HSV saturation & value
    cmax = rgb.max(axis=-1)
    cmin = rgb.min(axis=-1)
    delta = cmax - cmin
    sat = np.where(cmax > 1e-8, delta / np.where(cmax > 1e-8, cmax, 1.0), 0.0)

    pure_black = np.all(arr_u8 <= 4, axis=-1)
    pure_white = np.all(arr_u8 >= 253, axis=-1)
    clipped = (arr_u8 <= 2).any(axis=-1) & (luma <= 0.015) | ((arr_u8 >= 253).all(axis=-1))
    high_sat = (sat > 0.55) & (cmax > 0.35)

    lab = rgb01_to_lab(rgb)
    # Darkest 20% and brightest 20%
    p20 = float(np.percentile(luma_flat, 20))
    p80 = float(np.percentile(luma_flat, 80))
    dark_mask = luma <= p20
    light_mask = luma >= p80
    dark_rgb = rgb[dark_mask].mean(axis=0) if np.any(dark_mask) else np.zeros(3)
    light_rgb = rgb[light_mask].mean(axis=0) if np.any(light_mask) else np.ones(3)
    dark_lab = rgb01_to_lab(dark_rgb)
    light_lab = rgb01_to_lab(light_rgb)
    dark_chroma = float(math.hypot(dark_lab[1], dark_lab[2]))
    light_chroma = float(math.hypot(light_lab[1], light_lab[2]))

    # Paper tooth RMS on low-gradient flat areas
    gx = np.abs(np.diff(luma, axis=1, prepend=luma[:, :1]))
    gy = np.abs(np.diff(luma, axis=0, prepend=luma[:1, :]))
    grad = np.hypot(gx, gy)
    flat_mask = grad < 0.018
    flat_pct = float(flat_mask.mean() * 100.0)
    bp = gaussian_blur_2d(luma, 1.0) - gaussian_blur_2d(luma, 4.0)
    if np.sum(flat_mask) > 64:
        tooth_rms = float(np.sqrt(np.mean(bp[flat_mask] ** 2)))
    else:
        tooth_rms = float(np.sqrt(np.mean(bp**2)))

    # Palette clusters
    clusters = kmeans_lab(lab.reshape(-1, 3), rgb.reshape(-1, 3), k=8, seed=42)

    metrics: dict[str, Any] = {
        "width": w,
        "height": h,
        "lumaP5": round(float(np.percentile(luma_flat, 5)), 4),
        "lumaP50": round(float(np.percentile(luma_flat, 50)), 4),
        "lumaP95": round(float(np.percentile(luma_flat, 95)), 4),
        "lumaMean": round(float(luma_flat.mean()), 4),
        "pureBlackPct": round(float(pure_black.mean() * 100.0), 3),
        "pureWhitePct": round(float(pure_white.mean() * 100.0), 3),
        "clippedPct": round(float(clipped.mean() * 100.0), 3),
        "meanSat": round(float(sat.mean()), 4),
        "highSatPct": round(float(high_sat.mean() * 100.0), 3),
        "dark20Hex": rgb01_to_hex(dark_rgb),
        "dark20Chroma": round(dark_chroma, 3),
        "light20Hex": rgb01_to_hex(light_rgb),
        "light20Chroma": round(light_chroma, 3),
        "toothRms": round(tooth_rms, 5),
        "flatPct": round(flat_pct, 2),
        "clusters": clusters,
    }

    # Palette distance (CIEDE2000)
    if target_clusters:
        c_labs = np.array([c["lab"] for c in clusters], dtype=np.float64)
        c_shares = np.array([c["share"] for c in clusters], dtype=np.float64)
        t_labs = np.array([c["lab"] for c in target_clusters], dtype=np.float64)
        t_shares = np.array([c["share"] for c in target_clusters], dtype=np.float64)
        dmat = ciede2000(c_labs[:, None, :], t_labs[None, :, :])
        f2t = dmat.min(axis=1)
        t2f = dmat.min(axis=0)
        sym = 0.5 * (float(np.sum(f2t * c_shares) / max(c_shares.sum(), 1e-9)) + float(np.sum(t2f * t_shares) / max(t_shares.sum(), 1e-9)))
        major_f = f2t[c_shares >= 0.05]
        major_t = t2f[t_shares >= 0.05]
        worst = float(max(major_f.max() if len(major_f) else 0.0, major_t.max() if len(major_t) else 0.0))
        metrics["paletteDE"] = round(sym, 3)
        metrics["paletteWorst"] = round(worst, 3)
    elif palette_hexes:
        p_rgb = np.array([hex_to_rgb01(h) for h in palette_hexes], dtype=np.float64)
        p_labs = rgb01_to_lab(p_rgb)
        c_labs = np.array([c["lab"] for c in clusters], dtype=np.float64)
        c_shares = np.array([c["share"] for c in clusters], dtype=np.float64)
        dmat = ciede2000(c_labs[:, None, :], p_labs[None, :, :])
        nearest_idx = np.argmin(dmat, axis=1)
        nearest_de = dmat[np.arange(len(clusters)), nearest_idx]
        weighted = float(np.sum(nearest_de * c_shares) / max(c_shares.sum(), 1e-9))
        major = nearest_de[c_shares >= 0.05]
        worst = float(major.max()) if len(major) else float(nearest_de.max())
        metrics["paletteDE"] = round(weighted, 3)
        metrics["paletteWorst"] = round(worst, 3)
        for idx_c, c in enumerate(clusters):
            c["nearestPalette"] = palette_hexes[int(nearest_idx[idx_c])]
            c["deltaE"] = round(float(nearest_de[idx_c]), 2)

    return metrics


def evaluate_gates(
    metrics: dict[str, Any],
    gates: dict[str, Any],
    target_metrics: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    results = []
    for key, spec in gates.items():
        if spec is None or key not in metrics:
            continue
        val = float(metrics[key])
        lo = spec.get("min")
        hi = spec.get("max")
        tol = spec.get("tol")
        status = "PASS"
        hint = ""
        if lo is not None and val < lo:
            status = "WARN"
            hint = spec.get("low") or spec.get("hint") or f"低於下限 {lo}"
        elif hi is not None and val > hi:
            status = "WARN"
            hint = spec.get("high") or spec.get("hint") or f"高於上限 {hi}"

        target_val = None
        if target_metrics and key in target_metrics:
            target_val = float(target_metrics[key])
            if tol is not None and abs(val - target_val) > tol and status == "PASS":
                status = "WARN"
                hint = f"與目標圖差值 {abs(val - target_val):.3f} 超過容許 {tol}"

        results.append({
            "metric": key,
            "value": val,
            "min": lo,
            "max": hi,
            "target": target_val,
            "status": status,
            "hint": hint,
        })
    return results


def extract_video_frames(video_path: Path, times: list[float], tmp_dir: Path) -> list[tuple[str, Path]]:
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        raise SystemExit("找不到 ffmpeg，無法從影片抽幀。請確認 ffmpeg 已加入 PATH。")
    out = []
    for idx, t in enumerate(times):
        dst = tmp_dir / f"frame_{idx:03d}_t{t:.2f}.png"
        cmd = [ffmpeg, "-y", "-ss", f"{t:.3f}", "-i", str(video_path), "-frames:v", "1", "-q:v", "1", str(dst)]
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        if proc.returncode != 0 or not dst.is_file():
            raise SystemExit(f"ffmpeg 抽幀失敗 ({video_path} @ {t}s): {proc.stderr.decode('utf-8', 'ignore')[-300:]}")
        out.append((f"{video_path.name}@{t:.2f}s", dst))
    return out


def merge_ranges(base_gates: dict[str, Any], override_path: Path) -> dict[str, Any]:
    merged = dict(base_gates)
    custom = json.loads(override_path.read_text(encoding="utf-8"))
    if "gates" in custom and isinstance(custom["gates"], dict):
        custom = custom["gates"]
    for k, v in custom.items():
        if v is None:
            merged.pop(k, None)
        elif isinstance(v, list) and len(v) == 2:
            cur = dict(merged.get(k, {}))
            cur["min"], cur["max"] = v[0], v[1]
            merged[k] = cur
        elif isinstance(v, dict):
            cur = dict(merged.get(k, {}))
            cur.update(v)
            merged[k] = cur
    return merged


def main() -> int:
    ap = argparse.ArgumentParser(description="programmatic-video 單幀與成片美學量化 QA（CIEDE2000 色票／暗部色偏／紙齒／過曝）")
    ap.add_argument("inputs", nargs="*", help="圖片或影片路徑（支援多個檔案）")
    ap.add_argument("--profile", default="zandclass_01", help="內建檢核設定：zandclass_01 | zandclass_01_dark | zs_001 | flat | cinematic")
    ap.add_argument("--palette", default="", help="逗號分隔自訂 HEX 色票（覆寫 profile 預設色票）")
    ap.add_argument("--target", default="", help="參考目標圖路徑（啟用雙向 CIEDE2000 與目標容差檢查）")
    ap.add_argument("--ranges", default="", help="客製門檻 JSON 路徑")
    ap.add_argument("--dump-ranges", default="", help="印出指定 profile 的完整 JSON 門檻後結束")
    ap.add_argument("--at", default="1.0", help="輸入為影片時的抽幀秒數，逗號分隔（例如 0.5,3,8.5）")
    ap.add_argument("--json", dest="json_out", default="", help="輸出 JSON 至檔案或 '-'（stdout）")
    ap.add_argument("--compact", action="store_true", help="每張圖單行精簡摘要輸出（省 Token）")
    ap.add_argument("--strict", action="store_true", help="任一閘門 WARN 時回傳非零退出碼 1")
    args = ap.parse_args()

    if args.dump_ranges:
        prof = load_profile(args.dump_ranges)
        print(json.dumps(prof, ensure_ascii=False, indent=2))
        return 0

    if not args.inputs:
        ap.print_help()
        return 1

    prof = load_profile(args.profile)
    gates = dict(prof.get("gates", {}))
    palette_hexes = [h.strip() for h in args.palette.split(",") if h.strip()] if args.palette else list(prof.get("palette", []))

    if args.ranges:
        gates = merge_ranges(gates, Path(args.ranges))

    target_metrics = None
    if args.target:
        with Image.open(args.target) as tim:
            target_metrics = analyze_image(tim)

    times = [float(x.strip()) for x in args.at.split(",") if x.strip()]
    items: list[tuple[str, Path]] = []
    tmp_dir = Path(tempfile.mkdtemp(prefix="pv-lookqa-"))
    try:
        for raw in args.inputs:
            p = Path(raw)
            if not p.is_file():
                raise SystemExit(f"找不到檔案: {p}")
            if p.suffix.lower() in VIDEO_EXTS:
                items.extend(extract_video_frames(p, times, tmp_dir))
            else:
                items.append((p.name, p))

        reports = []
        any_warn = False
        for label, img_path in items:
            with Image.open(img_path) as im:
                m = analyze_image(
                    im,
                    palette_hexes=palette_hexes if not target_metrics else None,
                    target_clusters=target_metrics["clusters"] if target_metrics else None,
                )
            checks = evaluate_gates(m, gates, target_metrics)
            warns = [c for c in checks if c["status"] != "PASS"]
            if warns:
                any_warn = True
            reports.append({
                "label": label,
                "profile": args.profile,
                "status": "WARN" if warns else "PASS",
                "warnCount": len(warns),
                "passCount": len(checks) - len(warns),
                "metrics": m,
                "checks": checks,
            })

        payload = {
            "profile": args.profile,
            "status": "WARN" if any_warn else "PASS",
            "count": len(reports),
            "results": reports,
        }

        if args.json_out:
            text = json.dumps(payload, ensure_ascii=False, separators=(",", ":") if args.compact else None, indent=None if args.compact else 2)
            if args.json_out == "-":
                print(text)
            else:
                Path(args.json_out).write_text(text, encoding="utf-8")
                print(f"[look_qa] JSON written -> {args.json_out} ({payload['status']})")
        elif args.compact:
            for r in reports:
                m = r["metrics"]
                de = f" dE={m['paletteDE']}" if "paletteDE" in m else ""
                w_keys = ",".join(c["metric"] for c in r["checks"] if c["status"] != "PASS")
                w_str = f" warns=[{w_keys}]" if w_keys else ""
                print(
                    f"{r['status']:4s} | {r['label']} | p5={m['lumaP5']:.2f} p50={m['lumaP50']:.2f} p95={m['lumaP95']:.2f} "
                    f"sat={m['meanSat']:.2f} d20={m['dark20Hex']}(C={m['dark20Chroma']:.1f}) tooth={m['toothRms']:.4f}{de}{w_str}"
                )
        else:
            for r in reports:
                m = r["metrics"]
                print(f"=== {r['label']} [{r['profile']}] -> {r['status']} ({r['passCount']}/{len(r['checks'])} PASS) ===")
                print(f"  Size: {m['width']}x{m['height']} | Dark20: {m['dark20Hex']} | Light20: {m['light20Hex']} | Flat: {m['flatPct']}%")
                top_cols = ", ".join(f"{c['hex']}({int(round(c['share']*100))}%)" for c in m["clusters"][:5])
                print(f"  Top Palette: {top_cols}")
                for c in r["checks"]:
                    rng_str = f"[{c['min'] if c['min'] is not None else '-inf'}, {c['max'] if c['max'] is not None else '+inf'}]"
                    note = f" -> {c['hint']}" if c["hint"] else ""
                    print(f"  [{c['status']:4s}] {c['metric']:14s} = {c['value']:8.4f}  range {rng_str}{note}")

        return 1 if (args.strict and any_warn) else 0
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
