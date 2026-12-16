#!/usr/bin/env python3
"""
audio_to_avatar_track.py (v6.4)
零外部套件相依（Python 標準庫 + NumPy + 本機 FFmpeg）之「主軸音訊 → 確定性 Live2D / 2.5D 逐幀表演軌」生成器。

核心輸出（avatar_track.json，每幀一筆純數值，100% 支援任意跳幀確定性算繪）：
  - mouthOpen (0..1)        : 音量包絡平滑口型開合
  - mouthForm (-1..+1)      : 依 FFT 共振峰頻帶能量比推導嘴型寬窄（I/E 偏正、O/U 偏負、A 居中大開）
  - vowel (sil|A|I|U|E|O)   : 近似元音分類
  - headYaw / headPitch / headRoll (-1..+1) : 結合語音節拍與 timing.json 關鍵詞的自然點頭與擺動
  - eyeBlinkL / eyeBlinkR (0..1)            : 確定性自然眨眼（含偶發雙眨與 wink 表情相容）
  - eyeBallX / eyeBallY (-1..+1)            : 視線微移動（直視觀眾與偶爾瞥向側邊圖解）
  - browY (-1..+1)          : 隨語氣重音與表情聯動揚眉
  - breath (0..1)           : 0.28Hz 穩定呼吸週期
  - hairPhysicsX / hairPhysicsY (-1..+1)    : 由頭部加速度預烘焙的阻尼彈簧物理（任意跳幀完全一致！）
  - expression              : neutral | happy | surprised | serious | wink | thinking

用法：
  python scripts/audio_to_avatar_track.py <audioOrVideo> --out avatar_track.json [--timing timing.json] [--fps 30] [--expression neutral] [--seed 7] [--compact]
"""

import argparse
import json
import math
import os
import subprocess
import sys
import tempfile
import wave
from pathlib import Path

import numpy as np


def load_mono_16k(input_path: str):
    """讀取任意音訊或影片為 16kHz 單聲道 float32 (-1..1)。"""
    p = Path(input_path).resolve()
    if not p.exists():
        raise FileNotFoundError(f"找不到音訊來源: {p}")

    tmp_wav = None
    try:
        use_path = p
        need_convert = p.suffix.lower() != ".wav"
        if not need_convert:
            try:
                with wave.open(str(p), "rb") as wf:
                    if wf.getnchannels() != 1 or wf.getframerate() != 16000 or wf.getsampwidth() != 2:
                        need_convert = True
            except Exception:
                need_convert = True

        if need_convert:
            fd, tmp_wav = tempfile.mkstemp(prefix="pv_avtrack_", suffix=".wav")
            os.close(fd)
            r = subprocess.run(
                ["ffmpeg", "-y", "-v", "error", "-i", str(p), "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", tmp_wav],
                capture_output=True, text=True,
            )
            if r.returncode != 0:
                raise RuntimeError(f"FFmpeg 轉檔 16kHz WAV 失敗: {r.stderr}")
            use_path = Path(tmp_wav)

        with wave.open(str(use_path), "rb") as wf:
            sr = wf.getframerate()
            raw = wf.readframes(wf.getnframes())
        samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
        return sr, samples
    finally:
        if tmp_wav and os.path.exists(tmp_wav):
            try:
                os.remove(tmp_wav)
            except OSError:
                pass


def load_word_emphasis(timing_path: str, fps: float, total_frames: int):
    """若提供 Whisper timing.json，標記詞首與較長重點詞位置供頭部點頭與揚眉微調。"""
    impulses = np.zeros(total_frames, dtype=np.float32)
    if not timing_path or not os.path.exists(timing_path):
        return impulses
    with open(timing_path, "r", encoding="utf-8-sig") as f:
        data = json.load(f)
    words = data.get("words") if isinstance(data, dict) else (data if isinstance(data, list) else [])
    last_t = -1.0
    for w in words:
        st = float(w.get("start", w.get("startSec", 0.0)))
        en = float(w.get("end", w.get("endSec", st + 0.2)))
        dur = max(0.05, en - st)
        # Accentuate phrase onset (gap > 0.35s) or longer emphasis words (> 0.45s)
        strength = 0.0
        if st - last_t > 0.35:
            strength = 0.9
        elif dur > 0.45:
            strength = 0.65
        if strength > 0:
            f_idx = int(round(st * fps))
            if 0 <= f_idx < total_frames:
                impulses[f_idx] = max(impulses[f_idx], strength)
        last_t = en
    return impulses


