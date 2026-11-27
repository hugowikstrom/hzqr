#!/usr/bin/env python3
"""Rebuild catalog/profiles as the 50-dictionary standard library from E05.

Replaces the 1000 type-named profiles with the 50 clustered dictionaries that
E05's greedy facility location selected, in selection order. Slot 0 is the
dictionary that helps most; slot 49 the fiftieth.

Each profile keeps BOTH addresses:
  id       six characters [A-Z2-9], derived from the dictionary's SHA-256, so
           the existing HZ1 long form keeps working unchanged
  slot     0..49, the address the compact HZ form uses in two characters

Clustering is re-derived here rather than cached, with the same deterministic
code as research/E05-dictionary-set/build.py, so cluster membership is
available for the signatures.

    python3 scripts/build-catalog50.py <fhir-dir> <e05-work-dir>
"""
import collections, glob, hashlib, json, os, re, shutil, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FHIR, WORK = sys.argv[1], sys.argv[2]
K = 50
C_CAND, HOLDOUT, DICT_CAP = 150, 300, 32 * 1024
ID_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789"[:32]          # [A-Z2-9], 32 symbols
QR_ALNUM = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ$%*+-./:"         # QR alnum minus space (44)
BASE = "https://raw.githubusercontent.com/hugowikstrom/hzqr-catalog/main/profiles"

