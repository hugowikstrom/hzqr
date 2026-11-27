#!/usr/bin/env python3
"""Is the catalogue general, or is it memorising near-duplicates?

A dictionary trained on documents that are near-copies of the held-out ones
reports a ratio that no new document will ever see. The repository already
records one such case: 14 bytes reported where the honest figure was 881.

Three checks:
  1. exact duplicates — identical bytes on both sides of the split
  2. near-duplicates  — a validation document whose nearest training document
                        shares most of its token set
  3. implausible ratios — payloads so small they can only be pointers

    python3 .../08-leakage-audit.py <fhir> <fhirxml> <web>
"""
import collections, glob, hashlib, json, os, re, subprocess, sys, statistics
from concurrent.futures import ThreadPoolExecutor
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FHIR, FHIRXML, WEB = sys.argv[1], sys.argv[2], sys.argv[3]
HOLDOUT_N = 16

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
val = [d for i, d in enumerate(held) if i % 2 == 1]
print(f"corpus {len(corpus)}, training {len(train)}, validation {len(val)}\n")

# ---- 1. exact duplicates
h = collections.defaultdict(list)
for d in corpus: h[hashlib.sha256(d["bytes"]).hexdigest()].append(d)
dupes = {k: v for k, v in h.items() if len(v) > 1}
dupe_docs = sum(len(v) - 1 for v in dupes.values())
print(f"1. EXACT duplicates: {len(dupes)} distinct contents appear more than once, "
      f"{dupe_docs} redundant copies ({100*dupe_docs/len(corpus):.1f}% of the corpus)")
tr = {hashlib.sha256(d['bytes']).hexdigest() for d in train}
leaked = [d for d in val if hashlib.sha256(d["bytes"]).hexdigest() in tr]
print(f"   validation documents with a byte-identical twin in training: "
      f"{len(leaked)}/{len(val)}  <-- pure leakage")
for k, n in collections.Counter(d["kind"] for d in leaked).most_common(8):
    print(f"      {k:<24}{n}")

# ---- 2. near-duplicates
TOK = re.compile(rb"[A-Za-z_][A-Za-z0-9_]{2,}")
def toks(d): return frozenset(m.group().lower() for m in TOK.finditer(d["bytes"][:40000]))
with ThreadPoolExecutor(max_workers=12) as ex:
    for d, t in zip(train+val, ex.map(toks, train+val)): d["t"] = t
bykind = collections.defaultdict(list)
for d in train: bykind[d["kind"]].append(d)
def nearest(d):
    best = 0.0
    for t in bykind[d["kind"]]:
        if not d["t"] or not t["t"]: continue
        i = len(d["t"] & t["t"])
        if not i: continue
        j = i / (len(d["t"]) + len(t["t"]) - i)
        if j > best: best = j
    return best
with ThreadPoolExecutor(max_workers=12) as ex:
    sims = list(ex.map(nearest, val))
print(f"\n2. NEAR duplicates: token-set similarity of each validation document")
print(f"   to its most similar training document of the same kind")
print(f"   median {statistics.median(sims):.2f}, "
      f"{sum(1 for s in sims if s > 0.90)}/{len(val)} above 0.90, "
      f"{sum(1 for s in sims if s > 0.98)}/{len(val)} above 0.98")
bad = collections.defaultdict(list)
for d, s in zip(val, sims): bad[d["kind"]].append(s)
print("\n   worst kinds (median similarity to nearest training document):")
for k, v in sorted(bad.items(), key=lambda x: -statistics.median(x[1]))[:10]:
    flag = "  <-- memorisable" if statistics.median(v) > 0.90 else ""
    print(f"      {k:<24}{statistics.median(v):.2f}{flag}")

# ---- 3. implausible ratios
idx = json.load(open(f"{ROOT}/catalog/profiles/index.json"))
dicts = [f"{ROOT}/catalog/profiles/{p['id']}/dict-v1.bin" for p in idx["profiles"]]
def brotli(b, dp=None):
    a = ["brotli","-q","11","-c","-"] if not dp else ["brotli","-q","11","-D",dp,"-c","-"]
    return len(subprocess.run(a, input=b, capture_output=True).stdout)
def best(d): return min(brotli(d["bytes"], x) for x in dicts)
with ThreadPoolExecutor(max_workers=12) as ex:
    bests = list(ex.map(best, val))
print(f"\n3. IMPLAUSIBLE ratios: payload as a fraction of the source")
ratios = [(b/len(d['bytes']), d, b, s) for b, d, s in zip(bests, val, sims)]
tiny = [r for r in ratios if r[0] < 0.02]
print(f"   {len(tiny)}/{len(val)} documents compress below 2% of their source")
for r, d, b, s in sorted(tiny)[:12]:
    print(f"      {d['kind']:<22}{len(d['bytes']):>7} B -> {b:>5} B  ({100*r:>4.1f}%)   "
          f"nearest-train similarity {s:.2f}")
