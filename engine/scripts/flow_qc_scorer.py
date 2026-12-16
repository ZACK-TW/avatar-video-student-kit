#!/usr/bin/env python3
"""
flow_qc_scorer.py
Gate A：點雲關鍵分鏡靜圖 92 分 QC 評分與聯絡表工具（支援 auto-score >= 92 與 human-gate 雙模式）。

五維權重（滿分 100，預設通過門檻 92 分）：
  1. 全圖銳利與細節解析度（25 分）
  2. 空間層次與深度分離（20 分）
  3. 風格契約與跨鏡連貫性（20 分）
  4. 構圖留白與文字安全區潔淨度（15 分）
  5. 語意準確與畫面純淨度（20 分，由 --vlm-scores 匯入視覺審圖評分；未匯入時僅輸出客觀 80 分與待審標記）

紅線一票否決（Hard Fail）：
  - 演算法紅線：嚴重模糊、大面積過曝/死黑裁切、深度壓平無層次
  - 審圖紅線（由 --vlm-scores 傳入）：aiGarbledText / anatomyDeformity / watermark
"""

import argparse
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from estimate_depth import analyze_depth, estimate_heuristic

STYLE_PALETTES = {
    "eastern-ink": {
        "tone": "light",
        "hexes": ["#F2EFE6", "#E6DFD2", "#2C302E", "#536775", "#87917C", "#9E4738", "#B5A17B"],
        "maxPureBlackPct": 1.0,
        "maxPureWhitePct": 2.5
    },
    "cinematic-warm": {
        "tone": "dark",
        "hexes": ["#0F131A", "#1E2735", "#F3EFE6", "#E0A45C", "#B86E42", "#647C94"],
        "maxPureBlackPct": 5.0,
        "maxPureWhitePct": 2.5
    },
    "oil-impasto": {
        "tone": "dark",
        "hexes": ["#181512", "#3B3026", "#F4EDE1", "#D18B47", "#8E503A", "#5F746A"],
        "maxPureBlackPct": 5.0,
        "maxPureWhitePct": 2.5
    },
    "tech-lidar": {
        "tone": "dark",
        "hexes": ["#0A1019", "#162436", "#EBF3FA", "#4FC3E8", "#7FA4C4", "#E59A4B"],
        "maxPureBlackPct": 8.0,
        "maxPureWhitePct": 2.5
    }
}

SAFE_ZONE_RECTS = {
    "bottom-left": (0.05, 0.66, 0.56, 0.93),
    "bottom-center": (0.16, 0.72, 0.84, 0.94),
    "top-left": (0.05, 0.06, 0.54, 0.30),
    "top-right": (0.46, 0.06, 0.95, 0.30),
    "center-left": (0.06, 0.32, 0.48, 0.68),
    "right-vertical": (0.76, 0.12, 0.94, 0.88)
}


def hex_to_rgb(hx: str) -> np.ndarray:
    hx = hx.lstrip("#")
    return np.array([int(hx[0:2], 16), int(hx[2:4], 16), int(hx[4:6], 16)], dtype=np.float32) / 255.0


def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


def compute_sharpness_metrics(luma: np.ndarray) -> dict:
    # 3x3 Laplacian
    lap = (
        -4.0 * luma[1:-1, 1:-1]
        + luma[:-2, 1:-1] + luma[2:, 1:-1]
        + luma[1:-1, :-2] + luma[1:-1, 2:]
    )
    lap_var = float(np.var(lap))
    # Sobel 邊緣強度（P90 反映主體清晰邊緣）
    gx = luma[1:-1, 2:] - luma[1:-1, :-2]
    gy = luma[2:, 1:-1] - luma[:-2, 1:-1]
    grad = np.hypot(gx, gy)
    grad_p90 = float(np.percentile(grad, 90))
    grad_p50 = float(np.percentile(grad, 50))

    # 將畫面切為 3x3 區塊檢查局部清晰覆蓋率（抓重散景）
    bh, bw = luma.shape[0] // 3, luma.shape[1] // 3
    tile_vars = []
    for r in range(3):
        for c in range(3):
            sub = lap[r * bh:(r + 1) * bh, c * bw:(c + 1) * bw]
            if sub.size:
                tile_vars.append(float(np.var(sub)))
    sharp_tiles = sum(1 for v in tile_vars if v >= 0.00025)
    return {
        "lapVar": round(lap_var, 6),
        "gradP90": round(grad_p90, 4),
        "gradP50": round(grad_p50, 4),
        "sharpTiles": sharp_tiles
    }


