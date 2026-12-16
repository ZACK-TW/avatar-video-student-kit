"""Render approved cue-based shots or seek one frame using Pillow and FFmpeg."""

import argparse
from bisect import bisect_right
from functools import lru_cache
import json
import os
from pathlib import Path
import subprocess
import tempfile

from PIL import Image, ImageDraw, ImageFont, ImageOps

from audio_cues import read_cues
from diagram_templates import draw_diagram, validate_diagram
from easing_v2 import eval_curve
from motion_templates import PRESETS, draw_cards, draw_template, phase, title_tiles, type_picture


FONTS = Path(__file__).resolve().parents[1] / "assets" / "fonts"

# v2 內建 10 組電影級 WCAG 達標策展主題色票（與 assets/lib/color-system.js 同步）
CURATED_THEMES = {
    "paper-vermilion":       {"canvas": "#f2ecde", "ink": "#1b1a18", "accent": "#b02e22"},
    "catppuccin-mocha":      {"canvas": "#1e1e2e", "ink": "#cdd6f4", "accent": "#89b4fa"},
    "catppuccin-latte":      {"canvas": "#eff1f5", "ink": "#4c4f69", "accent": "#1e66f5"},
    "architect-white-model": {"canvas": "#f3f0e8", "ink": "#1d1e22", "accent": "#b83227"},
    "lidar-instrument":      {"canvas": "#0b0e14", "ink": "#e6eef8", "accent": "#4cc9f0"},
    "riso-editorial":        {"canvas": "#f4eee2", "ink": "#1c2b48", "accent": "#e04f42"},
    "cinema-teal-amber":     {"canvas": "#0d131a", "ink": "#f1ece1", "accent": "#e08a4b"},
    "botanical-indigo":      {"canvas": "#f5f4ee", "ink": "#24303c", "accent": "#2c6e8a"},
    "oscilloscope-phosphor": {"canvas": "#060c09", "ink": "#d7ffe8", "accent": "#38ffa0"},
    "nordic-slate":          {"canvas": "#11161d", "ink": "#edf2f7", "accent": "#e5a93c"},
}


@lru_cache(maxsize=128)
def face(size):
    return ImageFont.truetype(str(FONTS / "TaipeiSansTCBeta-Bold.ttf"), size)


def fit_text(draw, text, box, size, color):
    left, top, right, bottom = box
    for point in range(size, 9, -1):
        font = face(point)
        bounds = draw.multiline_textbbox((0, 0), text, font=font, spacing=4)
        w, h = bounds[2]-bounds[0], bounds[3]-bounds[1]
        if w <= right-left and h <= bottom-top:
            draw.multiline_text((left-bounds[0], (top+bottom-h)/2-bounds[1]), text,
                                font=font, fill=color, spacing=4)
            return
    raise ValueError(f"Text does not fit. Revise line breaks: {text}")


def progress(frame, start, length, easing="smoothstep"):
    if length <= 0:
        return float(frame >= start)
    u = min(1, max(0, (frame-start)/max(1, length)))
    return eval_curve(u, easing)


