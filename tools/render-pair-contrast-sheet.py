#!/usr/bin/env python3
"""Render the same physical board coordinates before/after contrast, not marketing."""
import argparse
import base64
import json
from pathlib import Path
from PIL import Image, ImageColor, ImageDraw, ImageFont


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("report", type=Path)
    p.add_argument("grids", type=Path)
    p.add_argument("output", type=Path)
    args = p.parse_args()
    report = json.loads(args.report.read_text())
    data = json.loads(args.grids.read_text())
    colors = [ImageColor.getrgb(hex_color) for hex_color in data["palette"]]
    # It is a research fixture, not promotional use of an identifiable person.
    selected = [r for r in data["visuals"] if r["id"] != "cernan"]
    names = {
        "europe": "Europe at Night / NASA, ISS Expedition 70",
        "namib": "Namib Sand Sea / NASA Earth Observatory, Landsat",
        "swallowtail": "Tiger swallowtail / Peggy Greb, USDA ARS",
    }
    width, height = 914, 88 + 230 * len(selected) + 24
    canvas = Image.new("RGB", (width, height), (27, 22, 19))
    draw = ImageDraw.Draw(canvas)
    text, soft, orange = "#f4eade", "#bfae9d", "#f0aa54"
    font = ImageFont.load_default
    draw.text((24, 17), "BEADIFY / WHERE EXTRA CONTRAST HELPS OR HURTS", font=font(size=18), fill=orange)
    draw.text((24, 45), "One 29 x 29 board, up to 12 real MARD colors; evaluated against the original area-reduced photo.", font=font(size=14), fill=soft)
    draw.text((24, 64), "Edge F1: higher is better. Far color error and isolated pegs: lower is better.", font=font(size=13), fill=soft)
    for row, case in enumerate(selected):
        y = 91 + row * 230
        w, h = case["w"], case["h"]
        metrics = next(q["output"] for q in report["results"]
                       if q["photo"] == case["id"] and q["boardCap"] == 1 and q["colorCap"] == 12)
        draw.text((24, y), f"{names[case['id']]}  /  {w} x {h} pegs", font=font(size=15), fill=text)
        for i, (k, label) in enumerate((("input", "Area reference"), ("reference", "Current MARD"),
                                         ("checker", "Checker enhancement"), ("signed", "Existing-edge enhancement"))):
            x = 24 + 221 * i
            if k == "input":
                im = Image.frombytes("RGBA", (w, h), base64.b64decode(case["input"])).convert("RGB")
                stats = "Reference, no quantization"
            else:
                im = Image.new("RGB", (w, h))
                im.putdata([colors[value] for value in case["grids"][k]])
                m = metrics[k]
                stats = f"F1={m['edgeF1']:.3f}   Far {m['farDE']:.2f}   {m['physicalSingles']} singles"
            factor = 158 // max(w, h)
            im = im.resize((w * factor, h * factor), Image.Resampling.NEAREST)
            draw.rounded_rectangle((x, y + 26, x + 199, y + 191), radius=7, fill="#100e0c", outline="#524233")
            canvas.paste(im, (x + (200 - im.width) // 2, y + 26 + (166 - im.height) // 2))
            draw.text((x, y + 197), label, font=font(size=13), fill=text)
            draw.text((x, y + 214), stats, font=font(size=11), fill=soft)
    canvas.save(args.output)


if __name__ == "__main__":
    main()
