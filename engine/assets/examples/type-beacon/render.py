"""Draw a lighthouse entirely from positioned Chinese glyphs."""

import argparse
import math
from pathlib import Path
import subprocess

from PIL import Image, ImageDraw, ImageFont


SIZE, FPS, FRAMES = (960, 540), 24, 120
FONT = Path(__file__).resolve().parents[2] / "fonts" / "TaipeiSansTCBeta-Bold.ttf"
BG = "#112933"
PAPER, STRIPE, LIGHT = "#ECE7CC", "#70ABA5", "#FFC565"


def smooth(value):
    t = max(0, min(1, value))
    return t * t * (3 - 2 * t)


def assemble():
    marks = []
    fonts = {}
    tiles = {}

    def mark(char, x, y, size, color, start, dx=0, dy=12):
        key = (char, size, color)
        if key not in tiles:
            if size not in fonts:
                fonts[size] = ImageFont.truetype(str(FONT), size)
            tile = Image.new("RGBA", (size * 2, size * 2))
            ImageDraw.Draw(tile).text((size, size), char, font=fonts[size],
                                      fill=color, anchor="mm", stroke_width=0)
            tiles[key] = tile
        marks.append((tiles[key], x-size, y-size, start, dx, dy))

    def band(text, cx, y, width, size, color, start):
        count = max(1, round(width / size))
        pitch = width / count
        for i in range(count):
            mark(text[i % len(text)], cx-width/2+(i+0.5)*pitch, y, size,
                 color, start + i * 0.4)

    cx = 436
    # The plinth, tapered shaft, gallery, lantern posts and roof stay hollow
    # wherever there are no glyphs. Widths are spans for placing glyph centres.
    for row, width in enumerate((216, 184, 153)):
        band("礁岸", cx, 470-15*row, width, 17, STRIPE, 0)
    for row in range(15):
        band("守望潮汐", cx, 425-15*row, 137-4.6*row, 17,
             PAPER if row // 3 % 2 == 0 else STRIPE, 3+row*1.6)
    for y in (201, 185):
        band("巡夜", cx, y, 132, 16, PAPER, 28)
    for x in (cx-43, cx+43):
        for y in (168, 151, 134):
            mark("守", x, y, 15, PAPER, 31)
    mark("光", cx, 152, 41, LIGHT, 35)
    for row, width in enumerate((122, 86, 47, 15)):
        band("風向", cx, 119-row*12, width, 15, STRIPE, 32+row)
    # Five rays diverge from one point; each ray is a line of type.
    for angle in (-12, -6, 0, 6, 12):
        for col in range(15):
            distance = 68 + col*22
            size = 10 + col//3
            mark("微光"[col % 2], cx+distance, 152+distance*math.tan(math.radians(angle)),
                 size, LIGHT, 46+col*1.5, dx=-14, dy=0)
    return marks


def render_frame(frame, marks):
    image = Image.new("RGB", SIZE, BG)
    for tile, x, y, start, dx, dy in marks:
        t = smooth((frame-start+1)/13)
        if t == 0:
            continue
        mask = tile.getchannel("A")
        if t < 1:
            mask = mask.point(lambda a: round(a*t))
        image.paste(tile, (round(x+dx*(1-t)), round(y+dy*(1-t))), mask)
    return image


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    marks = assemble()
    cmd = ["ffmpeg", "-v", "error", "-n", "-f", "rawvideo", "-pix_fmt", "rgb24",
           "-s", "960x540", "-r", str(FPS), "-i", "pipe:0", "-an", "-c:v",
           "libx264", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
           str(args.output)]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as encoder:
        try:
            for frame in range(FRAMES):
                encoder.stdin.write(render_frame(frame, marks).tobytes())
        finally:
            encoder.stdin.close()
        if encoder.wait():
            raise SystemExit("FFmpeg encoding failed")


if __name__ == "__main__":
    main()
