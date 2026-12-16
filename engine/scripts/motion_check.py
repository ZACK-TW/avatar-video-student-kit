#!/usr/bin/env python3
"""
motion_check.py (v6 Phase 1)
成片節奏雙向體檢：
  1. 防死屏（Anti-Freeze）：以 FFmpeg freezedetect 量測成片所有靜止區間，最長靜止 > --max-freeze（預設 3.0s）標為 FAIL。
  2. 防落位即切（End-Hold Check）：若提供 --project / --storyboard，檢查每鏡末段是否保留足夠穩定閱讀停留（預設 >= 30 幀 / 1.0s，並避開無止境高速晃動）。
"""

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path


def probe_video(video_path: Path):
    cmd = [
        "ffprobe", "-v", "error",
        "-select_streams", "v:0",
        "-show_entries", "stream=r_frame_rate,duration,nb_frames:format=duration",
        "-of", "json", str(video_path),
    ]
    data = json.loads(subprocess.check_output(cmd, text=True))
    st = (data.get("streams") or [{}])[0]
    num, den = (st.get("r_frame_rate") or "30/1").split("/")
    fps = float(num) / max(1.0, float(den))
    dur = float(st.get("duration") or (data.get("format") or {}).get("duration") or 0)
    return fps, dur


def run_freezedetect(video_path: Path, noise: float, min_dur: float):
    cmd = [
        "ffmpeg", "-hide_banner", "-i", str(video_path),
        "-vf", f"freezedetect=n={noise}:d={min_dur}",
        "-f", "null", "-",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    stderr = proc.stderr or ""
    spans = []
    cur_start = None
    for line in stderr.splitlines():
        m_start = re.search(r"freeze_start:\s*([0-9.]+)", line)
        if m_start:
            cur_start = float(m_start.group(1))
        m_end = re.search(r"freeze_end:\s*([0-9.]+)", line)
        m_dur = re.search(r"freeze_duration:\s*([0-9.]+)", line)
        if m_end and cur_start is not None:
            end_t = float(m_end.group(1))
            spans.append({"start": round(cur_start, 3), "end": round(end_t, 3), "duration": round(end_t - cur_start, 3)})
            cur_start = None
        elif m_dur and spans:
            spans[-1]["duration"] = round(float(m_dur.group(1)), 3)
    if cur_start is not None:
        _, dur = probe_video(video_path)
        spans.append({"start": round(cur_start, 3), "end": round(dur, 3), "duration": round(max(0.0, dur - cur_start), 3)})
    return spans


def load_shots(project_path: Path, fps: float):
    if not project_path or not project_path.exists():
        return []
    data = json.loads(project_path.read_text(encoding="utf-8-sig"))
    shots = []
    if isinstance(data.get("shots"), list):
        cursor = 0
        for i, s in enumerate(data["shots"]):
            sf = int(s.get("startFrame", cursor))
            nf = int(s.get("frames", round(float(s.get("duration", 3)) * fps)))
            shots.append({
                "id": s.get("id", f"S{i+1:02d}"),
                "startFrame": sf,
                "endFrame": sf + max(1, nf),
                "enterFrames": int(s.get("enterFrames", 18)),
                "exitFrames": int(s.get("exitFrames", 10)),
            })
            cursor = sf + max(1, nf)
    elif isinstance(data.get("scenes"), list):
        for i, s in enumerate(data["scenes"]):
            sf = int(s.get("startFrame", s.get("from", 0)))
            ef = int(s.get("endFrame", sf + int(s.get("durationFrames", 90))))
            shots.append({
                "id": s.get("id", f"SC{i+1:02d}"),
                "startFrame": sf,
                "endFrame": max(sf + 1, ef),
                "enterFrames": int(s.get("enterFrames", 18)),
                "exitFrames": int(s.get("exitFrames", 10)),
            })
    return shots


def evaluate_end_holds(shots: list, spans: list, fps: float, min_end_hold_frames: int):
    issues = []
    for s in shots:
        shot_frames = s["endFrame"] - s["startFrame"]
        settled_budget = shot_frames - s["enterFrames"] - s["exitFrames"]
        if settled_budget < min_end_hold_frames:
            issues.append({
                "shot": s["id"],
                "severity": "WARN",
                "reason": f"鏡頭可用穩定期僅 {settled_budget}f（< {min_end_hold_frames}f），恐落位即切",
            })
    return issues


def main():
    p = argparse.ArgumentParser(description="成片節奏雙向體檢（最長靜止 <= 3s + 末拍停留 >= 30f）")
    p.add_argument("--video", type=Path, required=True)
    p.add_argument("--project", type=Path, help="可選：video.project.json 或 storyboard.json")
    p.add_argument("--noise", type=float, default=0.003, help="freezedetect 雜訊容許門檻")
    p.add_argument("--min-freeze", type=float, default=0.8, help="開始計入靜止的最短秒數")
    p.add_argument("--max-freeze", type=float, default=3.0, help="超過此秒數判為死屏 FAIL")
    p.add_argument("--min-end-hold", type=int, default=30, help="每鏡末拍建議最短穩定期（幀）")
    p.add_argument("--json", action="store_true")
    p.add_argument("--compact", action="store_true")
    p.add_argument("--strict", action="store_true")
    args = p.parse_args()

    fps, dur = probe_video(args.video)
    spans = run_freezedetect(args.video, args.noise, args.min_freeze)
    longest = max((s["duration"] for s in spans), default=0.0)
    total_frozen = round(sum(s["duration"] for s in spans), 3)
    frozen_ratio = round(total_frozen / max(0.01, dur), 3)
    fail_spans = [s for s in spans if s["duration"] > args.max_freeze]

    shots = load_shots(args.project, fps)
    hold_issues = evaluate_end_holds(shots, spans, fps, args.min_end_hold)

    ok = len(fail_spans) == 0 and (not args.strict or len(hold_issues) == 0)
    report = {
        "ok": ok,
        "video": str(args.video),
        "fps": round(fps, 2),
        "durationSec": round(dur, 2),
        "longestFreezeSec": round(longest, 3),
        "maxAllowedFreezeSec": args.max_freeze,
        "totalFrozenSec": total_frozen,
        "frozenRatio": frozen_ratio,
        "freezeSpans": spans,
        "failSpans": fail_spans,
        "endHoldIssues": hold_issues,
    }

    if args.compact:
        status = "PASS" if ok else "FAIL"
        print(f"[motion-check] {status} | dur={report['durationSec']}s | longest_freeze={report['longestFreezeSec']}s (limit={args.max_freeze}s) | spans={len(spans)} | hold_warns={len(hold_issues)}")
    elif args.json:
        print(json.dumps(report, ensure_ascii=False, indent=2))
    else:
        print(json.dumps(report, ensure_ascii=False, indent=2))

    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
