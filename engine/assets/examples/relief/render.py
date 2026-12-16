"""Side-by-side deboss and emboss under the same moving raking light."""

import argparse
import math
from pathlib import Path
import subprocess

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont


W, H, FPS, FRAMES = 960, 540, 24, 120
FONTS = Path(__file__).resolve().parents[2] / "fonts"


def prepare():
    font = ImageFont.truetype(str(FONTS / "GenYoMinTW-Heavy.ttf"), 278)
    mask = Image.new("L", (360, 340))
    box = font.getbbox("回")
    origin = ((mask.width - box[2] - box[0]) // 2,
              (mask.height - box[3] - box[1]) // 2)
    ImageDraw.Draw(mask).text(origin, "回", font=font, fill=255)
    coverage = np.asarray(mask, dtype=np.float32) / 255
    bevel = np.asarray(mask.filter(ImageFilter.GaussianBlur(2.5)), dtype=np.float32) / 255
    dy, dx = np.gradient(bevel)
    return coverage, dx, dy, mask.filter(ImageFilter.GaussianBlur(3.5))


def ease(value):
    t = min(1, max(0, value))
    return t*t*(3-2*t)


def shade(prepared, depth, angle):
    coverage, dx, dy, soft = prepared
    # Screen x points right, y down; light direction points toward the source.
    lx, ly, lz = math.sin(angle)*0.88, -math.cos(angle)*0.88, 0.475
    nx, ny = -depth*dx, -depth*dy
    diffuse = (nx*lx + ny*ly + lz) / np.sqrt(1 + nx*nx + ny*ny)
    # Inverse-sample the silhouette toward the light. The raised face casts
    # onto the surround; for a recess the lip casts onto the cut floor.
    travel = abs(depth) / lz
    shifted = soft.transform(soft.size, Image.Transform.AFFINE,
                             (1, 0, lx*travel, 0, 1, ly*travel),
                             Image.Resampling.BILINEAR, fillcolor=0)
    offset = np.asarray(shifted, dtype=np.float32) / 255
    shadow = coverage*(1-offset) if depth < 0 else (1-coverage)*offset
    strength = min(1, abs(depth)/5)
    delta = 79*(diffuse-lz) - 72*shadow*strength
    rgb = np.array([222, 211, 188]) + delta[:, :, None]
    return Image.fromarray(np.uint8(np.clip(rgb, 0, 255)))


def render_frame(frame, prepared, label):
    depth = 2 + 9*ease(frame/32)
    angle = math.radians(-55 + 96*ease((frame-32)/66))
    image = Image.new("RGB", (W, H), (222, 211, 188))
    draw = ImageDraw.Draw(image)
    draw.line((52, 79, 908, 79), fill="#877860", width=1)
    draw.text((54, 37), "刻面研究", font=label, fill="#443B30")
    for x, direction, caption in [(58, -1, "陰刻　／　凹入"),
                                  (542, 1, "陽刻　／　凸起")]:
        image.paste(shade(prepared, direction*depth, angle), (x, 92))
        draw.text((x+180, 452), caption, font=label, fill="#443B30", anchor="mt")
    return image


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    prepared = prepare()
    label = ImageFont.truetype(str(FONTS / "TaipeiSansTCBeta-Regular.ttf"), 24)
    cmd = ["ffmpeg", "-v", "error", "-n", "-f", "rawvideo", "-pix_fmt", "rgb24",
           "-s", f"{W}x{H}", "-r", str(FPS), "-i", "pipe:0", "-an", "-c:v",
           "libx264", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
           str(args.output)]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as encoder:
        try:
            for frame in range(FRAMES):
                encoder.stdin.write(render_frame(frame, prepared, label).tobytes())
        finally:
            encoder.stdin.close()
        if encoder.wait():
            raise SystemExit("FFmpeg encoding failed")


if __name__ == "__main__":
    main()
