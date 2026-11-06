#!/usr/bin/env python3
"""Regenerate appearance_reference.json — the pinned oracle dataset for
test/appearance.test.js.

Ground truth comes from colour-science (https://colour-science.org):
  - OKLab            colour.XYZ_to_Oklab
  - ICtCp / dE_ITP   colour.XYZ_to_ICtCp("Dolby 2016"), colour.difference.delta_E_ITP
  - Hellwig 2022     colour.appearance.XYZ_to_Hellwig2022
Run in an environment with numpy + colour-science installed (colour 0.4.7 used
to produce the committed fixture):
    python tools/oracle/gen_reference.py

The grid is 16 fixed notable colors + 48 seeded-random colors; every entry's
sRGB->XYZ path uses the same IEC 61966-2-1 matrix as the app's colormath.js
(4-decimal variant in colour's sRGB dataset is why tolerances stay ~1e-3).
NOTE: the committed JSON is the test fixture — regenerate only to REFRESH it,
then re-measure tolerances in test/appearance.test.js.

Known quirks (intentionally preserved):
  - the pair-id list lives at out["pairs"]["ids"] (10-P2-22: the old same-named
    inner key was renamed in-place in the committed fixture — values
    byte-identical, only the wrapper key changed).
    Renaming the outer key (e.g. "pair_metrics") would require regenerating the
    fixture with colour-science 0.4.7, which is not reproducible offline — the
    read side (test/appearance.test.js) mirrors the nesting instead.
    Pinned dependency versions: see tools/oracle/requirements.txt.
  - The fixture is written with an explicit UTF-8 encoding and a trailing
    newline (older revisions were written with the Windows locale default
    codec and no final newline).
"""
import json
import os
import random
from pathlib import Path

import numpy as np
import colour
from colour.appearance import XYZ_to_Hellwig2022, VIEWING_CONDITIONS_HELLWIG2022
from colour.difference import delta_E_CIE2000, delta_E_ITP

FIXTURE = Path(__file__).with_name("appearance_reference.json")


def _pinned_requirements():
    """requirements.txt 里 `name==version` 锁定表（注释行跳过）。"""
    pinned = {}
    req_path = Path(__file__).with_name("requirements.txt")
    for line in req_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "==" in line:
            name, _, ver = line.partition("==")
            pinned[name.strip().lower()] = ver.strip()
    return pinned


def assert_pinned_versions():
    """P3：开跑即钉住生成口径——colour-science / numpy 的数值实现随版本漂移，
    运行环境的版本必须与 requirements.txt 锁定值一致才许复算基准；不一致
    直接拒绝生成（用错版本复算出的「基准」本身就是错的）。只加断言，不碰
    算法：换版本 = 改 requirements.txt + 重跑本脚本 + 在 test/appearance.test.js
    重测容差，三步必须一起做。"""
    pinned = _pinned_requirements()
    actual = {"colour-science": colour.__version__, "numpy": np.__version__}
    for name, ver in actual.items():
        want = pinned.get(name)
        if want is None:
            raise RuntimeError(
                f"{name} is not pinned in tools/oracle/requirements.txt — "
                f"pin it before regenerating the fixture")
        if ver != want:
            raise RuntimeError(
                f"{name} {ver} != pinned {want} (requirements.txt): regenerate "
                f"only with the pinned versions, or re-pin AND re-measure the "
                f"tolerances in test/appearance.test.js")





def rgb255_to_XYZ100(rgb):
    # sRGB (IEC 61966-2-1, D65) -> XYZ, reference scale (Y = 100)
    return colour.sRGB_to_XYZ(np.array(rgb, dtype=float) / 255) * 100


def main():
    assert_pinned_versions()
    fixed = [[0, 0, 0], [255, 255, 255], [255, 0, 0], [0, 255, 0], [0, 0, 255],
             [255, 255, 0], [0, 255, 255], [255, 0, 255], [128, 128, 128],
             [18, 52, 86], [240, 73, 53], [63, 191, 223], [62, 117, 213],
             [214, 64, 180], [70, 180, 90], [250, 215, 60]]
    rng = random.Random(0xBEAD)
    rand = [[rng.randint(0, 255), rng.randint(0, 255), rng.randint(0, 255)] for _ in range(48)]
    grid = fixed + rand

    out = {"grid": grid, "oklab": [], "ictcp": [], "hellwig": []}
    for rgb in grid:
        xyz1 = rgb255_to_XYZ100(rgb) / 100
        out["oklab"].append([float(v) for v in colour.XYZ_to_Oklab(xyz1)])
        out["ictcp"].append([float(v) for v in colour.XYZ_to_ICtCp(xyz1, method="Dolby 2016")])

    xyzw = rgb255_to_XYZ100([255, 255, 255])
    for la, yb in [(318.31, 20.0), (64.0, 20.0)]:
        rows = []
        for rgb in grid:
            s = XYZ_to_Hellwig2022(rgb255_to_XYZ100(rgb), xyzw, la, yb,
                                   VIEWING_CONDITIONS_HELLWIG2022["Average"],
                                   compute_H=False)
            rows.append([float(s.J), float(s.C), float(s.h), float(s.Q), float(s.M),
                         float(s.s), float(s.J_HK), float(s.Q_HK)])
        out["hellwig"].append({"L_A": la, "Y_b": yb, "rows": rows})

    pairs = []
    d2000, dok, ditp, dhell = [], [], [], []
    rng2 = random.Random(7331)
    xyzg = [rgb255_to_XYZ100(g) / 100 for g in grid]
    for _ in range(40):
        ia, ib = rng2.randrange(len(grid)), rng2.randrange(len(grid))
        pairs.append([ia, ib])
        la, lb = xyzg[ia], xyzg[ib]
        d2000.append(float(delta_E_CIE2000(colour.XYZ_to_Lab(la), colour.XYZ_to_Lab(lb))))
        dok.append(float(np.linalg.norm(np.array(colour.XYZ_to_Oklab(la)) - np.array(colour.XYZ_to_Oklab(lb)))))
        ditp.append(float(delta_E_ITP(colour.XYZ_to_ICtCp(la, method="Dolby 2016"),
                                      colour.XYZ_to_ICtCp(lb, method="Dolby 2016"))))
        h1 = XYZ_to_Hellwig2022(la * 100, xyzw, 64.0, 20.0, compute_H=False)
        h2 = XYZ_to_Hellwig2022(lb * 100, xyzw, 64.0, 20.0, compute_H=False)
        p1 = np.array([h1.J, h1.M * np.cos(np.radians(h1.h)), h1.M * np.sin(np.radians(h1.h))])
        p2 = np.array([h2.J, h2.M * np.cos(np.radians(h2.h)), h2.M * np.sin(np.radians(h2.h))])
        dhell.append(float(np.linalg.norm(p1 - p2)))
    out["pairs"] = {"ids": pairs, "de2000": d2000, "de_ok": dok, "de_itp": ditp, "de_hellwig": dhell}

    # atomic write: a plain write_text truncated the ground-truth fixture on any
    # mid-write crash, and appearance.test.js would then compare against a
    # half-file. tmp + os.replace leaves either the old or the new full file.
    tmp = FIXTURE.with_suffix(FIXTURE.suffix + ".tmp")
    tmp.write_text(json.dumps(out, indent=1) + "\n", encoding="utf-8")
    os.replace(tmp, FIXTURE)
    print(f"wrote {FIXTURE} ({len(grid)} colors, {len(pairs)} pairs)")


if __name__ == "__main__":
    main()
