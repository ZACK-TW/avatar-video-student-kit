"""Render two measured titles with a continuous, ID-matched change of wording."""

import argparse
import json
from pathlib import Path

from PIL import Image, ImageDraw

from render import ACCENT, HERE, INK, PAPER, ease, font, write_video


def prepare_title(spec, aspect):
    width, height = (960, 540) if aspect == "wide" else (540, 960)
    tokens = spec["tokens"]
    layouts = [spec[aspect][stage] for stage in ("before", "after")]
    timing = spec["timing"]
    if not (0 < timing["enterEnd"] < timing["swapStart"] < timing["swapEnd"] < timing["frames"]):
        raise ValueError("Provide distinct entry, reading, swap and final reading intervals.")
    for rows in layouts:
        ids = [key for row in rows for key in row]
        if (not ids or any(not row for row in rows) or len(set(ids)) != len(ids)
                or any(not tokens[key].strip() for key in ids)):
            raise ValueError("Use one nonempty token per ID in each layout.")
    margin = round(min(width, height) * 0.1)
    all_rows = layouts[0] + layouts[1]
    for size in range(114, 21, -1):
        face = font("SourceHanSerifTC-Heavy.otf", size)
        advances = {key: face.getlength(value) for key, value in tokens.items()}
        gap = round(size * 0.13)
        leading = round(size * 1.35)
        longest = max(sum(advances[k] for k in row) + gap * (len(row) - 1) for row in all_rows)
        if longest <= width - 2 * margin and max(map(len, layouts)) * leading <= height - 2 * margin:
            break
    else:
        raise ValueError("Revise the approved line breaks to fit the frame.")
    anchors = []
    for rows in layouts:
        positions = {}
        baseline = round(height / 2 + size * 0.36 - (len(rows) - 1) * leading / 2)
        for row in rows:
            x = margin
            for key in row:
                positions[key] = (round(x), baseline)
                x += advances[key] + gap
            baseline += leading
        anchors.append(positions)
    tiles = {}
    for key in dict.fromkeys([*anchors[0], *anchors[1]]):
        left, top, right, bottom = face.getbbox(tokens[key], anchor="ls")
        tile = Image.new("RGBA", (right-left, bottom-top))
        ImageDraw.Draw(tile).text((-left, -top), tokens[key], anchor="ls", font=face,
                                  fill=ACCENT if key == spec.get("accent") else INK)
        tiles[key] = (tile, left, top)
    return (width, height), anchors, tiles


def draw_token(image, asset, anchor, alpha=1, scale=1, dy=0):
    if alpha <= 0 or scale <= 0:
        return
    tile, left, top = asset
    x, y = anchor
    # Keep the centre of the ink box in place as the old word contracts.
    x += left + (1-scale) * tile.width / 2
    y += top + dy + (1-scale) * tile.height / 2
    if scale != 1:
        tile = tile.resize((max(1, round(tile.width*scale)), max(1, round(tile.height*scale))),
                           Image.Resampling.LANCZOS)
    mask = tile.getchannel("A")
    if alpha < 1:
        mask = mask.point(lambda a: round(a*alpha))
    image.paste(tile, (round(x), round(y)), mask)


def render_frame(scene, timing, frame, exit_style="lift", reduced=False):
    dimensions, (before, after), tiles = scene
    image = Image.new("RGB", dimensions, PAPER)
    start, end = timing["swapStart"], timing["swapEnd"]
    if reduced:
        layout = before if frame < start else after
        for key, anchor in layout.items():
            draw_token(image, tiles[key], anchor)
        return image
    if frame < start:
        count = len(before)
        for index, (key, anchor) in enumerate(before.items()):
            # Symmetric ranks put both middle words on the same frame for even counts.
            rank = int(abs(index - (count-1)/2))
            delay = round(timing["enterEnd"] * 0.45 * rank / max(1, (count-1)//2))
            progress = ease(frame, delay, delay + timing["enterEnd"] - round(timing["enterEnd"] * 0.45))
            draw_token(image, tiles[key], anchor, progress, dy=(1-progress)*tiles[key][0].height*0.32)
        return image
    span = end-start
    out = ease(frame, start, start+span*0.38)
    move = ease(frame, start+span*0.20, start+span*0.78)
    arrive = ease(frame, start+span*0.65, end)
    for key, anchor in before.items():
        if key not in after:
            shrink = 1-out*0.75 if exit_style == "shrink" else 1
            dy = -out*tiles[key][0].height*0.55 if exit_style == "lift" else 0
            draw_token(image, tiles[key], anchor, 1-out, shrink, dy)
    for key, target in after.items():
        if key in before:
            anchor = tuple(a+(b-a)*move for a, b in zip(before[key], target))
            draw_token(image, tiles[key], anchor)
        else:
            draw_token(image, tiles[key], target, arrive, dy=(1-arrive)*tiles[key][0].height*0.45)
    return image


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--spec", type=Path, default=HERE / "replace.json")
    parser.add_argument("--aspect", choices=("wide", "tall"), default="wide")
    parser.add_argument("--exit", choices=("lift", "shrink"), default="lift")
    parser.add_argument("--reduced-motion", action="store_true")
    args = parser.parse_args()
    spec = json.loads(args.spec.read_text(encoding="utf-8"))
    scene = prepare_title(spec, args.aspect)
    timing = spec["timing"]
    images = (render_frame(scene, timing, f, args.exit, args.reduced_motion)
              for f in range(timing["frames"]))
    write_video(args.output, *scene[0], images)


if __name__ == "__main__":
    main()
