#!/usr/bin/env python3
"""What each transform is worth, end to end, with a real decoder.

For each family: train one dictionary on plain training documents and one on
the transform's output from the same documents, then measure held-out
documents both ways. Only documents the transform provably round-trips are
counted, so no gain is claimed on data the codec could not actually carry.
"""
import collections, glob, os, statistics, subprocess, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(
    os.path.abspath(__file__)))), "python"))
import structure as ST
WORK = "/tmp/claude-1000/-home-hugo-hzqr/a2282dc3-21dd-4ee5-8ac6-b9b279c04247/scratchpad/e13g"
os.makedirs(WORK, exist_ok=True)
CAP = 32 * 1024
def br(b, dp=None):
    a = ["brotli","-q","11","-c","-"] if not dp else ["brotli","-q","11","-D",dp,"-c","-"]
    return len(subprocess.run(a, input=b, capture_output=True).stdout)
def blob(bs):
    bs = sorted([b for b in bs if b], key=len); parts, tot, i = [], 0, 0
    while bs and tot < CAP and i <= 4*len(bs):
        b = bs[i % len(bs)]; i += 1
        if tot + len(b) > CAP: b = b[:CAP-tot]
        parts.append(b); tot += len(b)
    return b"\n".join(parts)[:CAP]

fams = {}
for root, label in ((sys.argv[1], "fhir-json"), (sys.argv[2], "fhir-xml")):
    fs = [p for p in sorted(glob.glob(f"{root}/*")) if ".profile." not in p][:400]
    fams[label] = fs
web = sys.argv[3]
for k in sorted(os.listdir(web)):
    d = os.path.join(web, k)
    if os.path.isdir(d): fams["web-"+k] = sorted(glob.glob(f"{d}/*"))[:300]

print(f"{'family':<28}{'transform':<20}{'n':>4}{'plain+dict':>12}{'tx+dict':>10}{'gain':>8}")
for fam, fs in fams.items():
    docs = []
    for p in fs:
        try:
            b = open(p,"rb").read()
            if 300 <= len(b) <= 80000: b.decode("utf-8"); docs.append(b)
        except Exception: pass
    if len(docs) < 8: continue
    train, held = docs[:-4], docs[-4:]
    dp_plain = os.path.join(WORK, f"{fam}-plain.bin"); open(dp_plain,"wb").write(blob(train))
    for kind in ST.applicable(docs[0]):
        if kind == "none": continue
        usable = [d for d in held if ST.verify(kind, d)]
        tr = [ST.REGISTRY[kind].encode(d) for d in train if ST.verify(kind, d)]
        if len(usable) < 2 or len(tr) < 4: continue
        dp = os.path.join(WORK, f"{fam}-{kind}.bin"); open(dp,"wb").write(blob(tr))
        a = statistics.median(br(d, dp_plain) for d in usable)
        b2 = statistics.median(br(ST.REGISTRY[kind].encode(d), dp) for d in usable)
        print(f"{fam:<28}{kind:<20}{len(usable):>4}{a:>12.0f}{b2:>10.0f}{100*(1-b2/a):>7.1f}%")
