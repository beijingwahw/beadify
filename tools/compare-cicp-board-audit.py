"""Independently score native source and exact quantized grid comparisons."""
from itertools import combinations
import json
from pathlib import Path
import sys

import numpy as np


def main():
    root, output = map(Path, sys.argv[1:])
    files = json.loads((root / "manifest.json").read_text())
    engines = ["chromium", "firefox", "webkit"]
    logs = {}
    for engine in engines:
        records = [json.loads(line) for line in (root / (engine + ".jsonl")).read_text().splitlines()]
        assert len(records) == len(files) and all(x["transportExact"] and not x["hdr"] for x in records)
        logs[engine] = {i["id"]: i for i in records}

    def pixels(e, key):
        return np.frombuffer((root / e / (key + ".rgba")).read_bytes(), dtype=np.uint8).reshape(-1, 4).astype(np.int32)

    def pattern(e, key):
        return np.array(json.loads((root / e / (key + ".indices.json")).read_text())["indices"])

    summary = {}
    for item in files:
        key = item["id"]
        measured = []
        for e1, e2 in combinations(engines, 2):
            a, b = (logs[e][key] for e in (e1, e2))
            assert a["chart"] == b["chart"] and a["size"] == b["size"] == item["size"]
            x, y = (pixels(e, key) for e in (e1, e2))
            assert len(x) == len(y) == a["size"][0] * a["size"][1]
            assert np.array_equal(x[:, 3], y[:, 3])
            mean = np.abs(x[:, :3] - y[:, :3]).mean()
            modified = (pattern(e1, key) != pattern(e2, key)).mean()
            measured.append(dict(engines=[e1, e2], meanAbsRgbCode=round(float(mean), 6),
                                 fractionChangedGrid=round(float(modified), 6),
                                 samePhysicalPdf=a["pdfSha256"] == b["pdfSha256"]))
        summary[key] = measured
    controls = {}
    for e in engines:
        for p in ["earth", "canid"]:
            exact = np.array_equal(pixels(e, p + "-pq16"), pixels(e, p + "-pq-retagged-control"))
            controls.setdefault(e, {})[p] = exact
    same_sdr = all(q["meanAbsRgbCode"] == q["fractionChangedGrid"] == 0
                   for k, pairs in summary.items() if k.endswith("sdr16") for q in pairs)
    major = {
        k: any(q["meanAbsRgbCode"] >= 12 and q["fractionChangedGrid"] >= .10 for q in pairs)
        for k, pairs in summary.items() if k.endswith("pq16")
    }
    result = dict(crossEngine=summary, exactWithDeliberatelyWrongRetag=controls,
                  acrossEngineSdrSourceAndGridExact=same_sdr, ownThreshold=major,
                  investigateBoundedNotice=all(major.values()), manifest=files, actualPrintReceipts=logs)
    output.write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({k: result[k] for k in ("exactWithDeliberatelyWrongRetag", "acrossEngineSdrSourceAndGridExact",
                                            "ownThreshold", "investigateBoundedNotice")}))
if __name__ == "__main__":
    main()
