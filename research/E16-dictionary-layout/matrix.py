#!/usr/bin/env python3
"""The full dictionary-size matrix: every family at every cap, measured once
and saved, so later questions do not re-run the compressor.

Writes research/E16-dictionary-layout/matrix.json and prints it.
"""
import collections, json, os, statistics, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))), "scripts"))
import catalog_lib as L
HERE = os.path.dirname(os.path.abspath(__file__))
WORK = "/tmp/claude-1000/-home-hugo-hzqr/a2282dc3-21dd-4ee5-8ac6-b9b279c04247/scratchpad/e16m"
os.makedirs(WORK, exist_ok=True)
GRID = [32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024, 2048]

fhir, fhirxml, web = (sys.argv[1:] + [None, None, None])[:3]
corpus = L.standard_corpus(fhir, fhirxml, web)
corpus, _ = L.dedup(corpus)
train, held, _ = L.split_heldout(corpus)
bt, bh = collections.defaultdict(list), collections.defaultdict(list)
for d in train: bt[d["kind"]].append(d["bytes"])
for d in held: bh[d["kind"]].append(d["bytes"])
fams = [k for k in sorted(bh) if len(bt.get(k, [])) >= 20 and len(bh[k]) >= 8]

out = {}
for fam in fams:
    tr, he = bt[fam], bh[fam]
    pts = {}
    for kb in GRID:
        blob = L.build_dict(tr, kb * 1024)
        dp = os.path.join(WORK, "d.bin")
        with open(dp, "wb") as fh: fh.write(blob)
        pts[kb] = {"payload": statistics.median(L.compress_len(d, dp) for d in he),
                   "dictBytes": len(blob)}
        if len(blob) < kb * 1024: break
    out[fam] = {"availableBytes": sum(len(b) for b in tr),
                "heldOut": len(he),
                "medianSource": statistics.median(len(d) for d in he),
                "points": pts}
with open(os.path.join(HERE, "matrix.json"), "w") as fh: json.dump(out, fh, indent=1)

def knee(pts, tol=0.01):
    best = min(v["payload"] for v in pts.values())
    return min(kb for kb, v in pts.items() if v["payload"] <= best * (1 + tol))

print("median payload in bytes, by dictionary cap.  * = this family's knee "
      "(within 1% of its own best)\n")
hdr = f"{'family':<24}{'src':>6}{'avail':>8}"
for kb in GRID: hdr += f"{kb:>7}"
print(hdr)
for fam in fams:
    r = out[fam]; pts = r["points"]; k = knee(pts)
    line = f"{fam:<24}{r['medianSource']:>6.0f}{r['availableBytes']//1024:>6}kB"
    for kb in GRID:
        if kb not in pts: line += f"{'·':>7}"; continue
        mark = "*" if kb == k else " "
        line += f"{pts[kb]['payload']:>6.0f}{mark}"
    print(line)
print(f"\n{'knee':<24}{'':>14}" + "".join(
    f"{sum(1 for f in fams if knee(out[f]['points']) == kb):>7}" for kb in GRID)
    + "   families choosing each cap")
