#!/usr/bin/env python3
"""Audit local TTF/OTF/TTC metadata without installing the fonts."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

from fontTools.ttLib import TTCollection, TTFont


FONT_SUFFIXES = {".ttf", ".otf", ".ttc", ".otc"}
LATIN_SAMPLE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
CJK_SAMPLE = "繁體中文臺灣標題動畫測試"


def preferred_name(font: TTFont, name_id: int) -> str:
    names = [record for record in font["name"].names if record.nameID == name_id]
    names.sort(
        key=lambda record: (
            record.platformID != 3,
            record.langID not in {0x0409, 0x0404, 0x0C04, 0x1404},
        )
    )
    for record in names:
        try:
            value = record.toUnicode().strip()
        except Exception:
            continue
        if value:
            return value
    return ""


def inspect_face(font: TTFont, file_path: Path, face_index: int | None) -> dict[str, Any]:
    cmap: set[int] = set()
    for table in font["cmap"].tables:
        if table.isUnicode():
            cmap.update(table.cmap)

    latin_count = sum(ord(char) in cmap for char in LATIN_SAMPLE)
    cjk_count = sum(ord(char) in cmap for char in CJK_SAMPLE)
    os2 = font.get("OS/2")
    weight_class = getattr(os2, "usWeightClass", None)
    width_class = getattr(os2, "usWidthClass", None)

    return {
        "file": file_path.name,
        "faceIndex": face_index,
        "family": preferred_name(font, 1),
        "subfamily": preferred_name(font, 2),
        "fullName": preferred_name(font, 4),
        "postScriptName": preferred_name(font, 6),
        "weightClass": weight_class,
        "widthClass": width_class,
        "glyphCount": len(font.getGlyphOrder()),
        "coverage": {
            "latinSample": f"{latin_count}/{len(LATIN_SAMPLE)}",
            "traditionalChineseSample": f"{cjk_count}/{len(CJK_SAMPLE)}",
        },
        "embeddedLicense": preferred_name(font, 13),
        "licenseUrl": preferred_name(font, 14),
    }


def inspect_file(path: Path) -> list[dict[str, Any]]:
    if path.suffix.lower() in {".ttc", ".otc"}:
        collection = TTCollection(path, lazy=True)
        try:
            return [inspect_face(font, path, index) for index, font in enumerate(collection.fonts)]
        finally:
            collection.close()

    font = TTFont(path, lazy=True)
    try:
        return [inspect_face(font, path, None)]
    finally:
        font.close()


def as_markdown(rows: list[dict[str, Any]], source: Path) -> str:
    lines = [
        "# Font Audit",
        "",
        f"Source: `{source}`",
        "",
        "| File / face | Family | Style | Weight | Width | Glyphs | Latin | 繁中 sample | Embedded license |",
        "|---|---|---|---:|---:|---:|---:|---:|---|",
    ]
    for row in rows:
        face = row["file"] if row["faceIndex"] is None else f'{row["file"]} #{row["faceIndex"]}'
        license_text = row["embeddedLicense"].replace("|", "\\|").replace("\n", " ")
        if len(license_text) > 80:
            license_text = license_text[:77] + "..."
        lines.append(
            "| "
            + " | ".join(
                [
                    face,
                    row["family"],
                    row["subfamily"],
                    str(row["weightClass"] or ""),
                    str(row["widthClass"] or ""),
                    str(row["glyphCount"]),
                    row["coverage"]["latinSample"],
                    row["coverage"]["traditionalChineseSample"],
                    license_text,
                ]
            )
            + " |"
        )
    lines.append("")
    lines.append("Coverage samples are smoke tests, not proof of complete language support.")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("font_dir", type=Path, help="Folder containing font files")
    parser.add_argument("--format", choices=("json", "markdown"), default="markdown")
    parser.add_argument("--output", type=Path, help="Optional UTF-8 output file")
    args = parser.parse_args()

    font_dir = args.font_dir.resolve()
    if not font_dir.is_dir():
        parser.error(f"Not a directory: {font_dir}")

    files = sorted(
        (path for path in font_dir.rglob("*") if path.is_file() and path.suffix.lower() in FONT_SUFFIXES),
        key=lambda path: str(path).lower(),
    )
    if not files:
        parser.error(f"No supported font files found in: {font_dir}")

    rows: list[dict[str, Any]] = []
    failures: list[dict[str, str]] = []
    for path in files:
        try:
            rows.extend(inspect_file(path))
        except Exception as exc:
            failures.append({"file": str(path), "error": str(exc)})

    if args.format == "json":
        rendered = json.dumps(
            {"source": str(font_dir), "fonts": rows, "failures": failures},
            ensure_ascii=False,
            indent=2,
        )
    else:
        rendered = as_markdown(rows, font_dir)
        if failures:
            rendered += "\n## Failures\n\n" + "\n".join(
                f'- `{item["file"]}`: {item["error"]}' for item in failures
            )

    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(rendered + "\n", encoding="utf-8")
    else:
        print(rendered)

    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
