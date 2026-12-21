#!/usr/bin/env python3
"""Audit the shipped NASA example's exact 5 mm PDF independently with Poppler.

Pass the unmodified and current browser downloads to prove that the body of
each A4 page did not change. This calculates rendered dimensions, not the
scale of a physical printer. Python Pillow and Poppler are optional tooling.
"""
import argparse
import json
import subprocess
from pathlib import Path
from statistics import mean
from tempfile import TemporaryDirectory
from PIL import Image, ImageChops

DPI = 300
PX_PER_MM = DPI / 25.4

def runs(xs):
    groups = []
    for x in xs:
        if not groups or groups[-1][-1] + 1 != x:
            groups.append([])
        groups[-1].append(x)
    return groups

def tick_distance(img, y, x0, x1):
    ticks = runs(x for x in range(x0, x1) if img.getpixel((x, y)) < 120)
    assert len(ticks) == 2 and all(2 <= len(t) <= 5 for t in ticks), ticks
    return (mean(ticks[1]) - mean(ticks[0])) / PX_PER_MM

def render(pdf, stem):
    subprocess.run(["pdftoppm", "-r", str(DPI), "-gray", "-png", pdf, str(stem)], check=True)
    paths = sorted(stem.parent.glob(stem.name + "-*.png"))
    assert len(paths) == 5, paths
    return [Image.open(p).convert("L") for p in paths]

def audit(before, after):
    with TemporaryDirectory() as tmp:
        old = render(before, Path(tmp) / "old")
        new = render(after, Path(tmp) / "new")
        before_cover, *before_boards = old
        cover, *boards = new
        assert all(p.size == (2480, 3509) for p in [*old, *new]), "A4 at 300 DPI"
        assert ImageChops.difference(cover, before_cover).getbbox() is None
        report = {"dpi": DPI, "cover_unchanged": True, "body_unchanged": [], "rulers_mm": []}
        for old_board, board in zip(before_boards, boards, strict=True):
            assert ImageChops.difference(board.crop((0, 0, 2480, 3325)),
                                         old_board.crop((0, 0, 2480, 3325))).getbbox() is None
            report["body_unchanged"].append(True)
            mm = tick_distance(board, 3354, 1700, 2325)
            assert abs(mm - 50) < .10
            report["rulers_mm"].append(round(mm, 4))
            assert all(old_board.getpixel((x, 3354)) == 255 for x in range(1700, 2325))
        assert abs(tick_distance(cover, 3258, 195, 810) - 50) < .10
        grid = boards[0]
        # First physical board is full 29×29. The long vertical strokes are
        # distinguished from isolated beads and digits by their run length.
        cols = runs(x for x in range(366, 2120) if sum(
            grid.getpixel((x, y)) < 235 for y in range(228, 500)) > 265)
        assert len(cols) == 30, len(cols)
        centers = list(map(mean, cols))
        gaps = [(b - a) / PX_PER_MM for a, b in zip(centers, centers[1:])]
        assert all(abs(g - 5) < .10 for g in gaps), gaps
        report["peg_intervals"] = len(gaps)
        report["pitch_mm"] = {"min": round(min(gaps), 4), "mean": round(mean(gaps), 4),
                              "max": round(max(gaps), 4)}
        return report

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before")
    parser.add_argument("after")
    args = parser.parse_args()
    print(json.dumps(audit(args.before, args.after), indent=2))
