#!/usr/bin/env python3
"""
cut_music.py (v6.9)
Adapted from Win-Hao/knowledge-video (MIT License).
純 NumPy + FFmpeg：依指定小節區間（如 --bars 1-16 9-24 25-end）無縫重組配樂 WAV，
每處接縫位於小節線上並套用 20ms 等功率 crossfade，確保輸出節拍網格精確且第 1 小節自 0.000s 起算。
"""

import argparse
import json
import subprocess
from pathlib import Path

import numpy as np

SR = 48000


def rebuild_music(audio: Path, beats_json: Path, bar_specs: list[str], out_path: Path, fade_ms: float = 20.0):
    j = json.loads(beats_json.read_text(encoding="utf-8-sig"))
    meter = int(j.get("meter", 4))
    beat_sec = float(j.get("beat_seconds") or (60.0 / float(j["bpm"])))
    bar_len = meter * beat_sec
    d0 = float(j.get("first_downbeat") if j.get("first_downbeat") is not None else j.get("phaseSec", 0.0))

    raw = subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", str(audio),
        "-ac", "2", "-ar", str(SR), "-f", "f32le", "-",
    ])
    x = np.frombuffer(raw, dtype=np.float32).reshape(-1, 2)

    def bar_t(k: int) -> float:
        return d0 + (k - 1) * bar_len

    X = max(1, int(fade_ms / 2000.0 * SR))
    out, prev_end = [], None
    for spec in bar_specs:
        s_str, e_str = spec.split("-")
        i0 = max(0, int(round(bar_t(int(s_str)) * SR)))
        i1 = len(x) if e_str.lower() == "end" else min(len(x), int(round(bar_t(int(e_str) + 1) * SR)))
        if i1 <= i0:
            raise ValueError(f"無效小節區間：{spec}")
        seg = x[i0:i1].copy()
        if out and len(out[-1]) >= X and len(seg) >= X:
            w = np.linspace(0.0, np.pi / 2.0, 2 * X, dtype=np.float32)[:, None]
            tail_ext = x[prev_end:min(len(x), prev_end + X)]
            if len(tail_ext) < X:
                tail_ext = np.pad(tail_ext, ((0, X - len(tail_ext)), (0, 0)))
            head_ext = x[max(0, i0 - X):i0]
            if len(head_ext) < X:
                head_ext = np.pad(head_ext, ((X - len(head_ext), 0), (0, 0)))
            tail = np.concatenate([out[-1][-X:], tail_ext])
            head = np.concatenate([head_ext, seg[:X]])
            out[-1] = out[-1][:-X]
            seg = np.concatenate([tail * np.cos(w) + head * np.sin(w), seg[X:]])
        out.append(seg)
        prev_end = i1

    y = np.concatenate(out, axis=0)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "ffmpeg", "-v", "error", "-y",
            "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "-",
            "-c:a", "pcm_s16le", str(out_path),
        ],
        input=y.astype(np.float32).tobytes(),
        check=True,
    )
    return {"ok": True, "out": str(out_path), "durationSec": round(len(y) / SR, 3), "barSeconds": round(bar_len, 4)}


def main():
    ap = argparse.ArgumentParser(description="依小節區間無縫重組配樂 WAV（保持節拍網格精確）")
    ap.add_argument("audio", type=Path)
    ap.add_argument("beats_json", type=Path)
    ap.add_argument("--bars", nargs="+", required=True, help="小節區間列表，例如 1-16 9-24 25-end")
    ap.add_argument("-o", "--out", type=Path, required=True)
    ap.add_argument("--fade-ms", type=float, default=20.0)
    ap.add_argument("--compact", action="store_true")
    args = ap.parse_args()

    res = rebuild_music(args.audio, args.beats_json, args.bars, args.out, args.fade_ms)
    if args.compact:
        print(f"[music-cut] OK | out={res['out']} | dur={res['durationSec']}s | bar={res['barSeconds']}s")
    else:
        print(json.dumps(res, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
