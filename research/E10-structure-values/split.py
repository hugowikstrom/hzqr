#!/usr/bin/env python3
"""E10 — is the dictionary only paying for the FIRST occurrence of structure,
and what happens if the structure is cracked out and the values streamed?

Two questions, one script.

A. Does dictionary gain fall as documents grow? Brotli already handles
   repetition WITHIN a document, so a dictionary should mostly buy the first
   occurrence of the structure. If so, its value is a small-payload effect —
   which is precisely the QR case.

B. What does separating structure from values buy? Three reversible-in-
   principle arrangements, all measured as PROXIES — they bound what a real
   codec could reach, they are not codecs:

     keys-dropped   values in canonical key order; the receiver knows the keys
     columnar       values grouped BY FIELD PATH across all records, so each
                    stream is homogeneous — the Parquet/Arrow idea
     skeleton+cols  the structure as a separate stream, then the columns

    python3 research/E10-structure-values/split.py <fhir-json-dir>
"""
import collections, glob, json, os, statistics, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FHIR = sys.argv[1]

def brotli(b, dp=None):
    a = ["brotli","-q","11","-c","-"] if not dp else ["brotli","-q","11","-D",dp,"-c","-"]
    return len(subprocess.run(a, input=b, capture_output=True).stdout)

def walk_values(o, acc):
    if isinstance(o, dict):
        for k in sorted(o): walk_values(o[k], acc)
    elif isinstance(o, list):
        acc.append(str(len(o)))
        for v in o: walk_values(v, acc)
    else: acc.append("" if o is None else str(o))
    return acc

def columns(o, path, cols, skel):
    """Values grouped by field path; the skeleton keeps shape and nothing else."""
    if isinstance(o, dict):
        skel.append("{" + ",".join(sorted(o)))
        for k in sorted(o): columns(o[k], f"{path}.{k}", cols, skel)
        skel.append("}")
    elif isinstance(o, list):
        skel.append(f"[{len(o)}")
        for v in o: columns(v, f"{path}[]", cols, skel)
        skel.append("]")
    else:
        cols[path].append("" if o is None else str(o))

def arrangements(raw):
    doc = json.loads(raw)
    out = {}
    out["plain"] = raw
    out["keys-dropped"] = "\x1f".join(walk_values(doc, [])).encode()
    cols, skel = collections.defaultdict(list), []
    columns(doc, "", cols, skel)
    # columnar: one stream per path, paths in sorted order, values in document order
    body = "\x1e".join("\x1f".join(v) for _, v in sorted(cols.items()))
    out["columnar"] = body.encode()
    out["skeleton+cols"] = ("".join(skel) + "\x1d" + body).encode()
    return out

idx = json.load(open(f"{ROOT}/catalog/profiles/index.json"))
dicts = [f"{ROOT}/catalog/profiles/{p['id']}/dict-v1.bin" for p in idx["profiles"]]

files = [p for p in sorted(glob.glob(f"{FHIR}/*.json"))
         if not any(x in p for x in (".profile.", ".canonical.", ".schema."))]
files = files[::7][:260]

def measure(p):
    raw = open(p, "rb").read()
    if not (400 <= len(raw) <= 80000): return None
    try: arr = arrangements(raw)
    except Exception: return None
    r = {"size": len(raw), "none": brotli(raw), "dict": min(brotli(raw, d) for d in dicts)}
    for k, v in arr.items():
        if k != "plain": r[k] = brotli(v)
    return r

with ThreadPoolExecutor(max_workers=12) as ex:
    rows = [r for r in ex.map(measure, files) if r]
print(f"{len(rows)} FHIR JSON documents\n")

print("A. does the dictionary's value fall as documents grow?\n")
print("   size band          n   no dict   with dict   dictionary saves")
bands = [(400,1000),(1000,2500),(2500,6000),(6000,15000),(15000,80000)]
for lo, hi in bands:
    g = [r for r in rows if lo <= r["size"] < hi]
    if len(g) < 4: continue
    n0 = statistics.median(r["none"] for r in g); n1 = statistics.median(r["dict"] for r in g)
    print(f"   {lo:>6}-{hi:<9}{len(g):>4}{n0:>10.0f}{n1:>12.0f}{100*(1-n1/n0):>17.1f}%")

print("\nB. cracking the structure out of the values (proxies, not codecs)\n")
print("   arrangement        median bytes   vs plain brotli   vs brotli+dictionary")
base = statistics.median(r["none"] for r in rows)
bd   = statistics.median(r["dict"] for r in rows)
print(f"   {'plain':<18}{base:>12.0f}{'—':>18}{'—':>22}")
print(f"   {'plain + dictionary':<18}{bd:>12.0f}{100*(bd-base)/base:>17.1f}%{'—':>22}")
for k in ("keys-dropped","columnar","skeleton+cols"):
    m = statistics.median(r[k] for r in rows)
    print(f"   {k:<18}{m:>12.0f}{100*(m-base)/base:>17.1f}%{100*(m-bd)/bd:>21.1f}%")

print("\n   and the same arrangements by size band, against plain brotli:\n")
print("   size band          n  keys-dropped   columnar   skeleton+cols   dictionary")
for lo, hi in bands:
    g = [r for r in rows if lo <= r["size"] < hi]
    if len(g) < 4: continue
    b = statistics.median(r["none"] for r in g)
    cells = [100*(1-statistics.median(r[k] for r in g)/b) for k in ("keys-dropped","columnar","skeleton+cols","dict")]
    print(f"   {lo:>6}-{hi:<9}{len(g):>4}" + "".join(f"{c:>13.1f}%" for c in cells))

# ---------------------------------------------------------------------------
# The decisive one: do the dictionary and the structure split STACK, or are
# they substitutes? A dictionary already contains the field names as shared
# prior knowledge; dropping them separately may recover the same bytes twice.
# E02 found the schema layer adding nothing on top of a dictionary, and the
# paper currently claims ~35% is "unclaimed". This tests that claim.
if os.environ.get("E10_STACK"):
    def measure2(p):
        raw = open(p, "rb").read()
        if not (400 <= len(raw) <= 80000): return None
        try: arr = arrangements(raw)
        except Exception: return None
        kd = arr["keys-dropped"]
        return {"none": brotli(raw), "dict": min(brotli(raw, d) for d in dicts),
                "kd": brotli(kd), "kd_dict": min(brotli(kd, d) for d in dicts)}
    with ThreadPoolExecutor(max_workers=12) as ex:
        rs = [r for r in ex.map(measure2, files) if r]
    med = lambda k: statistics.median(r[k] for r in rs)
    print(f"\nC. do they stack?  ({len(rs)} documents)\n")
    print(f"   plain brotli                        {med('none'):>7.0f} B")
    print(f"   + dictionary                        {med('dict'):>7.0f} B   {100*(1-med('dict')/med('none')):>5.1f}%")
    print(f"   + keys dropped                      {med('kd'):>7.0f} B   {100*(1-med('kd')/med('none')):>5.1f}%")
    print(f"   + both                              {med('kd_dict'):>7.0f} B   {100*(1-med('kd_dict')/med('none')):>5.1f}%")
    extra = 100*(1-med('kd_dict')/med('dict'))
    print(f"\n   dropping keys ON TOP of the dictionary is worth {extra:+.1f}%")
    print("   -> they are " + ("COMPLEMENTS: the structure layer is still unclaimed"
                               if extra > 5 else
                               "SUBSTITUTES: the dictionary already encodes the field names"))
