#!/usr/bin/env python3
"""Verify that an inset visual annotation preserves every relevant output."""
import json
import sys
from pathlib import Path


pairs = [
    ("baseline-chromium.jsonl","candidate-v2-chromium.jsonl"),
    ("baseline-firefox.jsonl","candidate-v2-firefox.jsonl"),
    ("baseline-webkit.jsonl","candidate-v2-webkit.jsonl"),
    ("baseline-firefox-desktop.jsonl","candidate-v2-firefox-desktop.jsonl"),
    ("forced-baseline.jsonl","forced-candidate.jsonl"),
]


def fits(cell, dpr):
    stroke=max(.44,min(1.3,cell*.08))
    outer=min(cell*.42,cell/2-1/dpr)
    return (outer-stroke)*dpr>=1.35


def reduce(a,b,group):
    x,y=a["readings"],b["readings"]
    fields=("id","engine","view","dims","counts","pdf","grid","done","isolatedColorRgba","targetCount","activeRowExcluded")
    assert all(a[k]==b[k] for k in fields),(group,a["engine"],a["id"],a["view"],[s for s in fields if a[s]!=b[s]])
    assert all(x[k]==y[k] for k in ("W","H","cell","dpr","board","actualRow","activeRowRgba")),(group,a["id"])
    centers=lambda p:[(i["x"],i["y"],i["hex"],i["mid"]) for i in p["stats"]]
    assert centers(x)==centers(y),(group,a["engine"],a["id"],a["view"],"changed material centre")
    if a["id"]=="demo" or not fits(y["cell"],y["dpr"]):
        assert x["bitmap"]==y["bitmap"] and a["beforeVisibleCues"]==b["beforeVisibleCues"],(group,a["id"],"unexpected whole board change")
    else:
        assert a["targetCount"]>=6,(group,a["id"],"the actual area lacks visible near-black photo pegs")
        assert b["beforeVisibleCues"]-a["beforeVisibleCues"]>=10,(group,a["id"],"fewer than ten new visible cues")
        assert b["contrast80Median"]>a["contrast80Median"],(group,a["id"],"no optical readout improvement")
    assert sum(z.bit_count() for z in a["done"])==1
    return dict(group=group,engine=b["engine"],view=b["view"],scene=b["id"],dpr=y["dpr"],pegCss=round(y["cell"],4),
                darkEdgePegs=b["targetCount"],sampled=len(y["stats"]),visibleBefore=a["beforeVisibleCues"],
                visibleAfter=b["beforeVisibleCues"],contrastBefore=round(a["contrast80Median"],4),
                contrastAfter=round(b["contrast80Median"],4),eligible=fits(y["cell"],y["dpr"]) and b["id"]!="demo",
                centreSame=True,physicalPdfSha=b["pdf"],gridSha=b["grid"],confirmed=b["done"],
                insideActiveRowSha=y["activeRowRgba"],isolatedColorSha=b["isolatedColorRgba"],
                sameWholeBitmap=x["bitmap"]==y["bitmap"])


def main():
    root=Path(sys.argv[1]);out=Path(sys.argv[2])
    results=[]
    for left,right in pairs:
        a,b=(list(map(json.loads,(root/file).read_text().splitlines())) for file in (left,right))
        assert len(a)==len(b) and len(a)>0
        report=[reduce(x,y,left) for x,y in zip(a,b)]
        results.extend(report)
    out.write_text(json.dumps({"rows":results},indent=2)+"\n")
    for row in results:
        print(row["engine"],row["view"],row["scene"],row["dpr"],row["visibleBefore"],"->",row["visibleAfter"],
              row["contrastBefore"],"->",row["contrastAfter"])


if __name__=="__main__":
    main()
