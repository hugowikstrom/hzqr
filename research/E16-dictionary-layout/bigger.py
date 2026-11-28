#!/usr/bin/env python3
"""How far does raising the dictionary cap actually go?

E16's first run found 110 kB worth 3.2% over 32 kB. But 110 kB is not a real
limit: server/profiles.mjs calls it "brotli's LZ window", and brotli's window
at -q 11 defaults to lgwin 22, which is 4 MB. The cap was folklore. This finds
where the curve actually flattens, and prices each step in download size.
"""
import collections, os, statistics, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))), "scripts"))
import catalog_lib as L
WORK = "/tmp/claude-1000/-home-hugo-hzqr/a2282dc3-21dd-4ee5-8ac6-b9b279c04247/scratchpad/e16b"
os.makedirs(WORK, exist_ok=True)
CAPS = [32, 64, 110, 256, 512, 1024, 2048]      # kB

fhir, fhirxml, web = (sys.argv[1:] + [None, None, None])[:3]
corpus = L.standard_corpus(fhir, fhirxml, web)
corpus, _ = L.dedup(corpus)
train, held, _ = L.split_heldout(corpus)
bt, bh = collections.defaultdict(list), collections.defaultdict(list)
for d in train: bt[d["kind"]].append(d["bytes"])
for d in held: bh[d["kind"]].append(d["bytes"])
fams = [k for k in sorted(bh) if len(bt.get(k, [])) >= 20 and len(bh[k]) >= 8]
print(f"{len(fams)} families\n")

tot, built = collections.defaultdict(int), collections.defaultdict(int)
for fam in fams:
    tr, he = bt[fam], bh[fam]
    avail = sum(len(b) for b in tr)
    for kb in CAPS:
        blob = L.build_dict(tr, kb * 1024)
        dp = os.path.join(WORK, "d.bin")
        with open(dp, "wb") as fh: fh.write(blob)
        tot[kb] += statistics.median(L.compress_len(d, dp) for d in he) * len(he)
        built[kb] += len(blob)
print(f"{'cap':>7}{'median total B':>16}{'vs 32 kB':>11}{'marginal':>11}{'dictionary MB':>15}")
prev = None
for kb in CAPS:
    d = 100 * (tot[kb] / tot[32] - 1)
    m = "" if prev is None else f"{100*(tot[kb]/prev-1):+.1f}%"
    print(f"{kb:>5} kB{tot[kb]:>16.0f}{d:>10.1f}%{m:>11}{built[kb]/1e6:>14.2f}")
    prev = tot[kb]
print(f"\n  dictionary bytes actually available per family: "
      f"min {min(sum(len(b) for b in bt[f]) for f in fams)//1024} kB, "
      f"median {sorted(sum(len(b) for b in bt[f]) for f in fams)[len(fams)//2]//1024} kB, "
      f"max {max(sum(len(b) for b in bt[f]) for f in fams)//1024} kB")
