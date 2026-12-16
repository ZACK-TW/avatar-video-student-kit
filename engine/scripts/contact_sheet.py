#!/usr/bin/env python3
"""
contact_sheet.py (v6 Phase 1)
將成片 MP4 或靜幀目錄自動拼裝為 3x4（可調欄列）標註聯絡表，供獨立 Subagent 審片節省約 75% 視覺 Token。
支援：
  - 等距抽樣 + 自動納入 video.project.json / storyboard.json 之每個鏡頭首/中/尾關鍵幀
  - 每格標註幀號、時間碼與鏡頭 ID
  - 轉場動作條模式（--transition-strip）針對每個切點前後各抽 N 幀
"""

import argparse
import json
import math
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


def probe_video(video_path: Path):
    cmd = [
        "ffprobe", "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=width,height,r_frame_rate,nb_frames,duration:format=duration",
        "-of", "json", str(video_path),
    ]
    raw = subprocess.check_output(cmd, text=True)
    data = json.loads(raw)
    st = (data.get("streams") or [{}])[0]
    num, den = (st.get("r_frame_rate") or "30/1").split("/")
    fps = float(num) / max(1.0, float(den))
    dur = float(st.get("duration") or (data.get("format") or {}).get("duration") or 0)
    nb_frames = int(st.get("nb_frames") or round(dur * fps) or 1)
    return {
        "width": int(st.get("width") or 1280),
        "height": int(st.get("height") or 720),
        "fps": fps,
        "duration": dur,
        "frames": nb_frames,
    }


def load_shots(meta_path: Path, fps: float):
    if not meta_path or not meta_path.exists():
        return []
    data = json.loads(meta_path.read_text(encoding="utf-8-sig"))
    shots = []
    if isinstance(data.get("shots"), list):
        cursor = 0
        for i, s in enumerate(data["shots"]):
            sf = int(s.get("startFrame", cursor))
            nf = int(s.get("frames", round(float(s.get("duration", 3)) * fps)))
            shots.append({"id": s.get("id", f"S{i+1:02d}"), "start": sf, "end": sf + max(1, nf)})
            cursor = sf + max(1, nf)
    elif isinstance(data.get("scenes"), list):
        for i, s in enumerate(data["scenes"]):
            sf = int(s.get("startFrame", s.get("from", 0)))
            ef = int(s.get("endFrame", sf + int(s.get("durationFrames", 90))))
            shots.append({"id": s.get("id", f"SC{i+1:02d}"), "start": sf, "end": max(sf + 1, ef)})
    return shots


def select_sample_points(total_frames: int, fps: float, shots: list, count: int, transition_strip: bool):
    pts = []
    if transition_strip and shots:
        for i in range(len(shots) - 1):
            cut = shots[i]["end"]
            for off in (-3, -1, 0, 1, 3):
                f = max(0, min(total_frames - 1, cut + off))
                pts.append((f, f"{shots[i]['id']}->{shots[i+1]['id']} ({off:+d}f)"))
        return pts

    if shots:
        for s in shots:
            mid = (s["start"] + s["end"]) // 2
            near_end = max(s["start"], s["end"] - max(2, int(round(fps * 0.2))))
            pts.append((min(total_frames - 1, s["start"] + 2), f"{s['id']} in"))
            pts.append((min(total_frames - 1, mid), f"{s['id']} mid"))
            pts.append((min(total_frames - 1, near_end), f"{s['id']} out"))
    else:
        n = max(1, count)
        for i in range(n):
            frac = i / max(1, n - 1) if n > 1 else 0.0
            f = min(total_frames - 1, int(round(frac * (total_frames - 1))))
            pts.append((f, f"#{i+1:02d}"))

    # Deduplicate while preserving order
    seen = set()
    uniq = []
    for f, lbl in pts:
        if f not in seen:
            seen.add(f)
            uniq.append((f, lbl))
    return uniq


def extract_frame(video_path: Path, frame_idx: int, fps: float, out_png: Path, tile_w: int):
    t = max(0.0, frame_idx / max(1e-6, fps))
    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-ss", f"{t:.4f}", "-i", str(video_path),
        "-frames:v", "1",
        "-vf", f"scale={tile_w}:-2:flags=lanczos",
        str(out_png),
    ]
    subprocess.run(cmd, check=True)


