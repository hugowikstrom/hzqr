#!/usr/bin/env python3
"""Does the K-curve saturate because the corpus is exhausted, or because E05
only trained 150 candidates? Re-run with 400 and see where greedy runs dry.

If it runs dry near 71 again, 63 fixed slots is genuinely enough for this
corpus. If it keeps selecting past 150, the saturation was an artifact of
candidate generation and more slots do pay.

    python3 research/E05-dictionary-set/05-ceiling.py <fhir-dir> <work-dir>
"""
import collections, glob, json, os, re, subprocess, sys, statistics
from concurrent.futures import ThreadPoolExecutor
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FHIR, WORK = sys.argv[1], sys.argv[2]
C_CAND, HOLDOUT, DICT_CAP = 400, 300, 32 * 1024
os.makedirs(WORK, exist_ok=True)

def load(group, paths):
    out = []
    for p in sorted(paths):
        try:
            if not (200 <= os.path.getsize(p) <= 80000): continue
            doc = json.load(open(p, encoding="utf-8"))
        except Exception: continue
        out.append({"group": group, "path": p,
                    "min": json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode()})
    return out
corpus  = load("examples", glob.glob(f"{ROOT}/examples/*.json"))
corpus += load("testdata", glob.glob(f"{ROOT}/testdata/**/*.json", recursive=True))
corpus += load("catalog",  glob.glob(f"{ROOT}/catalog/documents/*.json"))
corpus += load("fhir", [p for p in glob.glob(f"{FHIR}/*.json")
                        if not any(x in p for x in (".profile.", ".canonical.", ".schema."))])
held, train = [], []
for g in ("examples", "testdata", "catalog", "fhir"):
    grp = [d for d in corpus if d["group"] == g]
    want = max(1, round(HOLDOUT * len(grp) / len(corpus)))
    step = max(1, len(grp) // want)
    for i, d in enumerate(grp):
        (held if (i % step == 0 and len([h for h in held if h["group"] == g]) < want) else train).append(d)
WORD = re.compile(r"[A-Za-zÅÄÖåäöÀ-ÿ]{4,}")
def feats(buf):
    try: doc = json.loads(buf)
    except Exception: return frozenset()
    keys, words = set(), collections.Counter()
    def walk(o):
        if isinstance(o, dict):
            for k, v in o.items(): keys.add(k); walk(v)
        elif isinstance(o, list):
            for v in o: walk(v)
        elif isinstance(o, str): words.update(w.lower() for w in WORD.findall(o)[:60])
    walk(doc); return frozenset([f"k:{k}" for k in keys] + [f"w:{w}" for w, _ in words.most_common(15)])
for d in train: d["f"] = feats(d["min"])
train = [d for d in train if d["f"]]
def jac(a, b):
    i = len(a & b); return 1.0 if not i else 1.0 - i / (len(a) + len(b) - i)
seeds = [max(range(len(train)), key=lambda i: len(train[i]["f"]))]
dmin = [jac(train[i]["f"], train[seeds[0]]["f"]) for i in range(len(train))]
while len(seeds) < C_CAND:
    nxt = max(range(len(train)), key=lambda i: dmin[i])
    seeds.append(nxt)
    for i in range(len(train)):
        dd = jac(train[i]["f"], train[nxt]["f"])
        if dd < dmin[i]: dmin[i] = dd
members = collections.defaultdict(list)
for i, d in enumerate(train):
    members[min(seeds, key=lambda s: jac(d["f"], train[s]["f"]))].append(i)
print(f"{len(train)} training documents, {len(seeds)} candidate clusters, {len(held)} held out")
paths = []
for ci, s in enumerate(seeds):
    mem = sorted(members[s], key=lambda i: len(train[i]["min"]))
    parts, total, idx = [], 0, 0
    while mem and total < DICT_CAP and idx <= 4 * len(mem):
        b = train[mem[idx % len(mem)]]["min"]; idx += 1
        if total + len(b) > DICT_CAP: b = b[: DICT_CAP - total]
        parts.append(b); total += len(b)
    p = os.path.join(WORK, f"c400-{ci:03d}.bin")
    open(p, "wb").write(b"\n".join(parts)[:DICT_CAP]); paths.append(p)
def brotli(buf, dp=None):
    a = ["brotli","-q","11","-c","-"] if not dp else ["brotli","-q","11","-D",dp,"-c","-"]
    return len(subprocess.run(a, input=buf, capture_output=True).stdout)
def row(d): return {"none": brotli(d["min"]), "with": [brotli(d["min"], p) for p in paths]}
with ThreadPoolExecutor(max_workers=12) as ex:
    rows = list(ex.map(row, held))
print(f"measured {len(rows)} x {len(paths)}")
none = [r["none"] for r in rows]
cur, picked, curve = list(none), [], []
avail = set(range(len(paths)))
while avail:
    gains = {j: sum(max(0, cur[i] - rows[i]["with"][j]) for i in range(len(rows))) for j in avail}
    j = max(gains, key=lambda x: gains[x])
    if gains[j] <= 0: break
    avail.discard(j); picked.append(j)
    cur = [min(cur[i], rows[i]["with"][j]) for i in range(len(rows))]
    curve.append({"K": len(picked), "median": statistics.median(cur), "totalGain": sum(none) - sum(cur)})
mx = curve[-1]["totalGain"]
print(f"\nbaseline no dictionary: median {statistics.median(none):.0f} B")
print(f"greedy ran dry after {len(curve)} dictionaries of {C_CAND}\n")
print("   K   median payload   % of the total gain reached   storage")
for e in curve:
    if e["K"] in (16,32,43,50,63,75,100,127,150,200,255) or e["K"] == len(curve):
        print(f"{e['K']:>4}   {e['median']:>10.0f} B   {100*e['totalGain']/mx:>26.1f}%   {e['K']*32/1024:>5.2f} MB")
for frac in (0.95,0.99,0.999,1.0):
    k = next(e["K"] for e in curve if e["totalGain"] >= frac*mx)
    print(f"  {frac*100:>6.1f}% of the gain at K={k}")
json.dump(curve, open(f"{ROOT}/research/E05-dictionary-set/curve400.json","w"), indent=1)
