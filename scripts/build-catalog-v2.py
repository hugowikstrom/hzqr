#!/usr/bin/env python3
"""Rebuild the hzQR dictionary catalogue from every corpus available.

Three things at once, which is the point:
  OPTIMISE     pick dictionaries by what they actually save, measured on
               held-out documents, not by what the documents are called
  GENERALISE   let unrelated kinds share a dictionary when that is cheaper
               than giving each its own — the greedy objective does this by
               construction, and the report says how far it got
  MINIMISE     stop adding dictionaries when the next one earns less than
               MIN_SHARE of the total gain, so the set is the smallest that
               still reaches the target, not the largest that fits

Slots are 8 bits: 0..251 fixed, 252..255 escapes (E08).

    python3 scripts/build-catalog-v2.py <fhir-json> <fhir-xml> <web> <work>
"""
import collections, glob, hashlib, json, os, re, shutil, subprocess, sys, statistics
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "python"))
import structure as ST

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FHIR, FHIRXML, WEB, WORK = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
C_CAND    = 400          # candidates to train before selecting
HOLDOUT_N = 16           # held-out per kind, split in two below
# Greedy selecting on the same documents it is then scored on is selection on
# test data: with 400 candidates and a few hundred documents it will pick
# dictionaries that fit the test set's accidents. So the held-out set is split
# — SELECT drives the greedy, VALIDATE is untouched until the final numbers.
DICT_CAP  = 32 * 1024
MIN_SHARE = 0.0002     # loosened: 0.1% cut the library at 79% of the attainable gain
MAX_SLOT_FIXED = 252
ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789"[:32]
BASE = "https://raw.githubusercontent.com/hugowikstrom/hzqr-catalog/main/profiles"
os.makedirs(WORK, exist_ok=True)

# ----------------------------------------------------------------- corpora
def collect(kind, paths, cap=None):
    out = []
    for p in (sorted(paths)[:cap] if cap else sorted(paths)):
        try:
            if not (250 <= os.path.getsize(p) <= 100_000): continue
            b = open(p, "rb").read(); b.decode("utf-8")
        except Exception: continue
        out.append({"kind": kind, "path": p, "bytes": b})
    return out

corpus = []
corpus += collect("repo-examples", glob.glob(f"{ROOT}/examples/*.json"))
corpus += collect("repo-testdata", glob.glob(f"{ROOT}/testdata/**/*.json", recursive=True))
corpus += collect("catalog-docs",  glob.glob(f"{ROOT}/catalog/documents/*.json"))
corpus += collect("fhir-json", [p for p in glob.glob(f"{FHIR}/*.json")
                                if not any(x in p for x in (".profile.", ".canonical.", ".schema."))])
corpus += collect("fhir-xml", [p for p in glob.glob(f"{FHIRXML}/*.xml") if ".profile." not in p])
corpus += collect("system-xml", glob.glob("/usr/share/*/*.xml") + glob.glob("/usr/share/*/*/*.xml"), cap=1200)
corpus += collect("repo-markdown", glob.glob(f"{ROOT}/**/*.md", recursive=True))
corpus += collect("repo-text", glob.glob(f"{ROOT}/**/*.txt", recursive=True))
corpus += collect("repo-source", glob.glob(f"{ROOT}/**/*.mjs", recursive=True) + glob.glob(f"{ROOT}/**/*.js", recursive=True))
if os.path.isdir(WEB):
    for k in sorted(os.listdir(WEB)):
        d = os.path.join(WEB, k)
        if os.path.isdir(d): corpus += collect(f"web-{k}", glob.glob(f"{d}/*"))

# ---------------------------------------------------------------- dedup
# A dictionary measured against near-copies of its own training data reports a
# ratio no new document will see. The audit found one byte-identical twin
# across the split, 92 redundant copies overall, and two kinds whose documents
# are 0.95+ similar to each other — which is exactly where the headline numbers
# came from. So: drop exact duplicates, and admit a document to the held-out
# set only if it is NOT a near-copy of anything left in training.
seen, deduped, dropped = set(), [], 0
for d in corpus:
    h = hashlib.sha256(d["bytes"]).hexdigest()
    if h in seen: dropped += 1; continue
    seen.add(h); deduped.append(d)
