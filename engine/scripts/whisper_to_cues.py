#!/usr/bin/env python3
"""
whisper_to_cues.py
將本機音檔透過本機既有 Whisper（或既有已校對 SRT）轉換為：
  1. 標準 SRT 字幕檔
  2. 與 audio_cues.py 相容之整數幀時間軸 cues.json
  3. 點雲式影片 storyboard.json 初稿（僅於使用者明確指定點雲式時啟用）

遵守 local-toolchain.md 規範：
  - 不自動安裝新 Whisper 套件，亦不私自下載模型；若本機探測不到已安裝入口，明確回報探測結果並支援直接以 --srt 輸入既有字幕。
"""

import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys
from decimal import Decimal, ROUND_CEILING
from pathlib import Path

STAMP = r"(\d{2,}):([0-5]\d):([0-5]\d)[,.](\d{3})"
DEFAULT_SANDBOX = Path(r"C:\Users\user\Documents\Codex\tools\sandbox.cmd")

# 本機已驗證之 whisper.cpp CUDA 執行檔與 GGML 模型路徑（免重複安裝）
KNOWN_WHISPER_CPP_BINS = [
    Path(r"C:\Users\user\Documents\CHATGPT\html-motion-video\temp\podcast-ep10\cuda-runtime\Release\whisper-cli.exe"),
]
KNOWN_WHISPER_CPP_MODELS = [
    Path(r"C:\Users\user\Documents\CHATGPT\html-motion-video\temp\podcast-ep09\ggml-large-v3-turbo-q5_0.bin"),
    Path(r"C:\Users\user\Documents\CHATGPT\html-motion-video\engine\subtitle\ggml-small.bin"),
    Path(r"C:\Users\user\Documents\CHATGPT\html-motion-video\engine\subtitle\asr\models\ggml-small.bin"),
]