class Film:
    def __init__(self, plan, timeline, folder):
        self.width, self.height = plan["size"]
        if any(type(v) is not int or v < 128 or v % 2 for v in plan["size"]):
            raise ValueError("Use even integer dimensions of at least 128 pixels")
        theme_name = plan.get("theme")
        base_colors = dict(CURATED_THEMES[theme_name]) if theme_name in CURATED_THEMES else {}
        base_colors.update(plan.get("colors", {}))
        self.colors = base_colors
        self.captions = plan["captions"]
        self.caption_style = plan.get("captionStyle", "plain")
        self.track = timeline
        self.cues = timeline["cues"]
        self.starts = [cue["first"] for cue in self.cues]
        self.shots = []
        for item in plan["shots"]:
            shot = dict(item)
            first, last = shot["cues"]
            if type(first) is not int or type(last) is not int or not 1 <= first <= last <= len(self.cues):
                raise ValueError(f"Invalid cue range: {item}")
            shot["start"], shot["limit"] = self.cues[first-1]["first"], self.cues[last-1]["limit"]
            if self.shots and shot["start"] < self.shots[-1]["limit"]:
                raise ValueError("Shots must be ordered and nonoverlapping")
            kind = shot["kind"]
            if kind == "ZS_001":
                from zs_001 import validate
                validate(shot)
            elif kind == "photo":
                focus = shot.get("focus", [.5,.5])
                if len(focus) != 2 or any(not 0 <= v <= 1 for v in focus):
                    raise ValueError("Photo focus must be a point inside [0, 1] × [0, 1]")
                with Image.open(folder / shot["image"]) as im:
                    shot["picture"] = ImageOps.exif_transpose(im).convert("RGB")
            elif kind == "gallery":
                if not shot.get("images") or "effect" not in shot:
                    raise ValueError("A gallery requires images and a gallery effect.")
                shot["cards"] = []
                for name in shot["images"]:
                    with Image.open(folder / name) as im:
                        shot["cards"].append(ImageOps.exif_transpose(im).convert("RGBA"))
                if shot["effect"] == "depth-focus":
                    cards = shot["cards"]
                    if len(cards) != 3 or len({im.size for im in cards}) != 1:
                        raise ValueError("depth-focus requires three registered images of identical dimensions")
                if shot["effect"] == "line-handoff" and len(shot["cards"]) != 2:
                    raise ValueError("line-handoff requires exactly two images")
            elif kind == "diagram":
                validate_diagram(shot.get("effect"),shot.get("data"))
            elif kind in ("sequence", "layers"):
                beats = shot["items"]
                ids = [beat["cue"] for beat in beats]
                if (not ids or any(type(v) is not int for v in ids)
                        or ids != sorted(set(ids)) or ids[0] < first or ids[-1] > last):
                    raise ValueError("Use increasing item cue IDs inside this shot")
            elif kind in ("artistic", "frames"):
                if not shot.get("framePattern"):
                    raise ValueError(f"{kind} shot requires 'framePattern' (e.g. 'frames/shot_01/frame_%04d.png')")
                shot["frameBase"] = folder
            elif kind != "title":
                raise ValueError(f"Unknown shot kind: {kind}")
            if "effect" in shot:
                preset = PRESETS.get(shot["effect"])
                if not preset or preset["target"] != kind:
                    raise ValueError(f"Unsupported {kind} effect: {shot['effect']}")
                span = shot["limit"]-shot["start"]
                enter = shot.get("enterFrames", min(timeline["fps"]//2, span-1))
                leave = shot.get("exitFrames", 0)
                if type(enter) is not int or type(leave) is not int:
                    raise ValueError("Motion durations must be integer frames")
                phase(shot["start"], shot["start"], shot["limit"], enter, leave)
                shot["transition"] = (enter, leave)
                if kind == "title":
                    rows = shot.get("runs")
                    if rows is None:
                        rows = [[line] for line in shot["title"].splitlines()]
                    if "\n".join("".join(row) for row in rows) != shot["title"]:
                        raise ValueError("Title runs must reproduce the approved title and line breaks.")
                    shot["rows"] = rows
            self.shots.append(shot)
        self.shot_starts = [s["start"] for s in self.shots]

    def image(self, f):
        if not 0 <= f < self.track["durationFrames"]:
            raise ValueError("Requested frame outside the audio timeline")
        w, h = self.width, self.height
        bg, ink, accent = (self.colors[k] for k in ("canvas", "ink", "accent"))
        im = Image.new("RGB", (w, h), bg)
        d = ImageDraw.Draw(im)
        m = round(min(w,h)*0.08)
        content_end = round(h*(0.73 if self.captions else 0.9))
        idx = bisect_right(self.shot_starts, f)-1
        if idx >= 0 and f < self.shots[idx]["limit"]:
            shot = self.shots[idx]
            duration = shot["limit"]-shot["start"]
            u = progress(f, shot["start"], min(self.track["fps"]//3, duration-1), shot.get("easing", "smoothstep"))
            if shot["kind"] == "ZS_001":
                from zs_001 import draw
                im = draw((w,h),self.shots,idx,f,self.track["fps"],self.captions)
                d = ImageDraw.Draw(im)
            elif shot["kind"] in ("artistic", "frames"):
                local_f = f - shot["start"] + int(shot.get("frameOffset", 0))
                fp = shot["frameBase"] / (shot["framePattern"] % local_f)
                if fp.exists():
                    with Image.open(fp) as art_im:
                        im = ImageOps.fit(art_im.convert("RGB"), (w, h))
                        d = ImageDraw.Draw(im)
                if shot.get("title"):
                    fit_text(d, shot["title"], (m, m, w - m, content_end - m), m * 2, ink)
            elif "effect" in shot:
                size = (w-2*m, content_end-m)
                preset = PRESETS[shot["effect"]]
                if shot["kind"] in ("title","photo") and "tiles" not in shot:
                    if shot["kind"] == "title":
                        shot["tiles"] = title_tiles(shot["rows"], size, face, ink)
                    else:
                        plate = ImageOps.fit(shot["picture"], size, centering=tuple(shot.get("focus",[.5,.5])))
                        shot["tiles"] = [(plate.convert("RGBA"),0,0)]
                layer = Image.new("RGBA",size)
                amount, leaving = phase(f,shot["start"],shot["limit"],*shot["transition"])
                if shot["kind"] == "gallery":
                    draw_cards(layer,shot["cards"],shot["effect"],amount,accent)
                elif shot["kind"] == "diagram":
                    draw_diagram(layer,shot["effect"],shot["data"],amount,ink,accent,face)
                elif preset.get("op") == "type-picture":
                    type_picture(layer,shot["tiles"][0][0],shot.get("lettering",["山","光","入","海"]),amount)
                else:
                    draw_template(layer,shot["tiles"],preset,amount,leaving,accent)
                im.paste(layer,(m,m),layer.getchannel("A"))
            elif shot["kind"] == "photo":
                width = round((w-2*m)*u)
                # A single fixed crop preserves registration while the mask travels.
                if "crop" not in shot:
                    shot["crop"] = ImageOps.fit(shot["picture"], (w-2*m, content_end-m),
                                                centering=tuple(shot.get("focus", [0.5, 0.5])))
                if width:
                    im.paste(shot["crop"].crop((0, 0, width, content_end-m)), (m,m))
            elif shot["kind"] == "title":
                end = round(m+(w-2*m)*u)
                d.line((m,content_end,end,content_end), fill=accent, width=max(2,m//10))
                fit_text(d, shot["title"], (m,m,w-m,content_end-m), m*2, ink)
            else:
                items = shot["items"]
                step = (content_end-m)/(len(items)+1)
                fit_text(d, shot["title"], (m,m,w-m,m+step*.8), m, ink)
                for i, item in enumerate(items):
                    start = self.cues[item["cue"]-1]["first"]
                    y = round(m+(i+1.45)*step)
                    if shot["kind"] == "sequence":
                        if f < start:
                            continue
                        if i:
                            p = progress(f, start, min(self.track["fps"]//4, self.cues[item["cue"]-1]["limit"]-start-1))
                            d.line((m,y-step,m,y-step+p*step), fill=accent, width=max(2,m//12))
                        r = max(2,round(step*.09))
                        d.ellipse((m-r,y-r,m+r,y+r), fill=accent)
                    else:
                        # Bottom layer is the fixed mounting datum; higher layers lift in order.
                        rest = content_end - (len(items)-1-i)*step*.22
                        p = progress(f, start, min(self.track["fps"]//2,self.cues[item["cue"]-1]["limit"]-start-1))
                        plate = round(rest+(y-rest)*p) if i < len(items)-1 else round(rest)
                        x, span, slant = m, (w-2*m)*.4, m*.45
                        d.polygon([(x,plate),(x+slant,plate-slant/2),(x+span,plate-slant/2),
                                   (x+span-slant,plate)], fill=bg, outline=accent, width=2)
                        if f < start:
                            continue
                        y = plate
                    left = m*2 if shot["kind"] == "sequence" else round(w*.55)
                    fit_text(d, item["label"], (left,y-step*.38,w-m,y+step*.38), m, ink)
        cue_idx = bisect_right(self.starts, f)-1
        if self.captions and cue_idx >= 0 and f < self.cues[cue_idx]["limit"]:
            cue = self.cues[cue_idx]
            top = round(h*.79)
            d.rectangle((0,top,w,h), fill=bg)
            if self.caption_style == "highlight":
                # v2 逐字進度高亮條（借鏡 Remotion CaptionedVideo）
                span = max(1, cue["limit"] - cue["first"])
                prog = min(1.0, max(0.0, (f - cue["first"]) / span))
                bar_y = top + 3
                d.line((m, bar_y, m + round((w - 2 * m) * prog), bar_y), fill=accent, width=max(3, round(h * 0.005)))
            fit_text(d, cue["text"], (m,top,w-m,h-round(m*.45)), max(14,m*2//3), ink)
        return im


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("plan", "audio", "srt", "output"):
        parser.add_argument(name, type=Path)
    parser.add_argument("--frame", type=int, help="Save a single PNG at this frame")
    args = parser.parse_args()
    plan = json.loads(args.plan.read_text(encoding="utf-8-sig"))
    track = read_cues(args.audio, args.srt, plan["fps"])
    film = Film(plan, track, args.plan.parent)
    target = args.output
    expected = ".png" if args.frame is not None else ".mp4"
    if target.suffix.lower() != expected or target.exists():
        parser.error(f"Choose a new {expected} output path")
    with tempfile.TemporaryDirectory(dir=target.parent) as folder:
        temp = Path(folder) / ("output"+expected)
        if args.frame is not None:
            film.image(args.frame).save(temp)
        else:
            cmd = ["ffmpeg", "-v", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
                   "-s", f"{film.width}x{film.height}", "-r", str(track["fps"]), "-i", "pipe:0",
                   "-i", str(args.audio), "-map", "0:v:0", "-map", "1:a:0", "-c:v", "libx264",
                   "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", str(temp)]
            with subprocess.Popen(cmd, stdin=subprocess.PIPE) as process:
                try:
                    for f in range(track["durationFrames"]):
                        process.stdin.write(film.image(f).tobytes())
                finally:
                    process.stdin.close()
                if process.wait():
                    raise RuntimeError("FFmpeg failed to encode the film")
        # Publish only after successful encoding. Never replace an existing user file.
        if os.name == "nt":
            temp.rename(target)
        else:
            os.link(temp, target)


if __name__ == "__main__":
    main()