def compute_safe_zone_metrics(luma: np.ndarray, grad: np.ndarray, zone: str) -> dict:
    x0, y0, x1, y1 = SAFE_ZONE_RECTS.get(zone, SAFE_ZONE_RECTS["bottom-left"])
    h, w = luma.shape
    ix0, ix1 = int(w * x0), max(int(w * x0) + 1, int(w * x1))
    iy0, iy1 = int(h * y0), max(int(h * y0) + 1, int(h * y1))
    z_luma = luma[iy0:iy1, ix0:ix1]
    gh, gw = grad.shape
    gx0, gx1 = min(gw - 1, ix0), min(gw, ix1)
    gy0, gy1 = min(gh - 1, iy0), min(gh, iy1)
    z_grad = grad[gy0:gy1, gx0:gx1]
    return {
        "zone": zone,
        "lumaMean": round(float(z_luma.mean()), 4),
        "lumaStd": round(float(z_luma.std()), 4),
        "edgeBusyMean": round(float(z_grad.mean()) if z_grad.size else 0.0, 4)
    }


def compute_palette_metrics(rgb: np.ndarray, style_id: str) -> dict:
    spec = STYLE_PALETTES.get(style_id, STYLE_PALETTES["cinematic-warm"])
    pal = np.stack([hex_to_rgb(h) for h in spec["hexes"]], axis=0)  # [P, 3]
    # 降採樣算主色與色票距離
    step_y = max(1, rgb.shape[0] // 90)
    step_x = max(1, rgb.shape[1] // 160)
    pts = rgb[::step_y, ::step_x, :].reshape(-1, 3)  # [N, 3]
    dists = np.linalg.norm(pts[:, None, :] - pal[None, :, :], axis=2)  # [N, P]
    min_d = dists.min(axis=1)
    mean_d = float(min_d.mean())

    pure_black_pct = float((rgb.max(axis=2) < 0.015).mean() * 100.0)
    pure_white_pct = float((rgb.min(axis=2) > 0.985).mean() * 100.0)
    mean_rgb = [round(float(x), 4) for x in pts.mean(axis=0)]
    return {
        "paletteDist": round(mean_d, 4),
        "pureBlackPct": round(pure_black_pct, 3),
        "pureWhitePct": round(pure_white_pct, 3),
        "meanRgb": mean_rgb,
        "maxPureBlackPct": spec["maxPureBlackPct"],
        "maxPureWhitePct": spec["maxPureWhitePct"]
    }


def score_shot(img_path: Path, depth_path: Path, style_id: str, zone: str, vlm_entry: dict = None) -> dict:
    img = Image.open(img_path).convert("RGB")
    w, h = img.size
    # 統一以最長邊 960 計算穩定尺度指標
    scale = min(1.0, 960.0 / max(1, w, h))
    work = img.resize((max(64, int(round(w * scale))), max(64, int(round(h * scale)))), Image.Resampling.BICUBIC)
    rgb = np.asarray(work, dtype=np.float32) / 255.0
    luma = 0.2126 * rgb[:, :, 0] + 0.7152 * rgb[:, :, 1] + 0.0722 * rgb[:, :, 2]
    gx = luma[1:-1, 2:] - luma[1:-1, :-2]
    gy = luma[2:, 1:-1] - luma[:-2, 1:-1]
    grad = np.hypot(gx, gy)

    sharp = compute_sharpness_metrics(luma)
    safe = compute_safe_zone_metrics(luma, grad, zone)
    pal = compute_palette_metrics(rgb, style_id)

    if depth_path and depth_path.exists():
        d_raw = np.asarray(Image.open(depth_path), dtype=np.float32)
        d_norm = d_raw / (65535.0 if d_raw.max() > 255.0 else 255.0)
    else:
        d_norm = estimate_heuristic(work)
    depth = analyze_depth(d_norm)

    # 1. 全圖銳利與細節解析度（25 分）
    s_edge = clamp((sharp["gradP90"] - 0.03) / 0.14, 0.0, 1.0)
    s_lap = clamp(math.log10(max(1e-7, sharp["lapVar"]) / 1e-4) / 2.2, 0.0, 1.0)
    s_cov = clamp(sharp["sharpTiles"] / 6.0, 0.0, 1.0)
    score_sharp = round(25.0 * (0.48 * s_edge + 0.34 * s_lap + 0.18 * s_cov), 2)

    # 2. 空間層次與深度分離（20 分）
    d_rng = clamp((depth["dynamicRange"] - 0.22) / 0.50, 0.0, 1.0)
    d_band = clamp(depth["activeBands"] / 3.0, 0.0, 1.0)
    score_depth = round(20.0 * (0.65 * d_rng + 0.35 * d_band), 2)

    # 3. 風格契約與色票（先給單鏡 14/20，跨鏡連貫 6/20 於批次階段補齊）
    p_fit = clamp(1.0 - max(0.0, pal["paletteDist"] - 0.14) / 0.32, 0.0, 1.0)
    clip_pen = 0.0
    if pal["pureBlackPct"] > pal["maxPureBlackPct"]:
        clip_pen += min(0.35, (pal["pureBlackPct"] - pal["maxPureBlackPct"]) * 0.03)
    if pal["pureWhitePct"] > pal["maxPureWhitePct"]:
        clip_pen += min(0.35, (pal["pureWhitePct"] - pal["maxPureWhitePct"]) * 0.04)
    score_style_single = round(14.0 * clamp(p_fit - clip_pen, 0.0, 1.0), 2)

    # 4. 文字安全區潔淨度（15 分）
    z_calm_edge = clamp(1.0 - max(0.0, safe["edgeBusyMean"] - 0.035) / 0.12, 0.0, 1.0)
    z_calm_std = clamp(1.0 - max(0.0, safe["lumaStd"] - 0.14) / 0.24, 0.0, 1.0)
    score_zone = round(15.0 * (0.60 * z_calm_edge + 0.40 * z_calm_std), 2)

    # 紅線檢查（Hard Fail）
    hard_fails = []
    prompt_hints = []
    if sharp["gradP90"] < 0.035 and sharp["lapVar"] < 0.00018:
        hard_fails.append("severeBlur: 全圖過糊或過度重散景，點雲化後無法還原 1080p 細節")
        prompt_hints.append("加入 deep focus, crisp sharp details throughout, f/11, no bokeh blur")
    if pal["pureBlackPct"] > 18.0 or pal["pureWhitePct"] > 12.0:
        hard_fails.append("extremeClip: 大面積純黑／純白裁切")
        prompt_hints.append("避免過曝高光與死黑背景，維持柔和中間調層次")
    if depth["dynamicRange"] < 0.18:
        hard_fails.append("flatDepth: 前中後景深度壓平，缺乏 3D 層次")
        prompt_hints.append("強調 distinct foreground, midground, and distant background layers")
    if score_zone < 10.5:
        prompt_hints.append(f"在 {zone} 預留乾淨負空間（clean negative space）供文字疊層")
    if score_style_single < 10.5:
        prompt_hints.append(f"鎖定 {style_id} 風格色票與光影基調，避免偏色")

    # 5. 視覺語意審圖分（20 分，外部傳入或待審）
    score_semantic = None
    needs_visual_review = True
    if vlm_entry is not None:
        needs_visual_review = False
        score_semantic = round(clamp(float(vlm_entry.get("semanticScore", 0.0)), 0.0, 20.0), 2)
        for flag in ("aiGarbledText", "anatomyDeformity", "watermark"):
            if vlm_entry.get(flag):
                hard_fails.append(f"{flag}: 視覺審圖觸發紅線")
        if vlm_entry.get("promptHint"):
            prompt_hints.append(str(vlm_entry["promptHint"]))

    return {
        "file": str(img_path),
        "name": img_path.stem,
        "resolution": [w, h],
        "style": style_id,
        "metrics": {"sharpness": sharp, "depth": depth, "palette": pal, "safeZone": safe},
        "scores": {
            "sharpness_25": score_sharp,
            "depth_20": score_depth,
            "styleSingle_14": score_style_single,
            "crossShotContinuity_6": 6.0,
            "safeZone_15": score_zone,
            "semantic_20": score_semantic
        },
        "hardFails": hard_fails,
        "promptHints": prompt_hints,
        "needsVisualReview": needs_visual_review
    }


def apply_cross_shot_continuity(items: list, min_score: float, qc_mode: str):
    if len(items) > 1:
        means = [np.array(it["metrics"]["palette"]["meanRgb"], dtype=np.float32) for it in items]
        global_mean = np.mean(means, axis=0)
        for idx, it in enumerate(items):
            d_glob = float(np.linalg.norm(means[idx] - global_mean))
            d_prev = float(np.linalg.norm(means[idx] - means[idx - 1])) if idx > 0 else d_glob
            drift = 0.5 * d_glob + 0.5 * d_prev
            c_score = round(6.0 * clamp(1.0 - max(0.0, drift - 0.12) / 0.28, 0.0, 1.0), 2)
            it["scores"]["crossShotContinuity_6"] = c_score
            if c_score < 4.2:
                it["promptHints"].append("與前後分鏡對齊色溫與主調明度（match lighting and color temperature across shots）")

    for it in items:
        sc = it["scores"]
        obj_80 = round(sc["sharpness_25"] + sc["depth_20"] + sc["styleSingle_14"] + sc["crossShotContinuity_6"] + sc["safeZone_15"], 2)
        it["objectiveScore_80"] = obj_80
        it["objectivePct"] = round(obj_80 / 80.0 * 100.0, 2)
        if it["hardFails"]:
            it["totalScore_100"] = 0.0
            it["verdict"] = "HARD_FAIL"
        elif sc["semantic_20"] is None:
            it["totalScore_100"] = None
            it["verdict"] = "AWAITING_VISUAL_REVIEW" if qc_mode == "auto-score" else "HUMAN_GATE_READY"
        else:
            total = round(obj_80 + sc["semantic_20"], 2)
            it["totalScore_100"] = total
            if qc_mode == "human-gate":
                it["verdict"] = "HUMAN_GATE_READY"
            else:
                it["verdict"] = "PASS" if total >= min_score else "RETRY_NEEDED"


def render_contact_sheet(items: list, out_path: Path, zone: str):
    if not items:
        return
    cols = min(3, len(items))
    rows = math.ceil(len(items) / cols)
    tw, th, pad, bar_h = 560, 315, 20, 46
    canvas = Image.new("RGB", (cols * (tw + pad) + pad, rows * (th + bar_h + pad) + pad), (20, 23, 28))
    draw = ImageDraw.Draw(canvas)
    x0f, y0f, x1f, y1f = SAFE_ZONE_RECTS.get(zone, SAFE_ZONE_RECTS["bottom-left"])

    for i, it in enumerate(items):
        r, c = divmod(i, cols)
        ox = pad + c * (tw + pad)
        oy = pad + r * (th + bar_h + pad)
        im = Image.open(it["file"]).convert("RGB").resize((tw, th), Image.Resampling.BICUBIC)
        canvas.paste(im, (ox, oy))
        # 繪製文字安全區虛線框
        draw.rectangle([ox + int(tw * x0f), oy + int(th * y0f), ox + int(tw * x1f), oy + int(th * y1f)], outline=(240, 200, 90), width=2)
        verdict = it["verdict"]
        badge_col = (72, 185, 115) if verdict == "PASS" else ((220, 75, 75) if verdict in ("HARD_FAIL", "RETRY_NEEDED") else (225, 175, 75))
        draw.rectangle([ox, oy + th, ox + tw, oy + th + bar_h], fill=(30, 34, 42))
        score_txt = f"{it['totalScore_100']:.1f}/100" if it["totalScore_100"] is not None else f"Obj {it['objectiveScore_80']:.1f}/80"
        draw.text((ox + 10, oy + th + 8), f"#{i + 1} {it['name']} | {score_txt} | {verdict}", fill=badge_col)
        s = it["scores"]
        draw.text(
            (ox + 10, oy + th + 26),
            f"Sharp:{s['sharpness_25']:.1f}/25 Depth:{s['depth_20']:.1f}/20 Style:{s['styleSingle_14']+s['crossShotContinuity_6']:.1f}/20 Zone:{s['safeZone_15']:.1f}/15",
            fill=(195, 200, 210)
        )

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)


def main():
    p = argparse.ArgumentParser(description="Gate A：點雲關鍵分鏡靜圖 92 分 QC 評分與聯絡總覽表工具")
    p.add_argument("images", nargs="+", type=Path, help="候選分鏡靜圖路徑")
    p.add_argument("--style", default="cinematic-warm", choices=list(STYLE_PALETTES.keys()))
    p.add_argument("--zone", default="bottom-left", choices=list(SAFE_ZONE_RECTS.keys()))
    p.add_argument("--qc-mode", default="auto-score", choices=["auto-score", "human-gate"])
    p.add_argument("--min-score", type=float, default=92.0)
    p.add_argument("--vlm-scores", type=Path, default=None, help="選配：視覺審圖分數與紅線 JSON（以檔名或 stem 為鍵）")
    p.add_argument("--sheet", type=Path, default=None, help="輸出聯絡總覽表 PNG 路徑")
    p.add_argument("--out", type=Path, default=None, help="輸出 qc_report.json 路徑")
    args = p.parse_args()

    vlm_map = {}
    if args.vlm_scores and args.vlm_scores.exists():
        vlm_map = json.loads(args.vlm_scores.read_text(encoding="utf-8"))

    items = []
    for img_path in args.images:
        depth_guess = img_path.with_name(f"{img_path.stem}_depth.png")
        vlm_entry = vlm_map.get(img_path.name) or vlm_map.get(img_path.stem)
        items.append(score_shot(img_path, depth_guess if depth_guess.exists() else None, args.style, args.zone, vlm_entry))

    apply_cross_shot_continuity(items, args.min_score, args.qc_mode)
    if args.sheet:
        render_contact_sheet(items, args.sheet, args.zone)

    passed = all(it["verdict"] == "PASS" for it in items)
    report = {
        "gate": "Gate-A-Keyframe-QC",
        "qcMode": args.qc_mode,
        "minScore": args.min_score,
        "style": args.style,
        "allPassed": passed,
        "contactSheet": str(args.sheet) if args.sheet else None,
        "items": items
    }
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
