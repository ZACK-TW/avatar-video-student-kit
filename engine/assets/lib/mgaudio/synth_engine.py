#!/usr/bin/env python3
"""
synth_engine.py (v6 Phase 3 — mgaudio 多曲風真實採樣＋程式化合成引擎)
參照 Vincentwei1021/mg-styles-15（MIT License）與 VCSL CC0 真實樂器採樣設計，
整合本製程「精選核心採樣內建 + 外部採樣目錄按需載入（--samples-dir / MGAUDIO_SAMPLES_DIR）」雙軌機制。

支援 5 大曲風配方：chill | club | fun | retro | world
直接讀取 events.json（window.EV）對拍合成 48kHz 立體聲 WAV，並以 FFmpeg loudnorm Master 至 -14 LUFS。
"""

import argparse
import hashlib
import json
import math
import os
import subprocess
import tempfile
import wave
from pathlib import Path

import numpy as np

SR = 48000
BASE_DIR = Path(__file__).resolve().parent
BUILTIN_SAMPLES = BASE_DIR / "samples"

NOTE_MIDI = {
    "C": 0, "C#": 1, "Db": 1, "D": 2, "D#": 3, "Eb": 3, "E": 4,
    "F": 5, "F#": 6, "Gb": 6, "G": 7, "G#": 8, "Ab": 8, "A": 9, "A#": 10, "Bb": 10, "B": 11,
}

# Built-in curated sample map: instrument -> (relative_path, root_midi)
CURATED_MAP = {
    "piano_low": ("piano/GPiano_sus_C3_v2_rr1_Player.flac", 48),
    "piano_mid": ("piano/GPiano_sus_C4_v2_rr1_Player.flac", 60),
    "piano_hi": ("piano/GPiano_sus_G#4_v2_rr1_Player.flac", 68),
    "marimba_mid": ("marimba/Marimba_hit_Outrigger_C4_med_01.flac", 60),
    "marimba_hi": ("marimba/Marimba_hit_Outrigger_G4_med_01.flac", 67),
    "glock": ("glock/glock_medium_C5_01.flac", 72),
    "harp": ("harp/KSHarp_C5_mf1.flac", 72),
    "kalimba": ("kalimba/MBira3_pluck_Main_F4_k3_50_100_rr2.flac", 65),
    "vibes": ("vibraphone/Vibes_hard_C3_v2_rr1_Main.flac", 48),
    "timpani": ("timpani/Timpani1_Hit_v4_rr1_Sum.flac", 40),
    "woodblock": ("woodblock/wood_click_mp.flac", 72),
    "cabasa": ("cabasa/Cabasa1_Hit_rr1_Mid.flac", 72),
    "crash": ("crash/cymbal_crash1_mf1.flac", 72),
    "wineglass": ("wineglass/glass1_D#4_Fast_1_main.flac", 63),
}

GENRES = {
    "chill": {"bpm": 88, "scale": [60, 62, 64, 67, 69, 72, 74], "lead": "piano_mid", "pad": "vibes", "accent": "harp", "perc": "cabasa"},
    "club": {"bpm": 124, "scale": [57, 60, 62, 64, 67, 69, 72], "lead": "marimba_mid", "pad": "piano_low", "accent": "crash", "perc": "woodblock"},
    "fun": {"bpm": 116, "scale": [60, 62, 64, 67, 69, 72, 76], "lead": "marimba_hi", "pad": "kalimba", "accent": "glock", "perc": "woodblock"},
    "retro": {"bpm": 108, "scale": [57, 59, 60, 64, 67, 69, 71], "lead": "vibes", "pad": "piano_low", "accent": "glock", "perc": "cabasa"},
    "world": {"bpm": 96, "scale": [60, 62, 65, 67, 69, 72, 74], "lead": "kalimba", "pad": "harp", "accent": "wineglass", "perc": "timpani"},
}


def decode_audio_to_mono_f32(file_path: Path, sr: int = SR) -> np.ndarray:
    cmd = [
        "ffmpeg", "-hide_banner", "-loglevel", "error",
        "-i", str(file_path), "-ac", "1", "-ar", str(sr), "-f", "f32le", "-",
    ]
    raw = subprocess.check_output(cmd)
    arr = np.frombuffer(raw, dtype=np.float32).copy()
    peak = float(np.max(np.abs(arr))) if arr.size else 1.0
    if peak > 1e-6:
        arr /= peak
    return arr


