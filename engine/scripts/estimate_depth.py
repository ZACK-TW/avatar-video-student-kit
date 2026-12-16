#!/usr/bin/env python3
"""
estimate_depth.py
本機單目深度估計工具（僅於使用者明確指定點雲式影片時使用）。
- 主線模式（--backend onnx）：使用本機 ONNX Runtime（支援 Depth Anything V2 Small/Base ONNX，4GB VRAM 或 CPU 皆可 1-3 秒／張）輸出 16-bit 灰階深度圖。
- 離線輕量回退（--backend heuristic）：零外部模型權重，用於環境自檢或尚未配置 ONNX 權重時，結合大氣霧線索、結構平滑與透視先驗輸出平滑深度圖。
- 遵守 local-toolchain.md：絕不私自下載模型權重；若指定 onnx 模式且找不到權重檔，清楚回報預期路徑。
"""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

DEFAULT_MODEL_CANDIDATES = [
    Path.home() / ".cache" / "programmatic-video" / "models" / "depth_anything_v2_vits.onnx",
    Path.home() / ".cache" / "programmatic-video" / "models" / "depth_anything_v2_vitb.onnx",
    Path.home() / ".cache" / "programmatic-video" / "models" / "depth_anything_v2_small.onnx",
]


def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def find_onnx_model(explicit: Path = None):
    if explicit:
        return explicit if explicit.exists() else None
    for c in DEFAULT_MODEL_CANDIDATES:
        if c.exists():
            return c
    return None


def estimate_onnx(img: Image.Image, model_path: Path) -> np.ndarray:
    import onnxruntime as ort

    avail = ort.get_available_providers()
    providers = [p for p in ("DmlExecutionProvider", "CUDAExecutionProvider", "CPUExecutionProvider") if p in avail]
    if not providers:
        providers = ["CPUExecutionProvider"]

    sess = ort.InferenceSession(str(model_path), providers=providers)
    inp = sess.get_inputs()[0]
    in_name = inp.name
    shape = inp.shape

    # Depth Anything V2 ONNX 常見輸入為 [1, 3, 518, 518]（須為 14 的倍數）
    h_in = shape[2] if isinstance(shape[2], int) and shape[2] > 0 else 518
    w_in = shape[3] if isinstance(shape[3], int) and shape[3] > 0 else 518

    rgb = img.convert("RGB").resize((w_in, h_in), Image.Resampling.BICUBIC)
    arr = np.asarray(rgb, dtype=np.float32) / 255.0
    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
    arr = (arr - mean) / std
    tensor = np.transpose(arr, (2, 0, 1))[None, ...]

    out = sess.run(None, {in_name: tensor})[0]
    depth = np.squeeze(out).astype(np.float32)
    d_min, d_max = float(np.percentile(depth, 1)), float(np.percentile(depth, 99))
    norm = np.clip((depth - d_min) / max(1e-6, d_max - d_min), 0.0, 1.0)

    # 還原回原圖尺寸（雙三次平滑保留細節）
    d_img = Image.fromarray((norm * 65535.0).astype(np.uint16))
    d_img = d_img.resize(img.size, Image.Resampling.BICUBIC)
    return np.asarray(d_img, dtype=np.float32) / 65535.0


def estimate_heuristic(img: Image.Image) -> np.ndarray:
    """離線零依賴深度估計：結合暗通道大氣透視、局部對比清晰度與自然地面透視坡度（近亮=1.0, 遠暗=0.0）"""
    w, h = img.size
    work_w = min(w, 640)
    work_h = max(64, int(round(h * (work_w / max(1, w)))))
    small = img.convert("RGB").resize((work_w, work_h), Image.Resampling.BICUBIC)
    arr = np.asarray(small, dtype=np.float32) / 255.0

    # 1. 自然前景透視坡度（下方較近，上方天空較遠）
    y_grad = np.linspace(0.10, 0.92, work_h, dtype=np.float32)[:, None]
    y_prior = np.repeat(y_grad, work_w, axis=1)

    # 2. 彩度與暗通道線索（遠景大氣散射常偏低彩度高明度）
    c_max = arr.max(axis=2)
    c_min = arr.min(axis=2)
    sat = (c_max - c_min) / np.maximum(c_max, 1e-4)
    luma = 0.2126 * arr[:, :, 0] + 0.7152 * arr[:, :, 1] + 0.0722 * arr[:, :, 2]

    # 3. 局部高頻細節強度（前景主體通常具較高局部對比）
    blur = np.asarray(small.filter(ImageFilter.GaussianBlur(radius=4.0)), dtype=np.float32) / 255.0
    blur_luma = 0.2126 * blur[:, :, 0] + 0.7152 * blur[:, :, 1] + 0.0722 * blur[:, :, 2]
    local_detail = np.abs(luma - blur_luma)
    detail_img = Image.fromarray(np.clip(local_detail * 255.0 * 3.0, 0, 255).astype(np.uint8)).filter(
        ImageFilter.GaussianBlur(radius=10.0)
    )
    detail_env = np.asarray(detail_img, dtype=np.float32) / 255.0

    # 融合為平滑深度場（0=最遠, 1=最近）
    raw = y_prior * 0.56 + sat * 0.16 + detail_env * 0.20 + (1.0 - np.abs(luma - 0.52)) * 0.08
    raw_u8 = np.clip(raw * 255.0, 0, 255).astype(np.uint8)
    smooth = np.asarray(
        Image.fromarray(raw_u8).filter(ImageFilter.GaussianBlur(radius=6.0)),
        dtype=np.float32
    ) / 255.0
    # 輕微疊加細節浮雕避免過平
    fused = smooth * 0.86 + luma * 0.14
    lo, hi = float(np.percentile(fused, 2)), float(np.percentile(fused, 98))
    norm = np.clip((fused - lo) / max(1e-5, hi - lo), 0.0, 1.0)

    d_img = Image.fromarray((norm * 65535.0).astype(np.uint16)).resize((w, h), Image.Resampling.BICUBIC)
    return np.asarray(d_img, dtype=np.float32) / 65535.0