corpus = deduped
print(f"dropped {dropped} byte-identical duplicates")

kinds = collections.Counter(d["kind"] for d in corpus)
print(f"corpus: {len(corpus)} documents across {len(kinds)} kinds")
for k, n in kinds.most_common(): print(f"  {k:<24}{n:>6}")

# stratified held-out, near-duplicate aware: a document joins the held-out set
# only if its token-set similarity to every document left in training is below
# NEAR. A kind whose documents are all near-copies of one another therefore
# yields few or no held-out documents, and is reported as unevaluable rather
# than scored against its own twins.
NEAR = 0.90
NEARTOK = re.compile(rb"[A-Za-z_][A-Za-z0-9_]{2,}")
def _tok(d): return frozenset(m.group().lower() for m in NEARTOK.finditer(d["bytes"][:40000]))
def _sim(a, b):
    i = len(a & b)
    return 0.0 if not i else i / (len(a) + len(b) - i)
held, train, unevaluable = [], [], {}
for k in kinds:
    grp = [d for d in corpus if d["kind"] == k]
    with ThreadPoolExecutor(max_workers=12) as ex:
        tk = list(ex.map(_tok, grp))
    step = max(1, len(grp) // HOLDOUT_N)
    picked, rejected = [], 0
    for i in range(len(grp)):
        if i % step or len(picked) >= HOLDOUT_N: continue
        if any(_sim(tk[i], tk[j]) > NEAR for j in range(len(grp)) if j != i and j not in picked):
            rejected += 1; continue
        picked.append(i)
    if rejected and len(picked) < 4:
        unevaluable[k] = (len(picked), rejected)
    ps = set(picked)
    for i, d in enumerate(grp):
        (held if i in ps else train).append(d)
if unevaluable:
    print("\nkinds whose documents are near-copies of each other — not evaluable here:")
    for k, (kept, rej) in sorted(unevaluable.items()):
        print(f"  {k:<24}{kept} held out, {rej} rejected as near-duplicates")
sel = [d for i, d in enumerate(held) if i % 2 == 0]
val = [d for i, d in enumerate(held) if i % 2 == 1]
print(f"\ntraining {len(train)}, selection {len(sel)}, validation {len(val)} "
      f"({len(set(d['kind'] for d in held))} kinds)")

def brotli_len(buf, dp=None):
    a = ["brotli","-q","11","-c","-"] if not dp else ["brotli","-q","11","-D",dp,"-c","-"]
    return len(subprocess.run(a, input=buf, capture_output=True).stdout)
brotli = brotli_len

# ----------------------------------------------------------------- clustering
TOK = re.compile(rb"[A-Za-z_][A-Za-z0-9_]{2,}")
def feat(d):
    c = collections.Counter(m.group().lower() for m in TOK.finditer(d["bytes"][:40000]))
    return frozenset(w.decode() for w, _ in c.most_common(70))
with ThreadPoolExecutor(max_workers=12) as ex:
    for d, f in zip(train, ex.map(feat, train)): d["f"] = f
train = [d for d in train if d["f"]]
def jac(a, b):
    i = len(a & b); return 1.0 if not i else 1.0 - i / (len(a) + len(b) - i)

seeds = [max(range(len(train)), key=lambda i: len(train[i]["f"]))]
dmin = [jac(train[i]["f"], train[seeds[0]]["f"]) for i in range(len(train))]
while len(seeds) < min(C_CAND, len(train)):
    nxt = max(range(len(train)), key=lambda i: dmin[i])
    seeds.append(nxt)
    for i in range(len(train)):
        dd = jac(train[i]["f"], train[nxt]["f"])
        if dd < dmin[i]: dmin[i] = dd
members = collections.defaultdict(list)
for i, d in enumerate(train):
    members[min(seeds, key=lambda s: jac(d["f"], train[s]["f"]))].append(i)
print(f"{len(seeds)} candidate clusters")

# A dictionary is trained on BYTES. Transform the bytes and it stops matching
# them, so the transform is chosen per cluster and frozen with the dictionary
# built from its output — never picked per document at encode time.
_tcache = {}
def tx(kind, b):
    k = (kind, id(b))
    if k not in _tcache:
        try: _tcache[k] = ST.REGISTRY[kind].encode(b)
        except Exception: _tcache[k] = None
    return _tcache[k]

def build_from(blobs):
    parts, total, idx = [], 0, 0
    blobs = sorted([b for b in blobs if b], key=len)
    while blobs and total < DICT_CAP and idx <= 4 * len(blobs):
        b = blobs[idx % len(blobs)]; idx += 1
        if total + len(b) > DICT_CAP: b = b[: DICT_CAP - total]
        parts.append(b); total += len(b)
    return b"\n".join(parts)[:DICT_CAP]

cands = []
for ci, s in enumerate(seeds):
    mem = sorted(members[s], key=lambda i: len(train[i]["bytes"]))
    docs = [train[i]["bytes"] for i in mem]
    # candidate transforms: applicable to the cluster's first document, and
    # verified to round-trip every document we are about to train on
    cand_kinds = [k for k in ST.applicable(docs[0])
                  if all(ST.verify(k, d) for d in docs[:8])]
    inner_tr, inner_te = (docs[:-2], docs[-2:]) if len(docs) > 3 else (docs, docs[:1])
    best_kind, best_cost, best_blob = "none", None, None
    for k in cand_kinds:
        tr = [tx(k, d) for d in inner_tr]
        if any(x is None for x in tr): continue
        blob = build_from(tr)
        dp = os.path.join(WORK, f"probe-{ci:03d}.bin"); open(dp, "wb").write(blob)
        te = [tx(k, d) for d in inner_te]
        if any(x is None for x in te): continue
        cost = sum(brotli_len(x, dp) for x in te)
        if best_cost is None or cost < best_cost:
            best_kind, best_cost, best_blob = k, cost, build_from([tx(k, d) for d in docs])
    if best_blob is None: best_blob = build_from(docs)
    p = os.path.join(WORK, f"v2-{ci:03d}.bin")
    open(p, "wb").write(best_blob)
    cands.append({"path": p, "members": len(mem), "structure": best_kind,
                  "kinds": collections.Counter(train[i]["kind"] for i in mem)})
print("transforms chosen across the candidates: " +
      ", ".join(f"{k} {n}" for k, n in collections.Counter(c["structure"] for c in cands).most_common()))

# ----------------------------------------------------------------- measure

def row(d):
    out = []
    for c in cands:
        k = c["structure"]
        b = d["bytes"] if k == "none" else tx(k, d["bytes"])
        # a document the cluster's transform cannot handle simply does not
        # benefit from that cluster — it is not an error, it is a non-match
        out.append(brotli(b, c["path"]) if b is not None and ST.verify(k, d["bytes"])
                   else brotli(d["bytes"]))
    return {"kind": d["kind"], "raw": len(d["bytes"]), "none": brotli(d["bytes"]), "with": out}
print(f"measuring ({len(sel)} selection + {len(val)} validation) x {len(cands)} ...")
with ThreadPoolExecutor(max_workers=12) as ex:
    srows = list(ex.map(row, sel))
    vrows = list(ex.map(row, val))

# ----------------------------------------------------------------- select
snone = [r["none"] for r in srows]
cur, order = list(snone), []
avail = set(range(len(cands)))
maxgain = sum(snone) - sum(min(snone[i], min(srows[i]["with"])) for i in range(len(srows)))
while avail and len(order) < MAX_SLOT_FIXED:
    g = {j: sum(max(0, cur[i] - srows[i]["with"][j]) for i in range(len(srows))) for j in avail}
    j = max(g, key=lambda x: g[x])
    if g[j] <= 0 or g[j] < MIN_SHARE * maxgain: break
    avail.discard(j); order.append(j)
    cur = [min(cur[i], srows[i]["with"][j]) for i in range(len(srows))]
print(f"\ngreedy selected {len(order)} dictionaries on the selection half")

# ---- the per-format floor -------------------------------------------------
# Utility allocation maximises TOTAL bytes saved, so a kind with few documents
# is starved however compressible it is: measured, web-weather got -1.4% from
# the best of 53 utility dictionaries and 55.8% from one of its own. A narrow,
# homogeneous format needs a guaranteed dictionary; a broad, heterogeneous one
# (FHIR, OpenAPI) is made WORSE by a single per-format dictionary and needs the
# several the greedy finds. So: floor on top of utility, never instead of it.
#
# Qualification is decided on the SELECTION half only — the validation numbers
# below must stay untouched by anything that chose what to ship.
FLOOR_MARGIN = 0.05
floor = []
for k in sorted(kinds):
    mem = sorted([d for d in train if d["kind"] == k], key=lambda d: len(d["bytes"]))
    if len(mem) < 4: continue
    parts, total, idx = [], 0, 0
    while total < DICT_CAP and idx <= 4 * len(mem):
        b = mem[idx % len(mem)]["bytes"]; idx += 1
        if total + len(b) > DICT_CAP: b = b[: DICT_CAP - total]
        parts.append(b); total += len(b)
    p2 = os.path.join(WORK, f"floor-{re.sub(r'[^a-z0-9]', '_', k)}.bin")
    open(p2, "wb").write(b"\n".join(parts)[:DICT_CAP])
    ix = [i for i, r in enumerate(srows) if r["kind"] == k]
    if not ix: continue
    with ThreadPoolExecutor(max_workers=12) as ex:
        own = list(ex.map(lambda i: brotli(sel[i]["bytes"], p2), ix))
    have = sum(cur[i] for i in ix)
    if have - sum(own) > FLOOR_MARGIN * have:
        floor.append({"path": p2, "kind": k, "members": len(mem),
                      "kinds": collections.Counter({k: len(mem)}),
                      "gain": 100 * (have - sum(own)) / have})
print(f"per-format floor: {len(floor)} of {len(kinds)} kinds qualified "
      f"(a dictionary of their own beats the utility set by >{FLOOR_MARGIN:.0%} on the selection half)")
for f in sorted(floor, key=lambda x: -x["gain"])[:10]:
    print(f"    {f['kind']:<24}{f['gain']:>6.1f}% better")
base_n = len(cands)
cands += floor
order += list(range(base_n, len(cands)))
# the floor dictionaries were not in the measured matrix — measure them now
def extend(r, d):
    r["with"] += [brotli(d["bytes"], f["path"]) for f in floor]
    return r
with ThreadPoolExecutor(max_workers=12) as ex:
    srows = list(ex.map(lambda r: r, srows))
    for rs, d in zip(srows, sel): extend(rs, d)
    for rv, d in zip(vrows, val): extend(rv, d)
print(f"catalogue: {len(order)} dictionaries ({base_n and len(order)-len(floor)} utility + {len(floor)} floor)")

# every number from here on is the VALIDATION half, which the greedy never saw
rows, none = vrows, [r["none"] for r in vrows]
cur = [min(none[i], min(rows[i]["with"][j] for j in order)) for i in range(len(rows))]
oracle = [min(none[i], min(rows[i]["with"])) for i in range(len(rows))]
print(f"validation: no dictionary {statistics.median(none):.0f} B -> {statistics.median(cur):.0f} B "
      f"({100*(1-statistics.median(cur)/statistics.median(none)):.1f}%)")
print(f"  all {len(cands)} candidates, oracle: {statistics.median(oracle):.0f} B "
      f"— the {len(order)} chosen reach {100*(sum(none)-sum(cur))/max(1,(sum(none)-sum(oracle))):.1f}% of it")

# which kinds each selected dictionary actually serves on held-out data
best_of = []
for i in range(len(rows)):
    b = min(range(len(order)), key=lambda t: rows[i]["with"][order[t]])
    best_of.append(b if rows[i]["with"][order[b]] < none[i] else None)
serves = collections.defaultdict(set)
for i, b in enumerate(best_of):
    if b is not None: serves[b].add(rows[i]["kind"])
shared = sum(1 for b in serves if len(serves[b]) > 1)
print(f"\ngeneralisation: {shared}/{len(order)} dictionaries serve more than one kind; "
      f"largest serves {max((len(v) for v in serves.values()), default=0)} kinds")
print("\nper kind, held out:")
for k in sorted(kinds):
    ix = [i for i, r in enumerate(rows) if r["kind"] == k]
    if not ix: continue
    n0 = statistics.median(none[i] for i in ix); n1 = statistics.median(cur[i] for i in ix)
    print(f"  {k:<24}n={len(ix):<3} {n0:>7.0f} -> {n1:>7.0f} B  ({100*(1-n1/n0):>5.1f}%)")

# ----------------------------------------------------------------- write
PROFILE_DIR = os.path.join(ROOT, "catalog", "profiles")
for d in os.listdir(PROFILE_DIR):
    p = os.path.join(PROFILE_DIR, d)
    if os.path.isdir(p): shutil.rmtree(p)
index = []
for slot, j in enumerate(order):
    data = open(cands[j]["path"], "rb").read()
    n = int.from_bytes(hashlib.sha256(data).digest()[:8], "big")
    pid = "".join(ID_ALPHABET[(n >> (5 * k)) & 31] for k in range(6))
    served = sorted(serves.get(slot, []))
    dom = cands[j]["kinds"].most_common(1)[0][0] if cands[j]["kinds"] else "mixed"
    d = os.path.join(PROFILE_DIR, pid); os.makedirs(d, exist_ok=True)
    open(os.path.join(d, "dict-v1.bin"), "wb").write(data)
    prof = {"format": "hzqr-profile-1", "base": BASE, "id": pid, "slot": slot,
            "type": f"d{slot:03d}-{dom}", "name": f"d{slot:03d}-{dom}",
            "description": (f"Slot {slot}: {cands[j]['members']} training documents, mostly {dom}; "
                            f"serves {len(served)} held-out kind(s): {', '.join(served) or 'none'}"),
            "codec": "B", "schema": None, "hasJsCodec": False, "jsCodec": None, "dictVersion": 1,
            "structure": {"kind": cands[j].get("structure", "none")},
            "trainingKinds": dict(cands[j]["kinds"].most_common(6)), "servesKinds": served,
            "dictionaries": [{"version": 1, "file": "dict-v1.bin", "bytes": len(data)}],
            "created": "2026-11-27"}
    json.dump(prof, open(os.path.join(d, "profile.json"), "w"), indent=2)
    index.append({"id": pid, "slot": slot, "type": prof["type"], "codec": "B", "dictVersion": 1,
                  "dictBytes": len(data), "hasSchema": False, "servesKinds": served,
                  "structure": cands[j].get("structure", "none")})
json.dump({"format": "hzqr-catalog-2", "base": BASE, "generated": "2026-11-27",
           "dictCapBytes": DICT_CAP, "count": len(index), "hasSignatures": False,
           "slotField": {"bits": 8, "fixed": "0..251", "escapes":
                         {"252": "ESC_14", "253": "ESC_24", "254": "ESC_32", "255": "RESERVED"}},
           "structureTransforms": "each profile names the transform its dictionary was "
                                  "trained on; see python/structure.py. Changing it requires "
                                  "a new dictionary version, as changing the dictionary does.",
           "selection": "greedy facility location on held-out measurements; "
                        f"stopped when a dictionary added < {MIN_SHARE:.1%} of the total gain",
           "profiles": index}, open(os.path.join(PROFILE_DIR, "index.json"), "w"), indent=1)
print(f"\nwrote {len(index)} profiles, {sum(p['dictBytes'] for p in index)/1e6:.2f} MB")
