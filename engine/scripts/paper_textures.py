#!/usr/bin/env python3
"""paper_textures.py - 無縫平鋪和紙／礦物紙 PBR 貼圖組離線預烘焙工具（純 NumPy + Pillow）。

靈感源自 xikhar/papercraft (MIT) 的 paper_textures.py，為 programmatic-video-studio
（特別是 ZANDCLASS_01 靜態烘焙和紙纖維規範與 ZS_001 宣紙底材）產出完全無縫平鋪的貼圖：
  - <name>_albedo.png     sRGB 8-bit 和紙底色
  - <name>_detail.png     Linear 8-bit 灰階（均值 0.5，供任意色票 * 2 * detail 疊紋）
  - <name>_height.png     Linear 16-bit 高度圖（供 WebGL2 浮雕／視差／陰陽刻）
  - <name>_normal.png     Tangent-space 法線圖（OpenGL +Y，加 --directx 轉 -Y）
  - <name>_roughness.png  Linear 8-bit 粗糙度（約 0.88–0.94，霧面無塑膠反光）
  - <name>_opacity.png    Linear 8-bit 紙張半透度（和紙纖維透光感）

用法範例：
  python scripts/paper_textures.py --preset zandclass_kinari --out assets/textures/kinari --size 512
  python scripts/paper_textures.py --color "#E6DFD2" --out assets/textures/torinoko --maps albedo,detail,normal --json
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image


PRESETS = {
    "zandclass_kinari": {"color": "#F2EFE6", "mottle": 0.035, "tooth": 0.045, "fibres": 1.0, "inclusions": 0.6},
    "zandclass_torinoko": {"color": "#E6DFD2", "mottle": 0.045, "tooth": 0.052, "fibres": 1.1, "inclusions": 0.8},
    "zandclass_ink_dark": {"color": "#17191C", "mottle": 0.025, "tooth": 0.032, "fibres": 0.6, "inclusions": 0.2},
    "zs_001_washi": {"color": "#F2ECDE", "mottle": 0.055, "tooth": 0.058, "fibres": 1.3, "inclusions": 1.0},
    "cardstock": {"color": "#F4ECE0", "mottle": 0.040, "tooth": 0.068, "fibres": 0.8, "inclusions": 0.5},
}


def hex_to_rgb01(hex_str: str) -> np.ndarray:
    s = hex_str.strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    return np.array([int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16)], dtype=np.float64) / 255.0


def periodic_value_noise(size: int, cells: int, rng: np.random.Generator) -> np.ndarray:
    """完全無縫平鋪的週期性 2D 平滑值雜訊（回傳 0..1）。"""
    grid = rng.random((cells, cells), dtype=np.float64)
    coords = np.linspace(0.0, float(cells), size, endpoint=False)
    i0 = np.floor(coords).astype(np.int32) % cells
    i1 = (i0 + 1) % cells
    f = coords - np.floor(coords)
    u = f * f * (3.0 - 2.0 * f)

    g00 = grid[i0[:, None], i0[None, :]]
    g10 = grid[i0[:, None], i1[None, :]]
    g01 = grid[i1[:, None], i0[None, :]]
    g11 = grid[i1[:, None], i1[None, :]]

    ux = u[None, :]
    uy = u[:, None]
    top = g00 * (1.0 - ux) + g10 * ux
    bot = g01 * (1.0 - ux) + g11 * ux
    return top * (1.0 - uy) + bot * uy


def periodic_fbm(size: int, base_cells: int, octaves: int, rng: np.random.Generator) -> np.ndarray:
    acc = np.zeros((size, size), dtype=np.float64)
    amp = 1.0
    norm = 0.0
    cells = base_cells
    for _ in range(octaves):
        if cells >= size:
            break
        acc += amp * periodic_value_noise(size, cells, rng)
        norm += amp
        amp *= 0.52
        cells *= 2
    return (acc / max(norm, 1e-9)) - 0.5


def draw_periodic_fibres(size: int, density: float, rng: np.random.Generator) -> np.ndarray:
    """在週期性畫布上繪製長和紙纖維（回傳正負微小起伏場）。"""
    field = np.zeros((size, size), dtype=np.float64)
    count = int(round(size * 1.15 * max(0.0, density)))
    for _ in range(count):
        x0 = rng.uniform(0.0, size)
        y0 = rng.uniform(0.0, size)
        # Mildly anisotropic paper lay direction
        angle = rng.normal(0.18, 0.95)
        length = rng.uniform(size * 0.03, size * 0.14)
        bend = rng.uniform(-0.35, 0.35)
        steps = max(8, int(length * 1.4))
        t = np.linspace(0.0, 1.0, steps)
        dx = math.cos(angle)
        dy = math.sin(angle)
        px = -dy
        py = dx
        curve = np.sin(t * math.pi) * bend * length * 0.25
        xs = np.round(x0 + dx * length * t + px * curve).astype(np.int32) % size
        ys = np.round(y0 + dy * length * t + py * curve).astype(np.int32) % size
        profile = np.sin(t * math.pi)
        sign = 1.0 if rng.random() > 0.35 else -0.75
        amp = rng.uniform(0.012, 0.038) * sign
        np.add.at(field, (ys, xs), amp * profile)
    return field


def draw_inclusions(size: int, density: float, rng: np.random.Generator) -> np.ndarray:
    """微小和紙植物纖維暗點（礦物／樹皮細屑）。"""
    specks = np.zeros((size, size), dtype=np.float64)
    count = int(round(size * 0.28 * max(0.0, density)))
    for _ in range(count):
        cx = int(rng.integers(0, size))
        cy = int(rng.integers(0, size))
        r = int(rng.integers(1, 3))
        val = -rng.uniform(0.035, 0.09)
        for dy in range(-r, r + 1):
            for dx in range(-r, r + 1):
                if dx * dx + dy * dy <= r * r:
                    specks[(cy + dy) % size, (cx + dx) % size] += val
    return specks


def height_to_normal(height: np.ndarray, strength: float = 2.2, directx: bool = False) -> np.ndarray:
    # Periodic central differences so normal map is 100% seamless
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * 0.5 * strength
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * 0.5 * strength
    nx = -dx
    ny = dy if directx else -dy
    nz = np.ones_like(height)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-12)
    n_rgb = np.stack([(nx * inv_len) * 0.5 + 0.5, (ny * inv_len) * 0.5 + 0.5, (nz * inv_len) * 0.5 + 0.5], axis=-1)
    return np.clip(np.round(n_rgb * 255.0), 0, 255).astype(np.uint8)


def main() -> int:
    ap = argparse.ArgumentParser(description="無縫平鋪和紙／礦物紙 PBR 貼圖組離線預烘焙工具")
    ap.add_argument("--preset", default="zandclass_kinari", choices=sorted(PRESETS.keys()), help="預設紙種")
    ap.add_argument("--color", default="", help="覆寫紙底 HEX 色碼（如 #F2EFE6）")
    ap.add_argument("--out", required=True, help="輸出檔名前綴（如 assets/textures/kinari）")
    ap.add_argument("--size", type=int, default=512, help="貼圖邊長像素（建議 512 或 1024）")
    ap.add_argument("--seed", type=int, default=7, help="確定性隨機種子")
    ap.add_argument("--fibres", type=float, default=-1.0, help="覆寫和紙長纖維密度")
    ap.add_argument("--tooth", type=float, default=-1.0, help="覆寫紙齒粗糙度強度")
    ap.add_argument("--mottle", type=float, default=-1.0, help="覆寫紙漿濃淡斑駁強度")
    ap.add_argument("--normal-strength", type=float, default=2.4, help="法線強度（預設 2.4）")
    ap.add_argument("--directx", action="store_true", help="輸出 DirectX (-Y) 法線方向")
    ap.add_argument("--maps", default="albedo,detail,height,normal,roughness,opacity", help="欲輸出的貼圖清單，逗號分隔")
    ap.add_argument("--json", action="store_true", help="輸出 JSON 摘要")
    args = ap.parse_args()

    cfg = dict(PRESETS[args.preset])
    if args.color:
        cfg["color"] = args.color
    if args.fibres >= 0:
        cfg["fibres"] = args.fibres
    if args.tooth >= 0:
        cfg["tooth"] = args.tooth
    if args.mottle >= 0:
        cfg["mottle"] = args.mottle

    size = args.size
    rng = np.random.default_rng(args.seed)

    base_rgb = hex_to_rgb01(cfg["color"])
    mottle_field = periodic_fbm(size, 4, 4, rng) * cfg["mottle"]
    tooth_field = periodic_fbm(size, 32, 4, rng) * cfg["tooth"]
    fine_grain = (rng.random((size, size)) - 0.5) * (cfg["tooth"] * 0.35)
    fibre_field = draw_periodic_fibres(size, cfg["fibres"], rng)
    incl_field = draw_inclusions(size, cfg["inclusions"], rng)

    combined = mottle_field + tooth_field + fine_grain + fibre_field + incl_field
    # Normalize height to 0..1 cleanly
    h_min, h_max = float(combined.min()), float(combined.max())
    height01 = (combined - h_min) / max(h_max - h_min, 1e-6)

    # Detail map centered at 0.5 (multiply with 2*detail)
    detail = np.clip(0.5 + combined * 0.5, 0.0, 1.0)

    # Slight warm/cool subtle chroma variation in albedo
    albedo = np.empty((size, size, 3), dtype=np.float64)
    albedo[..., 0] = base_rgb[0] * (1.0 + combined * 0.95)
    albedo[..., 1] = base_rgb[1] * (1.0 + combined * 1.00)
    albedo[..., 2] = base_rgb[2] * (1.0 + combined * 1.08)
    albedo = np.clip(albedo, 0.0, 1.0)

    roughness = np.clip(0.91 - (height01 - 0.5) * 0.07, 0.84, 0.97)
    opacity = np.clip(0.93 + (height01 - 0.5) * 0.08 + fibre_field * 0.4, 0.78, 1.0)

    prefix = Path(args.out)
    prefix.parent.mkdir(parents=True, exist_ok=True)
    want = {m.strip().lower() for m in args.maps.split(",") if m.strip()}
    written: dict[str, str] = {}

    if "albedo" in want:
        p = Path(f"{prefix}_albedo.png")
        Image.fromarray(np.round(albedo * 255.0).astype(np.uint8), mode="RGB").save(p)
        written["albedo"] = str(p)
    if "detail" in want:
        p = Path(f"{prefix}_detail.png")
        Image.fromarray(np.round(detail * 255.0).astype(np.uint8), mode="L").save(p)
        written["detail"] = str(p)
    if "height" in want:
        p = Path(f"{prefix}_height.png")
        Image.fromarray(np.round(height01 * 65535.0).astype(np.uint16)).save(p)
        written["height"] = str(p)
    if "normal" in want:
        p = Path(f"{prefix}_normal.png")
        Image.fromarray(height_to_normal(height01, args.normal_strength, args.directx), mode="RGB").save(p)
        written["normal"] = str(p)
    if "roughness" in want:
        p = Path(f"{prefix}_roughness.png")
        Image.fromarray(np.round(roughness * 255.0).astype(np.uint8), mode="L").save(p)
        written["roughness"] = str(p)
    if "opacity" in want:
        p = Path(f"{prefix}_opacity.png")
        Image.fromarray(np.round(opacity * 255.0).astype(np.uint8), mode="L").save(p)
        written["opacity"] = str(p)

    meta = {
        "preset": args.preset,
        "color": cfg["color"],
        "size": size,
        "seed": args.seed,
        "seamless": True,
        "heightRange": [round(h_min, 5), round(h_max, 5)],
        "files": written,
    }
    meta_path = Path(f"{prefix}.json")
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    meta["metaFile"] = str(meta_path)

    if args.json:
        print(json.dumps(meta, ensure_ascii=False))
    else:
        print(f"[paper_textures] 已生成無縫和紙貼圖組 ({args.preset}, {size}x{size}, seed={args.seed}):")
        for k, v in written.items():
            print(f"  - {k:10s}: {v}")
        print(f"  - metadata  : {meta_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
