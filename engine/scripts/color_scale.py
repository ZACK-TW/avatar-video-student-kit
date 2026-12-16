"""Sample an opaque SDR color track at integer frames and check a fixed text color."""

import argparse
from bisect import bisect_right
import json
import math
import re


def rgb(hex_color):
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", hex_color):
        raise ValueError(f"Expected #RRGGBB, got {hex_color!r}")
    return tuple(n / 255 for n in bytes.fromhex(hex_color[1:]))


def linear(v):
    return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4


def encoded(v):
    v = min(1, max(0, v))
    return 12.92 * v if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055


def luminance(color):
    r, g, b = map(linear, color)
    return 0.2126*r + 0.7152*g + 0.0722*b


def contrast(a, b):
    dark, light = sorted((luminance(a), luminance(b)))
    return (light + 0.05) / (dark + 0.05)


# Oklab forward and inverse transforms, D65 / linear sRGB.
def oklab(color):
    r, g, b = map(linear, color)
    l = (0.4122214708*r + 0.5363325363*g + 0.0514459929*b) ** (1/3)
    m = (0.2119034982*r + 0.6806995451*g + 0.1073969566*b) ** (1/3)
    s = (0.0883024619*r + 0.2817188376*g + 0.6299787005*b) ** (1/3)
    return (0.2104542553*l + 0.7936177850*m - 0.0040720468*s,
            1.9779984951*l - 2.4285922050*m + 0.4505937099*s,
            0.0259040371*l + 0.7827717662*m - 0.8086757660*s)


def linear_from_lab(light, a, b):
    l = (light + 0.3963377774*a + 0.2158037573*b) ** 3
    m = (light - 0.1055613458*a - 0.0638541728*b) ** 3
    s = (light - 0.0894841775*a - 1.2914855480*b) ** 3
    return (4.0767416621*l - 3.3077115913*m + 0.2309699292*s,
            -1.2684380046*l + 2.6097574011*m - 0.3413193965*s,
            -0.0041960863*l - 0.7034186147*m + 1.7076147010*s)


def in_gamut(channels):
    return min(channels) >= -1e-7 and max(channels) <= 1 + 1e-7


def display_rgb(light, a, b):
    channels = linear_from_lab(light, a, b)
    if not in_gamut(channels):
        low, high = 0.0, 1.0
        for _ in range(24):
            factor = (low + high) / 2
            if in_gamut(linear_from_lab(light, a*factor, b*factor)):
                low = factor
            else:
                high = factor
        channels = linear_from_lab(light, a*low, b*low)
    return tuple(map(encoded, channels))


def build_track(stops, space, ink=None):
    frames = [f for f, _ in stops]
    if len(stops) < 2 or frames[0] < 0 or any(a >= b for a, b in zip(frames, frames[1:])):
        raise ValueError("Supply at least two nonnegative, strictly increasing frame numbers.")
    colors = [rgb(color) for _, color in stops]
    coords = [oklab(c) for c in colors] if space == "oklab" else colors
    foreground = rgb(ink) if ink is not None else None
    samples = []
    worst = None
    for frame in range(frames[0], frames[-1]+1):
        i = bisect_right(frames, frame)-1
        color = colors[i]
        if frame != frames[i]:
            t = (frame-frames[i]) / (frames[i+1]-frames[i])
            point = tuple(a+(b-a)*t for a, b in zip(coords[i], coords[i+1]))
            if space == "lrgb":
                color = tuple(math.sqrt((1-t)*a*a + t*b*b) for a,b in zip(colors[i],colors[i+1]))
            else:
                color = display_rgb(*point) if space == "oklab" else point
        hex_color = "#" + bytes(round(255*v) for v in color).hex().upper()
        sample = {"frame": frame, "color": hex_color}
        if foreground is not None:
            ratio = contrast(foreground, rgb(hex_color))
            sample["contrast"] = round(ratio, 3)
            if worst is None or ratio < worst[0]:
                worst = (ratio, frame)
        samples.append(sample)
    result = {"space": space, "samples": samples}
    if worst is not None:
        result.update(ink=ink.upper(), minimumContrast=round(worst[0], 3), worstFrame=worst[1])
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stops", nargs="+", metavar="FRAME=#RRGGBB")
    parser.add_argument("--space", choices=("oklab", "srgb", "lrgb"), default="oklab")
    parser.add_argument("--ink", help="Opaque #RRGGBB foreground to check against each sample")
    args = parser.parse_args()
    try:
        stops = []
        for arg in args.stops:
            frame, value = arg.split("=", 1)
            stops.append((int(frame), value))
        result = build_track(stops, args.space, args.ink)
    except ValueError as exc:
        parser.error(str(exc))
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
