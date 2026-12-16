"""Measure an approved type layout once; sample its timeline in any order."""

import argparse
import json
from pathlib import Path
import subprocess

from PIL import Image, ImageDraw, ImageFont


HERE = Path(__file__).resolve().parent
FONTS = HERE.parents[1] / "fonts"
PAPER, INK, ACCENT = "#F7F0DE", "#233E36", "#A53F2D"
FPS = 24


def font(file, size):
    return ImageFont.truetype(str(FONTS / file), size)


def resolve(spec, aspect):
    width, height = (960, 540) if aspect == "wide" else (540, 960)
    margin = round(min(width, height) * 0.11)
    available = width - 2 * margin
    rows = spec["lines"][aspect]
    ids = [key for row in rows for key in row]
    if (not ids or any(not row for row in rows) or len(ids) != len(set(ids))
            or set(ids) != set(spec["words"]) or spec["focus"] not in ids):
        raise ValueError("Each word ID must appear exactly once in the chosen layout.")
    words = spec["words"]
    start_y = round(height * (0.32 if aspect == "tall" else 0.30))
    for size in range(112, 27, -1):
        face = font("SourceHanSerifTC-Heavy.otf", size)
        gap = round(size * 0.07)
        leading = round(size * 1.21)
        fits = all(sum(face.getlength(words[k]) for k in row) + gap*(len(row)-1)
                   <= available for row in rows)
        if fits and start_y + (len(rows)-1)*leading + size//2 < height-margin:
            break
    else:
        raise ValueError("Revise the approved line breaks to fit the safe area.")

    nodes = []
    for row_index, row in enumerate(rows):
        x, baseline = margin, start_y + row_index*leading + size//2
        for key in row:
            box = face.getbbox(words[key], anchor="ls")
            ink_box = [x+box[0], baseline+box[1], x+box[2], baseline+box[3]]
            if not (margin-1 <= ink_box[0] and ink_box[2] <= width-margin+1
                    and ink_box[1] >= margin and ink_box[3]+size*0.12 < height-margin):
                raise ValueError(f"Out of safe area: {key}")
            nodes.append(dict(id=key, text=words[key], line=row_index,
                              anchor=[x, baseline], ink=ink_box))
            x += round(face.getlength(words[key])) + gap
    small = font("TaipeiSansTCBeta-Regular.ttf", 24)
    if any(small.getlength(spec[key]) > available for key in ("caption", "nextLine")):
        raise ValueError("Supporting text exceeds the available width.")
    chapter_scale = 0.48
    focus = next(n for n in nodes if n["id"] == spec["focus"])
    focus_end = 12 + (len(nodes)-1)*5 + 16
    chapter_y = max(margin+small.size+28+round(size*chapter_scale), round(start_y*0.78))
    return dict(width=width, height=height, size=size, margin=margin, nodes=nodes,
                focus=focus["id"], caption=spec["caption"], nextLine=spec["nextLine"],
                chapterAnchor=[margin, chapter_y], chapterScale=chapter_scale,
                holdStart=focus_end, holdEnd=focus_end+39, frames=focus_end+100)


def ease(frame, start, end):
    t = min(1, max(0, (frame-start)/(end-start)))
    return t*t*(3-2*t)


def prepare(layout):
    face = font("SourceHanSerifTC-Heavy.otf", layout["size"])
    tiles = {}
    for n in layout["nodes"]:
        left, top, right, bottom = n["ink"]
        tile = Image.new("RGBA", (right-left, bottom-top))
        ax, ay = n["anchor"]
        color = ACCENT if n["id"] == layout["focus"] else INK
        ImageDraw.Draw(tile).text((ax-left, ay-top), n["text"], font=face,
                                  anchor="ls", fill=color)
        tiles[n["id"]] = tile
    return tiles, font("TaipeiSansTCBeta-Regular.ttf", 24)


def render_frame(layout, assets, frame):
    tiles, small = assets
    im = Image.new("RGB", (layout["width"], layout["height"]), PAPER)
    d = ImageDraw.Draw(im)
    margin = layout["margin"]
    d.text((margin, margin), layout["caption"], font=small, fill=INK, anchor="lt")
    end = layout["holdEnd"]
    clear = ease(frame, end, end+8)
    turn = ease(frame, end+8, end+28)
    for order, n in enumerate(layout["nodes"]):
        tile = tiles[n["id"]]
        left, top, right, bottom = n["ink"]
        reveal = ease(frame, order*5, order*5+16)
        # Annul the downward offset at the measured baseline. Clip to the
        # original ink window so moving strokes cannot enter the next line.
        offset = round((1-reveal)*tile.height)
        if offset == tile.height:
            continue
        moving = tile.crop((0, 0, tile.width, tile.height-offset))
        x, y = left, top+offset
        focus = n["id"] == layout["focus"]
        scale = 1
        if focus and turn:
            scale = 1 + (layout["chapterScale"]-1)*turn
            ax, ay = n["anchor"]
            dest_x, dest_y = layout["chapterAnchor"]
            x = round(ax+(dest_x-ax)*turn+(left-ax)*scale)
            y = round(ay+(dest_y-ay)*turn+(top-ay)*scale)
            moving = moving.resize((max(1, round(tile.width*scale)),
                                    max(1, round(tile.height*scale))), Image.Resampling.LANCZOS)
        alpha = moving.getchannel("A")
        if not focus and clear:
            alpha = alpha.point(lambda v: round(v*(1-clear)))
        im.paste(moving, (x, y), alpha)
        if focus:
            underline = ease(frame, order*5+16, layout["holdStart"])
            if underline:
                line_y = y + moving.height + max(2, round(layout["size"]*0.07*scale))
                d.line((x, line_y, x+round((right-left)*scale*underline)-1, line_y),
                       fill=ACCENT, width=max(2, round(4*scale)))
    detail = ease(frame, end+28, end+40)
    if detail:
        x, y = layout["chapterAnchor"]
        patch = im.copy()
        ImageDraw.Draw(patch).text((x, y+40), layout["nextLine"],
                                   font=small, fill=INK, anchor="lt")
        im = Image.blend(im, patch, detail)
    return im


def write_video(output, width, height, images):
    cmd = ["ffmpeg", "-v", "error", "-n", "-f", "rawvideo", "-pix_fmt", "rgb24",
           "-s", f"{width}x{height}", "-r", str(FPS), "-i", "pipe:0",
           "-an", "-c:v", "libx264", "-crf", "17", "-pix_fmt", "yuv420p",
           "-movflags", "+faststart", str(output)]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as encoder:
        try:
            for image in images:
                encoder.stdin.write(image.tobytes())
        finally:
            encoder.stdin.close()
        if encoder.wait():
            raise SystemExit("FFmpeg encoding failed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--spec", type=Path, default=HERE / "title.json")
    parser.add_argument("--aspect", choices=("wide", "tall"), default="wide")
    args = parser.parse_args()
    layout = resolve(json.loads(args.spec.read_text(encoding="utf-8")), args.aspect)
    assets = prepare(layout)
    images = (render_frame(layout, assets, frame) for frame in range(layout["frames"]))
    write_video(args.output, layout["width"], layout["height"], images)


if __name__ == "__main__":
    main()