def analyze_depth(norm: np.ndarray) -> dict:
    p05, p50, p95 = np.percentile(norm, [5, 50, 95])
    gx = np.abs(np.diff(norm, axis=1))
    gy = np.abs(np.diff(norm, axis=0))
    grad_max = max(float(gx.max()) if gx.size else 0.0, float(gy.max()) if gy.size else 0.0)
    discont_ratio = float(((gx > 0.08).mean() + (gy > 0.08).mean()) * 0.5)
    # 檢查前／中／後三段佔比是否均衡
    hist, _ = np.histogram(norm, bins=[0.0, 0.33, 0.66, 1.0001])
    frac = (hist / max(1, norm.size)).tolist()
    active_bands = sum(1 for f in frac if f >= 0.08)
    return {
        "p05": round(float(p05), 4),
        "p50": round(float(p50), 4),
        "p95": round(float(p95), 4),
        "dynamicRange": round(float(p95 - p05), 4),
        "discontinuityRatio": round(discont_ratio, 5),
        "maxGrad": round(grad_max, 4),
        "layerBands": [round(f, 4) for f in frac],
        "activeBands": active_bands
    }


def process_one(img_path: Path, out_path: Path, backend: str, model_path: Path, preview: bool, force: bool) -> dict:
    meta_path = out_path.with_suffix(".depth.json")
    src_hash = file_sha256(img_path)

    if not force and out_path.exists() and meta_path.exists():
        try:
            cached = json.loads(meta_path.read_text(encoding="utf-8"))
            if cached.get("sourceSha256") == src_hash and cached.get("backendRequested") == backend:
                cached["cacheHit"] = True
                return cached
        except Exception:
            pass

    img = Image.open(img_path)
    used_backend = backend
    resolved_model = None

    if backend == "onnx":
        resolved_model = find_onnx_model(model_path)
        if not resolved_model:
            raise FileNotFoundError(
                "找不到 Depth Anything V2 ONNX 權重檔（已遵守規範未自動下載）。\n"
                "請以 --model 指定 .onnx 檔案，或將模型放至以下任一路徑：\n  - "
                + "\n  - ".join(str(p) for p in DEFAULT_MODEL_CANDIDATES)
                + "\n（離線測試可改用 --backend heuristic）"
            )
        norm = estimate_onnx(img, resolved_model)
    elif backend == "auto":
        resolved_model = find_onnx_model(model_path)
        if resolved_model:
            used_backend = "onnx"
            norm = estimate_onnx(img, resolved_model)
        else:
            used_backend = "heuristic"
            norm = estimate_heuristic(img)
    else:
        used_backend = "heuristic"
        norm = estimate_heuristic(img)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    # 同時保留 16-bit 灰階 PNG（WebGL 讀取瀏覽器端會自動 8-bit 化，高階工具可讀 16-bit）
    u16 = np.clip(np.round(norm * 65535.0), 0, 65535).astype(np.uint16)
    Image.fromarray(u16).save(out_path)

    preview_path = None
    if preview:
        preview_path = out_path.with_name(out_path.stem + "_preview.png")
        u8 = np.clip(np.round(norm * 255.0), 0, 255).astype(np.uint8)
        Image.fromarray(u8, mode="L").save(preview_path)

    stats = analyze_depth(norm)
    record = {
        "ok": True,
        "cacheHit": False,
        "source": str(img_path),
        "sourceSha256": src_hash,
        "depthPath": str(out_path),
        "previewPath": str(preview_path) if preview_path else None,
        "width": img.width,
        "height": img.height,
        "backendRequested": backend,
        "backendUsed": used_backend,
        "modelPath": str(resolved_model) if resolved_model else None,
        "stats": stats
    }
    meta_path.write_text(json.dumps(record, ensure_ascii=False, indent=2), encoding="utf-8")
    return record


def main():
    p = argparse.ArgumentParser(description="本機 ONNX / 離線輕量 16-bit 深度圖估計（支援快取與批次處理）")
    p.add_argument("inputs", nargs="+", type=Path, help="輸入圖片檔路徑（可多張）")
    p.add_argument("--out", type=Path, default=None, help="單張輸入時指定輸出路徑；多張時自動寫為 <stem>_depth.png")
    p.add_argument("--out-dir", type=Path, default=None, help="批次輸出目錄")
    p.add_argument("--backend", choices=["auto", "onnx", "heuristic"], default="auto")
    p.add_argument("--model", type=Path, default=None, help="Depth Anything V2 .onnx 權重路徑")
    p.add_argument("--preview", action="store_true", help="同時輸出 8-bit 預覽灰階圖")
    p.add_argument("--force", action="store_true", help="忽略快取強制重算")
    args = p.parse_args()

    results = []
    for img_path in args.inputs:
        if len(args.inputs) == 1 and args.out:
            out_path = args.out
        elif args.out_dir:
            out_path = args.out_dir / f"{img_path.stem}_depth.png"
        else:
            out_path = img_path.with_name(f"{img_path.stem}_depth.png")
        results.append(process_one(img_path, out_path, args.backend, args.model, args.preview, args.force))

    print(json.dumps(results if len(results) > 1 else results[0], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
