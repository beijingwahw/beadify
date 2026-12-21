#!/usr/bin/env python3
"""Compare the same physical layout, task state, PDF, and visible geometry."""
import json
import sys
from pathlib import Path


def read(root, side):
    rows={}
    for group in ("main", "demo", "firefox", "webkit", "forced"):
        data=(root/f"{side}-{group}.jsonl").read_text().splitlines()
        assert len(data)==(5 if group=="main" else 1),(side,group,len(data))
        for line in data:
            row=json.loads(line)
            k=(row["engine"],row["art"],row["w"],row["h"],row["force"])
            assert k not in rows,k
            rows[k]=row
    return rows


def analyse(k,a,b):
    for f in ("grid","paper","boarded","confirmed","undo"):
        assert a[f]==b[f],(k,f)
    for f in ("dpr","rows","cols"):
        assert a["closed"][f]==b["closed"][f],(k,f)
    assert not b["closed"]["wideOverflow"] and b["closed"]["boardVisible"] and b["undo"],k
    w,h=b["w"],b["h"]
    x,y=a["closed"],b["closed"]
    cx,cy=x["real"],y["real"]
    p=round((cy["w"]*cy["h"])/(cx["w"]*cx["h"]),4)
    if k[2] in (568,667):
        assert y["box"]["h"]-x["box"]["h"]>=28 or p>=1.35,(k,p)
        assert y["map"]["h"]>=44
        for state in ("closed","open","numbered","focused"):
            s=b[state]
            assert not s["panelScrolled"] and all(s[t]["hit"] for t in ("map","confirm","supply")),(k,state,s)
            assert not s["mapCoversReal"],(k,state,s)
        for f in ("popoverOverPeg","popoverOverConfirmed","popoverOverSupply"):
            assert not b["open"][f],(k,f)
        assert y["rail"]>=x["rail"]-10,(k,'rail contracted excessively')
    elif k[2] in (320,1366):
        unchanged=("closed","numbered","focused") if k[2]==320 else ("closed","open","numbered","focused")
        for state in unchanged:
            for f in ("box","real","map","confirm","supply","canvas"):
                assert a[state][f]==b[state][f],(k,state,f)
        if k[2]==320:
            bo=b["open"]
            assert a["open"]["box"]["h"]==0 and not a["open"]["boardVisible"],k
            assert bo["boardVisible"] and bo["box"]==y["box"],(k,bo)
            assert bo["confirm"]["hit"] and bo["supply"]["hit"] and bo["map"]["hit"],(k,bo)
            for f in ("popoverOverPeg","popoverOverConfirmed","popoverOverSupply"):
                assert not bo[f],(k,f)
    return dict(engine=k[0],photo=k[1],width=w,height=h,forced=k[-1],dpr=y["dpr"],
                boardHeight=[x["box"]["h"],y["box"]["h"]],boardHeightWithMap=[a["open"]["box"]["h"],b["open"]["box"]["h"]],visiblePegArea=[round(cx["w"]*cx["h"],2),round(cy["w"]*cy["h"],2)],
                pegSide=[round(x["peg"],4),round(y["peg"],4)],areaMultiple=p,
                rightRailHeight=[x["rail"],y["rail"]],mapHitHeight=[x["map"]["h"],y["map"]["h"]],
                openPopCoversConfirmation=[a["open"]["popoverOverConfirmed"],b["open"]["popoverOverConfirmed"]],
                openPopCoversPeg=[a["open"]["popoverOverPeg"],b["open"]["popoverOverPeg"]],
                confirmedRows=b["confirmed"],undoExact=b["undo"],grid=b["grid"],existingPdf=b["paper"])


def main():
    folder,out=map(Path,sys.argv[1:])
    a,b=(read(folder,side) for side in ("baseline","candidate"))
    assert a.keys()==b.keys()
    rows=[analyse(k,a[k],b[k]) for k in a]
    out.write_text(json.dumps({"rows":rows},indent=2)+"\n")
    for row in rows:print(row["engine"],row["photo"],row["width"],row["height"],row["forced"],row["boardHeight"],row["areaMultiple"])

if __name__=="__main__":
    main()