# ----------------------------------------------- corpus (identical to E05)
def load(group, paths):
    out = []
    for p in sorted(paths):
        try:
            if not (200 <= os.path.getsize(p) <= 80000): continue
            doc = json.load(open(p, encoding="utf-8"))
        except Exception:
            continue
        out.append({"group": group, "path": p, "doc": doc,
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
def features(buf):
    try: doc = json.loads(buf)
    except Exception: return frozenset()
    keys, words = set(), collections.Counter()
    def walk(o):
        if isinstance(o, dict):
            for k, v in o.items(): keys.add(k); walk(v)
        elif isinstance(o, list):
            for v in o: walk(v)
        elif isinstance(o, str): words.update(w.lower() for w in WORD.findall(o)[:60])
    walk(doc)
    return frozenset([f"k:{k}" for k in keys] + [f"w:{w}" for w, _ in words.most_common(15)])

for d in train: d["f"] = features(d["min"])
train = [d for d in train if d["f"]]
def jac(a, b):
    if not a or not b: return 1.0
    i = len(a & b); return 1.0 - i / (len(a) + len(b) - i)

seeds = [max(range(len(train)), key=lambda i: len(train[i]["f"]))]
dmin = [jac(train[i]["f"], train[seeds[0]]["f"]) for i in range(len(train))]
while len(seeds) < C_CAND:
    nxt = max(range(len(train)), key=lambda i: dmin[i])
    if dmin[nxt] <= 0: break
    seeds.append(nxt)
    for i in range(len(train)):
        dd = jac(train[i]["f"], train[nxt]["f"])
        if dd < dmin[i]: dmin[i] = dd
members = collections.defaultdict(list)
for i, d in enumerate(train):
    members[min(seeds, key=lambda s: jac(d["f"], train[s]["f"]))].append(i)
print(f"corpus {len(corpus)}, training {len(train)}, {len(seeds)} clusters re-derived")

# ----------------------------------------------- signature, as build-signatures.mjs
TOK = re.compile(r"[^\w]+", re.UNICODE)
def cluster_signature(docs):
    keys, freq = set(), collections.Counter()
    def walk(v):
        if isinstance(v, list):
            for x in v: walk(x)
        elif isinstance(v, dict):
            for k, x in v.items(): keys.add(k); walk(x)
        elif isinstance(v, str):
            for w in TOK.split(v.lower()):
                if len(w) >= 3: freq[w] += 1
    for d in docs: walk(d)
    return {"keys": sorted(keys), "words": sorted(w for w, _ in freq.most_common(24))}

# ----------------------------------------------- the chosen 50, in greedy order
curve = json.load(open(f"{ROOT}/research/E05-dictionary-set/curve.json"))
matrix = json.load(open(f"{ROOT}/research/E05-dictionary-set/matrix.json"))
cand_meta = {c["id"]: c for c in matrix["cand"]}
cand_pos = {c["id"]: i for i, c in enumerate(matrix["cand"])}
chosen = [e["dict"] for e in curve[:K]]
rows = matrix["rows"]
none = [r["none"] for r in rows]

PROFILE_DIR = os.path.join(ROOT, "catalog", "profiles")
old = [d for d in os.listdir(PROFILE_DIR) if os.path.isdir(os.path.join(PROFILE_DIR, d))]
print(f"removing {len(old)} old profiles (recoverable: git checkout catalog/)")
for d in old: shutil.rmtree(os.path.join(PROFILE_DIR, d))

index = []
for slot, cid in enumerate(chosen):
    ci = int(cid[1:])
    src = os.path.join(WORK, f"cand-{ci:03d}.bin")
    data = open(src, "rb").read()
    h = hashlib.sha256(data).digest()
    n = int.from_bytes(h[:8], "big")
    pid = "".join(ID_ALPHABET[(n >> (5 * k)) & 31] for k in range(6))
    # Compact-form header: two QR-alphanumeric characters after the marker "HZ".
    # The pair carries 45^2 = 2025 values = 10.98 bits, and costs 11.0 QR bits
    # whatever we put in it, so the field layout spends all eleven:
    #
    #     4 bits  format version   (1 here; 16 available)
    #     1 bit   private flag     (0 = fixed slot below, 1 = serial follows)
    #     6 bits  dictionary slot  (0..63; 50 used, 62 spare-capacity, 63 = no dictionary)
    #
    # The codec is not a field: the compact form is brotli-only. E02 measured
    # brotli 30% smaller than zstd on FHIR and E06 found zstd carries a
    # redundant 4-byte magic, so spending a bit on the worse codec would cost
    # more than it could ever return. zstd payloads keep using the long form.
    value = (1 << 7) | (0 << 6) | slot      # version 1, not private, slot
    assert QR_ALNUM[value // 44] + QR_ALNUM[value % 44] != '1:', 'would reproduce the legacy prefix HZ1:'
    compact = QR_ALNUM[value // 44] + QR_ALNUM[value % 44]

    mem = members[seeds[ci]]
    sig = cluster_signature([train[i]["doc"] for i in mem[:40]])

    # what this dictionary actually achieved on the held-out set
    col = cand_pos[cid]
    best_for = [i for i in range(len(rows))
                if rows[i]["cand"][col] == min(none[i], min(rows[i]["cand"][cand_pos[c]] for c in chosen))
                and rows[i]["cand"][col] < none[i]]
    sizes = sorted(rows[i]["cand"][col] for i in best_for)
    plain = sorted(none[i] for i in best_for)

    d = os.path.join(PROFILE_DIR, pid)
    os.makedirs(d)
    open(os.path.join(d, "dict-v1.bin"), "wb").write(data)
    prof = {
        "format": "hzqr-profile-1", "base": BASE, "id": pid,
        "slot": slot, "compact": compact,
        "type": f"cluster-{slot:02d}", "name": f"cluster-{slot:02d}",
        "description": (f"Clustered dictionary {slot} of {K}; {len(mem)} training documents, "
                        f"seeded from {cand_meta[cid]['seedGroup']}"),
        "codec": "B", "schema": None, "hasJsCodec": False, "jsCodec": None,
        "dictVersion": 1,
        "dictionaries": [{"version": 1, "file": "dict-v1.bin", "bytes": len(data)}],
        "measured": {
            "trainingDocuments": len(mem),
            "bestForHeldOut": len(best_for),
            "medianPayloadBytes": sizes[len(sizes) // 2] if sizes else None,
            "medianWithoutDictBytes": plain[len(plain) // 2] if plain else None,
        },
        "created": "2026-11-27",
    }
    json.dump(prof, open(os.path.join(d, "profile.json"), "w"), indent=2)
    index.append({"id": pid, "slot": slot, "compact": compact, "type": prof["type"],
                  "codec": "B", "dictVersion": 1, "dictBytes": len(data),
                  "hasSchema": False, "sig": sig})

json.dump({
    "format": "hzqr-catalog-1", "base": BASE, "generated": "2026-11-27",
    "dictCapBytes": DICT_CAP, "count": len(index), "hasSignatures": True,
    "compactForm": {
        "marker": "HZ",
        "bits": "4 version | 1 private | 6 slot = 11 bits, written as two QR-alphanumeric characters",
        "slotBits": 6, "slotCapacity": 64, "slotsUsed": K,
        "slotReserved": {"63": "no dictionary — packed payload, the fallback"},
        "codec": "B only; zstd payloads use the long form",
        "private": "private flag set, then a 31-bit serial as a base-45 varint",
        "alphabet": QR_ALNUM,
        "reserved": {"89": "renders as '1:' and would reproduce the legacy prefix HZ1:"},
    },
    "profiles": index,
}, open(os.path.join(PROFILE_DIR, "index.json"), "w"), indent=1)

tot = sum(p["dictBytes"] for p in index)
print(f"wrote {len(index)} profiles, {tot/1e6:.2f} MB of dictionaries")
print(f"slots 0..{K-1} -> compact codes {index[0]['compact']}..{index[-1]['compact']}")
for p in index[:5]:
    print(f"  slot {p['slot']:>2}  id {p['id']}  compact HZ{p['compact']}  {p['dictBytes']:>6} B")