def render_sheets(images_with_labels, out_path: Path, cols: int, rows: int, tile_w: int, bg_rgb=(24, 26, 30)):
    per_sheet = max(1, cols * rows)
    n_sheets = math.ceil(len(images_with_labels) / per_sheet)
    written = []
    font = ImageFont.load_default()
    pad = 10
    header_h = 26

    for si in range(n_sheets):
        chunk = images_with_labels[si * per_sheet:(si + 1) * per_sheet]
        if not chunk:
            continue
        sample_im = chunk[0][0]
        tw = tile_w
        th = max(1, int(round(sample_im.height * (tw / max(1, sample_im.width)))))
        sheet_rows = min(rows, math.ceil(len(chunk) / cols))
        W = pad + cols * (tw + pad)
        H = pad + sheet_rows * (th + header_h + pad)
        canvas = Image.new("RGB", (W, H), bg_rgb)
        draw = ImageDraw.Draw(canvas)

        for idx, (im, label) in enumerate(chunk):
            r = idx // cols
            c = idx % cols
            x = pad + c * (tw + pad)
            y = pad + r * (th + header_h + pad)
            resized = im.convert("RGB").resize((tw, th), Image.Resampling.LANCZOS)
            canvas.paste(resized, (x, y + header_h))
            draw.rectangle([x, y, x + tw, y + header_h], fill=(38, 41, 48))
            draw.text((x + 8, y + 6), label, fill=(242, 240, 232), font=font)
            draw.rectangle([x, y, x + tw - 1, y + header_h + th - 1], outline=(72, 76, 86), width=1)

        if n_sheets == 1:
            target = out_path
        else:
            target = out_path.with_name(f"{out_path.stem}_{si + 1:02d}{out_path.suffix}")
        target.parent.mkdir(parents=True, exist_ok=True)
        save_kwargs = {"quality": 90} if target.suffix.lower() in (".jpg", ".jpeg") else {}
        canvas.save(target, **save_kwargs)
        written.append(str(target))
    return written


def main():
    p = argparse.ArgumentParser(description="產出 3x4 審片聯絡表拼圖（節省 Subagent 視覺 Token）")
    p.add_argument("--video", type=Path, help="輸入成片 MP4")
    p.add_argument("--frames", type=Path, help="或輸入靜幀圖片目錄")
    p.add_argument("--project", type=Path, help="可選：video.project.json 或 storyboard.json（依鏡界抽樣）")
    p.add_argument("--out", type=Path, required=True, help="輸出圖片路徑（多頁自動加 _01/_02）")
    p.add_argument("--cols", type=int, default=3)
    p.add_argument("--rows", type=int, default=4)
    p.add_argument("--count", type=int, default=12, help="無分鏡檔時的等距抽樣張數")
    p.add_argument("--tile-width", type=int, default=480)
    p.add_argument("--transition-strip", action="store_true", help="改為轉場動作條（每切點前後 -3/-1/0/+1/+3 幀）")
    p.add_argument("--json", action="store_true")
    args = p.parse_args()

    if not args.video and not args.frames:
        p.error("請指定 --video 或 --frames")

    loaded = []
    tmp_dir = None
    try:
        if args.video:
            info = probe_video(args.video)
            shots = load_shots(args.project, info["fps"])
            pts = select_sample_points(info["frames"], info["fps"], shots, args.count, args.transition_strip)
            tmp_dir = Path(tempfile.mkdtemp(prefix="pv-sheet-"))
            for i, (f, tag) in enumerate(pts):
                png = tmp_dir / f"f_{i:04d}.png"
                extract_frame(args.video, f, info["fps"], png, args.tile_width)
                sec = f / max(1e-6, info["fps"])
                mm = int(sec // 60)
                ss = sec % 60
                lbl = f"f{f:05d} | {mm:02d}:{ss:05.2f} | {tag}"
                loaded.append((Image.open(png).copy(), lbl))
        else:
            files = sorted([q for q in args.frames.iterdir() if q.suffix.lower() in (".png", ".jpg", ".jpeg", ".webp")])
            if not files:
                raise SystemExit(f"目錄中無圖片：{args.frames}")
            step = max(1, len(files) // max(1, args.count)) if len(files) > args.count else 1
            for q in files[::step][:args.count]:
                loaded.append((Image.open(q).copy(), q.name))

        written = render_sheets(loaded, args.out, args.cols, args.rows, args.tile_width)
        res = {"ok": True, "tiles": len(loaded), "cols": args.cols, "rows": args.rows, "sheets": written}
        if args.json:
            print(json.dumps(res, ensure_ascii=False, indent=2))
        else:
            print(f"[contact-sheet] OK: {len(loaded)} tiles -> {', '.join(written)}")
    finally:
        if tmp_dir and tmp_dir.exists():
            shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
