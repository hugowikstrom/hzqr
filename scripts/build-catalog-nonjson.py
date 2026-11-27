#!/usr/bin/env python3
"""Fill catalogue slots 50..62 with dictionaries for content that is not JSON.

Slot 63 is the escape (a private serial follows), so 50..62 — thirteen slots —
are what remains of the 6-bit field. They are spent rather than reserved.

Corpus, all real files, no synthesis. E01's lesson is that a dictionary
measured against material from its own generator reports fiction; these are
measured on held-out documents from the same real sources.

    python3 scripts/build-catalog-nonjson.py <fhir-xml-dir>
"""
import collections, glob, hashlib, json, os, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FHIRXML = sys.argv[1]
SLOT_LO, SLOT_HI = 50, 62
K = SLOT_HI - SLOT_LO + 1
C_CAND = 40        # candidates to train; greedy picks the K that actually earn a slot
DICT_CAP = 32 * 1024
ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789"[:32]
QR_ALNUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ$%*+-./:"
BASE = "https://raw.githubusercontent.com/hugowikstrom/hzqr-catalog/main/profiles"

def collect(label, paths, cap=None):
    out = []
    for p in sorted(paths)[:cap] if cap else sorted(paths):
        try:
            if not (300 <= os.path.getsize(p) <= 80000): continue
            b = open(p, "rb").read()
            b.decode("utf-8")
        except Exception:
            continue
        out.append({"kind": label, "path": p, "bytes": b})
    return out

corpus  = collect("fhir-xml",   [p for p in glob.glob(f"{FHIRXML}/*.xml") if ".profile." not in p])
corpus += collect("system-xml", glob.glob("/usr/share/*/*.xml") + glob.glob("/usr/share/*/*/*.xml"), cap=1200)
corpus += collect("markdown",   glob.glob(f"{ROOT}/**/*.md", recursive=True))
corpus += collect("plain-text", glob.glob(f"{ROOT}/**/*.txt", recursive=True))
corpus += collect("source-java", glob.glob(f"{ROOT}/**/*.java", recursive=True))
corpus += collect("source-js",  glob.glob(f"{ROOT}/**/*.mjs", recursive=True) + glob.glob(f"{ROOT}/**/*.js", recursive=True))
corpus += collect("html-css",   glob.glob(f"{ROOT}/**/*.html", recursive=True) + glob.glob(f"{ROOT}/**/*.css", recursive=True))
by = collections.Counter(d["kind"] for d in corpus)
print(f"non-JSON corpus: {len(corpus)} documents  {dict(by)}")

# deterministic held-out split, every fifth document
held = [d for i, d in enumerate(corpus) if i % 5 == 0]
train = [d for i, d in enumerate(corpus) if i % 5 != 0]
print(f"training {len(train)}, held out {len(held)}")

# features: frequent tokens plus the kind, since these are not key/value documents
TOK = re.compile(rb"[A-Za-z_][A-Za-z0-9_]{2,}")
def feat(d):
    c = collections.Counter(m.group().lower() for m in TOK.finditer(d["bytes"][:40000]))
    return frozenset([f"t:{w.decode()}" for w, _ in c.most_common(60)] + [f"kind:{d['kind']}"])
for d in train + held: d["f"] = feat(d)
def jac(a, b):
    i = len(a & b)
    return 1.0 if not i else 1.0 - i / (len(a) + len(b) - i)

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

work = "/tmp/claude-1000/-home-hugo-hzqr/a2282dc3-21dd-4ee5-8ac6-b9b279c04247/scratchpad/nonjson"
os.makedirs(work, exist_ok=True)
dicts = []
for ci, s in enumerate(seeds):
    mem = sorted(members[s], key=lambda i: len(train[i]["bytes"]))
    parts, total, idx = [], 0, 0
    while mem and total < DICT_CAP and idx <= 4 * len(mem):
        b = train[mem[idx % len(mem)]]["bytes"]; idx += 1
        if total + len(b) > DICT_CAP: b = b[: DICT_CAP - total]
        parts.append(b); total += len(b)
    p = os.path.join(work, f"nj-{ci:02d}.bin")
    open(p, "wb").write(b"\n".join(parts)[:DICT_CAP])
    kinds = collections.Counter(train[i]["kind"] for i in mem)
    dicts.append({"path": p, "members": len(mem), "kinds": kinds,
                  "dominant": kinds.most_common(1)[0][0] if kinds else "mixed"})

def brotli(buf, dp=None):
    a = ["brotli", "-q", "11", "-c", "-"] if not dp else ["brotli", "-q", "11", "-D", dp, "-c", "-"]
    return len(subprocess.run(a, input=buf, capture_output=True).stdout)

def row(d):
    return {"kind": d["kind"], "none": brotli(d["bytes"]),
            "with": [brotli(d["bytes"], x["path"]) for x in dicts]}
with ThreadPoolExecutor(max_workers=12) as ex:
    rows = list(ex.map(row, held))

