"""Render the original moving-poster study with Pillow and local FFmpeg."""

import argparse
import math
from pathlib import Path
import subprocess

from PIL import Image, ImageDraw, ImageFont


WIDTH, HEIGHT, FPS, FRAMES = 1280, 720, 24, 144
FONT_DIR = Path(__file__).resolve().parents[2] / "fonts"
PAPER = "#F1EBDD"
INK = "#172E37"
SEA = "#174E63"
FOAM = "#DBEFE8"
ACCENT = "#A5422E"


def smooth(frame, start, end):
    u = min(1, max(0, (frame - start) / (end - start)))
    return u * u * (3 - 2 * u)


def make_plates():
    title = ImageFont.truetype(str(FONT_DIR / "SourceHanSerifTC-Heavy.otf"), 245)
    label = ImageFont.truetype(str(FONT_DIR / "TaipeiSansTCBeta-Regular.ttf"), 27)
    small = ImageFont.truetype(str(FONT_DIR / "TaipeiSansTCBeta-Regular.ttf"), 22)
    land = Image.new("RGB", (WIDTH, HEIGHT), PAPER)
    water = Image.new("RGB", land.size, SEA)
    for plate, color in [(land, INK), (water, FOAM)]:
        draw = ImageDraw.Draw(plate)
        draw.text((65, 245), "退潮", font=title, fill=color, anchor="lt")
        draw.text((73, 54), "岸線觀察", font=label, fill=color, anchor="lt")
        draw.text((1205, 57), "TIDAL STUDY", font=small, fill=color, anchor="rt")
        draw.line((73, 102, 1205, 102), fill=color, width=2)
        for y in range(152, 641, 24):
            length = 25 if (y - 152) % 96 == 0 else 11
            draw.line((1205 - length, y, 1205, y), fill=color, width=2)
    draw = ImageDraw.Draw(land)
    # One silhouette is exposed progressively as the water recedes.
    rocks = [(623, 535), (680, 508), (716, 507), (752, 477), (782, 470),
             (811, 480), (846, 472), (878, 453), (911, 446), (923, 427),
             (938, 421), (953, 438), (976, 450), (1018, 456), (1050, 488),
             (1098, 501), (1130, 535)]
    draw.polygon(rocks, fill=INK)
    draw.line([(652, 531), (759, 509), (798, 487), (846, 483)], fill=PAPER, width=2)
    return land, water, label


def render_frame(frame, plates):
    land, water, label = plates
    u = smooth(frame, 18, 105)
    level = 181 + 386 * u
    wave = [(x, round(level + 10 * math.sin(x / 134 + 2.5 * u)
                      + 4 * math.sin(x / 73 - 2 * u))) for x in range(0, WIDTH + 1, 4)]
    mask = Image.new("L", land.size)
    ImageDraw.Draw(mask).polygon([*wave, (WIDTH, HEIGHT), (0, HEIGHT)], fill=255)
    image = Image.composite(water, land, mask)
    draw = ImageDraw.Draw(image)
    draw.line(wave, fill=FOAM, width=2)
    # The label follows the appearance of its target. Its anchor stays still.
    alpha = smooth(frame, 95, 109)
    if alpha:
        overlay = image.copy()
        marker = ImageDraw.Draw(overlay)
        marker.line([(947, 408), (973, 376), (1010, 376)], fill=ACCENT, width=2)
        marker.text((1020, 376), "岩脊浮現", font=label, fill=INK, anchor="lm")
        image = Image.blend(image, overlay, alpha)
    return image


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    plates = make_plates()
    command = ["ffmpeg", "-v", "error", "-n", "-f", "rawvideo", "-pix_fmt", "rgb24",
               "-s", f"{WIDTH}x{HEIGHT}", "-r", str(FPS), "-i", "pipe:0", "-an",
               "-c:v", "libx264", "-crf", "18", "-pix_fmt", "yuv420p",
               "-movflags", "+faststart", str(args.output)]
    with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
        try:
            for frame in range(FRAMES):
                encoder.stdin.write(render_frame(frame, plates).tobytes())
        finally:
            encoder.stdin.close()
        if encoder.wait():
            raise SystemExit("FFmpeg encoding failed")


if __name__ == "__main__":
    main()