class SampleBank:
    """精選內建採樣 + 外部目錄按需載入（--samples-dir 或 MGAUDIO_SAMPLES_DIR）"""
    def __init__(self, external_dir: Path = None):
        self.external_dir = external_dir or (Path(os.environ["MGAUDIO_SAMPLES_DIR"]) if os.environ.get("MGAUDIO_SAMPLES_DIR") else None)
        self.cache = {}

    def resolve(self, key: str):
        rel, root_midi = CURATED_MAP[key]
        if self.external_dir:
            ext_path = self.external_dir / rel
            if ext_path.exists():
                return ext_path, root_midi
        local_path = BUILTIN_SAMPLES / rel
        if local_path.exists():
            return local_path, root_midi
        return None, root_midi

    def load(self, key: str):
        if key in self.cache:
            return self.cache[key]
        p, root_midi = self.resolve(key)
        if p is not None:
            data = decode_audio_to_mono_f32(p)
            self.cache[key] = (data, root_midi, str(p))
            return self.cache[key]
        # Deterministic algorithmic fallback if sample file is missing
        t = np.arange(int(SR * 0.8), dtype=np.float32) / SR
        freq = 440.0 * (2.0 ** ((root_midi - 69) / 12.0))
        sig = (np.sin(2 * np.pi * freq * t) + 0.35 * np.sin(4 * np.pi * freq * t)) * np.exp(-t * 4.2)
        self.cache[key] = (sig.astype(np.float32), root_midi, "synth-fallback")
        return self.cache[key]


def pitch_shift(sig: np.ndarray, semitones: float) -> np.ndarray:
    if abs(semitones) < 1e-3 or sig.size < 4:
        return sig
    ratio = 2.0 ** (semitones / 12.0)
    new_len = max(8, int(round(sig.size / ratio)))
    idx = np.linspace(0, sig.size - 1, new_len, dtype=np.float32)
    return np.interp(idx, np.arange(sig.size, dtype=np.float32), sig).astype(np.float32)


def synth_kick(dur=0.22) -> np.ndarray:
    t = np.arange(int(SR * dur), dtype=np.float32) / SR
    f = 135.0 * np.exp(-t * 28.0) + 46.0
    phase = 2.0 * np.pi * np.cumsum(f) / SR
    return (np.sin(phase) * np.exp(-t * 14.0)).astype(np.float32)


def synth_whoosh(dur=0.32, seed=7) -> np.ndarray:
    rng = np.random.default_rng(seed)
    n = int(SR * dur)
    t = np.linspace(0, 1, n, dtype=np.float32)
    noise = rng.standard_normal(n).astype(np.float32)
    # Simple moving-average lowpass for warm swoosh
    k = np.ones(24, dtype=np.float32) / 24.0
    filt = np.convolve(noise, k, mode="same")
    env = np.maximum(0.0, np.sin(np.pi * t)) ** 1.8
    return (filt * env * 0.7).astype(np.float32)


def mix_into(stereo: np.ndarray, sig: np.ndarray, t_sec: float, gain: float = 0.4, pan: float = 0.0):
    start = int(round(t_sec * SR))
    if start >= stereo.shape[0] or sig.size == 0:
        return
    if start < 0:
        sig = sig[-start:]
        start = 0
    end = min(stereo.shape[0], start + sig.size)
    n = end - start
    if n <= 0:
        return
    ang = (np.clip(pan, -1.0, 1.0) + 1.0) * (math.pi / 4.0)
    gl = gain * math.cos(ang)
    gr = gain * math.sin(ang)
    chunk = sig[:n]
    stereo[start:end, 0] += chunk * gl
    stereo[start:end, 1] += chunk * gr


