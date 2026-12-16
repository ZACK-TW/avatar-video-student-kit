"""Check a corrected SRT against the primary audio and map its cues to frames."""

import argparse
from decimal import Decimal, ROUND_CEILING
import json
from pathlib import Path
import re
import subprocess


STAMP = r"(\d{2,}):([0-5]\d):([0-5]\d),(\d{3})"


def milliseconds(parts):
    h, m, s, ms = map(int, parts)
    return ((h * 60 + m) * 60 + s) * 1000 + ms


def read_cues(audio, srt, fps):
    if type(fps) is not int or fps < 1:
        raise ValueError("fps must be a positive integer")
    raw = subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries",
        "stream=duration:format=duration", "-of", "json", str(audio)])
    media = json.loads(raw)
    if not media.get("streams"):
        raise ValueError("Primary audio has no audio stream")
    duration = media["streams"][0].get("duration")
    if duration in (None, "N/A"):
        duration = media["format"].get("duration")
    if duration in (None, "N/A"):
        raise ValueError("Unable to determine the primary audio duration")
    seconds = Decimal(str(duration))
    if not seconds.is_finite() or seconds <= 0:
        raise ValueError("Missing positive audio duration")
    frames = int((seconds*fps).to_integral_value(rounding=ROUND_CEILING))
    cues = []
    for index, block in enumerate(re.split(r"\n[ \t]*\n", srt.read_text(encoding="utf-8-sig").strip()), 1):
        lines = block.splitlines()
        if len(lines) < 3 or lines[0].strip() != str(index):
            raise ValueError(f"Cue {index}: expected index, time range and text")
        match = re.fullmatch(STAMP + r"\s+-->\s+" + STAMP, lines[1].strip())
        if not match:
            raise ValueError(f"Cue {index}: invalid time range")
        start, end = milliseconds(match.groups()[:4]), milliseconds(match.groups()[4:])
        if end <= start or end > int((seconds*1000).to_integral_value(rounding=ROUND_CEILING)):
            raise ValueError(f"Cue {index}: interval outside audio or empty")
        if cues and start < cues[-1]["endMs"]:
            raise ValueError(f"Cue {index}: overlapping speech cues; review the intended subtitle grouping")
        text = "\n".join(lines[2:]).strip()
        first, limit = (start*fps+999)//1000, min(frames, (end*fps+999)//1000)
        if not text or limit <= first:
            raise ValueError(f"Cue {index}: missing text or no visible frame at {fps} fps")
        cues.append(dict(id=index, startMs=start, endMs=end, first=first, limit=limit, text=text))
    return dict(fps=fps, durationFrames=frames, cues=cues)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("audio", type=Path)
    parser.add_argument("srt", type=Path)
    parser.add_argument("--fps", type=int, default=30)
    args = parser.parse_args()
    print(json.dumps(read_cues(args.audio, args.srt, args.fps), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
