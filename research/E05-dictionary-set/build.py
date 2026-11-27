#!/usr/bin/env python3
"""E05 — how many dictionaries does a JSON standard library need, and which?

The question: instead of 1000 type-named profiles, keep ~100 dictionaries chosen
to cover the space of JSON documents, let anyone train their own on top, and let
everything else fall back to plain packed with no dictionary. Is 100 enough, and
how much is lost against the 1000 that exist today?

Method, in one pass:
  1. assemble a broad JSON corpus from four sources
  2. hold out 300 documents, stratified by source; nothing below sees them
  3. pick 150 cluster centres from the training documents by farthest-first
     traversal (Gonzalez k-center) over Jaccard distance on key names + frequent
     tokens, assign every training document to its nearest centre
  4. train one 32 kB brotli raw dictionary per cluster
  5. measure every held-out document against every candidate dictionary, against
     all 1000 existing catalogue dictionaries, and with no dictionary at all
  6. greedy facility location over the measurement matrix gives the whole
     K-curve from one matrix, for any K, without retraining

Outputs matrix.json for the report step. Deterministic: no RNG anywhere.
"""
import glob, json, os, re, subprocess, sys, collections
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FHIR = sys.argv[1]
WORK = sys.argv[2]
C_CAND   = 150          # candidate dictionaries to train
HOLDOUT  = 300          # held-out documents, stratified
DICT_CAP = 32 * 1024    # 32 kB — E01/catalog measured 32 kB within 0.5 pt of brotli's 110 kB
os.makedirs(WORK, exist_ok=True)

# ----------------------------------------------------------------- corpus
def load(group, paths):
    out = []
    for p in sorted(paths):
        try:
            size = os.path.getsize(p)
            if not (200 <= size <= 80000): continue
            doc = json.load(open(p, encoding="utf-8"))
        except Exception:
            continue
        out.append({"group": group, "path": p,
                    "min": json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode()})
    return out

corpus  = load("examples", glob.glob(f"{ROOT}/examples/*.json"))
corpus += load("testdata", glob.glob(f"{ROOT}/testdata/**/*.json", recursive=True))
corpus += load("catalog",  glob.glob(f"{ROOT}/catalog/documents/*.json"))
corpus += load("fhir", [p for p in glob.glob(f"{FHIR}/*.json")
                        if not any(x in p for x in (".profile.", ".canonical.", ".schema."))])
print(f"corpus: {len(corpus)} documents", {g: n for g, n in collections.Counter(d['group'] for d in corpus).items()})

# stratified holdout by deterministic striding, so the split is reproducible
held, train = [], []
for g in ("examples", "testdata", "catalog", "fhir"):
    grp = [d for d in corpus if d["group"] == g]
    want = max(1, round(HOLDOUT * len(grp) / len(corpus)))
    step = max(1, len(grp) // want)
    for i, d in enumerate(grp):
        (held if (i % step == 0 and len([h for h in held if h["group"] == g]) < want) else train).append(d)
print(f"held out {len(held)}, training {len(train)}")

# ----------------------------------------------------------------- features
WORD = re.compile(r"[A-Za-zÅÄÖåäöÀ-ÿ]{4,}")
def features(buf):
    try: doc = json.loads(buf)
    except Exception: return frozenset()
    keys, words = set(), collections.Counter()
    def walk(o):
        if isinstance(o, dict):
            for k, v in o.items(): keys.add(k); walk(v)
        elif isinstance(o, list):
            for v in o: walk(v)
        elif isinstance(o, str):
            words.update(w.lower() for w in WORD.findall(o)[:60])
    walk(doc)
    return frozenset([f"k:{k}" for k in keys] + [f"w:{w}" for w, _ in words.most_common(15)])

for d in train + held: d["f"] = features(d["min"])
train = [d for d in train if d["f"]]

def jac(a, b):
    if not a or not b: return 1.0
    i = len(a & b)
    return 1.0 - i / (len(a) + len(b) - i)

# ------------------------------------------- farthest-first seeding (k-center)
seeds = [max(range(len(train)), key=lambda i: len(train[i]["f"]))]
dmin = [jac(train[i]["f"], train[seeds[0]]["f"]) for i in range(len(train))]
while len(seeds) < C_CAND:
    nxt = max(range(len(train)), key=lambda i: dmin[i])
    if dmin[nxt] <= 0: break
    seeds.append(nxt)
    for i in range(len(train)):
        d = jac(train[i]["f"], train[nxt]["f"])
        if d < dmin[i]: dmin[i] = d
print(f"{len(seeds)} cluster centres")

members = collections.defaultdict(list)
for i, d in enumerate(train):
    best = min(seeds, key=lambda s: jac(d["f"], train[s]["f"]))
    members[best].append(i)

# ----------------------------------------------------------- train dictionaries
# Round-robin over members by ascending size, so the 32 kB cap is filled with a
# spread of documents rather than the first two large ones (catalog/README:
# training across a spread of sizes, not one size class).
cand = []
for ci, s in enumerate(seeds):
    mem = sorted(members[s], key=lambda i: len(train[i]["min"]))
    parts, total, idx = [], 0, 0
    while mem and total < DICT_CAP:
        i = mem[idx % len(mem)]; idx += 1
        b = train[i]["min"]
        if total + len(b) > DICT_CAP: b = b[: DICT_CAP - total]
        parts.append(b); total += len(b)
        if idx > 4 * len(mem): break
    p = os.path.join(WORK, f"cand-{ci:03d}.bin")
    open(p, "wb").write(b"\n".join(parts)[:DICT_CAP])
    cand.append({"id": f"C{ci:03d}", "path": p, "members": len(mem),
                 "bytes": os.path.getsize(p),
                 "seedGroup": train[s]["group"], "seedPath": os.path.relpath(train[s]["path"], ROOT)})
print(f"{len(cand)} candidate dictionaries, {sum(c['bytes'] for c in cand)/1e6:.2f} MB")

cat = [{"id": os.path.basename(os.path.dirname(p)), "path": p}
       for p in sorted(glob.glob(f"{ROOT}/catalog/profiles/*/dict-v1.bin"))]
print(f"{len(cat)} existing catalogue dictionaries")

# ----------------------------------------------------------------- measurement
def brotli(buf, dictpath=None):
    argv = ["brotli", "-q", "11", "-c", "-"] if not dictpath else ["brotli", "-q", "11", "-D", dictpath, "-c", "-"]
    return len(subprocess.run(argv, input=buf, capture_output=True).stdout)

def row(d):
    return {"path": os.path.relpath(d["path"], ROOT), "group": d["group"],
            "raw": len(d["min"]), "none": brotli(d["min"]),
            "cand": [brotli(d["min"], c["path"]) for c in cand],
            "cat":  [brotli(d["min"], c["path"]) for c in cat]}

with ThreadPoolExecutor(max_workers=12) as ex:
    rows = list(ex.map(row, held))
    print(f"measured {len(rows)} held-out documents")

json.dump({"cand": [{k: v for k, v in c.items() if k != "path"} for c in cand],
           "catIds": [c["id"] for c in cat], "rows": rows},
          open(os.path.join(ROOT, "research/E05-dictionary-set/matrix.json"), "w"))
print("wrote matrix.json")