def render_genre_score(genre: str, duration: float, events: list, bank: SampleBank, seed: int = 7, bpm_override: float = None):
    cfg = GENRES.get(genre, GENRES["chill"])
    bpm = float(bpm_override or cfg["bpm"])
    beat_sec = 60.0 / bpm
    rng = np.random.default_rng(seed)
    n_samples = max(SR, int(round((duration + 0.5) * SR)))
    stereo = np.zeros((n_samples, 2), dtype=np.float32)

    lead_sig, lead_root, lead_src = bank.load(cfg["lead"])
    pad_sig, pad_root, _ = bank.load(cfg["pad"])
    acc_sig, acc_root, _ = bank.load(cfg["accent"])
    perc_sig, _, _ = bank.load(cfg["perc"])
    kick_sig = synth_kick()

    scale = cfg["scale"]
    step = 0
    t = 0.0
    while t < duration - 0.15:
        bar_beat = step % 4
        # Rhythmic pulse
        if genre == "club":
            mix_into(stereo, kick_sig, t, gain=0.45, pan=0.0)
            if bar_beat in (1, 3):
                mix_into(stereo, perc_sig, t + beat_sec * 0.5, gain=0.22, pan=0.25)
        elif genre in ("fun", "retro"):
            if bar_beat in (0, 2):
                mix_into(stereo, kick_sig, t, gain=0.28, pan=0.0)
            mix_into(stereo, perc_sig, t + beat_sec * 0.5, gain=0.18, pan=-0.2 if bar_beat % 2 else 0.2)
        else:
            if bar_beat == 0:
                mix_into(stereo, perc_sig, t, gain=0.14, pan=-0.15)

        # Harmonic pad every bar
        if bar_beat == 0:
            chord_root = scale[(step // 4) % len(scale)]
            for off, pan_v in [(0, -0.35), (7, 0.35)]:
                shifted = pitch_shift(pad_sig, (chord_root + off) - pad_root)
                mix_into(stereo, shifted, t, gain=0.24, pan=pan_v)

        # Melodic motif (deterministic PRNG)
        if genre in ("fun", "club") or bar_beat in (0, 2) or rng.random() > 0.45:
            note = scale[int(rng.integers(0, len(scale)))]
            shifted = pitch_shift(lead_sig, note - lead_root)
            mix_into(stereo, shifted, t, gain=0.28, pan=float(rng.uniform(-0.35, 0.35)))

        t += beat_sec * (0.5 if genre == "fun" else 1.0)
        step += 1

    # Sync picture events (window.EV / cues)
    for idx, ev in enumerate(events or []):
        et = float(ev.get("t", ev.get("time", 0)))
        if et < 0 or et > duration:
            continue
        kind = str(ev.get("kind", ev.get("type", "hit"))).lower()
        if "wipe" in kind or "trans" in kind or "whoosh" in kind:
            mix_into(stereo, synth_whoosh(0.28, seed + idx), max(0.0, et - 0.08), gain=0.36, pan=0.0)
        else:
            note = scale[idx % len(scale)] + 12
            shifted = pitch_shift(acc_sig, note - acc_root)
            mix_into(stereo, shifted, et, gain=0.34, pan=-0.18 if idx % 2 else 0.18)

    # Smooth fade-in/out & soft limiter
    fade_in = min(int(SR * 0.08), n_samples // 4)
    fade_out = min(int(SR * 0.45), n_samples // 3)
    if fade_in > 0:
        stereo[:fade_in] *= np.linspace(0, 1, fade_in, dtype=np.float32)[:, None]
    if fade_out > 0:
        stereo[-fade_out:] *= np.linspace(1, 0, fade_out, dtype=np.float32)[:, None]

    stereo = np.tanh(stereo * 1.15) * 0.88
    return stereo[:int(round(duration * SR))], {"genre": genre, "bpm": bpm, "leadSource": lead_src, "eventsSynced": len(events or [])}


def write_wav_16(path: Path, stereo: np.ndarray, sr: int = SR):
    path.parent.mkdir(parents=True, exist_ok=True)
    stereo = np.nan_to_num(stereo, nan=0.0, posinf=1.0, neginf=-1.0)
    pcm = np.clip(stereo * 32767.0, -32768, 32767).astype(np.int16)
    with wave.open(str(path), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm.tobytes())


def master_lufs(raw_wav: Path, out_wav: Path, target_lufs: float = -14.0):
    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-i", str(raw_wav),
        "-af", f"loudnorm=I={target_lufs}:TP=-1.0:LRA=9",
        "-ar", str(SR), "-ac", "2", "-c:a", "pcm_s16le", str(out_wav),
    ]
    subprocess.run(cmd, check=True)


def main():
    p = argparse.ArgumentParser(description="mgaudio v6 多曲風真實採樣＋程式化配樂合成器（-14 LUFS）")
    p.add_argument("events", nargs="?", type=Path, help="選填：events.json（window.EV 格式）")
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--genre", default="chill", choices=list(GENRES.keys()))
    p.add_argument("--duration", type=float, default=10.0)
    p.add_argument("--bpm", type=float, default=None)
    p.add_argument("--seed", type=int, default=7)
    p.add_argument("--samples-dir", type=Path, default=None, help="外部採樣目錄（優先於內建精選採樣，支援按需擴充）")
    p.add_argument("--no-master", action="store_true")
    p.add_argument("--json", action="store_true")
    args = p.parse_args()

    events = []
    if args.events and args.events.exists():
        raw = json.loads(args.events.read_text(encoding="utf-8-sig"))
        events = raw if isinstance(raw, list) else raw.get("events", raw.get("cues", []))

    bank = SampleBank(args.samples_dir)
    stereo, meta = render_genre_score(args.genre, args.duration, events, bank, args.seed, args.bpm)

    if args.no_master:
        write_wav_16(args.out, stereo)
    else:
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tf:
            tmp = Path(tf.name)
        try:
            write_wav_16(tmp, stereo)
            master_lufs(tmp, args.out)
        finally:
            if tmp.exists():
                tmp.unlink()

    digest = hashlib.sha256(args.out.read_bytes()).hexdigest()[:12]
    res = {"ok": True, "out": str(args.out), "duration": args.duration, "sha256": digest, **meta}
    if args.json:
        print(json.dumps(res, ensure_ascii=False, indent=2))
    else:
        print(f"[mgaudio] OK: {args.out} ({args.genre}, {meta['bpm']} BPM, {args.duration}s, sha={digest})")


if __name__ == "__main__":
    main()
