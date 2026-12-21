#!/usr/bin/env python3
"""Render same-pegs visual evidence from the optional workshop visual JSON."""
import argparse
import base64
import json
from pathlib import Path

from PIL import Image, ImageColor, ImageDraw, ImageFont

CASE_MODES = ("source", "fs-family", "blue-mask", "medium-direct", "workbench", "workbench-few-singles")
LABELS = ("Area reference", "Serpentine FS", "Blue mask", "Medium direct", "Current default", "Default + fewer singles")


def font(size):
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("results", type=Path, help="workshop-results.json")
    cli.add_argument("visual", type=Path, help="workshop-visual.json")
    cli.add_argument("output", type=Path, help="destination PNG")
    cli.add_argument("--omit-portrait", action="store_true", help="skip the internal-only test portrait")
    a = cli.parse_args()
    report = json.loads(a.results.read_text())
    data = json.loads(a.visual.read_text())
    results = {row["id"]: row for row in report["results"] if row["boardLimit"] == 1 and row["colorLimit"] == 12}
    rgb = [ImageColor.getrgb(s) for s in data["palette"]]
    selected = [s for s in data["sheets"] if not a.omit_portrait or s["entry"]["id"] != "portrait"]
    slot, size, row, pad = 180, 150, 222, 22
    width, height = slot * len(CASE_MODES) + pad * 2, 98 + len(selected) * row + pad
    img = Image.new("RGB", (width, height), (27, 23, 20))
    d = ImageDraw.Draw(img)
    hi, muted, gold = (242, 233, 221), (193, 172, 152), (246, 175, 72)
    d.text((pad, 16), "BEADIFY  /  IMAGE STUDY", font=font(19), fill=gold)
    d.text((pad, 45), "One physical board, at most 12 MARD colors; same source, crop and board for each row.", font=font(14), fill=muted)
    d.text((pad, 64), "Lower far score = better modeled color match. Lower single = fewer isolated beads.", font=font(13), fill=muted)
    for i, sheet in enumerate(selected):
        entry = sheet["entry"]
        y = 96 + i * row
        w, h = sheet["w"], sheet["h"]
        d.text((pad, y), f"{entry['id']}   {w} x {h}   {entry['credit']}", font=font(14), fill=hi)
        for j, (method, label) in enumerate(zip(CASE_MODES, LABELS)):
            x = pad + j * slot
            if method == "source":
                source = Image.frombytes("RGBA", (w, h), base64.b64decode(sheet["source"])).convert("RGB")
                hint = "Same area-reduced pixels"
            else:
                source = Image.new("RGB", (w, h))
                source.putdata([rgb[k] for k in sheet["grids"][method]])
                m = results[entry["id"]]["methods"][method]
                hint = f"far {m['farDE']:.2f} / single {100*m['singleRate']:.1f}%"
            scale = max(1, size // max(w, h))
            resized = source.resize((w * scale, h * scale), Image.Resampling.NEAREST)
            box_y = y + 22
            d.rounded_rectangle((x, box_y, x + size + 3, box_y + size + 3), radius=7, fill=(15, 13, 12), outline=(80, 65, 52))
            img.paste(resized, (x+(size+3-resized.width)//2, box_y+(size+3-resized.height)//2))
            d.text((x, box_y+155), label, font=font(14), fill=hi)
            d.text((x, box_y+173), hint, font=font(11), fill=muted)
    img.save(a.output)


if __name__ == "__main__":
    main()
