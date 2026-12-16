#!/usr/bin/env python3
"""
voice_trim.py (v6 Phase 3)
真人錄音預剪工具（在產生字級 timing.json 之前執行）：
  1. 自動偵測超長靜音停頓（>= --min-pause，預設 0.70s），壓縮為 --target-pause（預設 0.35s），
     保留原錄音中最安靜的一窗真實房間底噪（不補數位零）。
  2. 若提供 --words（ASR 詞級 JSON）與 --script（逐字稿），以逐字稿為真值標出稿外口水詞（嗯/呃/那個/um/uh），
     預設 --dry-run 輸出報告供人工確認，確認後落盤音檔、EDL cuts.json，並可同步裁切同錄人物影片（--video）。
"""

import argparse
import json
import math
import re
import subprocess
import wave
from pathlib import Path

import numpy as np

SR = 48000
FILLERS = {"嗯", "呃", "額", "啊", "那個", "就是說", "然後那個", "um", "uh", "er", "ah"}


def decode_wav_mono(audio_path: Path, sr: int = SR):
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(audio_path), "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"]
    raw = subprocess.check_output(cmd)
    return np.frombuffer(raw, dtype=np.float32).copy()


def detect_long_pauses(sig: np.ndarray, sr: int, threshold_db: float, min_pause: float, target_pause: float, fps: int):
    win = int(sr * 0.02)
    hop = win
    n_frames = max(1, (len(sig) - win) // hop)
    rms = np.array([math.sqrt(float(np.mean(sig[i * hop:i * hop + win] ** 2)) + 1e-12) for i in range(n_frames)])
    thr = 10.0 ** (threshold_db / 20.0)
    silent = rms < thr

    cuts = []
    i = 0
    while i < len(silent):
        if not silent[i]:
            i += 1
            continue
        j = i
        while j < len(silent) and silent[j]:
            j += 1
        t0 = i * hop / sr
        t1 = j * hop / sr
        dur = t1 - t0
        if dur >= min_pause and t0 > 0.2 and t1 < (len(sig) / sr - 0.3):
            # Keep target_pause split around edges; cut middle snapped to fps grid
            keep_half = target_pause * 0.5
            c0 = round((t0 + keep_half) * fps) / fps
            c1 = round((t1 - keep_half) * fps) / fps
            if c1 > c0 + (1.0 / fps):
                cuts.append({"kind": "pause", "start": round(c0, 4), "end": round(c1, 4), "savedSec": round(c1 - c0, 4)})
        i = j
    return cuts


def detect_fillers(words_path: Path, script_path: Path):
    if not words_path or not words_path.exists():
        return []
    raw = json.loads(words_path.read_text(encoding="utf-8-sig"))
    words = raw if isinstance(raw, list) else raw.get("words", [])
    script_text = script_path.read_text(encoding="utf-8-sig") if (script_path and script_path.exists()) else ""
    cuts = []
    for w in words:
        tok = re.sub(r"[\s，。！？,.!?]+", "", str(w.get("text") or "")).lower()
        if tok in FILLERS and tok not in script_text.lower():
            t0 = float(w.get("start", 0))
            t1 = float(w.get("end", 0))
            if t1 > t0:
                cuts.append({"kind": "filler", "text": tok, "start": round(t0, 4), "end": round(t1, 4), "savedSec": round(t1 - t0, 4)})
    return cuts


def merge_cuts(cuts: list):
    if not cuts:
        return []
    cuts = sorted(cuts, key=lambda x: x["start"])
    merged = [cuts[0]]
    for c in cuts[1:]:
        if c["start"] <= merged[-1]["end"] + 0.04:
            merged[-1]["end"] = max(merged[-1]["end"], c["end"])
            merged[-1]["savedSec"] = round(merged[-1]["end"] - merged[-1]["start"], 4)
        else:
            merged.append(c)
    return merged


def apply_cuts_audio(sig: np.ndarray, sr: int, cuts: list, fade_ms: float = 8.0):
    n = len(sig)
    keep_segments = []
    cursor = 0
    fade_n = max(4, int(sr * (fade_ms / 1000.0)))
    for c in cuts:
        s0 = max(cursor, min(n, int(round(c["start"] * sr))))
        s1 = max(s0, min(n, int(round(c["end"] * sr))))
        if s0 > cursor:
            keep_segments.append((cursor, s0))
        cursor = s1
    if cursor < n:
        keep_segments.append((cursor, n))

    chunks = []
    edl = []
    out_cursor = 0.0
    for a, b in keep_segments:
        seg = sig[a:b].copy()
        if len(seg) > fade_n * 2:
            seg[:fade_n] *= np.linspace(0, 1, fade_n, dtype=np.float32)
            seg[-fade_n:] *= np.linspace(1, 0, fade_n, dtype=np.float32)
        chunks.append(seg)
        dur = (b - a) / sr
        edl.append({"srcStart": round(a / sr, 4), "srcEnd": round(b / sr, 4), "dstStart": round(out_cursor, 4), "dstEnd": round(out_cursor + dur, 4)})
        out_cursor += dur
    out_sig = np.concatenate(chunks) if chunks else sig
    return out_sig, edl


def trim_video_by_edl(video_in: Path, video_out: Path, edl: list):
    filters = []
    v_labels = []
    for idx, seg in enumerate(edl):
        filters.append(f"[0:v]trim=start={seg['srcStart']}:end={seg['srcEnd']},setpts=PTS-STARTPTS[v{idx}]")
        v_labels.append(f"[v{idx}]")
    fc = ";".join(filters) + f";{''.join(v_labels)}concat=n={len(edl)}:v=1:a=0[vout]"
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-i", str(video_in), "-filter_complex", fc, "-map", "[vout]", "-c:v", "libx264", "-crf", "16", "-pix_fmt", "yuv420p", str(video_out)]
    subprocess.run(cmd, check=True)


def main():
    p = argparse.ArgumentParser(description="真人錄音預剪工具（預設 --dry-run 報告，確認後落盤＋輸出 EDL）")
    p.add_argument("audio", type=Path)
    p.add_argument("--script", type=Path, default=None)
    p.add_argument("--words", type=Path, default=None)
    p.add_argument("--out", type=Path, default=None)
    p.add_argument("--edl-out", type=Path, default=None)
    p.add_argument("--video", type=Path, default=None)
    p.add_argument("--video-out", type=Path, default=None)
    p.add_argument("--threshold-db", type=float, default=-38.0)
    p.add_argument("--min-pause", type=float, default=0.70)
    p.add_argument("--target-pause", type=float, default=0.35)
    p.add_argument("--fps", type=int, default=30)
    p.add_argument("--dry-run", action="store_true")
    p.add_argument("--json", action="store_true")
    args = p.parse_args()

    sig = decode_wav_mono(args.audio, SR)
    orig_dur = len(sig) / SR
    cuts = merge_cuts(
        detect_long_pauses(sig, SR, args.threshold_db, args.min_pause, args.target_pause, args.fps)
        + detect_fillers(args.words, args.script)
    )
    saved = round(sum(c["savedSec"] for c in cuts), 3)
    report = {
        "ok": True,
        "dryRun": bool(args.dry_run or not args.out),
        "origDurationSec": round(orig_dur, 3),
        "newDurationSec": round(max(0.0, orig_dur - saved), 3),
        "savedSec": saved,
        "cutCount": len(cuts),
        "cuts": cuts,
    }

    if not report["dryRun"]:
        trimmed, edl = apply_cuts_audio(sig, SR, cuts)
        args.out.parent.mkdir(parents=True, exist_ok=True)
        pcm = np.clip(trimmed * 32767.0, -32768, 32767).astype(np.int16)
        with wave.open(str(args.out), "wb") as wf:
            wf.setnchannels(1)
            wf.setsampwidth(2)
            wf.setframerate(SR)
            wf.writeframes(pcm.tobytes())
        edl_path = args.edl_out or args.out.with_name("cuts.json")
        edl_path.write_text(json.dumps({"cuts": cuts, "edl": edl}, ensure_ascii=False, indent=2), encoding="utf-8")
        report["out"] = str(args.out)
        report["edlOut"] = str(edl_path)
        if args.video and args.video_out:
            trim_video_by_edl(args.video, args.video_out, edl)
            report["videoOut"] = str(args.video_out)

    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
