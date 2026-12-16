#!/usr/bin/env python3
"""
beat_sync.py (v6.9)
零第三方套件依賴（僅 NumPy + FFmpeg）的專業 BGM 節拍網格、三分類鼓點與渲後回測分析器。
升級特色（參考 video-shotcraft & knowledge-video 方法論，純 NumPy + FFmpeg 獨立實作）：
  1. 最小二乘直線擬合（t_i = t0 + i*T）求精確 BPM 與相位，並回報最大殘差（ms）與 0.5x/1x/2x 倍速歧義檢驗。
  2. 分頻段三分類鼓點偵測：
     - kick  (40–160 Hz)  → 衝擊／大 slam 候選（全片建議 <= 3 處）
     - snare (150–500 Hz + 1–3 kHz) → 切鏡／構圖切換候選
     - hihat (6–11 kHz)   → 每小節微動密度（low / mid / high）
  3. 每小節（bar）響度變化表（支援 music_loops.py 與 cut_music.py 無縫重剪）。
  4. 渲後切點誤差回測（--verify-cuts <project.json> 或 --cut-frames 30,90,150）：驗證所有切點距拍點誤差 <= 3f。
"""

import argparse
import json
import subprocess
from pathlib import Path

import numpy as np

SR = 22050


def decode_mono(path: Path) -> np.ndarray:
    cmd = [
        "ffmpeg", "-hide_banner", "-loglevel", "error",
        "-i", str(path), "-ac", "1", "-ar", str(SR), "-f", "f32le", "-",
    ]
    raw = subprocess.check_output(cmd)
    return np.frombuffer(raw, dtype=np.float32).copy()


