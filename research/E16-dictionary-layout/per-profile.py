#!/usr/bin/env python3
"""Where does EACH family's dictionary stop paying for itself?

A single global cap is the wrong instrument: the families differ by more than
an order of magnitude in how much training material exists and in how much of
it earns its place. This finds, per family, the smallest cap that gets within
1% of that family's own best, and prices every step in the only unit that
matters to a decoder — bytes of download per byte of payload saved.

    python3 research/E16-dictionary-layout/per-profile.py <fhir> <fhirxml> <web>
"""
import collections, os, statistics, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))), "scripts"))
import catalog_lib as L

WORK = "/tmp/claude-1000/-home-hugo-hzqr/a2282dc3-21dd-4ee5-8ac6-b9b279c04247/scratchpad/e16c"
os.makedirs(WORK, exist_ok=True)
CAPS = [32, 64, 128, 256, 512, 1024, 2048]      # kB
TOLERANCE = 0.01                                 # within 1% of the family's own best

fhir, fhirxml, web = (sys.argv[1:] + [None, None, None])[:3]
corpus = L.standard_corpus(fhir, fhirxml, web)
corpus, _ = L.dedup(corpus)
train, held, _ = L.split_heldout(corpus)
bt, bh = collections.defaultdict(list), collections.defaultdict(list)
for d in train: bt[d["kind"]].append(d["bytes"])
for d in held: bh[d["kind"]].append(d["bytes"])
fams = [k for k in sorted(bh) if len(bt.get(k, [])) >= 20 and len(bh[k]) >= 8]

print(f"{'family':<26}{'avail':>8}{'knee':>8}{'32 kB':>8}{'at knee':>9}"
      f"{'saved':>8}{'B saved / kB dict':>19}")
rows, total_flat32, total_knee, bytes_flat32, bytes_knee = [], 0, 0, 0, 0
for fam in fams:
    tr, he = bt[fam], bh[fam]
    avail = sum(len(b) for b in tr)
    sizes = {}
    for kb in CAPS:
        if kb * 1024 > avail * 1.1 and sizes: break
        blob = L.build_dict(tr, kb * 1024)
        dp = os.path.join(WORK, "d.bin")
        with open(dp, "wb") as fh: fh.write(blob)
        sizes[kb] = (statistics.median(L.compress_len(d, dp) for d in he), len(blob))
    best = min(v[0] for v in sizes.values())
    knee = min(kb for kb, v in sizes.items() if v[0] <= best * (1 + TOLERANCE))
    at32, at32b = sizes[32]
    atk, atkb = sizes[knee]
    saved = at32 - atk
    per_kb = saved / max(1, (atkb - at32b) / 1024)
    rows.append((fam, avail, knee, at32, atk, saved, per_kb, atkb))
    total_flat32 += at32 * len(he); total_knee += atk * len(he)
    bytes_flat32 += at32b; bytes_knee += atkb
    print(f"{fam:<26}{avail//1024:>6} kB{knee:>6} kB{at32:>8.0f}{atk:>9.0f}"
          f"{saved:>8.0f}{per_kb:>19.2f}")

print(f"\n  flat 32 kB everywhere : payload {total_flat32:>8.0f}   dictionaries {bytes_flat32/1e6:>6.2f} MB")
print(f"  measured knee per family: payload {total_knee:>8.0f}   dictionaries {bytes_knee/1e6:>6.2f} MB")
print(f"  {100*(1-total_knee/total_flat32):.1f}% smaller payloads for "
      f"{bytes_knee/max(1,bytes_flat32):.1f}x the dictionary storage")

print(f"\n  knees chosen: " + ", ".join(f"{kb} kB x{n}" for kb, n in
      sorted(collections.Counter(r[2] for r in rows).items())))
print(f"\n  the families that earn a large dictionary, and the ones that do not:")
for fam, avail, knee, at32, atk, saved, per_kb, atkb in sorted(rows, key=lambda r: -r[5]):
    verdict = "earns it" if saved > 0.05 * at32 else "32 kB is enough"
    print(f"    {fam:<26}{knee:>5} kB  saves {saved:>6.0f} B of {at32:>6.0f}  {verdict}")
