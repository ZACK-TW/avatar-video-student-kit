#!/usr/bin/env python3
"""
psd_to_rig.py (v6.5)
零外部套件相依（僅用 Python 標準庫 + PIL + NumPy）之分層 PSD / PNG 資料夾 → 2.5D 角色骨架編譯器與預設角色庫註冊工具。

v6.5 實戰強化：
  1. 自動緊密裁切 See-through 滿幅 1024×1024 透明邊框，精準定位 faceRect / headCenter / neckPivot / 左右眼 / 嘴部錨點
  2. 標準 Live2D 解剖學 Z 軸疊序自動修正（避免 Marigold 偽深度偶爾把 irides / eyewhite 排到 face 底下）
  3. 以視覺座標（x < face_cx vs x > face_cx）統一左右側分類（相容 See-through `--tblr_split` 的 `-l`/`-r` 解剖命名）
  4. 自動抽取原畫閉眼／張口差分（`--main-img` + `--close-eye-img` / `--open-mouth-img`），以柔邊羽化無縫疊合於臉部
  5. `--register --id <id> --name "<顯示名>"`：自動輸出零 CORS 之 `rig.js` 並註冊至 `assets/avatars/registry.js` 與 `catalog.json`

用法：
  python scripts/psd_to_rig.py <character.psd|layersDir> --out-dir <rigDir> [--main-img main.jpg] [--close-eye-img ce.jpg] [--open-mouth-img om.jpg] [--register --id man01 --name "男主講 01"] [--preview] [--compact]
  python scripts/psd_to_rig.py --make-sample-psd <sample.psd>
"""

import argparse
import json
import os
import re
import struct
import sys
import zlib
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter


# ---- 1. Pure-Python Binary PSD Reader (8-bit RGB / RGBA, Raw / RLE / ZIP) ----

def _decode_packbits(data: bytes, expected_len: int) -> bytes:
    out = bytearray()
    i = 0
    n = len(data)
    while i < n and len(out) < expected_len:
        header = data[i]
        i += 1
        if header < 128:
            count = header + 1
            out.extend(data[i:i + count])
            i += count
        elif header > 128:
            count = 257 - header
            if i < n:
                out.extend(bytes([data[i]]) * count)
                i += 1
    if len(out) < expected_len:
        out.extend(b"\x00" * (expected_len - len(out)))
    return bytes(out[:expected_len])


