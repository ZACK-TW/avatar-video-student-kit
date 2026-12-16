"""Perspective-map two printed faces of a folded sheet. Units are arbitrary."""

import argparse
from pathlib import Path
import subprocess

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont


SIZE = (960, 540)
FPS, FRAMES = 24, 120
FONTS = Path(__file__).resolve().parents[2] / "fonts"
# Clockwise texture corners: top-left, top-right, bottom-right, bottom-left.
# The front ridge is shared exactly. The outer edges recede in world Z.
LEFT = np.array([[-2.1, 1.2, -0.5], [0, 1.2, 0.68],
                 [0, -1.2, 0.68], [-2.1, -1.2, -0.5]])
RIGHT = np.array([LEFT[1], [2.1, 1.2, -0.5], [2.1, -1.2, -0.5], LEFT[2]])


def make_prints():
    large = ImageFont.truetype(str(FONTS / "GenYoGothicTW-Heavy.ttf"), 376)
    small = ImageFont.truetype(str(FONTS / "TaipeiSansTCBeta-Regular.ttf"), 24)
    prints = []
    for word, caption, paper, ink in [
        ("轉", "折 紙 研 究", "#F5EEE0", "#242924"),
        ("角", "FOLD STUDY", "#AE3526", "#FFF4DF"),
    ]:
        face = Image.new("RGB", (576, 576), paper)
        draw = ImageDraw.Draw(face)
        draw.text((38, 40), caption, font=small, fill=ink, anchor="lt")
        draw.line((0, 86, 576, 86), fill=ink, width=3)
        draw.text((288, 307), word, font=large, fill=ink, anchor="mm")
        draw.line((0, 517, 576, 517), fill=ink, width=3)
        prints.append(face)
    return prints


def project(points, yaw):
    eye = np.array([6.6 * np.sin(yaw), 1.85, 6.6 * np.cos(yaw)])
    forward = -eye / np.linalg.norm(eye)
    right = np.cross(forward, [0, 1, 0])
    right /= np.linalg.norm(right)
    up = np.cross(right, forward)
    rel = points - eye
    depth = rel @ forward
    return np.column_stack((480 + 1120 * (rel @ right) / depth,
                            255 - 1120 * (rel @ up) / depth))


def paste_projected(image, texture, corners):
    # Pillow samples backwards: solve screen (x,y) -> print (u,v).
    x0, y0 = np.floor(corners.min(axis=0)).astype(int)
    x1, y1 = np.ceil(corners.max(axis=0)).astype(int) + 1
    local = corners - [x0, y0]
    w, h = texture.size
    matrix, values = [], []
    for (x, y), (u, v) in zip(local, [(0, 0), (w, 0), (w, h), (0, h)]):
        matrix.extend(([x, y, 1, 0, 0, 0, -u*x, -u*y],
                       [0, 0, 0, x, y, 1, -v*x, -v*y]))
        values.extend((u, v))
    inverse = np.linalg.solve(matrix, values)
    tile = texture.transform((x1-x0, y1-y0), Image.Transform.PERSPECTIVE,
                             inverse, Image.Resampling.BICUBIC,
                             fillcolor=texture.getpixel((0, 0)))
    mask = Image.new("L", tile.size)
    ImageDraw.Draw(mask).polygon([tuple(p) for p in local], fill=255)
    image.paste(tile, (x0, y0), mask)


def render_frame(frame, prints):
    u = np.clip((frame - 14) / 77, 0, 1)
    yaw = np.deg2rad(-26 + 47 * u*u*(3 - 2*u))
    image = Image.new("RGB", SIZE, "#DBD7CA")
    shadow = Image.new("L", SIZE)
    faces = [LEFT, RIGHT]
    for face in faces:
        footprint = face.copy()
        height = footprint[:, 1] + 1.2
        footprint[:, 0] += 0.38 * height
        footprint[:, 2] -= 0.48 * height
        footprint[:, 1] = -1.2
        poly = [tuple(p) for p in project(footprint, yaw)]
        ImageDraw.Draw(shadow).polygon(poly, fill=85)
    image.paste("#514639", (0, 0, *SIZE), shadow.filter(ImageFilter.GaussianBlur(6)))
    for face, texture in zip(faces, prints):
        paste_projected(image, texture, project(face, yaw))
    return image


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    prints = make_prints()
    cmd = ["ffmpeg", "-v", "error", "-n", "-f", "rawvideo", "-pix_fmt", "rgb24",
           "-s", "960x540", "-r", str(FPS), "-i", "pipe:0", "-an", "-c:v",
           "libx264", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
           str(args.output)]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as encoder:
        try:
            for frame in range(FRAMES):
                encoder.stdin.write(render_frame(frame, prints).tobytes())
        finally:
            encoder.stdin.close()
        if encoder.wait():
            raise SystemExit("FFmpeg encoding failed")


if __name__ == "__main__":
    main()
