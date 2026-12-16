#!/usr/bin/env python3
"""
music_loops.py (v6.9)
Adapted from Win-Hao/knowledge-video (MIT License).
純 NumPy + FFmpeg：依每小節對數頻譜餘弦相似度，找出音樂可「無縫重複（拉長）」或「無縫裁切（縮短）」的小節區間。
相似度 > 0.99 搭配 20ms crossfade 通常人耳完全無縫。
"""

import argparse
import json
import subprocess
from pathlib import Path

import numpy as np

SR = 22050


def find_loops(audio: Path, beats_json: Path, lengths: list[int], lo: int = 2, hi: int = 0, top: int = 4):
    j = json.loads(beats_json.read_text(encoding="utf-8-sig"))
    meter = int(j.get("meter", 4))
    beat_sec = float(j.get("beat_seconds") or (60.0 / float(j["bpm"])))
    bar_len = meter * beat_sec
    bars = j.get("bars") or []
    starts = [float(b["start"]) for b in bars]
    if not starts:
        raise ValueError("beats.json 缺少 bars 欄位，請先用新版 beat_sync.py 重新分析。")

    pcm = subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", str(audio),
        "-ac", "1", "-ar", str(SR), "-f", "f32le", "-",
    ])
    x = np.frombuffer(pcm, dtype=np.float32)

    feats = []
    hann = np.hanning(2048).astype(np.float32)
    for s in starts:
        seg = x[int(s * SR):int((s + bar_len) * SR)]
        if len(seg) < 4096:
            feats.append(None)
            continue
        win = np.lib.stride_tricks.sliding_window_view(seg, 2048)[::512] * hann
        f = np.log1p(np.abs(np.fft.rfft(win, axis=1))).mean(0)
        norm = float(np.linalg.norm(f))
        feats.append(f / norm if norm > 0 else None)

    n = len(starts)
    hi_bar = hi if hi > 0 else n - 1

    def sim(p: int, q: int) -> float:
        if not (1 <= p <= n and 1 <= q <= n) or feats[p - 1] is None or feats[q - 1] is None:
            return 0.0
        return float(feats[p - 1] @ feats[q - 1])

    results = []
    for L in lengths:
        cands = sorted(
            ((sim(b, s - 1), s, b) for b in range(lo, hi_bar + 1) for s in [b - L + 1] if s >= lo),
            reverse=True,
        )[:top]
        results.append({
            "bars": L,
            "durationSec": round(L * bar_len, 2),
            "candidates": [{"fromBar": s, "toBar": b, "span": f"{s}-{b}", "similarity": round(v, 4)} for v, s, b in cands],
        })

    return {"ok": True, "barCount": n, "barSeconds": round(bar_len, 4), "spans": results}


def main():
    ap = argparse.ArgumentParser(description="尋找配樂可無縫重複或裁切的小節區間（純 NumPy + FFmpeg）")
    ap.add_argument("audio", type=Path)
    ap.add_argument("beats_json", type=Path)
    ap.add_argument("--len", type=int, nargs="+", default=[4, 8, 12, 16], help="候選小節長度列表")
    ap.add_argument("--from", dest="lo", type=int, default=2, help="起始允許小節（1-based）")
    ap.add_argument("--to", dest="hi", type=int, default=0, help="結束允許小節（預設倒數第 2 小節）")
    ap.add_argument("--top", type=int, default=4)
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--compact", action="store_true")
    args = ap.parse_args()

    res = find_loops(args.audio, args.beats_json, args.len, args.lo, args.hi, args.top)
    if args.json:
        print(json.dumps(res, ensure_ascii=False, indent=None if args.compact else 2))
    else:
        print(f"{res['barCount']} bars, 1 bar = {res['barSeconds']}s (1-based inclusive):")
        for sp in res["spans"]:
            cstr = "  ".join(f"{c['span']} ({c['similarity']:.4f})" for c in sp["candidates"])
            print(f"  {sp['bars']:>3} bars ({sp['durationSec']:5.1f}s), repeat/cut:  {cstr}")


if __name__ == "__main__":
    main()
