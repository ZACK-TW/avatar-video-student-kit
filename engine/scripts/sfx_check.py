#!/usr/bin/env python3
"""
sfx_check.py (v6 Phase 3)
音效在場能量與人聲遮蔽驗證：
  - 檢查 events.json 每一筆音效在 [t-0.05, t+0.45] 視窗內是否真的有音訊能量（抓漏觸發／404 靜音）。
  - 若提供 --voice 主軸人聲檔，比對音效相對人聲均方根電平，確保不遮蔽旁白（建議低於人聲 10–12 dB）。
"""

import argparse
import json
import math
import subprocess
import sys
from pathlib import Path

import numpy as np

SR = 48000


def decode_mono(path: Path):
    cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-i", str(path), "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"]
    raw = subprocess.check_output(cmd)
    return np.frombuffer(raw, dtype=np.float32).copy()


def rms_db(chunk: np.ndarray) -> float:
    if chunk.size == 0:
        return -96.0
    val = math.sqrt(float(np.mean(chunk.astype(np.float64) ** 2)) + 1e-12)
    return round(20.0 * math.log10(max(val, 1e-6)), 2)


def main():
    p = argparse.ArgumentParser(description="音效在場能量與人聲遮蔽檢查")
    p.add_argument("--mix", type=Path, required=True, help="音效軌或成片音軌（wav/mp4）")
    p.add_argument("--events", type=Path, required=True, help="events.json（window.EV）")
    p.add_argument("--voice", type=Path, default=None, help="可選：主軸人聲檔（檢查是否遮蔽人聲）")
    p.add_argument("--min-db", type=float, default=-48.0, help="低於此值判為漏觸發 SILENT_FAIL")
    p.add_argument("--max-over-voice-db", type=float, default=-6.0, help="音效不得高於人聲 + 此值（預設須低於人聲 >= 6dB）")
    p.add_argument("--compact", action="store_true")
    p.add_argument("--strict", action="store_true")
    args = p.parse_args()

    mix = decode_mono(args.mix)
    voice = decode_mono(args.voice) if args.voice and args.voice.exists() else None
    voice_db = rms_db(voice) if voice is not None else None

    raw = json.loads(args.events.read_text(encoding="utf-8-sig"))
    events = raw if isinstance(raw, list) else raw.get("events", raw.get("cues", []))

    rows = []
    silent_fails = 0
    mask_warns = 0
    for idx, ev in enumerate(events):
        t = float(ev.get("t", ev.get("time", 0)))
        s0 = max(0, int(round((t - 0.05) * SR)))
        s1 = min(len(mix), int(round((t + 0.45) * SR)))
        db = rms_db(mix[s0:s1])
        status = "OK"
        if db < args.min_db:
            status = "SILENT_FAIL"
            silent_fails += 1
        elif voice_db is not None and db > voice_db + args.max_over_voice_db:
            status = "LOUD_WARN"
            mask_warns += 1
        rows.append({"index": idx, "t": round(t, 3), "kind": ev.get("kind", ev.get("type", "cue")), "rmsDb": db, "status": status})

    ok = silent_fails == 0 and (not args.strict or mask_warns == 0)
    report = {
        "ok": ok,
        "mix": str(args.mix),
        "voiceRmsDb": voice_db,
        "checked": len(rows),
        "silentFails": silent_fails,
        "maskWarns": mask_warns,
        "cues": rows,
    }
    if args.compact:
        print(f"[sfx-check] {'PASS' if ok else 'FAIL'} | cues={len(rows)} | silent_fails={silent_fails} | mask_warns={mask_warns}")
    else:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
