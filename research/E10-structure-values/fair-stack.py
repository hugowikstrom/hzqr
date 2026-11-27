#!/usr/bin/env python3
"""The fair version: each arrangement gets a dictionary trained on ITSELF.

Measuring keys-dropped data against a dictionary trained on plain JSON is not
a test of the structure layer — the dictionary's byte sequences simply no
longer occur. hzQR's own pipeline builds the dictionary from TRANSFORMED
samples, so the honest comparison trains one dictionary per arrangement on the
same training documents, in the same arrangement, and measures held-out
documents of that arrangement against it.

    python3 research/E10-structure-values/fair-stack.py <fhir-json-dir>
"""
import collections, glob, json, os, statistics, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FHIR = sys.argv[1]
WORK = "/tmp/claude-1000/-home-hugo-hzqr/a2282dc3-21dd-4ee5-8ac6-b9b279c04247/scratchpad/e10"
os.makedirs(WORK, exist_ok=True)
DICT_CAP = 32 * 1024

def brotli(b, dp=None):
    a = ["brotli","-q","11","-c","-"] if not dp else ["brotli","-q","11","-D",dp,"-c","-"]
    return len(subprocess.run(a, input=b, capture_output=True).stdout)

def vals(o, acc):
    if isinstance(o, dict):
        for k in sorted(o): vals(o[k], acc)
    elif isinstance(o, list):
        acc.append(str(len(o)))
        for v in o: vals(v, acc)
    else: acc.append("" if o is None else str(o))
    return acc
def cols(o, path, c):
    if isinstance(o, dict):
        for k in sorted(o): cols(o[k], f"{path}.{k}", c)
    elif isinstance(o, list):
        c[path + "#"].append(str(len(o)))
        for v in o: cols(v, f"{path}[]", c)
    else: c[path].append("" if o is None else str(o))

ARR = {
  "plain":        lambda raw, doc: raw,
  "keys-dropped": lambda raw, doc: "\x1f".join(vals(doc, [])).encode(),
  "columnar":     None,   # filled in below; the inline lambda was unreadable and wrong
}
def _columnar(raw, doc):
    c = collections.defaultdict(list)
    cols(doc, "", c)
    # field paths are shared prior knowledge too, so the stream is values only,
    # in a canonical path order — the receiver reconstructs the paths
    return "\x1e".join("\x1f".join(v) for _, v in sorted(c.items())).encode()
ARR["columnar"] = _columnar

# group by resourceType, so a dictionary is trained per type as hzQR does
byt = collections.defaultdict(list)
for p in sorted(glob.glob(f"{FHIR}/*.json")):
    if any(x in p for x in (".profile.",".canonical.",".schema.")): continue
    try:
        if not (400 <= os.path.getsize(p) <= 60000): continue
        doc = json.load(open(p, encoding="utf-8"))
    except Exception: continue
    rt = doc.get("resourceType")
    if rt: byt[rt].append((open(p,"rb").read(), doc))
byt = {k: v for k, v in byt.items() if len(v) >= 10}
print(f"{len(byt)} resource types with >=10 documents, "
      f"{sum(len(v) for v in byt.values())} documents\n")

res = collections.defaultdict(list)
for rt, docs in byt.items():
    train, held = docs[:-3], docs[-3:]
    for name, fn in ARR.items():
        tr = []
        for raw, doc in train:
            try: tr.append(fn(raw, doc))
            except Exception: pass
        if not tr: continue
        blob = b"\n".join(tr)
        dp = os.path.join(WORK, f"{rt}-{name}.bin")
        open(dp, "wb").write(blob[-DICT_CAP:] if len(blob) > DICT_CAP else blob)
        for raw, doc in held:
            try: t = fn(raw, doc)
            except Exception: continue
            res[name].append((brotli(t), brotli(t, dp), len(raw)))

print("each arrangement measured against a dictionary trained on the SAME arrangement:\n")
print("   arrangement        no dictionary   with its own dictionary   dictionary adds")
base_nd = statistics.median(x[0] for x in res["plain"])
base_wd = statistics.median(x[1] for x in res["plain"])
for name in ("plain","keys-dropped","columnar"):
    if name not in res: continue
    nd = statistics.median(x[0] for x in res[name]); wd = statistics.median(x[1] for x in res[name])
    print(f"   {name:<18}{nd:>13.0f}{wd:>26.0f}{100*(1-wd/nd):>18.1f}%")
print()
print("   the comparison that matters — best achievable per arrangement:\n")
for name in ("plain","keys-dropped","columnar"):
    if name not in res: continue
    wd = statistics.median(x[1] for x in res[name])
    print(f"   {name:<18}{wd:>8.0f} B   {100*(wd-base_wd)/base_wd:>+7.1f}% vs plain+dictionary")