def _decode_channel(raw: bytes, width: int, height: int, depth: int = 8) -> np.ndarray:
    if width <= 0 or height <= 0 or len(raw) < 2:
        return np.zeros((max(0, height), max(0, width)), dtype=np.uint8)
    comp = struct.unpack(">H", raw[:2])[0]
    body = raw[2:]
    row_bytes = width * (depth // 8)
    if comp == 0:
        arr = np.frombuffer(body[:height * row_bytes], dtype=np.uint8)
        if arr.size < height * width:
            arr = np.pad(arr, (0, height * width - arr.size))
        return arr.reshape((height, width))
    elif comp == 1:
        counts = struct.unpack(f">{height}H", body[:height * 2])
        pos = height * 2
        rows = []
        for c in counts:
            rows.append(_decode_packbits(body[pos:pos + c], row_bytes))
            pos += c
        arr = np.frombuffer(b"".join(rows), dtype=np.uint8)
        return arr.reshape((height, width))
    elif comp in (2, 3):
        dec = zlib.decompress(body)
        arr = np.frombuffer(dec[:height * row_bytes], dtype=np.uint8).copy()
        if arr.size < height * width:
            arr = np.pad(arr, (0, height * width - arr.size))
        arr = arr.reshape((height, width))
        if comp == 3:
            arr = np.cumsum(arr, axis=1, dtype=np.uint8)
        return arr
    raise ValueError(f"不支援的 PSD 壓縮格式: {comp}")


def tight_crop_layer(layer, alpha_thresh: int = 64, pad: int = 8, denoise_alpha: int = 16):
    """將滿幅 1024x1024 圖層依實質像素（alpha > 64）裁緊，同時保留 8px 抗鋸齒柔邊並清除 TransparentVAE 四角微弱雜霧。"""
    rgba = layer["rgba"]
    ys, xs = np.where(rgba[:, :, 3] > alpha_thresh)
    if xs.size == 0:
        # Fallback for very soft/sheer layers (e.g. faint blush)
        ys, xs = np.where(rgba[:, :, 3] > 12)
        if xs.size == 0:
            return None
    lh, lw = rgba.shape[:2]
    x0 = max(0, int(xs.min()) - pad)
    y0 = max(0, int(ys.min()) - pad)
    x1 = min(lw, int(xs.max()) + 1 + pad)
    y1 = min(lh, int(ys.max()) + 1 + pad)
    cropped = rgba[y0:y1, x0:x1].copy()
    if denoise_alpha > 0:
        cropped[cropped[:, :, 3] < denoise_alpha, 3] = 0
    return {
        "name": layer["name"],
        "x": layer["x"] + x0,
        "y": layer["y"] + y0,
        "w": x1 - x0,
        "h": y1 - y0,
        "rgba": cropped,
    }


def read_psd_layers(psd_path: str):
    """回傳 (canvas_w, canvas_h, layers)，layers 依底部→頂部順序排列。"""
    with open(psd_path, "rb") as f:
        data = f.read()

    if data[:4] != b"8BPS":
        raise ValueError("非標準 Adobe PSD 檔案（缺少 8BPS 檔頭）")
    version = struct.unpack(">H", data[4:6])[0]
    if version != 1:
        raise ValueError(f"目前僅支援標準 PSD (version=1)，不支援 PSB (version={version})")

    channels, canvas_h, canvas_w, depth, color_mode = struct.unpack(">HIIHH", data[12:26])
    if depth != 8 or color_mode != 3:
        raise ValueError(f"僅支援 8-bit RGB PSD（目前 depth={depth}, color_mode={color_mode}）")

    pos = 26
    cm_len = struct.unpack(">I", data[pos:pos + 4])[0]
    pos += 4 + cm_len
    ir_len = struct.unpack(">I", data[pos:pos + 4])[0]
    pos += 4 + ir_len
    lm_len = struct.unpack(">I", data[pos:pos + 4])[0]
    pos += 4
    if lm_len == 0:
        return canvas_w, canvas_h, []

    layer_info_len = struct.unpack(">I", data[pos:pos + 4])[0]
    pos += 4
    layer_count = abs(struct.unpack(">h", data[pos:pos + 2])[0])
    pos += 2

    records = []
    for _ in range(layer_count):
        top, left, bottom, right, num_ch = struct.unpack(">iiiiH", data[pos:pos + 18])
        pos += 18
        ch_info = []
        for _c in range(num_ch):
            ch_id, ch_len = struct.unpack(">hI", data[pos:pos + 6])
            pos += 6
            ch_info.append((ch_id, ch_len))
        blend_key = data[pos + 4:pos + 8].decode("ascii", errors="ignore")
        opacity, clipping, flags, _filler = struct.unpack(">BBBB", data[pos + 8:pos + 12])
        pos += 12
        extra_len = struct.unpack(">I", data[pos:pos + 4])[0]
        pos += 4
        extra_end = pos + extra_len

        mask_len = struct.unpack(">I", data[pos:pos + 4])[0]
        pos += 4 + mask_len
        br_len = struct.unpack(">I", data[pos:pos + 4])[0]
        pos += 4 + br_len

        name_len = data[pos]
        raw_name = data[pos + 1:pos + 1 + name_len]
        try:
            name = raw_name.decode("utf-8")
        except UnicodeDecodeError:
            name = raw_name.decode("cp932", errors="replace")
        pos += ((1 + name_len + 3) // 4) * 4

        is_divider = False
        while pos + 12 <= extra_end:
            sig = data[pos:pos + 4]
            if sig not in (b"8BIM", b"8B64"):
                break
            key = data[pos + 4:pos + 8]
            sz = struct.unpack(">I", data[pos + 8:pos + 12])[0]
            pos += 12
            payload = data[pos:pos + sz]
            if key == b"luni" and len(payload) >= 4:
                u_chars = struct.unpack(">I", payload[:4])[0]
                try:
                    name = payload[4:4 + u_chars * 2].decode("utf-16-be", errors="ignore").rstrip("\x00")
                except Exception:
                    pass
            elif key in (b"lsct", b"lsdk") and len(payload) >= 4:
                div_type = struct.unpack(">I", payload[:4])[0]
                if div_type in (1, 2, 3):
                    is_divider = True
            pos += sz + (sz % 2)
        pos = extra_end

        records.append({
            "name": name.strip() or f"layer_{len(records)}",
            "top": top, "left": left, "bottom": bottom, "right": right,
            "ch_info": ch_info, "opacity": opacity / 255.0,
            "visible": not bool(flags & 0x02), "is_divider": is_divider, "blend": blend_key,
        })

    layers = []
    for rec in records:
        lw = max(0, rec["right"] - rec["left"])
        lh = max(0, rec["bottom"] - rec["top"])
        ch_map = {}
        for ch_id, ch_len in rec["ch_info"]:
            ch_bytes = data[pos:pos + ch_len]
            pos += ch_len
            if lw > 0 and lh > 0 and ch_id in (-1, 0, 1, 2):
                ch_map[ch_id] = _decode_channel(ch_bytes, lw, lh, depth)

        if not rec["visible"] or rec["is_divider"] or lw <= 0 or lh <= 0:
            continue
        if 0 not in ch_map or 1 not in ch_map or 2 not in ch_map:
            continue

        r, g, b = ch_map[0], ch_map[1], ch_map[2]
        a = ch_map.get(-1, np.full((lh, lw), 255, dtype=np.uint8))
        if rec["opacity"] < 0.999:
            a = np.clip(a.astype(np.float32) * rec["opacity"], 0, 255).astype(np.uint8)
        if int(a.max()) < 8:
            continue

        rgba = np.stack([r, g, b, a], axis=-1)
        cropped = tight_crop_layer({
            "name": rec["name"], "x": rec["left"], "y": rec["top"], "w": lw, "h": lh, "rgba": rgba,
        })
        if cropped:
            layers.append(cropped)

    return canvas_w, canvas_h, layers


def write_sample_psd(out_path: str):
    """產生一份標準 8-bit RGBA 多圖層測試 PSD（模擬 See-through / Live2D 混合日英文命名），供實機 E2E 驗證。"""
    W, H = 640, 720
    specs = []

    def mk_layer(name, draw_fn):
        im = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        draw_fn(ImageDraw.Draw(im))
        bbox = im.getbbox()
        if not bbox:
            return
        crop = im.crop(bbox)
        specs.append((name, bbox[0], bbox[1], bbox[2], bbox[3], np.array(crop, dtype=np.uint8)))

    mk_layer("back hair", lambda d: d.ellipse([155, 110, 485, 480], fill=(42, 49, 74, 255)))
    mk_layer("topwear", lambda d: d.pieslice([100, 420, 540, 860], 180, 360, fill=(52, 73, 108, 255)))
    mk_layer("neck", lambda d: d.rectangle([286, 360, 354, 470], fill=(242, 203, 176, 255)))
    mk_layer("face", lambda d: d.ellipse([210, 165, 430, 405], fill=(249, 217, 193, 255)))
    mk_layer("eyewhite", lambda d: (d.ellipse([246, 260, 298, 296], fill=(255, 255, 255, 255)), d.ellipse([342, 260, 394, 296], fill=(255, 255, 255, 255))))
    mk_layer("irides", lambda d: (d.ellipse([260, 265, 286, 294], fill=(48, 86, 178, 255)), d.ellipse([354, 265, 380, 294], fill=(48, 86, 178, 255))))
    mk_layer("eyelash", lambda d: (d.arc([244, 256, 300, 292], 195, 345, fill=(28, 30, 44, 255), width=5), d.arc([340, 256, 396, 292], 195, 345, fill=(28, 30, 44, 255), width=5)))
    mk_layer("眉", lambda d: (d.line([248, 242, 298, 238], fill=(48, 52, 72, 255), width=5), d.line([342, 238, 392, 242], fill=(48, 52, 72, 255), width=5)))
    mk_layer("mouth", lambda d: d.ellipse([296, 338, 344, 362], fill=(185, 74, 92, 255)))
    mk_layer("前髪", lambda d: d.pieslice([196, 118, 444, 292], 180, 360, fill=(48, 58, 92, 255)))

    layer_records = bytearray()
    channel_blobs = bytearray()
    for name, left, top, right, bottom, rgba in specs:
        ch_order = [(-1, rgba[:, :, 3]), (0, rgba[:, :, 0]), (1, rgba[:, :, 1]), (2, rgba[:, :, 2])]
        layer_records.extend(struct.pack(">iiiiH", top, left, bottom, right, 4))
        for ch_id, ch_arr in ch_order:
            raw_ch = struct.pack(">H", 0) + ch_arr.tobytes()
            layer_records.extend(struct.pack(">hI", ch_id, len(raw_ch)))
            channel_blobs.extend(raw_ch)
        layer_records.extend(b"8BIMnorm")
        layer_records.extend(struct.pack(">BBBB", 255, 0, 0, 0))
        ascii_name = name.encode("ascii", errors="replace")[:31]
        pascal = bytes([len(ascii_name)]) + ascii_name
        while len(pascal) % 4 != 0:
            pascal += b"\x00"
        u16 = name.encode("utf-16-be")
        luni_payload = struct.pack(">I", len(name)) + u16
        luni_block = b"8BIMluni" + struct.pack(">I", len(luni_payload)) + luni_payload
        if len(luni_payload) % 2 == 1:
            luni_block += b"\x00"
        extra = struct.pack(">II", 0, 0) + pascal + luni_block
        layer_records.extend(struct.pack(">I", len(extra)))
        layer_records.extend(extra)

    layer_info = struct.pack(">h", len(specs)) + bytes(layer_records) + bytes(channel_blobs)
    if len(layer_info) % 2 == 1:
        layer_info += b"\x00"
    lm_section = struct.pack(">I", len(layer_info)) + layer_info + struct.pack(">I", 0)

    merged = np.zeros((3, H, W), dtype=np.uint8)
    out = bytearray()
    out.extend(b"8BPS")
    out.extend(struct.pack(">H", 1))
    out.extend(b"\x00" * 6)
    out.extend(struct.pack(">HIIHH", 3, H, W, 8, 3))
    out.extend(struct.pack(">I", 0))
    out.extend(struct.pack(">I", 0))
    out.extend(struct.pack(">I", len(lm_section)))
    out.extend(lm_section)
    out.extend(struct.pack(">H", 0))
    out.extend(merged.tobytes())

    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "wb") as f:
        f.write(out)


# ---- 2. Semantic Layer Classifier & Canonical Live2D Z-Order ----

ROLE_RULES = [
    ("front_hair", ["front hair", "front_hair", "fronthair", "bangs", "前髪", "前发", "瀏海", "刘海"]),
    ("side_hair",  ["side hair", "side_hair", "横髪", "側髪", "鬢角", "侧发"]),
    ("back_hair",  ["back hair", "back_hair", "backhair", "後髪", "後ろ髪", "後髮", "后发"]),
    ("headwear",   ["headwear", "hairpin", "ribbon", "帽子", "リボン", "頭飾", "髮飾", "头饰", r"\bhat\b"]),
    ("eyewear",    ["eyewear", "glasses", "眼鏡", "めがね", "メガネ", "眼镜"]),
    ("neckwear",   ["neckwear", "scarf", "collar", "領結", "領帶", "圍巾", "襟", r"\btie\b"]),
    ("sleeves",    ["sleeves", "sleeve", "handwear", "gloves", "腕", "袖", r"\barm\b", r"\bhand\b"]),
    ("bottomwear", ["bottomwear", "legwear", "footwear", "pants", "skirt", "褲", "裙", "鞋"]),
    ("body",       ["topwear", "torso", "cloth", "jacket", "shirt", "body", "体幹", "体", "服", "身體", "衣服", "身"]),
    ("eyebrow",    ["eyebrow", "brow", "眉", "まゆ", "眉毛"]),
    ("eyelash",    ["eyelash", "lash", "eyelid", "まつげ", "睫毛", "眼線", "眼线"]),
    ("irides",     ["irides", "iris", "pupil", "瞳", "虹彩", "黒目", "瞳孔", "眼珠"]),
    ("eyewhite",   ["eyewhite", "sclera", "白目", "眼白"]),
    ("eye_close",  ["eye_close", "eyeclose", "閉目", "閉じ目", "閉眼", "闭眼"]),
    ("eye",        [r"\beyes?\b", "目", "眼"]),
    ("mouth_open", ["mouth_open", "mouthopen", "口開", "張口", "张嘴"]),
    ("mouth_close",["mouth_close", "mouthclose", "口閉", "閉口", "闭嘴"]),
    ("mouth",      ["mouth", r"\blips?\b", "口", "嘴"]),
    ("nose",       ["nose", "鼻", "鼻子"]),
    ("blush",      ["blush", "cheek", "頬", "チーク", "腮紅", "腮红"]),
    ("ears",       ["earwear", r"\bears?\b", "耳", "耳朵"]),
    ("face",       ["face", "輪郭", "顔", "臉", "脸", r"\bhead\b"]),
    ("neck",       ["neck", "首", "脖子", "頸"]),
    ("chest",      ["chest", "breast", "胸", "胸部"]),
    ("prop",       ["tail", "wings", "object", "prop", "尻尾", "羽", "背景", "道具"]),
]

ROLE_DEFAULTS = {
    "back_hair":   {"group": "head", "z":  0.24, "physics": 0.65, "drawOrder": 10},
    "prop":        {"group": "body", "z":  0.00, "physics": 0.40, "drawOrder": 14},
    "bottomwear":  {"group": "hips", "z":  0.00, "physics": 0.00, "drawOrder": 20},
    "sleeves":     {"group": "arm",  "z":  0.02, "physics": 0.00, "drawOrder": 26},
    "body":        {"group": "body", "z":  0.02, "physics": 0.00, "drawOrder": 30},
    "chest":       {"group": "body", "z":  0.04, "physics": 0.25, "drawOrder": 34},
    "neck":        {"group": "neck", "z":  0.12, "physics": 0.00, "drawOrder": 38},
    "neckwear":    {"group": "body", "z":  0.06, "physics": 0.25, "drawOrder": 42},
    "ears":        {"group": "head", "z":  0.28, "physics": 0.00, "drawOrder": 46},
    "face":        {"group": "head", "z":  0.32, "physics": 0.00, "drawOrder": 50},
    "blush":       {"group": "head", "z":  0.34, "physics": 0.00, "drawOrder": 54},
    "nose":        {"group": "head", "z":  0.37, "physics": 0.00, "drawOrder": 58},
    "mouth":       {"group": "mouth","z":  0.36, "physics": 0.00, "drawOrder": 60},
    "mouth_close": {"group": "mouth","z":  0.36, "physics": 0.00, "drawOrder": 61},
    "mouth_open":  {"group": "mouth","z":  0.36, "physics": 0.00, "drawOrder": 62},
    "eyewhite":    {"group": "eye",  "z":  0.36, "physics": 0.00, "drawOrder": 66},
    "irides":      {"group": "eye",  "z":  0.36, "physics": 0.00, "drawOrder": 70},
    "eyelash":     {"group": "eye",  "z":  0.36, "physics": 0.00, "drawOrder": 74},
    "eye":         {"group": "eye",  "z":  0.36, "physics": 0.00, "drawOrder": 74},
    "eye_close":   {"group": "eye",  "z":  0.36, "physics": 0.00, "drawOrder": 78},
    "eyebrow":     {"group": "brow", "z":  0.37, "physics": 0.00, "drawOrder": 82},
    "side_hair":   {"group": "head", "z":  0.37, "physics": 0.50, "drawOrder": 86},
    "front_hair":  {"group": "head", "z":  0.38, "physics": 0.35, "drawOrder": 90},
    "eyewear":     {"group": "head", "z":  0.39, "physics": 0.00, "drawOrder": 94},
    "headwear":    {"group": "head", "z":  0.40, "physics": 0.25, "drawOrder": 98},
}


def normalize_name(name: str) -> str:
    s = name.lower().replace("　", " ").replace("-", " ").replace("_", " ")
    return re.sub(r"\s+", " ", s).strip()


def classify_layer(name: str, layer_cx: float = None, face_cx: float = None):
    n = normalize_name(name)
    role = "body"
    for r, kws in ROLE_RULES:
        hit = False
        for kw in kws:
            if kw.startswith(r"\b"):
                if re.search(kw, n):
                    hit = True
                    break
            elif kw in n:
                hit = True
                break
        if hit:
            role = r
            break

    # Detect bilateral side; prefer viewer-space X (x < face_cx = viewer left) for stereo consistency
    has_side_hint = bool(re.search(r"(\bleft\b|\bright\b|\bl\b|\br\b|左|右)", n))
    side = "center"
    if has_side_hint and layer_cx is not None and face_cx is not None:
        side = "left" if layer_cx < face_cx else "right"
    elif re.search(r"(\bleft\b|\bl\b|左)", n):
        side = "left"
    elif re.search(r"(\bright\b|\br\b|右)", n):
        side = "right"
    return role, side


def maybe_split_bilateral(layer, role: str, side: str, face_cx: float):
    if side != "center" or role not in ("eyewhite", "irides", "eyelash", "eyebrow", "eye"):
        return [(layer, role, side)]
    rgba = layer["rgba"]
    lw = layer["w"]
    split_x = int(round(face_cx - layer["x"]))
    if split_x <= int(lw * 0.18) or split_x >= int(lw * 0.82):
        return [(layer, role, side)]

    left_rgba = rgba[:, :split_x]
    right_rgba = rgba[:, split_x:]
    mid_band = rgba[:, max(0, split_x - 3):min(lw, split_x + 3), 3]
    if int(left_rgba[:, :, 3].max()) < 20 or int(right_rgba[:, :, 3].max()) < 20:
        return [(layer, role, side)]
    if float((mid_band > 20).mean()) > 0.25:
        return [(layer, role, side)]

    out = []
    for s_tag, sub, x_off in (("left", left_rgba, 0), ("right", right_rgba, split_x)):
        ys, xs = np.where(sub[:, :, 3] > 6)
        if xs.size == 0:
            continue
        x0, x1 = int(xs.min()), int(xs.max()) + 1
        y0, y1 = int(ys.min()), int(ys.max()) + 1
        out.append(({
            "name": f"{layer['name']}_{s_tag}",
            "x": layer["x"] + x_off + x0,
            "y": layer["y"] + y0,
            "w": x1 - x0,
            "h": y1 - y0,
            "rgba": sub[y0:y1, x0:x1],
        }, role, s_tag))
    return out if len(out) == 2 else [(layer, role, side)]


def defringe_hair_rgba(rgba: np.ndarray) -> np.ndarray:
    """Remove white-background matting halo (白邊) on dark hair semi-transparent edges & stray white inner specks."""
    out = rgba.copy()
    a = out[:, :, 3]
    rgb = out[:, :, :3].astype(np.float32)
    opaque = a > 225
    if int(opaque.sum()) < 200:
        return out
    med_rgb = np.median(rgb[opaque], axis=0)
    med_lum = float(med_rgb.mean())
    if med_lum > 150.0:
        return out
    lum = rgb.mean(axis=2)
    cmin = rgb.min(axis=2)
    cmax = rgb.max(axis=2)
    # 1. Zero out wispy near-white background residue trapped between hair curls
    white_speck = (a > 0) & (cmin > 195) & ((cmax - cmin) < 24) & (a < 235)
    out[white_speck, 3] = 0
    # 2. Un-matte semi-transparent edge pixels blended with white background back toward hair color
    edge = (out[:, :, 3] > 0) & (out[:, :, 3] < 245) & (lum > med_lum + 38.0)
    if int(edge.sum()) > 0:
        af = np.clip(out[:, :, 3].astype(np.float32) / 255.0, 0.08, 1.0)
        unmatted = np.clip((rgb - (1.0 - af[:, :, None]) * 255.0) / af[:, :, None], 0.0, 255.0)
        pull = np.clip((lum - (med_lum + 38.0)) / 90.0, 0.0, 1.0)[:, :, None]
        fixed = unmatted * (1.0 - 0.60 * pull) + med_rgb[None, None, :] * (0.60 * pull)
        out[edge, :3] = np.clip(fixed[edge], 0, 255).astype(np.uint8)
        faint_halo = edge & (out[:, :, 3] < 105) & (lum > 175.0)
        out[faint_halo, 3] = (out[faint_halo, 3].astype(np.float32) * 0.30).astype(np.uint8)
    return out


def extract_diff_patch(main_img_path: str, var_img_path: str, roi_box, canvas_w: int, canvas_h: int, name: str, feather: float = 3.2):
    """從原畫基準圖與差分圖（閉眼／張口）於指定臉部 ROI 抽取柔邊羽化 RGBA 差分補丁。"""
    im_m = Image.open(main_img_path).convert("RGB").resize((canvas_w, canvas_h), Image.Resampling.LANCZOS)
    im_v = Image.open(var_img_path).convert("RGB").resize((canvas_w, canvas_h), Image.Resampling.LANCZOS)
    x0, y0, x1, y1 = [int(round(v)) for v in roi_box]
    x0, y0 = max(0, x0), max(0, y0)
    x1, y1 = min(canvas_w, x1), min(canvas_h, y1)
    if x1 - x0 < 8 or y1 - y0 < 8:
        return None

    arr_m = np.array(im_m.crop((x0, y0, x1, y1)), dtype=np.int16)
    arr_v = np.array(im_v.crop((x0, y0, x1, y1)), dtype=np.uint8)
    diff = np.abs(arr_v.astype(np.int16) - arr_m).max(axis=2)

    # Create smooth elliptical + diff-driven mask so original skin tone blends seamlessly with zero hard rectangle
    h, w = diff.shape
    mask = (diff > 20).astype(np.uint8) * 255
    if int(mask.max()) == 0:
        return None

    # Expand mask slightly to cover anti-aliased edge + feather smoothly
    m_im = Image.fromarray(mask, mode="L")
    m_im = m_im.filter(ImageFilter.MaxFilter(7))
    m_im = m_im.filter(ImageFilter.GaussianBlur(radius=feather))
    m_arr = np.array(m_im, dtype=np.float32)

    # Boost core alpha so closed eyelids / open mouth completely cover the underlying open eyes / closed mouth
    m_arr = np.clip(m_arr * 2.4, 0, 255)
    # Soft outer elliptical fade within ROI border (prevent ROI edge clip)
    yy, xx = np.ogrid[:h, :w]
    nx = (xx - (w - 1) * 0.5) / max(1.0, w * 0.48)
    ny = (yy - (h - 1) * 0.5) / max(1.0, h * 0.48)
    radial = np.clip(1.0 - np.maximum(0.0, np.hypot(nx, ny) - 0.72) / 0.28, 0.0, 1.0)
    alpha = np.clip(m_arr * radial, 0, 255).astype(np.uint8)

    rgba = np.dstack([arr_v, alpha])
    return tight_crop_layer({"name": name, "x": x0, "y": y0, "w": w, "h": h, "rgba": rgba}, alpha_thresh=16, pad=2, denoise_alpha=4)


def load_png_folder(folder: Path):
    pngs = sorted(folder.glob("*.png"))
    if not pngs:
        raise ValueError(f"資料夾內找不到任何 PNG 圖層: {folder}")
    canvas_w, canvas_h = 0, 0
    layers = []
    for p in pngs:
        im = Image.open(p).convert("RGBA")
        canvas_w = max(canvas_w, im.width)
        canvas_h = max(canvas_h, im.height)
        cropped = tight_crop_layer({"name": p.stem, "x": 0, "y": 0, "w": im.width, "h": im.height, "rgba": np.array(im, dtype=np.uint8)})
        if cropped:
            layers.append(cropped)
    return canvas_w, canvas_h, layers


def update_avatar_registry(avatars_root: Path, entry: dict):
    """更新 assets/avatars/catalog.json 與零 CORS 的 assets/avatars/registry.js。"""
    avatars_root.mkdir(parents=True, exist_ok=True)
    cat_path = avatars_root / "catalog.json"
    catalog = []
    if cat_path.exists():
        try:
            catalog = json.loads(cat_path.read_text(encoding="utf-8-sig"))
        except Exception:
            catalog = []
    catalog = [c for c in catalog if c.get("id") != entry["id"]]
    catalog.append(entry)
    catalog.sort(key=lambda x: x.get("id", ""))
    cat_path.write_text(json.dumps(catalog, ensure_ascii=False, indent=2), encoding="utf-8")

    # Zero-CORS registry.js for file:// offline HTML loading
    reg_js = (
        "/* Auto-generated by psd_to_rig.py --register (v6.5, zero-CORS file:// compatible) */\n"
        "(function (root) {\n"
        "  root.AVATAR_CATALOG = " + json.dumps(catalog, ensure_ascii=False, indent=2) + ";\n"
        "  root.AVATAR_PRESETS = root.AVATAR_PRESETS || {};\n"
        "})(typeof window !== 'undefined' ? window : globalThis);\n"
    )
    (avatars_root / "registry.js").write_text(reg_js, encoding="utf-8")


def flood_white_bg_alpha(rgb: np.ndarray) -> np.ndarray:
    """BFS flood-fill pure-white outer background removal (preserves white shirts/highlights inside character)."""
    H, W = rgb.shape[:2]
    cmin = rgb.min(axis=2)
    cmax = rgb.max(axis=2)
    is_white = (cmin > 236) & ((cmax - cmin) < 18)
    visited = np.zeros((H, W), dtype=bool)
    q = deque()
    for x in range(W):
        if is_white[0, x]:
            visited[0, x] = True
            q.append((0, x))
        if is_white[H - 1, x]:
            visited[H - 1, x] = True
            q.append((H - 1, x))
    for y in range(H):
        if is_white[y, 0] and not visited[y, 0]:
            visited[y, 0] = True
            q.append((y, 0))
        if is_white[y, W - 1] and not visited[y, W - 1]:
            visited[y, W - 1] = True
            q.append((y, W - 1))
    while q:
        y, x = q.popleft()
        if y > 0 and not visited[y - 1, x] and is_white[y - 1, x]:
            visited[y - 1, x] = True
            q.append((y - 1, x))
        if y + 1 < H and not visited[y + 1, x] and is_white[y + 1, x]:
            visited[y + 1, x] = True
            q.append((y + 1, x))
        if x > 0 and not visited[y, x - 1] and is_white[y, x - 1]:
            visited[y, x - 1] = True
            q.append((y, x - 1))
        if x + 1 < W and not visited[y, x + 1] and is_white[y, x + 1]:
            visited[y, x + 1] = True
            q.append((y, x + 1))

    alpha = (~visited).astype(np.float32) * 255.0
    # Also remove pure-#FFFFFF background pockets trapped inside closed arm crooks (e.g. warning/count-4),
    # while preserving warm cream/off-white clothing (which always has cmin < 248 or R-B > 5).
    pure_bg = (~visited) & (cmin >= 250) & ((cmax - cmin) <= 4)
    if int(pure_bg.sum()) > 30:
        visited = visited | pure_bg
        alpha = (~visited).astype(np.float32) * 255.0
    vis_im = Image.fromarray(visited.astype(np.uint8) * 255)
    near_bg = np.array(vis_im.filter(ImageFilter.MaxFilter(5))) > 0
    border = near_bg & (~visited)
    dist_white = 255.0 - cmin.astype(np.float32)
    alpha[border] = np.clip(dist_white[border] * 10.0, 0.0, 255.0)
    return np.clip(alpha, 0.0, 255.0).astype(np.uint8)


def extract_pose_arm_layers(
    main_img: str,
    pose_key: str,
    pose_img: str,
    canvas_w: int,
    canvas_h: int,
    body_rect: tuple,
    face_rect: tuple,
    skeleton: dict,
    body_alpha_full: np.ndarray = None,
    bottom_alpha_full: np.ndarray = None,
    head_neck_alpha_full: np.ndarray = None,
    mouth_center: list = None,
):
    """Extract Live2D-style Arm Swap (差分腕) or Torso+Arms Swap PNG(s) from a same-framing white-BG pose JPG/PNG."""
    im_m = np.array(Image.open(main_img).convert("RGB").resize((canvas_w, canvas_h), Image.Resampling.LANCZOS), dtype=np.float32)
    im_p_u8 = np.array(Image.open(pose_img).convert("RGB").resize((canvas_w, canvas_h), Image.Resampling.LANCZOS), dtype=np.uint8)
    im_p = im_p_u8.astype(np.float32)

    # Auto-align subtle translation via face region if needed
    fx, fy, fw, fh = face_rect
    ry0, ry1 = max(12, fy + 10), min(canvas_h - 12, fy + fh - 10)
    rx0, rx1 = max(12, fx + 8), min(canvas_w - 12, fx + fw - 8)
    best_err, best_dx, best_dy = float(np.abs(im_p[ry0:ry1, rx0:rx1] - im_m[ry0:ry1, rx0:rx1]).mean()), 0, 0
    if best_err > 5.0:
        for dy in range(-10, 11, 2):
            for dx in range(-10, 11, 2):
                err = float(np.abs(im_p[ry0 + dy:ry1 + dy, rx0 + dx:rx1 + dx] - im_m[ry0:ry1, rx0:rx1]).mean())
                if err < best_err - 0.2:
                    best_err, best_dx, best_dy = err, dx, dy
        if best_dx != 0 or best_dy != 0:
            shifted = np.full_like(im_p_u8, 255)
            sy0, sy1 = max(0, best_dy), min(canvas_h, canvas_h + best_dy)
            sx0, sx1 = max(0, best_dx), min(canvas_w, canvas_w + best_dx)
            dy0, dy1 = max(0, -best_dy), min(canvas_h, canvas_h - best_dy)
            dx0, dx1 = max(0, -best_dx), min(canvas_w, canvas_w - best_dx)
            shifted[dy0:dy1, dx0:dx1] = im_p_u8[sy0:sy1, sx0:sx1]
            im_p_u8 = shifted
            im_p = shifted.astype(np.float32)

    fg_a = flood_white_bg_alpha(im_p_u8)
    diff = np.abs(im_p - im_m).max(axis=2)
    bx, by, bw, bh = body_rect
    body_cx = bx + bw * 0.5
    xs_grid = np.arange(canvas_w, dtype=np.float32)[None, :]
    ys_grid = np.arange(canvas_h, dtype=np.float32)[:, None]

    # Check if arms/hands overlap IN FRONT OF torso/hoodie lapels (e.g. cross-arms, think, thumbs-up, warning, cheer)
    inner_torso_diff = int(
        ((diff > 28) & (fg_a > 64) & (xs_grid >= bx + 26) & (xs_grid <= bx + bw - 26) & (ys_grid >= by + 10) & (ys_grid <= by + bh - 10)).sum()
    )

    if bottom_alpha_full is not None:
        bot_mask = np.array(Image.fromarray((bottom_alpha_full > 64).astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(5))) > 0
    else:
        bot_mask = (ys_grid > by + bh - 12) & (xs_grid >= bx + 10) & (xs_grid <= bx + bw - 10)

    results = []

    # MODE A: Full Upper-Body Torso+Arms Swap (zero color-diff holes & zero side-of-body slit!)
    # Note: present-left / present-right always export single-side arm layers so 'compare' works on ALL 4 characters!
    # 'endure' always uses MODE A (torso) so hanging arms next to body NEVER get a side-of-body gap!
    body_solid = (body_alpha_full > 48) if body_alpha_full is not None else ((xs_grid >= bx) & (xs_grid <= bx + bw) & (ys_grid >= by + 16) & (ys_grid <= by + bh))
    force_arm_only = pose_key in ("present-left", "present-right")
    force_torso = pose_key == "endure"

    if (inner_torso_diff >= 900 or force_torso) and not force_arm_only:
        if head_neck_alpha_full is not None:
            # ONLY erase head & hair ABOVE the shoulder/collar line (y < by + 26) and outside body_solid!
            # NEVER punch back_hair or long chest front_hair holes into raised sleeves/arms below the collar!
            hn_raw = (head_neck_alpha_full > 32).astype(np.uint8) * 255
            hn_dil = np.array(Image.fromarray(hn_raw).filter(ImageFilter.MaxFilter(15))) > 0
            hn_eroded = hn_dil & (~body_solid) & (ys_grid < (by + 26))
        else:
            hn_eroded = (ys_grid < by + 18) & (xs_grid >= fx - 60) & (xs_grid <= fx + fw + 60)

        # Keep full upper body + arms (including long work jackets hanging over pants!), excluding ONLY unchanged trousers OUTSIDE body_solid!
        dup_bot = bot_mask & (~body_solid) & (diff < 28)
        torso_keep = (~hn_eroded) & (~dup_bot)
        torso_a = np.where(torso_keep, fg_a, 0).astype(np.uint8)
        t_crop = tight_crop_layer(
            {"name": f"pose_{pose_key}_torso", "x": 0, "y": 0, "w": canvas_w, "h": canvas_h, "rgba": np.dstack([im_p_u8, torso_a])},
            alpha_thresh=32, pad=6, denoise_alpha=10,
        )
        if t_crop:
            results.append({
                "pose": pose_key,
                "side": "center",
                "placement": "torso",
                "pivot": skeleton.get("spine", [body_cx, by + bh * 0.6]),
                "part": t_crop,
            })

        # Check if hand touches chin/neck in front of face (e.g. think pose!) -> extract clean 'over_head' chin-hand patch
        # Since over_head renders right BEFORE mouth & eyes, no harsh rectangular mouth_protect bite is needed!
        mcx = mouth_center[0] if mouth_center else (fx + fw * 0.5)
        mcy = mouth_center[1] if mouth_center else (fy + fh * 0.80)
        upper_face_protect = ys_grid < (mcy + 4)
        chin_zone = (xs_grid >= fx - 24) & (xs_grid <= fx + fw + 24) & (ys_grid >= mcy + 2) & (ys_grid <= by + 95)
        over_chin_raw = chin_zone & (diff > 22) & (fg_a > 96) & (~upper_face_protect)
        if int(over_chin_raw.sum()) > 350:
            # Remove thin 1-2px dark jaw/hair outline slivers, keep clean solid fingers & wrist!
            oc_clean = np.array(
                Image.fromarray(over_chin_raw.astype(np.uint8) * 255)
                .filter(ImageFilter.MinFilter(3))
                .filter(ImageFilter.MaxFilter(7))
                .filter(ImageFilter.GaussianBlur(1.2)),
                dtype=np.float32,
            ) / 255.0
            oc_clean = np.where(upper_face_protect | (~chin_zone), 0.0, oc_clean)
            oc_a = np.clip(fg_a.astype(np.float32) * oc_clean, 0.0, 255.0).astype(np.uint8)
            oc_crop = tight_crop_layer(
                {"name": f"pose_{pose_key}_overhead", "x": 0, "y": 0, "w": canvas_w, "h": canvas_h, "rgba": np.dstack([im_p_u8, oc_a])},
                alpha_thresh=24, pad=4, denoise_alpha=8,
            )
            if oc_crop:
                results.append({
                    "pose": pose_key,
                    "side": "center",
                    "placement": "over_head",
                    "pivot": skeleton.get("spine", [body_cx, by + bh * 0.6]),
                    "part": oc_crop,
                })
        return results

    # MODE B: Surgical Outer-Arm Swap (for side-presenting, waving, pointing, counting, clenched-fist poses!)
    ys_d, xs_d = np.where((diff > 26) & (fg_a > 64))
    left_px = int((xs_d < body_cx).sum())
    right_px = int((xs_d >= body_cx).sum())
    sides = []
    if left_px > 250:
        sides.append("left")
    if right_px > 250:
        sides.append("right")
    if not sides:
        sides = ["left" if left_px >= right_px else "right"]

    # Exact silhouette masks: anything OUTSIDE body + bottomwear + head/hair is 100% guaranteed solid arm (zero holes!)
    if body_alpha_full is not None:
        body_core = np.array(Image.fromarray((body_alpha_full > 128).astype(np.uint8) * 255).filter(ImageFilter.MinFilter(19))) > 0
        body_outer_raw = body_alpha_full > 64
        body_outer_dil = np.array(Image.fromarray(body_outer_raw.astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(11))) > 0
        body_outer = np.where(ys_grid > (by + bh * 0.52), body_outer_dil, body_outer_raw)
    else:
        body_core = (xs_grid >= bx + 20) & (xs_grid <= bx + bw - 20) & (ys_grid >= by + 10) & (ys_grid <= by + bh - 10)
        body_outer = (xs_grid >= bx) & (xs_grid <= bx + bw) & (ys_grid >= by) & (ys_grid <= by + bh)

    armhole_y = by + bh * 0.50

    for side in sides:
        if side == "left":
            x_edge = bx + 22
            x_fade = bx + 44
            side_mask = np.clip((x_fade - xs_grid) / max(1.0, x_fade - x_edge), 0.0, 1.0)
            pivot = skeleton.get("shoulderL", [bx + 28, by + 120])
        else:
            x_edge = bx + bw - 22
            x_fade = bx + bw - 44
            side_mask = np.clip((xs_grid - x_fade) / max(1.0, x_edge - x_fade), 0.0, 1.0)
            pivot = skeleton.get("shoulderR", [bx + bw - 28, by + 120])

        is_outside_torso = (~body_outer) & (~bot_mask)
        is_shoulder_tuck = (~body_core) & (~bot_mask) & (ys_grid <= armhole_y)
        tuck_fade = np.clip((armhole_y + 12.0 - ys_grid) / 24.0, 0.0, 1.0)
        arm_keep = np.where(is_outside_torso, 1.0, np.where(is_shoulder_tuck, tuck_fade, 0.0)).astype(np.float32)

        head_mask = np.ones((canvas_h, canvas_w), dtype=np.float32)
        head_mask[:min(canvas_h, fy + fh + 18), max(0, fx - 80):min(canvas_w, fx + fw + 80)] = 0.0

        out_a = np.clip(fg_a.astype(np.float32) * side_mask * arm_keep * head_mask, 0.0, 255.0).astype(np.uint8)
        # Keep only largest connected component (the actual arm), discarding any tiny detached hem/trouser specks!
        bin_m = out_a > 32
        if int(bin_m.sum()) > 500:
            H_c, W_c = bin_m.shape
            comp_id = np.zeros((H_c, W_c), dtype=np.int32)
            cid = 0
            best_cid, best_cnt = 0, 0
            ys_b, xs_b = np.where(bin_m)
            for sy0, sx0 in zip(ys_b.tolist(), xs_b.tolist()):
                if comp_id[sy0, sx0] != 0:
                    continue
                cid += 1
                q_c = deque([(sy0, sx0)])
                comp_id[sy0, sx0] = cid
                cnt = 0
                while q_c:
                    cy0, cx0 = q_c.popleft()
                    cnt += 1
                    for ny0, nx0 in ((cy0 - 1, cx0), (cy0 + 1, cx0), (cy0, cx0 - 1), (cy0, cx0 + 1)):
                        if 0 <= ny0 < H_c and 0 <= nx0 < W_c and bin_m[ny0, nx0] and comp_id[ny0, nx0] == 0:
                            comp_id[ny0, nx0] = cid
                            q_c.append((ny0, nx0))
                if cnt > best_cnt:
                    best_cnt, best_cid = cnt, cid
            if best_cid > 0:
                keep_cc = np.array(Image.fromarray((comp_id == best_cid).astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(5))) > 0
                out_a = np.where(keep_cc, out_a, 0).astype(np.uint8)
        rgba = np.dstack([im_p_u8, out_a])
        cropped = tight_crop_layer(
            {"name": f"pose_{pose_key}_{side}", "x": 0, "y": 0, "w": canvas_w, "h": canvas_h, "rgba": rgba},
            alpha_thresh=32, pad=6, denoise_alpha=10,
        )
        if cropped:
            results.append({
                "pose": pose_key,
                "side": side,
                "placement": "arm",
                "pivot": pivot,
                "part": cropped,
            })

    return results


def compile_rig(
    input_path: str,
    out_dir: str,
    split_eyes: bool = True,
    make_preview: bool = False,
    keep_raw_order: bool = False,
    main_img: str = None,
    close_eye_img: str = None,
    open_mouth_img: str = None,
    pose_imgs: list = None,
    register_id: str = None,
    register_name: str = None,
):
    in_p = Path(input_path).resolve()
    out_p = Path(out_dir).resolve()
    layers_dir = out_p / "layers"
    layers_dir.mkdir(parents=True, exist_ok=True)

    if in_p.is_dir():
        canvas_w, canvas_h, raw_layers = load_png_folder(in_p)
        source_type = "png-folder"
    else:
        canvas_w, canvas_h, raw_layers = read_psd_layers(str(in_p))
        source_type = "psd"

    if not raw_layers:
        raise ValueError("未解析到任何有效可見圖層")

    # Locate tightly-cropped face bbox first
    face_box = None
    for lyr in raw_layers:
        role, _ = classify_layer(lyr["name"])
        if role == "face":
            face_box = (lyr["x"], lyr["y"], lyr["w"], lyr["h"])
            break
    if face_box is None:
        face_box = (int(canvas_w * 0.35), int(canvas_h * 0.08), int(canvas_w * 0.30), int(canvas_h * 0.24))

    face_cx = face_box[0] + face_box[2] * 0.5
    face_cy = face_box[1] + face_box[3] * 0.5
    neck_pivot = [round(face_cx, 1), round(face_box[1] + face_box[3] * 0.96, 1)]

    # Classify & optionally split bilateral layers
    classified = []
    eye_boxes = {"left": [], "right": []}
    mouth_box = None
    for raw_idx, lyr in enumerate(raw_layers):
        lcx = lyr["x"] + lyr["w"] * 0.5
        role, side = classify_layer(lyr["name"], layer_cx=lcx, face_cx=face_cx)
        parts = maybe_split_bilateral(lyr, role, side, face_cx) if split_eyes else [(lyr, role, side)]
        for part, p_role, p_side in parts:
            classified.append((raw_idx, part, p_role, p_side))
            if p_role in ("eyewhite", "irides", "eyelash", "eye") and p_side in ("left", "right"):
                eye_boxes[p_side].append((part["x"], part["y"], part["w"], part["h"]))
            if p_role == "mouth" and mouth_box is None:
                mouth_box = (part["x"], part["y"], part["w"], part["h"])

    # Auto-extract real hand-drawn eye_close & mouth_open diff patches if source JPGs are provided
    def union_box(boxes, pad_x=16, pad_y=14):
        x0 = min(b[0] for b in boxes) - pad_x
        y0 = min(b[1] for b in boxes) - pad_y
        x1 = max(b[0] + b[2] for b in boxes) + pad_x
        y1 = max(b[1] + b[3] for b in boxes) + pad_y
        return (x0, y0, x1, y1)

    if main_img and close_eye_img and Path(main_img).exists() and Path(close_eye_img).exists():
        for s_tag in ("left", "right"):
            if eye_boxes[s_tag]:
                roi = union_box(eye_boxes[s_tag], pad_x=14, pad_y=14)
            else:
                ex = face_cx - face_box[2] * 0.22 if s_tag == "left" else face_cx + face_box[2] * 0.22
                ey = face_cy - face_box[3] * 0.04
                roi = (ex - 36, ey - 24, ex + 36, ey + 24)
            patch = extract_diff_patch(main_img, close_eye_img, roi, canvas_w, canvas_h, f"eye_close_{s_tag}", feather=2.6)
            if patch:
                classified.append((900, patch, "eye_close", s_tag))

    if main_img and open_mouth_img and Path(main_img).exists() and Path(open_mouth_img).exists():
        if mouth_box:
            roi = (mouth_box[0] - 20, mouth_box[1] - 14, mouth_box[0] + mouth_box[2] + 20, mouth_box[1] + mouth_box[3] + 26)
        else:
            roi = (face_cx - 42, face_cy + face_box[3] * 0.14, face_cx + 42, face_cy + face_box[3] * 0.42)
        patch = extract_diff_patch(main_img, open_mouth_img, roi, canvas_w, canvas_h, "mouth_open", feather=2.8)
        if patch:
            classified.append((910, patch, "mouth_open", "center"))

    # Auto-recover missing bottomwear from pure-white-background main_img if See-through omitted trousers
    has_bottom = any(item[2] == "bottomwear" for item in classified)
    body_boxes = [(item[1]["x"], item[1]["y"], item[1]["w"], item[1]["h"]) for item in classified if item[2] == "body"]
    if not has_bottom and body_boxes and main_img and Path(main_img).exists():
        bx, by, bw, bh = body_boxes[0]
        y_cut = max(0, by + bh - 26)
        if y_cut < canvas_h - 40:
            im_m = Image.open(main_img).convert("RGB").resize((canvas_w, canvas_h), Image.Resampling.LANCZOS)
            # Restrict to inner torso width so arms/hands are excluded
            x_lo = max(0, bx + int(bw * 0.10))
            x_hi = min(canvas_w, bx + int(bw * 0.90))
            sub = np.array(im_m.crop((x_lo, y_cut, x_hi, canvas_h)), dtype=np.uint8)
            # White background flood/threshold mask (charcoal/dark trousers are far from white)
            dist_white = 255 - sub.min(axis=2)
            alpha = np.clip((dist_white.astype(np.float32) - 14.0) * 14.0, 0, 255).astype(np.uint8)
            if int((alpha > 128).sum()) > 1500:
                rgba_bot = np.dstack([sub, alpha])
                bot_layer = tight_crop_layer({"name": "bottomwear_recovered", "x": x_lo, "y": y_cut, "w": x_hi - x_lo, "h": canvas_h - y_cut, "rgba": rgba_bot})
                if bot_layer:
                    classified.append((895, bot_layer, "bottomwear", "center"))

    # Auto-trim See-through hallucinated inpainted belly/shirt overhang occluded by dark high-waisted trousers in main_img
    if main_img and Path(main_img).exists():
        bot_items = [item for item in classified if item[2] == "bottomwear"]
        body_items = [item for item in classified if item[2] == "body"]
        if bot_items and body_items:
            im_m_rgb = np.array(Image.open(main_img).convert("RGB").resize((canvas_w, canvas_h), Image.Resampling.LANCZOS), dtype=np.uint8)
            bot_p = bot_items[0][1]
            bot_y0 = bot_p["y"]
            for idx_c, item in enumerate(classified):
                if item[2] != "body":
                    continue
                bp = item[1]
                y_ov0 = max(bp["y"], bot_y0)
                y_ov1 = min(bp["y"] + bp["h"], bot_p["y"] + bot_p["h"])
                x_ov0 = max(bp["x"], bot_p["x"])
                x_ov1 = min(bp["x"] + bp["w"], bot_p["x"] + bot_p["w"])
                if y_ov1 > y_ov0 and x_ov1 > x_ov0:
                    rgba = bp["rgba"].copy()
                    b_sub = rgba[y_ov0 - bp["y"]:y_ov1 - bp["y"], x_ov0 - bp["x"]:x_ov1 - bp["x"]]
                    m_sub = im_m_rgb[y_ov0:y_ov1, x_ov0:x_ov1]
                    t_sub = bot_p["rgba"][y_ov0 - bot_p["y"]:y_ov1 - bot_p["y"], x_ov0 - bot_p["x"]:x_ov1 - bot_p["x"]]
                    # Dilate bottomwear alpha by 5px so 1px anti-aliased trouser outline whiskers never survive under the topwear hem!
                    t_dil = np.array(Image.fromarray((t_sub[:, :, 3] > 32).astype(np.uint8) * 255).filter(ImageFilter.MaxFilter(7))) > 0
                    # 1. Where original main_img shows dark trousers & bottomwear covers, trim bright inpainted topwear skin overhang (e.g. woman01)
                    trim_mask = t_dil & (m_sub.max(axis=2) < 138) & (b_sub[:, :, 0] > 165) & (b_sub[:, :, 1] > 135) & (b_sub[:, :, 3] > 0)
                    # 2. If topwear above waist is light-colored (e.g. woman02 white sweater), also trim duplicate dark trousers & edge whiskers below waist!
                    above_y0 = max(0, (bot_y0 - 40) - bp["y"])
                    above_y1 = max(above_y0 + 1, (bot_y0 - 4) - bp["y"])
                    above_band = rgba[above_y0:above_y1]
                    above_op = above_band[above_band[:, :, 3] > 128]
                    if len(above_op) > 200 and float(above_op[:, :3].mean()) > 165.0:
                        color_match = np.abs(b_sub[:, :, :3].astype(np.float32) - t_sub[:, :, :3].astype(np.float32)).mean(axis=2) < 55.0
                        dup_trousers = t_dil & (b_sub[:, :, :3].max(axis=2) < 142) & (color_match | (t_sub[:, :, 3] <= 140)) & (b_sub[:, :, 3] > 0)
                        trim_mask = trim_mask | dup_trousers
                    if int(trim_mask.sum()) > 100:
                        b_sub[trim_mask, 3] = 0
                        rgba[y_ov0 - bp["y"]:y_ov1 - bp["y"], x_ov0 - bp["x"]:x_ov1 - bp["x"]] = b_sub
                        re_cropped = tight_crop_layer({"name": bp["name"], "x": bp["x"], "y": bp["y"], "w": bp["w"], "h": bp["h"], "rgba": rgba})
                        if re_cropped:
                            classified[idx_c] = (item[0], re_cropped, item[2], item[3])

    # Sort layers by canonical Live2D anatomical draw order (fixes See-through Marigold eye-behind-face inversions)
    if not keep_raw_order:
        classified.sort(key=lambda item: (ROLE_DEFAULTS.get(item[2], {"drawOrder": 30})["drawOrder"], item[0]))

    # Clean stale PNGs in layers_dir before writing
    for old_png in layers_dir.glob("*.png"):
        try:
            old_png.unlink()
        except OSError:
            pass

    exported_layers = []
    for order_idx, (_raw_i, part, p_role, p_side) in enumerate(classified, start=1):
        safe_slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", f"{order_idx:02d}_{p_role}_{p_side}").strip("_")
        fname = f"{safe_slug}.png"
        out_rgba = defringe_hair_rgba(part["rgba"]) if p_role in ("front_hair", "back_hair", "side_hair") else part["rgba"]
        Image.fromarray(out_rgba, mode="RGBA").save(layers_dir / fname)

        meta_def = ROLE_DEFAULTS.get(p_role, {"group": "body", "z": 0.0, "physics": 0.1})
        cx = part["x"] + part["w"] * 0.5
        cy = part["y"] + part["h"] * 0.5
        if p_role in ("front_hair", "side_hair", "back_hair", "headwear", "neckwear"):
            pivot = [round(cx, 1), round(part["y"] + part["h"] * 0.12, 1)]
        elif p_role == "sleeves":
            # Shoulder pivot at top-inner edge of arm
            px = part["x"] + part["w"] * (0.72 if p_side == "left" else 0.28)
            pivot = [round(px, 1), round(part["y"] + part["h"] * 0.08, 1)]
        else:
            pivot = [round(cx, 1), round(cy, 1)]

        exported_layers.append({
            "id": safe_slug,
            "name": part["name"],
            "file": f"layers/{fname}",
            "role": p_role,
            "side": p_side,
            "group": meta_def["group"],
            "x": int(part["x"]),
            "y": int(part["y"]),
            "w": int(part["w"]),
            "h": int(part["h"]),
            "pivot": pivot,
            "z": meta_def["z"],
            "physics": meta_def["physics"],
            "order": order_idx,
        })

    def avg_center(boxes, fallback):
        if not boxes:
            return fallback
        xs = [b[0] + b[2] * 0.5 for b in boxes]
        ys = [b[1] + b[3] * 0.5 for b in boxes]
        return [round(sum(xs) / len(xs), 1), round(sum(ys) / len(ys), 1)]

    anchors = {
        "headCenter": [round(face_cx, 1), round(face_cy, 1)],
        "neckPivot": neck_pivot,
        "faceRect": [int(face_box[0]), int(face_box[1]), int(face_box[2]), int(face_box[3])],
        "eyeLeft": avg_center(eye_boxes["left"], [round(face_cx - face_box[2] * 0.22, 1), round(face_cy - face_box[3] * 0.04, 1)]),
        "eyeRight": avg_center(eye_boxes["right"], [round(face_cx + face_box[2] * 0.22, 1), round(face_cy - face_box[3] * 0.04, 1)]),
        "mouthCenter": [round(mouth_box[0] + mouth_box[2] * 0.5, 1), round(mouth_box[1] + mouth_box[3] * 0.5, 1)] if mouth_box else [round(face_cx, 1), round(face_cy + face_box[3] * 0.26, 1)],
    }

    # Build true 12-joint hierarchical body skeleton (Hip -> Spine -> Chest -> Neck -> Head + L/R Shoulder -> Elbow -> Wrist)
    body_lyr = next((l for l in exported_layers if l["role"] == "body"), None)
    neck_lyr = next((l for l in exported_layers if l["role"] == "neck"), None)
    arm_l = next((l for l in exported_layers if l["role"] == "sleeves" and l["side"] == "left"), None)
    arm_r = next((l for l in exported_layers if l["role"] == "sleeves" and l["side"] == "right"), None)
    bot_lyr = next((l for l in exported_layers if l["role"] == "bottomwear"), None)

    bx, by, bw, bh = (body_lyr["x"], body_lyr["y"], body_lyr["w"], body_lyr["h"]) if body_lyr else (int(face_cx - canvas_w * 0.2), int(neck_pivot[1]), int(canvas_w * 0.4), int(canvas_h * 0.55))
    body_cx = round(bx + bw * 0.5, 1)
    # Anchor hip near the lower jacket/waist boundary so long work jackets (like man02) never swing wildly over trousers!
    hip_y = round(min(canvas_h - 40, max((bot_lyr["y"] + 45) if bot_lyr else 0, by + bh * 0.86)), 1)
    neck_base_y = round((neck_lyr["y"] + neck_lyr["h"] * 0.82) if neck_lyr else (by + 42), 1)
    chest_y = round(neck_base_y + (hip_y - neck_base_y) * 0.24, 1)
    spine_y = round(neck_base_y + (hip_y - neck_base_y) * 0.62, 1)

    def measure_arm_joints(arm_meta):
        im_arm = np.array(Image.open(out_p / arm_meta["file"]).convert("RGBA"))
        ah, aw = im_arm.shape[:2]
        def sample_row(frac, fallback_x_ratio):
            ry = min(ah - 1, max(0, int(ah * frac)))
            xs = np.where(im_arm[ry, :, 3] > 128)[0]
            if len(xs) >= 4:
                cx = float(xs.mean())
                span = float(xs[-1] - xs[0])
            else:
                cx = aw * fallback_x_ratio
                span = aw * 0.60
            return [round(arm_meta["x"] + cx, 1), round(arm_meta["y"] + ah * frac, 1)], round(max(18.0, span * 0.56), 1)
        is_l = arm_meta["side"] == "left"
        sh, sh_r_px = sample_row(0.10, 0.68 if is_l else 0.32)
        el, el_r_px = sample_row(0.45, 0.45 if is_l else 0.55)
        wr, wr_r_px = sample_row(0.80, 0.45 if is_l else 0.55)
        arm_meta["pivot"] = sh
        arm_meta["elbow"] = el
        arm_meta["wrist"] = wr
        arm_meta["shoulderRadius"] = sh_r_px
        arm_meta["elbowRadius"] = el_r_px
        arm_meta["wristRadius"] = wr_r_px
        return sh, el, wr

    if arm_l:
        sh_l, el_l, wr_l = measure_arm_joints(arm_l)
    else:
        sh_l = [round(bx + bw * 0.14, 1), chest_y]
        el_l = [round(bx + bw * 0.08, 1), spine_y]
        wr_l = [round(bx + bw * 0.08, 1), hip_y]

    if arm_r:
        sh_r, el_r, wr_r = measure_arm_joints(arm_r)
    else:
        sh_r = [round(bx + bw * 0.86, 1), chest_y]
        el_r = [round(bx + bw * 0.92, 1), spine_y]
        wr_r = [round(bx + bw * 0.92, 1), hip_y]

    skeleton = {
        "hip": [body_cx, hip_y],
        "spine": [body_cx, spine_y],
        "chest": [body_cx, chest_y],
        "neckBase": [round(face_cx, 1), neck_base_y],
        "neckTop": neck_pivot,
        "headTop": [round(face_cx, 1), round(face_box[1], 1)],
        "shoulderL": sh_l,
        "elbowL": el_l,
        "wristL": wr_l,
        "shoulderR": sh_r,
        "elbowR": el_r,
        "wristR": wr_r,
    }

    # Extract optional Live2D Arm Swap (差分腕) & Torso+Arms Swap pose layers
    exported_poses = []
    if pose_imgs and main_img and Path(main_img).exists():
        body_alpha_full = np.zeros((canvas_h, canvas_w), dtype=np.uint8)
        bottom_alpha_full = np.zeros((canvas_h, canvas_w), dtype=np.uint8)
        head_neck_alpha_full = np.zeros((canvas_h, canvas_w), dtype=np.uint8)
        for el in exported_layers:
            if el["role"] == "body":
                im_b = np.array(Image.open(out_p / el["file"]).convert("RGBA"))
                body_alpha_full[el["y"]:el["y"] + el["h"], el["x"]:el["x"] + el["w"]] = np.maximum(
                    body_alpha_full[el["y"]:el["y"] + el["h"], el["x"]:el["x"] + el["w"]], im_b[:, :, 3]
                )
            elif el["role"] == "bottomwear":
                im_t = np.array(Image.open(out_p / el["file"]).convert("RGBA"))
                bottom_alpha_full[el["y"]:el["y"] + el["h"], el["x"]:el["x"] + el["w"]] = np.maximum(
                    bottom_alpha_full[el["y"]:el["y"] + el["h"], el["x"]:el["x"] + el["w"]], im_t[:, :, 3]
                )
            elif el["role"] in ("face", "neck", "ears", "front_hair", "back_hair", "side_hair"):
                im_h = np.array(Image.open(out_p / el["file"]).convert("RGBA"))
                head_neck_alpha_full[el["y"]:el["y"] + el["h"], el["x"]:el["x"] + el["w"]] = np.maximum(
                    head_neck_alpha_full[el["y"]:el["y"] + el["h"], el["x"]:el["x"] + el["w"]], im_h[:, :, 3]
                )
        for spec in pose_imgs:
            if ":" not in spec:
                continue
            p_key, p_path = spec.split(":", 1)
            p_key = p_key.strip()
            p_path = p_path.strip()
            if not p_key or not Path(p_path).exists():
                continue
            extracted = extract_pose_arm_layers(
                main_img, p_key, p_path, canvas_w, canvas_h,
                (bx, by, bw, bh),
                (int(face_box[0]), int(face_box[1]), int(face_box[2]), int(face_box[3])),
                skeleton,
                body_alpha_full=body_alpha_full,
                bottom_alpha_full=bottom_alpha_full,
                head_neck_alpha_full=head_neck_alpha_full,
                mouth_center=anchors.get("mouthCenter"),
            )
            for ex in extracted:
                part = ex["part"]
                p_slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", f"pose_{ex['pose']}_{ex['side']}_{ex['placement']}").strip("_")
                p_fname = f"{p_slug}.png"
                Image.fromarray(part["rgba"], mode="RGBA").save(layers_dir / p_fname)
                exported_poses.append({
                    "id": p_slug,
                    "pose": ex["pose"],
                    "side": ex["side"],
                    "placement": ex["placement"],
                    "file": f"layers/{p_fname}",
                    "x": int(part["x"]),
                    "y": int(part["y"]),
                    "w": int(part["w"]),
                    "h": int(part["h"]),
                    "pivot": ex["pivot"],
                })

    has_real_eye_close = any(l["role"] == "eye_close" for l in exported_layers)
    has_real_mouth_open = any(l["role"] == "mouth_open" for l in exported_layers)
    pose_keys = sorted(set(p["pose"] for p in exported_poses))
    rig_id = register_id or out_p.name
    rig_name = register_name or rig_id
    chest_physics = 1.0 if re.search(r"(woman|female|girl|lady|女)", f"{rig_id} {rig_name}", re.I) else 0.22

    rig = {
        "version": "6.7.0",
        "id": rig_id,
        "name": rig_name,
        "source": str(in_p),
        "sourceType": source_type,
        "width": int(canvas_w),
        "height": int(canvas_h),
        "hasRealEyeClose": has_real_eye_close,
        "hasRealMouthOpen": has_real_mouth_open,
        "chestPhysics": chest_physics,
        "poses": pose_keys,
        "anchors": anchors,
        "skeleton": skeleton,
        "layerCount": len(exported_layers),
        "layers": exported_layers,
        "poseLayers": exported_poses,
    }

    rig_path = out_p / "rig.json"
    rig_path.write_text(json.dumps(rig, ensure_ascii=False, indent=2), encoding="utf-8")

    # Also write zero-CORS rig.js so file:// HTML can load the avatar without fetch() CORS errors
    rig_js_path = out_p / "rig.js"
    rig_js_content = (
        f"/* Auto-generated by psd_to_rig.py (v6.6, zero-CORS file:// compatible, 12-joint FK skeleton) */\n"
        f"(function (root) {{\n"
        f"  root.AVATAR_PRESETS = root.AVATAR_PRESETS || {{}};\n"
        f"  root.AVATAR_PRESETS[{json.dumps(rig_id)}] = {json.dumps(rig, ensure_ascii=False)};\n"
        f"}})(typeof window !== 'undefined' ? window : globalThis);\n"
    )
    rig_js_path.write_text(rig_js_content, encoding="utf-8")

    preview_path = None
    if make_preview:
        comp = Image.new("RGBA", (canvas_w, canvas_h), (242, 239, 230, 255))
        for item in exported_layers:
            if item["role"] in ("eye_close", "mouth_open"):
                continue
            im = Image.open(out_p / item["file"]).convert("RGBA")
            comp.alpha_composite(im, (item["x"], item["y"]))
        draw = ImageDraw.Draw(comp)
        fx, fy, fw, fh = anchors["faceRect"]
        draw.rectangle([fx, fy, fx + fw, fy + fh], outline=(47, 91, 255, 220), width=2)
        # Draw 12-joint body skeleton
        bones = [
            ("hip", "spine"), ("spine", "chest"), ("chest", "neckBase"), ("neckBase", "neckTop"), ("neckTop", "headTop"),
            ("chest", "shoulderL"), ("shoulderL", "elbowL"), ("elbowL", "wristL"),
            ("chest", "shoulderR"), ("shoulderR", "elbowR"), ("elbowR", "wristR"),
        ]
        for a, b in bones:
            pa, pb = skeleton[a], skeleton[b]
            draw.line([pa[0], pa[1], pb[0], pb[1]], fill=(30, 180, 150, 230), width=4)
        for jname, pt in skeleton.items():
            px, py = pt
            draw.ellipse([px - 5, py - 5, px + 5, py + 5], fill=(240, 110, 40, 255), outline=(255, 255, 255, 255))
        for label, pt, col in (
            ("HEAD", anchors["headCenter"], (0, 160, 140, 255)),
            ("EYE_L", anchors["eyeLeft"], (220, 50, 50, 255)),
            ("EYE_R", anchors["eyeRight"], (220, 50, 50, 255)),
            ("MOUTH", anchors["mouthCenter"], (190, 40, 120, 255)),
        ):
            px, py = pt
            draw.ellipse([px - 4, py - 4, px + 4, py + 4], fill=col)
            draw.text((px + 7, py - 6), label, fill=col)
        preview_path = str(out_p / "rig_preview.png")
        comp.save(preview_path)

    if register_id:
        avatars_root = out_p.parent
        rel_dir = out_p.name
        update_avatar_registry(avatars_root, {
            "id": rig_id,
            "name": rig_name,
            "dir": rel_dir,
            "rigJs": f"{rel_dir}/rig.js",
            "rigJson": f"{rel_dir}/rig.json",
            "preview": f"{rel_dir}/rig_preview.png" if preview_path else None,
            "width": int(canvas_w),
            "height": int(canvas_h),
            "layerCount": len(exported_layers),
            "hasRealEyeClose": has_real_eye_close,
            "hasRealMouthOpen": has_real_mouth_open,
            "poses": pose_keys,
        })

    return {
        "ok": True,
        "id": rig_id,
        "name": rig_name,
        "rigJson": str(rig_path),
        "rigJs": str(rig_js_path),
        "previewPng": preview_path,
        "width": canvas_w,
        "height": canvas_h,
        "layerCount": len(exported_layers),
        "hasRealEyeClose": has_real_eye_close,
        "hasRealMouthOpen": has_real_mouth_open,
        "poses": pose_keys,
        "poseLayerCount": len(exported_poses),
        "roles": [l["role"] + ":" + l["side"] for l in exported_layers],
        "anchors": anchors,
    }


def main():
    ap = argparse.ArgumentParser(description="零依賴分層 PSD / PNG 資料夾 → 2.5D 角色骨架編譯器與預設庫註冊工具 (v6.5)")
    ap.add_argument("input", nargs="?", help="來源 .psd 檔或 PNG 圖層資料夾")
    ap.add_argument("--out-dir", default="out/avatar_rig", help="輸出骨架資料夾")
    ap.add_argument("--no-split-eyes", action="store_true", help="停用雙眼／雙眉自動左右拆分")
    ap.add_argument("--keep-raw-order", action="store_true", help="保留原始 PSD 層序（預設自動修正解剖學 Z 序）")
    ap.add_argument("--main-img", default=None, help="原畫基準圖（搭配 --close-eye-img / --open-mouth-img 抽取真實手繪差分）")
    ap.add_argument("--close-eye-img", default=None, help="同機位閉眼差分圖")
    ap.add_argument("--open-mouth-img", default=None, help="同機位張口差分圖")
    ap.add_argument("--pose-img", action="append", default=[], help="同機位原畫手勢差分圖（可重複，格式 poseKey:path.jpg，例：present-left:man01_left_point.jpg）")
    ap.add_argument("--auto-poses", action="store_true", help="自動掃描 --main-img 同資料夾內所有 <prefix>_<pose>.jpg/.png 差分圖")
    ap.add_argument("--register", action="store_true", help="自動註冊至上層目錄之 registry.js 與 catalog.json（零 CORS）")
    ap.add_argument("--id", default=None, help="預設角色 ID（例：man01）")
    ap.add_argument("--name", default=None, help="預設角色顯示名稱（例：男主講 01）")
    ap.add_argument("--preview", action="store_true", help="輸出錨點檢核預覽圖 rig_preview.png")
    ap.add_argument("--make-sample-psd", default=None, help="產生一份標準多圖層測試 PSD（供驗證使用）")
    ap.add_argument("--compact", action="store_true", help="精簡單行 JSON 輸出")
    args = ap.parse_args()

    if args.make_sample_psd:
        write_sample_psd(args.make_sample_psd)
        res = {"ok": True, "samplePsd": str(Path(args.make_sample_psd).resolve())}
        print(json.dumps(res, ensure_ascii=False) if args.compact else json.dumps(res, ensure_ascii=False, indent=2))
        return

    if not args.input:
        ap.print_help()
        sys.exit(1)

    pose_imgs = list(args.pose_img or [])
    if args.auto_poses and args.main_img and Path(args.main_img).exists():
        m_p = Path(args.main_img)
        stem = m_p.stem
        prefix = stem[:-5] if stem.endswith("_main") else stem
        ALIAS_MAP = {
            "hi": "greet",
            "keypoint": "emphasize",
            "left_point": "present-left",
            "right_point": "present-right",
            "left_warning": "warning",
            "right_warning": "warning",
            "warning": "warning",
            "thumbs-up": "thumbs-up",
            "thumbs_up": "thumbs-up",
            "cross-arms": "cross-arms",
            "cross_arms": "cross-arms",
            "think": "think",
            "cheer": "cheer",
            "endure": "endure",
            "shock": "shock",
            "count-1": "count-1",
            "count-2": "count-2",
            "count-3": "count-3",
            "count-4": "count-4",
            "count-5": "count-5",
        }
        seen_keys = {s.split(":", 1)[0].strip() for s in pose_imgs if ":" in s}
        for fp in sorted(m_p.parent.iterdir()):
            if not fp.is_file() or fp.suffix.lower() not in (".jpg", ".jpeg", ".png", ".webp"):
                continue
            if not fp.stem.startswith(prefix + "_"):
                continue
            suffix = fp.stem[len(prefix) + 1:]
            if suffix in ("main", "close_eye", "open_mouth"):
                continue
            p_key = ALIAS_MAP.get(suffix, suffix.replace("_", "-"))
            if p_key not in seen_keys:
                pose_imgs.append(f"{p_key}:{fp}")
                seen_keys.add(p_key)

    res = compile_rig(
        args.input,
        args.out_dir,
        split_eyes=not args.no_split_eyes,
        make_preview=args.preview,
        keep_raw_order=args.keep_raw_order,
        main_img=args.main_img,
        close_eye_img=args.close_eye_img,
        open_mouth_img=args.open_mouth_img,
        pose_imgs=pose_imgs,
        register_id=(args.id or Path(args.out_dir).name) if args.register else args.id,
        register_name=args.name,
    )
    print(json.dumps(res, ensure_ascii=False) if args.compact else json.dumps(res, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
