#!/usr/bin/env python3
"""
headless_pipeline.py
全自動無頭（Headless）宣告式 FFmpeg 影片合成與渲染引擎（零第三方依賴，純 Python 標準庫 + FFmpeg）

功能亮點：
1. 宣告式 JSON 規格驅動（render.spec.json）：AI 只需寫/改 JSON 即可精準微調所有鏡頭、轉場與音訊。
2. 片段級內容雜湊快取（Segment Cache）：局部修改單一鏡頭時，未改動鏡頭直接複用快取，提速 5-10 倍。
3. 多類型輸入混編：frames_dir（WebGL2/Pillow 逐幀 PNG）、video（支援 cutFrom/cutTo 自動變速）、image（支援 Ken Burns 運鏡）、color。
4. FFmpeg xfade 轉場串接 + 廣播級音訊混音（BGM 自動循環、頭尾淡入淡出、Sidechain Ducking 閃避、EBU R128 -14 LUFS 響度標準化）。
5. 自動偵測硬體編碼器（nvenc / qsv / amf）或高品質 libx264，並提供 Raw RGBA Pipe 工具函式與 --dry-run 驗證模式。
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys


def run_cmd(cmd, dry_run=False, check=True):
    cmd_str = " ".join(f'"{c}"' if " " in str(c) else str(c) for c in cmd)
    if dry_run:
        print("[DRY-RUN]", cmd_str)
        return None
    print("[EXEC]", cmd_str)
    return subprocess.run(cmd, check=check)


def detect_encoder(requested="auto", ffmpeg_bin="ffmpeg"):
    if requested == "cpu":
        return "libx264"
    mapping = {"nvenc": "h264_nvenc", "qsv": "h264_qsv", "amf": "h264_amf"}
    if requested in mapping:
        return mapping[requested]
    # auto detect available hardware encoders
    try:
        out = subprocess.check_output([ffmpeg_bin, "-hide_banner", "-encoders"], text=True, stderr=subprocess.DEVNULL)
        for enc in ("h264_nvenc", "h264_qsv", "h264_amf"):
            if enc in out:
                return enc
    except Exception:
        pass
    return "libx264"


def encoder_args(encoder, crf=18, tune_grain=False):
    if encoder == "h264_nvenc":
        return ["-c:v", "h264_nvenc", "-preset", "p5", "-cq", str(crf), "-pix_fmt", "yuv420p"]
    if encoder == "h264_qsv":
        return ["-c:v", "h264_qsv", "-global_quality", str(crf), "-pix_fmt", "yuv420p"]
    if encoder == "h264_amf":
        return ["-c:v", "h264_amf", "-quality", "quality", "-qp_i", str(crf), "-pix_fmt", "yuv420p"]
    args = ["-c:v", "libx264", "-preset", "medium", "-crf", str(crf), "-pix_fmt", "yuv420p"]
    if tune_grain:
        args += ["-tune", "grain"]
    return args


def clip_hash(clip, width, height, fps):
    payload = json.dumps({"clip": clip, "w": width, "h": height, "fps": fps}, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:12]


def build_segment_cmd(clip, out_path, width, height, fps, base_dir, ffmpeg_bin="ffmpeg"):
    """將單一 clip 標準化為同解析度、同幀率的無損/高畫質中間段（支援快取複用）。"""
    ctype = clip["type"]
    dur = float(clip["duration"])
    scale_pad = (
        f"scale={width}:{height}:force_original_aspect_ratio=decrease,"
        f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black,"
        f"fps={fps},setsar=1"
    )
    cmd = [ffmpeg_bin, "-y", "-hide_banner", "-loglevel", "error"]

    if ctype == "color":
        color = clip.get("color", "#14161c")
        cmd += ["-f", "lavfi", "-i", f"color=c={color}:s={width}x{height}:r={fps}:d={dur}"]
        vf = f"fps={fps},setsar=1"
    elif ctype == "image":
        src = str((base_dir / clip["src"]).resolve())
        cmd += ["-loop", "1", "-t", str(dur), "-i", src]
        kb = clip.get("kenBurns")
        if kb:
            z_start = float(kb.get("zoomStart", 1.0))
            z_end = float(kb.get("zoomEnd", 1.08))
            total_frames = max(1, int(round(dur * fps)))
            vf = (
                f"scale={width*2}:{height*2}:force_original_aspect_ratio=increase,"
                f"crop={width*2}:{height*2},"
                f"zoompan=z='{z_start}+({z_end}-{z_start})*on/{total_frames}':"
                f"x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=1:s={width}x{height}:fps={fps},setsar=1"
            )
        else:
            vf = scale_pad
    elif ctype == "frames_dir":
        pattern = str((base_dir / clip["src"]).resolve())
        src_fps = clip.get("sourceFps", fps)
        cmd += ["-framerate", str(src_fps), "-i", pattern, "-t", str(dur)]
        vf = scale_pad
    elif ctype == "video":
        src = str((base_dir / clip["src"]).resolve())
        cut_from = clip.get("cutFrom")
        cut_to = clip.get("cutTo")
        if cut_from is not None:
            cmd += ["-ss", str(cut_from)]
        if cut_to is not None:
            cmd += ["-to", str(cut_to)]
        cmd += ["-i", src]
        # 若指定 cutFrom & cutTo 且長度與 duration 不同，自動變速匹配
        speed_filter = ""
        if cut_from is not None and cut_to is not None and float(cut_to) > float(cut_from):
            src_len = float(cut_to) - float(cut_from)
            if abs(src_len - dur) > 0.02:
                pts_factor = dur / src_len
                speed_filter = f"setpts={pts_factor:.5f}*PTS,"
        vf = f"{speed_filter}{scale_pad},trim=duration={dur},setpts=PTS-STARTPTS"
    else:
        raise ValueError(f"不支援的 clip type: {ctype}")

    # 選填單幕濾鏡（例如暗角、色調微調）
    if clip.get("vignette"):
        vf += ",vignette=PI/5"

    cmd += [
        "-vf", vf,
        "-an",
        "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-pix_fmt", "yuv420p",
        str(out_path)
    ]
    return cmd


def build_final_compose_cmd(spec, seg_paths, out_path, base_dir, encoder, ffmpeg_bin="ffmpeg"):
    """將各幕中間段透過 xfade 轉場串接，並進行雙軌音訊自動閃避與 -14 LUFS 標準化。"""
    clips = spec["clips"]
    width = int(spec.get("width", 1920))
    height = int(spec.get("height", 1080))
    fps = int(spec.get("fps", 30))
    crf = int(spec.get("crf", 18))
    tune_grain = bool(spec.get("tuneGrain", False))

    cmd = [ffmpeg_bin, "-y", "-hide_banner", "-loglevel", "warning"]
    for sp in seg_paths:
        cmd += ["-i", str(sp)]

    audio_cfg = spec.get("audio", {})
    voice_idx = None
    bgm_idx = None
    next_idx = len(seg_paths)

    if audio_cfg.get("voiceover"):
        cmd += ["-i", str((base_dir / audio_cfg["voiceover"]).resolve())]
        voice_idx = next_idx
        next_idx += 1

    if audio_cfg.get("bgm"):
        cmd += ["-stream_loop", "-1", "-i", str((base_dir / audio_cfg["bgm"]).resolve())]
        bgm_idx = next_idx
        next_idx += 1

    # ---- 視訊 xfade 濾鏡鏈 ----
    fc = []
    if len(seg_paths) == 1:
        v_out = "[0:v]"
        total_dur = float(clips[0]["duration"])
    else:
        cur_label = "[0:v]"
        acc_dur = float(clips[0]["duration"])
        for i in range(1, len(seg_paths)):
            tr = clips[i].get("transition") or {}
            tr_name = tr.get("name", "fade")
            tr_dur = float(tr.get("duration", 0.4))
            tr_dur = max(0.05, min(tr_dur, float(clips[i]["duration"]) * 0.45, acc_dur * 0.45))
            offset = max(0.0, acc_dur - tr_dur)
            nxt_label = f"[vx{i}]"
            fc.append(f"{cur_label}[{i}:v]xfade=transition={tr_name}:duration={tr_dur:.3f}:offset={offset:.3f}{nxt_label}")
            cur_label = nxt_label
            acc_dur = offset + float(clips[i]["duration"])
        v_out = cur_label
        total_dur = acc_dur

    # 選填字幕燒錄（SRT / ASS）
    if spec.get("subtitles"):
        sub_path = str((base_dir / spec["subtitles"]).resolve()).replace("\\", "/").replace(":", "\\:")
        fc.append(f"{v_out}subtitles='{sub_path}'[vsub]")
        v_out = "[vsub]"

    # ---- 音訊混音鏈（旁白 + BGM 自動側鏈閃避 + Loudnorm -14 LUFS）----
    a_out = None
    bgm_vol = float(audio_cfg.get("bgmVolume", 0.22))
    fade_in = float(audio_cfg.get("bgmFadeIn", 1.0))
    fade_out = float(audio_cfg.get("bgmFadeOut", 1.8))
    ducking = bool(audio_cfg.get("ducking", True))
    loudnorm = bool(audio_cfg.get("loudnorm", True))

    if voice_idx is not None and bgm_idx is not None:
        fc.append(f"[{bgm_idx}:a]atrim=0:{total_dur:.3f},asetpts=PTS-STARTPTS,volume={bgm_vol:.3f},"
                  f"afade=t=in:st=0:d={fade_in:.2f},afade=t=out:st={max(0, total_dur - fade_out):.2f}:d={fade_out:.2f}[bgm_base]")
        if ducking:
            fc.append(f"[{voice_idx}:a]asplit=2[v_main][v_sc]")
            fc.append("[bgm_base][v_sc]sidechaincompress=threshold=0.025:ratio=6:attack=35:release=320[bgm_duck]")
            fc.append("[v_main][bgm_duck]amix=inputs=2:duration=first:dropout_transition=2[amix0]")
        else:
            fc.append(f"[{voice_idx}:a][bgm_base]amix=inputs=2:duration=first:dropout_transition=2[amix0]")
        a_out = "[amix0]"
    elif voice_idx is not None:
        a_out = f"[{voice_idx}:a]"
    elif bgm_idx is not None:
        fc.append(f"[{bgm_idx}:a]atrim=0:{total_dur:.3f},asetpts=PTS-STARTPTS,volume={bgm_vol:.3f},"
                  f"afade=t=in:st=0:d={fade_in:.2f},afade=t=out:st={max(0, total_dur - fade_out):.2f}:d={fade_out:.2f}[bgm_only]")
        a_out = "[bgm_only]"

    if a_out and loudnorm:
        fc.append(f"{a_out}loudnorm=I=-14:TP=-1.5:LRA=11[anorm]")
        a_out = "[anorm]"

    if fc:
        cmd += ["-filter_complex", ";".join(fc)]

    cmd += ["-map", v_out]
    if a_out:
        cmd += ["-map", a_out, "-c:a", "aac", "-b:a", "192k", "-ar", "48000"]
    else:
        cmd += ["-an"]

    cmd += encoder_args(encoder, crf=crf, tune_grain=tune_grain)
    cmd += ["-r", str(fps), "-movflags", "+faststart", "-t", f"{total_dur:.3f}", str(out_path)]
    return cmd


def open_raw_rgba_pipe(out_path, width, height, fps, encoder="libx264", crf=18, ffmpeg_bin="ffmpeg"):
    """
    工具函式（借鏡 editly）：直接開啟 FFmpeg stdin Raw RGBA 串流管線，
    讓逐幀渲染器直接寫入 frame_bytes（len = width*height*4），完全不產生磁碟 PNG 暫存檔。
    """
    cmd = [
        ffmpeg_bin, "-y", "-hide_banner", "-loglevel", "error",
        "-f", "rawvideo", "-vcodec", "rawvideo",
        "-pix_fmt", "rgba", "-s", f"{width}x{height}", "-r", str(fps),
        "-i", "pipe:0",
        *encoder_args(encoder, crf=crf),
        "-movflags", "+faststart",
        str(out_path)
    ]
    return subprocess.Popen(cmd, stdin=subprocess.PIPE)


def main():
    parser = argparse.ArgumentParser(description="全自動無頭 FFmpeg 宣告式剪輯與渲染引擎")
    parser.add_argument("spec", help="render.spec.json 路徑")
    parser.add_argument("--encoder", default="auto", choices=["auto", "cpu", "nvenc", "qsv", "amf"], help="視訊編碼器選擇")
    parser.add_argument("--dry-run", action="store_true", help="只印出 FFmpeg 指令與快取狀態，不實際執行")
    parser.add_argument("--no-cache", action="store_true", help="忽略片段快取，強制重算所有鏡頭")
    args = parser.parse_args()

    spec_path = Path(args.spec).resolve()
    base_dir = spec_path.parent
    spec = json.loads(spec_path.read_text(encoding="utf-8"))

    width = int(spec.get("width", 1920))
    height = int(spec.get("height", 1080))
    fps = int(spec.get("fps", 30))
    out_path = (base_dir / spec.get("output", "out/final.mp4")).resolve()
    cache_dir = (base_dir / spec.get("cacheDir", ".render_cache")).resolve()

    if not args.dry_run:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        cache_dir.mkdir(parents=True, exist_ok=True)

    ffmpeg_bin = shutil.which("ffmpeg") or "ffmpeg"
    enc = detect_encoder(args.encoder, ffmpeg_bin)
    print(f"[PIPELINE] Spec: {spec_path.name} | {width}x{height}@{fps}fps | Clips: {len(spec['clips'])} | Encoder: {enc}")

    seg_paths = []
    for idx, clip in enumerate(spec["clips"]):
        h = clip_hash(clip, width, height, fps)
        seg_file = cache_dir / f"seg_{idx:02d}_{h}.mp4"
        seg_paths.append(seg_file)
        if seg_file.exists() and not args.no_cache:
            print(f"[CACHE HIT] Clip #{idx} ({clip.get('id', clip['type'])}) -> {seg_file.name}")
        else:
            seg_cmd = build_segment_cmd(clip, seg_file, width, height, fps, base_dir, ffmpeg_bin)
            run_cmd(seg_cmd, dry_run=args.dry_run)

    final_cmd = build_final_compose_cmd(spec, seg_paths, out_path, base_dir, enc, ffmpeg_bin)
    run_cmd(final_cmd, dry_run=args.dry_run)
    print(f"[DONE] Output target: {out_path}")


if __name__ == "__main__":
    main()