import statistics
# Greedy facility location over the candidates, exactly as E05: a slot is worth
# having only if it is the best choice for documents no earlier slot covers.
# Farthest-first seeds outliers by design, so taking its clusters directly
# hands slots to dictionaries nothing ever selects.
cur = [r["none"] for r in rows]
order = []
avail = set(range(len(dicts)))
while avail and len(order) < K:
    gains = {j: sum(max(0, cur[i] - rows[i]["with"][j]) for i in range(len(rows))) for j in avail}
    j = max(gains, key=lambda x: gains[x])
    if gains[j] <= 0:
        print(f"greedy ran dry after {len(order)} dictionaries — the remaining slots earn nothing")
        break
    avail.discard(j); order.append(j)
    cur = [min(cur[i], rows[i]["with"][j]) for i in range(len(rows))]
dicts = [dicts[j] for j in order]
for r in rows: r["with"] = [r["with"][j] for j in order]
print(f"greedy selected {len(dicts)} of {C_CAND} candidates")
best = [min(r["none"], min(r["with"])) for r in rows] if dicts else [r["none"] for r in rows]
print(f"\nheld-out, {len(rows)} documents: no dictionary {statistics.median(r['none'] for r in rows):.0f} B"
      f" -> best of {len(dicts)} {statistics.median(best):.0f} B"
      f"  ({100*(1-statistics.median(best)/statistics.median(r['none'] for r in rows)):.1f}%)")
print("\nper kind:")
for k in by:
    ix = [i for i, r in enumerate(rows) if r["kind"] == k]
    if not ix: continue
    n = statistics.median(rows[i]["none"] for i in ix); b = statistics.median(best[i] for i in ix)
    print(f"  {k:<13} n={len(ix):<4} {n:>6.0f} -> {b:>6.0f} B  ({100*(1-b/n):>5.1f}%)")

PROFILE_DIR = os.path.join(ROOT, "catalog", "profiles")
index = json.load(open(os.path.join(PROFILE_DIR, "index.json")))
index["profiles"] = [p for p in index["profiles"] if p["slot"] < SLOT_LO]
print(f"\nwriting slots {SLOT_LO}..{SLOT_HI}:")
for j, x in enumerate(dicts):
    slot = SLOT_LO + j
    data = open(x["path"], "rb").read()
    n = int.from_bytes(hashlib.sha256(data).digest()[:8], "big")
    pid = "".join(ID_ALPHABET[(n >> (5 * k)) & 31] for k in range(6))
    value = (1 << 6) | slot
    compact = QR_ALNUM[value // 44] + QR_ALNUM[value % 44]
    ix = [i for i, r in enumerate(rows) if r["with"][j] == best[i] and r["with"][j] < r["none"]]
    d = os.path.join(PROFILE_DIR, pid)
    os.makedirs(d, exist_ok=True)
    open(os.path.join(d, "dict-v1.bin"), "wb").write(data)
    prof = {"format": "hzqr-profile-1", "base": BASE, "id": pid, "slot": slot, "compact": compact,
            "type": f"nonjson-{x['dominant']}", "name": f"nonjson-{x['dominant']}",
            "description": (f"Non-JSON dictionary, slot {slot}; {x['members']} training documents, "
                            f"mostly {x['dominant']} ({dict(x['kinds'].most_common(3))})"),
            "codec": "B", "schema": None, "hasJsCodec": False, "jsCodec": None, "dictVersion": 1,
            "contentType": "non-json",
            "dictionaries": [{"version": 1, "file": "dict-v1.bin", "bytes": len(data)}],
            "measured": {"trainingDocuments": x["members"], "bestForHeldOut": len(ix),
                         "medianPayloadBytes": int(statistics.median([rows[i]["with"][j] for i in ix])) if ix else None,
                         "medianWithoutDictBytes": int(statistics.median([rows[i]["none"] for i in ix])) if ix else None},
            "created": "2026-11-27"}
    json.dump(prof, open(os.path.join(d, "profile.json"), "w"), indent=2)
    index["profiles"].append({"id": pid, "slot": slot, "compact": compact, "type": prof["type"],
                              "codec": "B", "dictVersion": 1, "dictBytes": len(data),
                              "hasSchema": False, "contentType": "non-json", "sig": None})
    print(f"  slot {slot}  {pid}  {compact}  {x['dominant']:<12} {x['members']:>4} docs  best for {len(ix):>3} held-out  {len(data):>6} B")

index["count"] = len(index["profiles"])
index["slotMap"] = {"0-49": "JSON, clustered (E05)", "50-62": "non-JSON, clustered",
                    "63": "escape — a 30-bit private serial follows"}
json.dump(index, open(os.path.join(PROFILE_DIR, "index.json"), "w"), indent=1)
print(f"\ncatalogue now {index['count']} profiles, "
      f"{sum(p['dictBytes'] for p in index['profiles'])/1e6:.2f} MB")