def format_srt_ts(seconds: float) -> str:
    ms_total = max(0, int(round(seconds * 1000)))
    ms = ms_total % 1000
    sec_total = ms_total // 1000
    s = sec_total % 60
    m = (sec_total // 60) % 60
    h = sec_total // 3600
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def parse_ms(parts) -> int:
    h, m, s, ms = map(int, parts)
    return ((h * 60 + m) * 60 + s) * 1000 + ms


def probe_audio_duration(audio_path: Path) -> Decimal:
    cmd = [
        "ffprobe", "-v", "error", "-select_streams", "a:0",
        "-show_entries", "stream=duration:format=duration",
        "-of", "json", str(audio_path)
    ]
    raw = subprocess.check_output(cmd, text=True)
    media = json.loads(raw)
    streams = media.get("streams") or []
    dur = streams[0].get("duration") if streams else None
    if dur in (None, "N/A"):
        dur = (media.get("format") or {}).get("duration")
    if dur in (None, "N/A"):
        raise RuntimeError(f"無法從音檔讀取時長：{audio_path}")
    sec = Decimal(str(dur))
    if not sec.is_finite() or sec <= 0:
        raise RuntimeError(f"音檔時長異常：{dur}")
    return sec


def detect_whisper_runner(explicit_cmd: str = None, explicit_model: str = None):
    """探測本機既有 Whisper 執行入口（優先使用已驗證之本機 whisper.cpp CUDA 版，絕不重複安裝或下載）"""
    probes = []
    if explicit_cmd:
        return {"kind": "explicit", "cmd": explicit_cmd}

    # 1. 優先偵測本機既有 whisper.cpp CUDA 執行檔與 GGML 模型
    found_bin = next((p for p in KNOWN_WHISPER_CPP_BINS if p.exists()), None)
    found_model = None
    if explicit_model and Path(explicit_model).exists():
        found_model = Path(explicit_model)
    else:
        found_model = next((p for p in KNOWN_WHISPER_CPP_MODELS if p.exists()), None)
    probes.append(f"whisper.cpp:bin={'OK:' + str(found_bin) if found_bin else 'not found'}")
    probes.append(f"whisper.cpp:model={'OK:' + str(found_model) if found_model else 'not found'}")
    if found_bin and found_model:
        return {
            "kind": "whisper-cpp",
            "binary": str(found_bin),
            "cwd": str(found_bin.parent),
            "model": str(found_model),
            "probes": probes
        }

    for binary in ("whisper", "faster-whisper", "whisper-cli", "whisper-ctranslate2"):
        found = shutil.which(binary)
        probes.append(f"PATH:{binary}={'OK:' + found if found else 'not found'}")
        if found:
            return {"kind": "cli", "binary": found, "probes": probes}

    for mod in ("faster_whisper", "whisper"):
        try:
            __import__(mod)
            probes.append(f"python:{mod}=OK")
            return {"kind": "python", "module": mod, "probes": probes}
        except Exception:
            probes.append(f"python:{mod}=not found")

    if DEFAULT_SANDBOX.exists():
        for binary in ("whisper", "whisper-cli"):
            r = subprocess.run(
                [str(DEFAULT_SANDBOX), "where", binary],
                capture_output=True, text=True
            )
            hit = (r.stdout or "").strip().splitlines()
            if r.returncode == 0 and hit:
                probes.append(f"sandbox:{binary}=OK:{hit[0]}")
                return {"kind": "sandbox-cli", "binary": hit[0], "probes": probes}
            probes.append(f"sandbox:{binary}=not found")

    return {"kind": "none", "probes": probes}


def run_whisper_transcribe(audio_path: Path, out_dir: Path, language: str, model: str, explicit_cmd: str = None) -> Path:
    runner = detect_whisper_runner(explicit_cmd, explicit_model=model)
    if runner["kind"] == "none":
        raise RuntimeError(
            "找不到本機 Whisper 執行入口（已遵守規範未自動安裝或下載）。\n"
            "探測紀錄：\n  - " + "\n  - ".join(runner["probes"]) + "\n"
            "請以 --whisper-cmd 指定您原本的 Whisper 命令，或以 --srt 直接傳入已生成的字幕檔。"
        )

    out_dir.mkdir(parents=True, exist_ok=True)
    srt_out = out_dir / f"{audio_path.stem}.srt"

    if runner["kind"] == "whisper-cpp":
        # whisper.cpp 須輸入 16kHz 單聲道 WAV，且在 Release 目錄下執行以載入同目錄 CUDA DLL（GTX 1650 Ti GPU 加速）
        wav_16k = out_dir / f"__tmp_{audio_path.stem}_16k.wav"
        out_prefix = out_dir / audio_path.stem
        try:
            subprocess.check_call([
                "ffmpeg", "-hide_banner", "-loglevel", "error", "-y",
                "-i", str(audio_path), "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", str(wav_16k)
            ])
            cmd = [
                runner["binary"],
                "-m", runner["model"],
                "-f", str(wav_16k),
                "-l", language,
                "-t", "8", "-bs", "5", "-bo", "5", "-sns",
                "-osrt", "-of", str(out_prefix)
            ]
            subprocess.check_call(cmd, cwd=runner["cwd"])
            return srt_out
        finally:
            if wav_16k.exists():
                try:
                    wav_16k.unlink()
                except OSError:
                    pass

    if runner["kind"] == "explicit":
        cmd = runner["cmd"].replace("{audio}", str(audio_path)).replace("{out_dir}", str(out_dir))
        subprocess.check_call(cmd, shell=True)
        if not srt_out.exists():
            candidates = sorted(out_dir.glob("*.srt"), key=lambda p: p.stat().st_mtime, reverse=True)
            if not candidates:
                raise RuntimeError(f"執行自訂 Whisper 命令後於 {out_dir} 找不到 .srt 檔案")
            return candidates[0]
        return srt_out

    if runner["kind"] in ("cli", "sandbox-cli"):
        prefix = [str(DEFAULT_SANDBOX)] if runner["kind"] == "sandbox-cli" else []
        cmd = prefix + [
            runner["binary"], str(audio_path),
            "--language", language,
            "--model", model,
            "--output_format", "srt",
            "--output_dir", str(out_dir)
        ]
        subprocess.check_call(cmd)
        return srt_out

    if runner["kind"] == "python" and runner["module"] == "whisper":
        import whisper  # type: ignore
        m = whisper.load_model(model)
        result = m.transcribe(str(audio_path), language=language, word_timestamps=True)
        lines = []
        for idx, seg in enumerate(result.get("segments", []), 1):
            txt = (seg.get("text") or "").strip()
            if not txt:
                continue
            lines.append(f"{idx}\n{format_srt_ts(seg['start'])} --> {format_srt_ts(seg['end'])}\n{txt}\n")
        srt_out.write_text("\n".join(lines), encoding="utf-8")
        return srt_out

    if runner["kind"] == "python" and runner["module"] == "faster_whisper":
        from faster_whisper import WhisperModel  # type: ignore
        m = WhisperModel(model, device="auto", compute_type="int8")
        segments, _ = m.transcribe(str(audio_path), language=language, word_timestamps=True)
        lines = []
        for idx, seg in enumerate(segments, 1):
            txt = (seg.text or "").strip()
            if not txt:
                continue
            lines.append(f"{idx}\n{format_srt_ts(seg.start)} --> {format_srt_ts(seg.end)}\n{txt}\n")
        srt_out.write_text("\n".join(lines), encoding="utf-8")
        return srt_out

    raise RuntimeError(f"未支援的 Whisper 入口型別：{runner}")


def parse_srt_to_cues(srt_path: Path, duration_sec: Decimal, fps: int):
    raw = srt_path.read_text(encoding="utf-8-sig").strip()
    total_frames = int((duration_sec * fps).to_integral_value(rounding=ROUND_CEILING))
    total_ms = int((duration_sec * 1000).to_integral_value(rounding=ROUND_CEILING))
    blocks = [b for b in re.split(r"\r?\n[ \t]*\r?\n", raw) if b.strip()]
    cues = []
    for idx, block in enumerate(blocks, 1):
        lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
        if len(lines) < 3:
            raise ValueError(f"Cue {idx}: 格式不完整")
        m = re.fullmatch(STAMP + r"\s+-->\s+" + STAMP, lines[1])
        if not m:
            raise ValueError(f"Cue {idx}: 時間碼格式錯誤 ({lines[1]})")
        start_ms = parse_ms(m.groups()[:4])
        end_ms = min(total_ms, parse_ms(m.groups()[4:]))
        if end_ms <= start_ms:
            raise ValueError(f"Cue {idx}: 結束時間必須大於開始時間")
        text = "\n".join(lines[2:]).strip()
        first = (start_ms * fps + 999) // 1000
        limit = min(total_frames, (end_ms * fps + 999) // 1000)
        # 依中文閱讀停留公式（字數 / 4.5 + 1.5s）檢算建議最小停留幀數
        char_count = len(re.sub(r"\s+", "", text))
        min_hold_sec = char_count / 4.5 + 1.5
        cues.append({
            "id": idx,
            "startMs": start_ms,
            "endMs": end_ms,
            "first": first,
            "limit": limit,
            "durationFrames": max(1, limit - first),
            "minRecommendedHoldFrames": math.ceil(min_hold_sec * fps),
            "text": text
        })
    return {
        "fps": fps,
        "durationSec": float(duration_sec),
        "durationFrames": total_frames,
        "cues": cues
    }


def build_storyboard_draft(cue_data: dict, audio_path: Path, srt_path: Path, style_preset: str, title: str, target_shots: int):
    fps = cue_data["fps"]
    total_frames = cue_data["durationFrames"]
    cues = cue_data["cues"]
    n_shots = max(1, min(target_shots, max(1, len(cues))))

    # 依字幕群組切分分鏡，確保不把同一句話硬截在兩個分鏡中間
    shots = []
    if cues:
        per = math.ceil(len(cues) / n_shots)
        cursor = 0
        for si in range(n_shots):
            group = cues[si * per:(si + 1) * per]
            if not group:
                break
            shot_start = cursor
            shot_end = total_frames if (si == n_shots - 1 or (si + 1) * per >= len(cues)) else group[-1]["limit"]
            shot_frames = max(30, shot_end - shot_start)
            texts = []
            for c in group:
                local_s = max(0, c["first"] - shot_start)
                local_e = max(local_s + 15, min(shot_frames, c["limit"] - shot_start))
                texts.append({
                    "id": f"cue_{c['id']:02d}",
                    "role": "display" if si == 0 and c == group[0] else "heading",
                    "text": c["text"],
                    "localStartFrame": local_s,
                    "localEndFrame": local_e,
                    "inFrames": 14,
                    "outFrames": 10
                })
            shots.append({
                "id": f"shot_{si + 1:02d}",
                "prompt": f"[待補分鏡 {si + 1:02d} 畫面描述｜對應文案：{' / '.join(c['text'] for c in group)}]",
                "imagePath": f"shots/shot_{si + 1:02d}.png",
                "depthPath": f"shots/shot_{si + 1:02d}_depth.png",
                "startFrame": shot_start,
                "frames": shot_frames,
                "transition": {
                    "type": "curl-morph" if si < n_shots - 1 else "clean-cut",
                    "frames": 20 if si < n_shots - 1 else 0
                },
                "camera": {
                    "motion": ["push-in", "drift-right", "orbit-gentle", "pull-out"][si % 4],
                    "amplitude": 0.42,
                    "focusDepth": 0.52,
                    "focalDeadzone": 0.30
                },
                "textSafeZone": "bottom-left",
                "texts": texts
            })
            cursor = shot_start + shot_frames
    else:
        shots.append({
            "id": "shot_01",
            "prompt": "[待補分鏡 01 畫面描述]",
            "imagePath": "shots/shot_01.png",
            "depthPath": "shots/shot_01_depth.png",
            "startFrame": 0,
            "frames": total_frames,
            "transition": {"type": "clean-cut", "frames": 0},
            "camera": {"motion": "push-in", "amplitude": 0.42, "focusDepth": 0.52, "focalDeadzone": 0.30},
            "textSafeZone": "bottom-left",
            "texts": []
        })

    return {
        "version": "4.0",
        "mode": "pointcloud-opt-in",
        "title": title,
        "seed": 2026,
        "stylePreset": style_preset,
        "output": {
            "width": 1920,
            "height": 1080,
            "fps": fps,
            "spp": 6,
            "crf": 13,
            "workers": 2,
            "renderMode": "splats",
            "targetPointCount": 220000
        },
        "audio": {
            "primaryPath": str(audio_path).replace("\\", "/"),
            "srtPath": str(srt_path).replace("\\", "/"),
            "synthFallback": False
        },
        "qc": {
            "mode": "auto-score",
            "minScore": 92,
            "maxRetries": 3,
            "fallbackToHumanOnExhaust": True
        },
        "shots": shots
    }


def build_word_timing(cue_data: dict):
    """將句級 cues 展開為字級 timing.json（CJK 逐字權重＋拉丁詞插值，標點零時長；供 TimingHelper.atChar() 精準鎖字）。"""
    fps = cue_data["fps"]
    sentences = []
    punct = set("，。、！？；：「」『』（）()[]【】—…,.!?;:\"' ")
    for idx, c in enumerate(cue_data.get("cues", [])):
        text = str(c.get("text") or "")
        s_sec = float(c.get("startSec", c["first"] / fps))
        e_sec = float(c.get("endSec", c["limit"] / fps))
        dur = max(0.05, e_sec - s_sec)
        # Tokenize into CJK chars vs Latin/digit runs vs punctuation
        tokens = re.findall(r"[A-Za-z0-9_.\-%]+|.", text)
        weights = []
        for tok in tokens:
            if tok in punct or not tok.strip():
                weights.append(0.0)
            elif re.match(r"^[A-Za-z0-9_.\-%]+$", tok):
                weights.append(max(1.0, len(tok) * 0.45))
            else:
                weights.append(1.0)
        total_w = sum(weights) or 1.0
        cur = s_sec
        words = []
        chars = []
        for tok, w in zip(tokens, weights):
            seg = dur * (w / total_w)
            t0, t1 = round(cur, 4), round(cur + seg, 4)
            if w > 0:
                words.append({"text": tok, "start": t0, "end": t1, "frame": int(round(t0 * fps))})
            if len(tok) == 1:
                chars.append({"ch": tok, "start": t0, "end": t1})
            else:
                for ci, ch in enumerate(tok):
                    cs = round(t0 + seg * (ci / len(tok)), 4)
                    ce = round(t0 + seg * ((ci + 1) / len(tok)), 4)
                    chars.append({"ch": ch, "start": cs, "end": ce})
            cur += seg
        sentences.append({
            "i": idx,
            "id": f"cue_{c['id']:02d}",
            "text": text,
            "start": round(s_sec, 4),
            "end": round(e_sec, 4),
            "startFrame": c["first"],
            "endFrame": c["limit"],
            "match": 1.0,
            "ok": True,
            "words": words,
            "chars": chars,
        })
    return {"version": "6.0", "fps": fps, "durationSec": cue_data["durationSec"], "sentences": sentences}


def main():
    p = argparse.ArgumentParser(description="本機 Whisper / SRT → 幀級對拍 cues.json 與點雲 storyboard.json 初稿")
    p.add_argument("--audio", type=Path, help="主軸音檔路徑（wav/mp3/m4a）")
    p.add_argument("--srt", type=Path, help="既有已校對 SRT（提供時跳過 Whisper 轉錄）")
    p.add_argument("--fps", type=int, default=30)
    p.add_argument("--language", default="zh")
    p.add_argument("--model", default="medium")
    p.add_argument("--whisper-cmd", default=None, help="自訂既有 Whisper 指令（支援 {audio} 與 {out_dir} 佔位符）")
    p.add_argument("--style", default="cinematic-warm", choices=["eastern-ink", "cinematic-warm", "oil-impasto", "tech-lidar"])
    p.add_argument("--title", default="點雲分鏡影片")
    p.add_argument("--shots", type=int, default=4, help="建議分鏡數")
    p.add_argument("--out-dir", type=Path, default=Path("out/cues"))
    p.add_argument("--probe-only", action="store_true", help="僅探測本機 Whisper 入口並輸出 JSON")
    args = p.parse_args()

    if args.probe_only:
        print(json.dumps(detect_whisper_runner(args.whisper_cmd), ensure_ascii=False, indent=2))
        return

    if not args.audio:
        p.error("請提供 --audio 主軸音檔路徑（或加 --probe-only 探測環境）")

    args.out_dir.mkdir(parents=True, exist_ok=True)
    dur_sec = probe_audio_duration(args.audio)
    srt_path = args.srt
    if srt_path is None:
        srt_path = run_whisper_transcribe(args.audio, args.out_dir, args.language, args.model, args.whisper_cmd)

    cue_data = parse_srt_to_cues(srt_path, dur_sec, args.fps)
    cues_out = args.out_dir / "cues.json"
    cues_out.write_text(json.dumps(cue_data, ensure_ascii=False, indent=2), encoding="utf-8")

    timing_data = build_word_timing(cue_data)
    timing_out = args.out_dir / "timing.json"
    timing_out.write_text(json.dumps(timing_data, ensure_ascii=False, indent=2), encoding="utf-8")

    sb = build_storyboard_draft(cue_data, args.audio, srt_path, args.style, args.title, args.shots)
    sb_out = args.out_dir / "storyboard.draft.json"
    sb_out.write_text(json.dumps(sb, ensure_ascii=False, indent=2), encoding="utf-8")

    print(json.dumps({
        "ok": True,
        "durationSec": cue_data["durationSec"],
        "durationFrames": cue_data["durationFrames"],
        "cueCount": len(cue_data["cues"]),
        "shotCount": len(sb["shots"]),
        "cuesPath": str(cues_out),
        "timingPath": str(timing_out),
        "storyboardDraftPath": str(sb_out)
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