def parse_expression_cues(expr_arg: str, default_expr: str, fps: float, total_frames: int):
    """解析預設表情或外部 JSON 表情時間表 [{startSec, expression}]。"""
    seq = [default_expr] * total_frames
    if not expr_arg or not os.path.exists(expr_arg):
        return seq
    with open(expr_arg, "r", encoding="utf-8-sig") as f:
        cues = json.load(f)
    if isinstance(cues, dict):
        cues = cues.get("expressions", cues.get("cues", []))
    cues = sorted(cues, key=lambda x: float(x.get("startSec", x.get("start", 0.0))))
    for c in cues:
        f0 = max(0, int(round(float(c.get("startSec", c.get("start", 0.0))) * fps)))
        ex = str(c.get("expression", default_expr))
        for i in range(f0, total_frames):
            seq[i] = ex
    return seq


def generate_track(audio_path: str, fps: float = 30.0, timing_path: str = None, default_expr: str = "neutral", expr_cues_path: str = None, seed: int = 7):
    sr, samples = load_mono_16k(audio_path)
    duration = len(samples) / float(sr)
    total_frames = max(1, int(math.ceil(duration * fps)))
    hop = max(1, int(round(sr / fps)))
    win = max(hop * 2, 512)
    hann = np.hanning(win).astype(np.float32)
    freqs = np.fft.rfftfreq(win, d=1.0 / sr)

    band_low = (freqs >= 220) & (freqs < 720)
    band_mid = (freqs >= 720) & (freqs < 1850)
    band_high = (freqs >= 1850) & (freqs < 4200)

    raw_rms = np.zeros(total_frames, dtype=np.float32)
    raw_form = np.zeros(total_frames, dtype=np.float32)
    vowels = ["sil"] * total_frames

    for f in range(total_frames):
        center = int(round((f + 0.5) * sr / fps))
        s0 = max(0, center - win // 2)
        seg = samples[s0:s0 + win]
        if seg.size < win:
            seg = np.pad(seg, (0, win - seg.size))
        rms = float(np.sqrt(np.mean(seg * seg) + 1e-12))
        raw_rms[f] = rms

        spec = np.abs(np.fft.rfft(seg * hann)) ** 2
        e_low = float(np.sum(spec[band_low]) + 1e-12)
        e_mid = float(np.sum(spec[band_mid]) + 1e-12)
        e_high = float(np.sum(spec[band_high]) + 1e-12)
        e_tot = e_low + e_mid + e_high

        r_low = e_low / e_tot
        r_mid = e_mid / e_tot
        r_high = e_high / e_tot

        # Positive form = wide mouth (I / E), Negative form = rounded mouth (U / O), near 0 = open A
        form_val = (r_high * 1.9 + r_mid * 0.35 - r_low * 1.25)
        raw_form[f] = float(np.clip(form_val, -1.0, 1.0))

        if r_high > 0.36:
            vowels[f] = "I"
        elif r_mid > 0.44 and r_low > 0.22:
            vowels[f] = "A"
        elif r_mid > 0.38:
            vowels[f] = "E"
        elif r_low > 0.62:
            vowels[f] = "U"
        else:
            vowels[f] = "O"

    # Normalize RMS with 96th percentile so isolated pops do not squash normal speech
    ref_peak = max(float(np.percentile(raw_rms, 96)), 1e-4)
    noise_floor = max(float(np.percentile(raw_rms, 12)) * 1.15, ref_peak * 0.06)

    mouth_open = np.zeros(total_frames, dtype=np.float32)
    mouth_form = np.zeros(total_frames, dtype=np.float32)
    cur_open = 0.0
    cur_form = 0.0
    for f in range(total_frames):
        target = max(0.0, (float(raw_rms[f]) - noise_floor) / max(ref_peak - noise_floor, 1e-4))
        target = min(1.0, target ** 0.78)
        # Fast attack, smooth release
        alpha_o = 0.62 if target > cur_open else 0.34
        cur_open += (target - cur_open) * alpha_o
        cur_form += (float(raw_form[f]) - cur_form) * 0.40
        mouth_open[f] = cur_open
        mouth_form[f] = cur_form if cur_open > 0.08 else cur_form * 0.2
        if cur_open <= 0.08:
            vowels[f] = "sil"

    # Deterministic emphasis impulses (from timing.json or audio speech onset)
    word_imp = load_word_emphasis(timing_path, fps, total_frames)
    for f in range(2, total_frames):
        if mouth_open[f] > 0.38 and mouth_open[f - 2] < 0.14:
            word_imp[f] = max(word_imp[f], 0.72)

    # Smooth nod envelope driven by emphasis impulses
    nod_env = np.zeros(total_frames, dtype=np.float32)
    v_nod = 0.0
    y_nod = 0.0
    dt = 1.0 / fps
    for f in range(total_frames):
        v_nod += float(word_imp[f]) * 2.8 * dt * fps * 0.16
        acc = -38.0 * y_nod - 9.5 * v_nod
        v_nod += acc * dt
        y_nod += v_nod * dt
        nod_env[f] = float(np.clip(y_nod, -0.8, 0.8))

    # Deterministic blink schedule using seeded RNG
    rng = np.random.default_rng(seed)
    blink_l = np.zeros(total_frames, dtype=np.float32)
    blink_r = np.zeros(total_frames, dtype=np.float32)
    t_next = float(rng.uniform(1.6, 3.2))
    while t_next < duration:
        f_start = int(round(t_next * fps))
        dur_f = max(4, int(round(0.24 * fps)))
        for k in range(dur_f):
            if 0 <= f_start + k < total_frames:
                u = k / max(1, dur_f - 1)
                val = math.sin(u * math.pi) ** 1.3
                blink_l[f_start + k] = max(blink_l[f_start + k], val)
                blink_r[f_start + k] = max(blink_r[f_start + k], val)
        # 18% chance of quick double blink
        t_next += float(rng.uniform(0.32, 0.45)) if rng.random() < 0.18 else float(rng.uniform(2.6, 4.6))

    expr_seq = parse_expression_cues(expr_cues_path, default_expr, fps, total_frames)

    # Head pose, gaze, breath, and pre-baked damped spring hair physics
    head_yaw = np.zeros(total_frames, dtype=np.float32)
    head_pitch = np.zeros(total_frames, dtype=np.float32)
    head_roll = np.zeros(total_frames, dtype=np.float32)
    hair_x = np.zeros(total_frames, dtype=np.float32)
    hair_y = np.zeros(total_frames, dtype=np.float32)

    hx, hvx = 0.0, 0.0
    hy, hvy = 0.0, 0.0
    prev_yaw, prev_pitch = 0.0, 0.0

    frames_out = []
    for f in range(total_frames):
        t = f / fps
        speaking = float(mouth_open[f])
        ex = expr_seq[f]

        yaw = 0.22 * math.sin(t * 0.72 + 0.4) + 0.10 * math.sin(t * 1.45) * (0.4 + 0.6 * speaking)
        pitch = -0.06 + 0.09 * math.sin(t * 0.54) - 0.32 * float(nod_env[f])
        roll = 0.16 * math.sin(t * 0.58 + 1.1) + 0.08 * math.cos(t * 1.12) * speaking
        if ex == "thinking":
            roll += 0.24
            pitch += 0.12
        elif ex == "wink":
            roll -= 0.18

        yaw = float(np.clip(yaw, -1.0, 1.0))
        pitch = float(np.clip(pitch, -1.0, 1.0))
        roll = float(np.clip(roll, -1.0, 1.0))
        head_yaw[f], head_pitch[f], head_roll[f] = yaw, pitch, roll

        # Pre-bake deterministic damped spring physics for hair/ribbons
        vel_yaw = (yaw - prev_yaw) / dt
        vel_pitch = (pitch - prev_pitch) / dt
        prev_yaw, prev_pitch = yaw, pitch

        ax = -34.0 * hx - 6.8 * hvx - vel_yaw * 1.65 - roll * 6.0
        hvx += ax * dt
        hx += hvx * dt
        ay = -38.0 * hy - 7.2 * hvy - vel_pitch * 1.4
        hvy += ay * dt
        hy += hvy * dt
        hair_x[f] = float(np.clip(hx, -1.0, 1.0))
        hair_y[f] = float(np.clip(hy, -1.0, 1.0))

        # Subtle gaze and brow
        eye_x = float(np.clip(0.18 * math.sin(t * 0.46) - yaw * 0.22, -1.0, 1.0))
        eye_y = float(np.clip(0.08 * math.sin(t * 0.62) + (0.28 if ex == "thinking" else 0.0), -1.0, 1.0))
        brow_y = float(np.clip(speaking * 0.35 + float(nod_env[f]) * 0.3 + (0.35 if ex == "surprised" else (-0.35 if ex == "serious" else 0.0)), -1.0, 1.0))
        breath = 0.5 + 0.5 * math.sin(t * 2.0 * math.pi * 0.28)

        bl = float(blink_l[f])
        br = 1.0 if ex == "wink" else float(blink_r[f])

        frames_out.append({
            "f": f,
            "mouthOpen": round(float(mouth_open[f]), 3),
            "mouthForm": round(float(mouth_form[f]), 3),
            "vowel": vowels[f],
            "headYaw": round(yaw, 3),
            "headPitch": round(pitch, 3),
            "headRoll": round(roll, 3),
            "eyeBlinkL": round(bl, 3),
            "eyeBlinkR": round(br, 3),
            "eyeBallX": round(eye_x, 3),
            "eyeBallY": round(eye_y, 3),
            "browY": round(brow_y, 3),
            "breath": round(breath, 3),
            "hairPhysicsX": round(float(hair_x[f]), 3),
            "hairPhysicsY": round(float(hair_y[f]), 3),
            "expression": ex,
        })

    vowel_counts = {}
    for fr in frames_out:
        v = fr["vowel"]
        vowel_counts[v] = vowel_counts.get(v, 0) + 1

    return {
        "version": "6.4.0",
        "source": str(Path(audio_path).resolve()),
        "fps": fps,
        "durationSec": round(duration, 3),
        "frameCount": total_frames,
        "seed": seed,
        "stats": {
            "speakingFrameRatio": round(sum(1 for fr in frames_out if fr["mouthOpen"] > 0.12) / max(1, total_frames), 3),
            "blinkCount": int(sum(1 for i in range(1, total_frames) if frames_out[i]["eyeBlinkL"] > 0.7 and frames_out[i - 1]["eyeBlinkL"] <= 0.7)),
            "vowelCounts": vowel_counts,
        },
        "frames": frames_out,
    }


def main():
    ap = argparse.ArgumentParser(description="零依賴主軸音訊 → 確定性 Live2D / 2.5D 表演軌生成器 (v6.4)")
    ap.add_argument("input", help="主軸人聲音訊或影片檔（WAV / MP3 / M4A / MP4）")
    ap.add_argument("--out", required=True, help="輸出 avatar_track.json 路徑")
    ap.add_argument("--timing", default=None, help="選填 Whisper 字級 timing.json 強化重點詞點頭")
    ap.add_argument("--expressions", default=None, help="選填表情時間表 JSON（[{startSec, expression}]）")
    ap.add_argument("--expression", default="neutral", choices=["neutral", "happy", "surprised", "serious", "wink", "thinking"], help="預設表情")
    ap.add_argument("--fps", type=float, default=30.0, help="目標幀率（預設 30）")
    ap.add_argument("--seed", type=int, default=7, help="確定性眨眼隨機種子")
    ap.add_argument("--compact", action="store_true", help="精簡單行 JSON 摘要輸出")
    args = ap.parse_args()

    track = generate_track(
        args.input,
        fps=args.fps,
        timing_path=args.timing,
        default_expr=args.expression,
        expr_cues_path=args.expressions,
        seed=args.seed,
    )

    out_p = Path(args.out).resolve()
    out_p.parent.mkdir(parents=True, exist_ok=True)
    with open(out_p, "w", encoding="utf-8") as f:
        json.dump(track, f, ensure_ascii=False, indent=2)

    summary = {
        "ok": True,
        "out": str(out_p),
        "fps": track["fps"],
        "durationSec": track["durationSec"],
        "frameCount": track["frameCount"],
        "stats": track["stats"],
    }
    print(json.dumps(summary, ensure_ascii=False) if args.compact else json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
