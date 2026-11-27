#!/usr/bin/env python3
"""Does a dictionary trained on one format beat the utility-allocated set?

Utility allocation maximises total bytes saved, so a kind with few documents
in the selection set is starved however compressible it is. This trains one
dictionary per kind on that kind's own training documents and measures it on
that kind's validation documents — the service-guarantee floor, priced.

    python3 research/E05-dictionary-set/07-per-format.py <fhir> <fhirxml> <web> <work>
"""
import collections, glob, json, os, re, subprocess, sys, statistics
from concurrent.futures import ThreadPoolExecutor
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FHIR, FHIRXML, WEB, WORK = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
HOLDOUT_N, DICT_CAP = 16, 32 * 1024
os.makedirs(WORK, exist_ok=True)

def collect(kind, paths, cap=None):
    out = []
    for p in (sorted(paths)[:cap] if cap else sorted(paths)):
        try:
            if not (250 <= os.path.getsize(p) <= 100_000): continue
            b = open(p, "rb").read(); b.decode("utf-8")
        except Exception: continue
        out.append({"kind": kind, "path": p, "bytes": b})
    return out
corpus  = collect("repo-examples", glob.glob(f"{ROOT}/examples/*.json"))
corpus += collect("repo-testdata", glob.glob(f"{ROOT}/testdata/**/*.json", recursive=True))
corpus += collect("catalog-docs",  glob.glob(f"{ROOT}/catalog/documents/*.json"))
corpus += collect("fhir-json", [p for p in glob.glob(f"{FHIR}/*.json") if not any(x in p for x in (".profile.",".canonical.",".schema."))])
corpus += collect("fhir-xml", [p for p in glob.glob(f"{FHIRXML}/*.xml") if ".profile." not in p])
corpus += collect("system-xml", glob.glob("/usr/share/*/*.xml")+glob.glob("/usr/share/*/*/*.xml"), cap=1200)
corpus += collect("repo-markdown", glob.glob(f"{ROOT}/**/*.md", recursive=True))
corpus += collect("repo-text", glob.glob(f"{ROOT}/**/*.txt", recursive=True))
corpus += collect("repo-source", glob.glob(f"{ROOT}/**/*.mjs", recursive=True)+glob.glob(f"{ROOT}/**/*.js", recursive=True))
for k in sorted(os.listdir(WEB)):
    d = os.path.join(WEB, k)
    if os.path.isdir(d): corpus += collect(f"web-{k}", glob.glob(f"{d}/*"))

kinds = collections.Counter(d["kind"] for d in corpus)
held, train = [], []
for k in kinds:
    grp = [d for d in corpus if d["kind"] == k]
    step = max(1, len(grp)//HOLDOUT_N); n = 0
    for i, d in enumerate(grp):
        if i % step == 0 and n < HOLDOUT_N: held.append(d); n += 1
        else: train.append(d)
val = [d for i, d in enumerate(held) if i % 2 == 1]      # the same validation half as the rebuild

def brotli(b, dp=None):
    a = ["brotli","-q","11","-c","-"] if not dp else ["brotli","-q","11","-D",dp,"-c","-"]
    return len(subprocess.run(a, input=b, capture_output=True).stdout)

# one dictionary per kind, trained only on that kind, spread over document sizes
perkind = {}
for k in kinds:
    mem = sorted([d for d in train if d["kind"] == k], key=lambda d: len(d["bytes"]))
    if not mem: continue
    parts, total, idx = [], 0, 0
    while total < DICT_CAP and idx <= 4*len(mem):
        b = mem[idx % len(mem)]["bytes"]; idx += 1
        if total + len(b) > DICT_CAP: b = b[:DICT_CAP-total]
        parts.append(b); total += len(b)
    p = os.path.join(WORK, f"k-{re.sub(r'[^a-z0-9]','_',k)}.bin")
    open(p, "wb").write(b"\n".join(parts)[:DICT_CAP])
    perkind[k] = (p, len(mem))

# the catalogue the rebuild just wrote — the utility-allocated set
cat = [f"{ROOT}/catalog/profiles/{p['id']}/dict-v1.bin"
       for p in json.load(open(f"{ROOT}/catalog/profiles/index.json"))["profiles"]]

def row(d):
    own = perkind.get(d["kind"])
    return {"kind": d["kind"], "none": brotli(d["bytes"]),
            "util": min(brotli(d["bytes"], c) for c in cat),
            "own":  brotli(d["bytes"], own[0]) if own else None}
with ThreadPoolExecutor(max_workers=12) as ex:
    rows = list(ex.map(row, val))

print(f"{len(rows)} validation documents, {len(kinds)} kinds, {len(cat)} utility-allocated dictionaries\n")
print(f"{'kind':<24}{'n':>3}{'no dict':>9}{'utility':>9}{'own':>9}{'utility':>10}{'own':>8}{'own wins by':>13}")
tot_u = tot_o = tot_n = 0
starved = []
for k in sorted(kinds):
    ix = [r for r in rows if r["kind"] == k]
    if not ix or ix[0]["own"] is None: continue
    n0 = statistics.median(r["none"] for r in ix)
    u  = statistics.median(r["util"] for r in ix)
    o  = statistics.median(r["own"] for r in ix)
    tot_n += sum(r["none"] for r in ix); tot_u += sum(min(r["util"],r["none"]) for r in ix)
    tot_o += sum(min(r["util"],r["own"],r["none"]) for r in ix)
    gu, go = 100*(1-u/n0), 100*(1-o/n0)
    mark = "  <--" if go - gu > 10 else ""
    if go - gu > 10: starved.append((k, gu, go))
    print(f"{k:<24}{len(ix):>3}{n0:>9.0f}{u:>9.0f}{o:>9.0f}{gu:>9.1f}%{go:>7.1f}%{go-gu:>11.1f}pt{mark}")
print(f"\npooled, all kinds: no dict {tot_n} B")
print(f"  utility allocation only          {tot_u} B  ({100*(1-tot_u/tot_n):.1f}%)")
print(f"  utility + a per-format floor     {tot_o} B  ({100*(1-tot_o/tot_n):.1f}%)")
print(f"  the floor is worth {100*(tot_u-tot_o)/tot_n:.1f} percentage points overall,"
      f" and costs {len(perkind)} dictionaries ({len(perkind)*32/1024:.2f} MB)")
print(f"\nkinds the utility allocation starved by more than 10 points: {len(starved)}")
for k, gu, go in sorted(starved, key=lambda x: x[1]-x[2]):
    print(f"  {k:<24}{gu:>6.1f}%  ->{go:>6.1f}%")