def _stft_mag(sig: np.ndarray, win: int = 1024, hop: int = 512):
    n_frames = max(1, (len(sig) - win) // hop)
    hann = np.hanning(win).astype(np.float32)
    frames = np.lib.stride_tricks.sliding_window_view(sig, win)[::hop][:n_frames]
    mag = np.abs(np.fft.rfft(frames * hann, axis=1))
    freqs = np.fft.rfftfreq(win, d=1.0 / SR)
    return mag, freqs, SR / hop


def _band_flux(mag: np.ndarray, freqs: np.ndarray, lo: float, hi: float) -> np.ndarray:
    mask = (freqs >= lo) & (freqs <= hi)
    if not np.any(mask):
        return np.zeros(mag.shape[0], dtype=np.float32)
    sub = mag[:, mask]
    diff = np.diff(sub, axis=0, prepend=sub[:1])
    flux = np.sum(np.maximum(diff, 0.0), axis=1).astype(np.float32)
    mx = float(np.max(flux))
    return flux / (mx + 1e-8)


def _best_phase_and_score(env: np.ndarray, env_sr: float, dur: float, beat_sec: float):
    best_phase, best_score = 0.0, -1.0
    steps = 32
    for step in range(steps):
        ph = beat_sec * (step / steps)
        times = np.arange(ph, dur, beat_sec)
        idxs = np.clip(np.round(times * env_sr).astype(int), 0, len(env) - 1)
        score = float(np.mean(env[idxs])) if len(idxs) else 0.0
        if score > best_score:
            best_score, best_phase = score, ph
    return best_phase, best_score


def _refine_grid_lsq(flux: np.ndarray, env_sr: float, dur: float, init_phase: float, init_beat_sec: float):
    """Snap grid points to local onset peaks within ±12% beat window and fit t_i = t0 + i*T via least squares."""
    win_frames = max(1, int(round(init_beat_sec * 0.12 * env_sr)))
    xs, ys = [], []
    t = init_phase
    i = 0
    while t < dur:
        c = int(round(t * env_sr))
        lo = max(0, c - win_frames)
        hi = min(len(flux), c + win_frames + 1)
        if hi > lo:
            local = flux[lo:hi]
            pk = lo + int(np.argmax(local))
            if flux[pk] > float(np.mean(flux) + 0.35 * np.std(flux)):
                xs.append(i)
                ys.append(pk / env_sr)
        t += init_beat_sec
        i += 1
    if len(xs) >= 6:
        idx_arr = np.array(xs, dtype=np.float64)
        t_arr = np.array(ys, dtype=np.float64)
        A = np.vstack([idx_arr, np.ones_like(idx_arr)]).T
        (T, t0), *_ = np.linalg.lstsq(A, t_arr, rcond=None)
        if 0.25 <= T <= 1.2:
            residuals_ms = np.abs(t_arr - (t0 + idx_arr * T)) * 1000.0
            # Wrap t0 into [0, T)
            t0 = float(t0 % T)
            return float(T), float(t0), float(np.percentile(residuals_ms, 90))
    return float(init_beat_sec), float(init_phase), 0.0


def analyze_beats(sig: np.ndarray, fps: int = 30, meter: int = 4):
    dur = len(sig) / SR
    mag, freqs, env_sr = _stft_mag(sig, win=1024, hop=512)

    # Full-band spectral flux + 3 drum frequency bands
    diff_all = np.diff(mag, axis=0, prepend=mag[:1])
    flux = np.sum(np.maximum(diff_all, 0.0), axis=1).astype(np.float32)
    flux = flux / (float(np.max(flux)) + 1e-8)

    kick_env = _band_flux(mag, freqs, 40.0, 160.0)
    snare_body = _band_flux(mag, freqs, 150.0, 500.0)
    snare_snap = _band_flux(mag, freqs, 1000.0, 3000.0)
    snare_env = np.sqrt(snare_body * snare_snap)
    if float(np.max(snare_env)) > 0:
        snare_env = snare_env / float(np.max(snare_env))
    hihat_env = _band_flux(mag, freqs, 6000.0, 10800.0)

    # Autocorrelation tempo estimation in 70..165 BPM
    centered = flux - np.mean(flux)
    ac = np.correlate(centered, centered, mode="full")[len(flux) - 1:]
    min_lag = max(1, int(round(env_sr * 60.0 / 165.0)))
    max_lag = min(len(ac) - 1, int(round(env_sr * 60.0 / 70.0)))
    best_lag = min_lag + int(np.argmax(ac[min_lag:max_lag + 1])) if max_lag > min_lag else max(1, int(round(env_sr * 0.5)))
    raw_bpm = 60.0 * env_sr / best_lag

    # 0.5x / 1x / 2x octave disambiguation scored on kick + full flux coverage
    candidates = []
    for mult in (0.5, 1.0, 2.0):
        cand_bpm = raw_bpm * mult
        if 65.0 <= cand_bpm <= 175.0:
            bsec = 60.0 / cand_bpm
            ph, f_sc = _best_phase_and_score(flux, env_sr, dur, bsec)
            _, k_sc = _best_phase_and_score(kick_env, env_sr, dur, bsec)
            # Slight preference for 90-145 BPM sweet spot
            prior = 1.05 if 88.0 <= cand_bpm <= 148.0 else 0.95
            candidates.append((prior * (0.6 * k_sc + 0.4 * f_sc), cand_bpm, bsec, ph))
    if candidates:
        candidates.sort(key=lambda x: x[0], reverse=True)
        _, _, init_beat_sec, init_phase = candidates[0]
    else:
        init_beat_sec = 60.0 / raw_bpm
        init_phase, _ = _best_phase_and_score(flux, env_sr, dur, init_beat_sec)

    # Least-squares refinement
    beat_sec, best_phase, residual_p90_ms = _refine_grid_lsq(flux, env_sr, dur, init_phase, init_beat_sec)
    bpm = round(60.0 / beat_sec, 2)

    beats = []
    t = best_phase
    bi = 0
    while t < dur:
        idx = min(len(flux) - 1, int(round(t * env_sr)))
        beats.append({
            "beat": bi,
            "bar": bi // meter,
            "inBar": bi % meter,
            "time": round(t, 4),
            "frame": int(round(t * fps)),
            "strength": round(float(flux[idx]), 3),
            "kick": round(float(kick_env[idx]), 3),
            "snare": round(float(snare_env[idx]), 3),
            "hihat": round(float(hihat_env[idx]), 3),
        })
        t += beat_sec
        bi += 1

    # Bar-level RMS loudness & hihat density (compatible with music_loops.py & cut_music.py)
    bar_len = meter * beat_sec
    bars = []
    prev_db = None
    bar_idx = 0
    while best_phase + bar_idx * bar_len < dur:
        bs = best_phase + bar_idx * bar_len
        be = min(dur, bs + bar_len)
        s0, s1 = int(bs * SR), int(be * SR)
        seg = sig[s0:s1]
        rms = float(np.sqrt(np.mean(seg * seg) + 1e-12)) if len(seg) else 1e-6
        db = round(20.0 * float(np.log10(rms)), 2)
        jump = round(db - prev_db, 2) if prev_db is not None else 0.0
        prev_db = db
        e0, e1 = int(bs * env_sr), min(len(hihat_env), max(int(bs * env_sr) + 1, int(be * env_sr)))
        hh_mean = float(np.mean(hihat_env[e0:e1])) if e1 > e0 else 0.0
        hh_lvl = "high" if hh_mean > 0.25 else ("mid" if hh_mean > 0.12 else "low")
        bars.append({
            "bar": bar_idx + 1,
            "start": round(bs, 4),
            "frame": int(round(bs * fps)),
            "rmsDb": db,
            "loudnessJumpDb": jump,
            "hihatDensity": hh_lvl,
        })
        bar_idx += 1

    # Strong transients with drum classification
    thr = float(np.mean(flux) + 1.4 * np.std(flux))
    transients = []
    for i in range(1, len(flux) - 1):
        if flux[i] > thr and flux[i] >= flux[i - 1] and flux[i] >= flux[i + 1]:
            tt = i / env_sr
            if not transients or tt - transients[-1]["time"] > 0.18:
                k_v, s_v, h_v = float(kick_env[i]), float(snare_env[i]), float(hihat_env[i])
                kind = "kick" if (k_v >= s_v and k_v >= h_v) else ("snare" if s_v >= h_v else "hihat")
                transients.append({
                    "time": round(tt, 4),
                    "frame": int(round(tt * fps)),
                    "strength": round(float(flux[i]), 3),
                    "kind": kind,
                })

    # Top 3 slam candidates (kick hits spaced >= 2 bars apart)
    kick_sorted = sorted(beats, key=lambda b: b["kick"], reverse=True)
    slam_candidates = []
    for b in kick_sorted:
        if all(abs(b["beat"] - s["beat"]) >= meter * 2 for s in slam_candidates):
            slam_candidates.append({"beat": b["beat"], "bar": b["bar"] + 1, "time": b["time"], "frame": b["frame"], "kick": b["kick"]})
        if len(slam_candidates) >= 3:
            break
    slam_candidates.sort(key=lambda s: s["beat"])

    return {
        "ok": True,
        "durationSec": round(dur, 3),
        "fps": fps,
        "meter": meter,
        "bpm": bpm,
        "beat_seconds": round(beat_sec, 6),
        "first_downbeat": round(best_phase, 6),
        "phaseSec": round(best_phase, 4),
        "residualP90Ms": round(residual_p90_ms, 2),
        "gridReliable": residual_p90_ms <= 18.0,
        "beatCount": len(beats),
        "barCount": len(bars),
        "slamCandidates": slam_candidates,
        "bars": bars,
        "beats": beats,
        "transients": transients[:200],
    }


def verify_cuts_against_beats(res: dict, cut_frames: list[int], max_err_frames: int = 3):
    beat_frames = np.array([b["frame"] for b in res["beats"]], dtype=np.int32)
    trans_frames = np.array([t["frame"] for t in res["transients"]], dtype=np.int32)
    anchors = np.unique(np.concatenate([beat_frames, trans_frames])) if len(trans_frames) else beat_frames
    details = []
    max_seen = 0
    for cf in cut_frames:
        if cf <= 0:
            continue
        diffs = np.abs(anchors - cf)
        idx = int(np.argmin(diffs))
        err = int(diffs[idx])
        max_seen = max(max_seen, err)
        details.append({
            "cutFrame": cf,
            "nearestAnchorFrame": int(anchors[idx]),
            "errorFrames": err,
            "ok": err <= max_err_frames,
        })
    passed = all(d["ok"] for d in details)
    return {
        "ok": passed,
        "maxErrorFrames": max_seen,
        "thresholdFrames": max_err_frames,
        "checkedCuts": len(details),
        "details": details,
    }


def main():
    p = argparse.ArgumentParser(description="BGM 節拍網格、三分類鼓點與渲後切點回測分析（輸出 beats.json）")
    p.add_argument("audio", type=Path, help="音檔或含音軌影片檔（FFmpeg 支援格式皆可）")
    p.add_argument("--out", type=Path, default=None)
    p.add_argument("--fps", type=int, default=30)
    p.add_argument("--meter", type=int, default=4, help="每小節拍數（預設 4）")
    p.add_argument("--verify-cuts", type=Path, default=None, help="傳入 video.project.json 驗證切點誤差 <= 3f")
    p.add_argument("--cut-frames", type=str, default=None, help="逗號分隔切點幀號，例如 45,90,150")
    p.add_argument("--max-err", type=int, default=3, help="切點允許最大誤差幀數（預設 3f）")
    p.add_argument("--compact", action="store_true")
    args = p.parse_args()

    sig = decode_mono(args.audio)
    res = analyze_beats(sig, args.fps, args.meter)

    cut_frames = []
    if args.verify_cuts:
        proj = json.loads(args.verify_cuts.read_text(encoding="utf-8-sig"))
        cur = 0
        for s in proj.get("shots") or proj.get("scenes") or []:
            if "startFrame" in s:
                cut_frames.append(int(s["startFrame"]))
            else:
                if cur > 0:
                    cut_frames.append(cur)
                cur += int(s.get("frames") or s.get("durationFrames") or round(float(s.get("duration", 3)) * args.fps))
    if args.cut_frames:
        cut_frames.extend(int(x.strip()) for x in args.cut_frames.split(",") if x.strip())

    if cut_frames:
        res["cutVerification"] = verify_cuts_against_beats(res, sorted(set(cut_frames)), args.max_err)

    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(res, ensure_ascii=False, indent=2), encoding="utf-8")

    if args.compact:
        cv = res.get("cutVerification")
        cv_str = f" | cuts_ok={cv['ok']}(maxErr={cv['maxErrorFrames']}f)" if cv else ""
        print(
            f"[beat-sync] OK | bpm={res['bpm']} | phase={res['phaseSec']}s | p90_res={res['residualP90Ms']}ms"
            f" | beats={res['beatCount']} | bars={res['barCount']} | slams={len(res['slamCandidates'])}{cv_str}"
        )
    else:
        print(json.dumps(res, ensure_ascii=False, indent=2))

    if res.get("cutVerification") and not res["cutVerification"]["ok"]:
        raise SystemExit(2)


if __name__ == "__main__":
    main()
