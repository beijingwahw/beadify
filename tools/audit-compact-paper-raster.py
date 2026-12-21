"""Verify two rulers and changed raster zones from original actual print outputs."""
from pathlib import Path
from statistics import mean
import json
import subprocess
import sys

import fitz
import numpy as np
from PIL import Image

DPI = 300.0
SCALE = DPI / 72
PX_PER_MM = DPI / 25.4


def groups(values):
    clusters = []
    for v in values:
        if not clusters or clusters[-1][-1] + 1 != v:
            clusters.append([])
        clusters[-1].append(v)
    return clusters


def nearest_tick(values, centre):
    close = [g for g in groups(list(values)) if abs(mean(g) - centre) < 6 and 1 <= len(g) <= 8]
    assert len(close) == 1, (close, centre)
    return mean(close[0])


def measurements(after, w, h):
    y = round((h - 34) * SCALE)
    right = (w - 40) * SCALE
    left = right - 50 * PX_PER_MM
    scan = np.flatnonzero(after[y] < 120)
    ax0, ax1 = (nearest_tick(scan, at) for at in (left, right))
    x = round((w - 43) * SCALE)
    bottom = (h - 36) * SCALE
    top = bottom - 50 * PX_PER_MM
    scan = np.flatnonzero(after[:, x] < 120)
    ay0, ay1 = (nearest_tick(scan, at) for at in (top, bottom))
    return [(ax1 - ax0) / PX_PER_MM, (ay1 - ay0) / PX_PER_MM]


def render(pdf, page, out):
    subprocess.run(["pdftoppm", "-f", str(page), "-l", str(page), "-r", "300", "-png",
                    "-singlefile", str(pdf), str(out)], check=True)
    return np.asarray(Image.open(out.with_suffix(".png")).convert("RGB"))


def audit(folder):
    records = [json.loads(line) for line in (folder / "single-sheet-proof.jsonl").read_text().splitlines()]
    out = folder / "renders"
    out.mkdir(exist_ok=True)
    info = []
    for row in records:
        if "sn" not in row:
            continue
        s = row["sn"]
        old = folder / (s + "-before.pdf")
        new = folder / (s + "-sheet.pdf")
        with fitz.open(str(new)) as compact, fitz.open(str(old)) as prior:
            assert len(compact) == 1 and len(prior) == 2
            w, h = compact[0].rect.width, compact[0].rect.height
            assert prior[1].rect == compact[0].rect and prior[1].mediabox == compact[0].mediabox
        a = render(old, 2, out / (s + "-before"))
        b = render(new, 1, out / (s + "-after"))
        assert a.shape == b.shape
        y, x = np.nonzero(np.any(a != b, axis=-1))
        # Only the short name slot and space reserved below the existing
        # legend may contain additional ink; no body pixels outside these
        # completely independent raster geometric witnesses may change.
        is_title = (x / SCALE >= 246) & (y / SCALE >= 15) & (y / SCALE <= 40)
        is_footer = (h - y / SCALE >= 29) & (h - y / SCALE <= 185)
        assert len(y) > 600 and (is_title | is_footer).all()
        assert is_title.any() and is_footer.any()
        grey = np.rint(np.mean(b, axis=2)).astype(np.uint8)
        horiz, vert = measurements(grey, w, h)
        assert abs(horiz - 50) <= .05 and abs(vert - 50) <= .05, (s, horiz, vert)
        info.append(dict(case=s,originalPages=2,completeSheetPages=1,
                         dimensionsPt=[w,h],unchangedArtworkOutsideDesignatedSlots=True,
                         changedHeaderPixels=int(is_title.sum()),changedFooterPixels=int(is_footer.sum()),
                         horizontalMm=round(horiz,5),verticalMm=round(vert,5),exactCellNumbers=row["samePegNumbers"]))
    assert len(info)==4
    (folder / "single-sheet-raster-evidence.json").write_text(json.dumps(info,indent=2)+"\n")
    print(json.dumps(info))
if __name__ == "__main__":
    audit(Path(sys.argv[1]))
