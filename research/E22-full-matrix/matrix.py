#!/usr/bin/env python3
"""E22 — the whole matrix in one unit: codec x structure x dictionary.

E12 measured this in two halves that could not be laid side by side: the
structure layers in QR characters with Brotli only, and the codecs in bytes
with two structures only. Neither kept the size of the documents themselves,
so nothing could be stated against the original. This runs every cell on the
same documents, in bytes, and keeps the original size.

    codec       none | brotli -q11 | zlib -9 | zstd -19 | zstd -19, bare frame
    structure   as-file | minified | json-shape-v1 | keys-dropped | typed
    dictionary  none | one trained on the same arrangement (32 kB)

    as-file       the document as published, whitespace and all
    minified      the same JSON without insignificant whitespace
    json-shape-v1 the shipped transform: a shape stream and a value stream,
                  which a decoder turns back into the document
    keys-dropped  the values alone. NOT DECODABLE: the shape is never sent.
                  Kept because E12 reported it; it is a bound, not a design.
    typed         values typed by a schema inferred from the training
                  documents (constants as nothing, enums as an index, ...).
                  Its fixed-width part is counted as uncompressed bytes.

"zstd -19, bare frame" drops the checksum and the dictionary id, to separate
what the algorithm costs from what its container costs.

Corpus and split exactly as E12: resource types with at least ten examples of
400-60000 bytes, the last three of each held out, dictionaries built from the
rest. Only documents the shipped transform round-trips are measured, so every
cell holds the same documents.

    python3 research/E22-full-matrix/matrix.py <fhir-json-dir> <work-dir>
"""
import collections, glob, json, math, os, re, statistics, subprocess, sys, zlib
from concurrent.futures import ThreadPoolExecutor
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, os.path.join(ROOT, "python"))
import structure as ST
FHIR, WORK = sys.argv[1], sys.argv[2]
os.makedirs(WORK, exist_ok=True)
CAP = 32 * 1024
ISO = re.compile(r"^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?")
UUID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

def run(argv, data):
    r = subprocess.run(argv, input=data, capture_output=True)
    return len(r.stdout) if r.returncode == 0 and r.stdout else None
def deflate(b, d):
    c = (zlib.compressobj(9, zlib.DEFLATED, -15, zdict=open(d, "rb").read()[-32768:]) if d
         else zlib.compressobj(9, zlib.DEFLATED, -15))
    return len(c.compress(b) + c.flush())
CODECS = {
    "none":        lambda b, d: len(b),
    "brotli -q11": lambda b, d: run(["brotli", "-q", "11", "-c", "-"] + (["-D", d] if d else []), b),
    "zlib -9":     deflate,
    "zstd -19":    lambda b, d: run(["zstd", "-19", "-q", "-c"] + (["-D", d] if d else []), b),
    "zstd -19 bare": lambda b, d: run(["zstd", "-19", "-q", "-c", "--no-check", "--no-dictID"]
                                      + (["-D", d] if d else []), b),
}

def blob(bs):
    bs = sorted([x for x in bs if x], key=len); parts, tot, i = [], 0, 0
    while bs and tot < CAP and i <= 4 * len(bs):
        x = bs[i % len(bs)]; i += 1
        if tot + len(x) > CAP: x = x[:CAP - tot]
        parts.append(x); tot += len(x)
    return b"\n".join(parts)[:CAP]

# ---- the structure layers E12 used, unchanged
def paths(o, p, out):
    if isinstance(o, dict):
        for k in sorted(o): paths(o[k], f"{p}.{k}", out)
    elif isinstance(o, list):
        out.append((p + "#", len(o)))
        for v in o: paths(v, p + "[]", out)
    else: out.append((p, o))
    return out
def vals_only(doc): return "\x1f".join("" if v is None else str(v) for _, v in paths(doc, "", [])).encode()
def infer(docs):
    seen = collections.defaultdict(list)
    for d in docs:
        for p, v in paths(d, "", []): seen[p].append(v)
    spec = {}
    for p, vals in seen.items():
        nn = [v for v in vals if v is not None]
        dis = {json.dumps(v, sort_keys=True) for v in nn}
        if len(vals) >= 8 and len(dis) == 1 and not isinstance(nn[0], bool): spec[p] = ("const", nn[0]); continue
        if nn and all(isinstance(v, bool) for v in nn): spec[p] = ("bool", None); continue
        if nn and all(isinstance(v, int) and not isinstance(v, bool) for v in nn): spec[p] = ("int", None); continue
        if nn and all(isinstance(v, float) for v in nn): spec[p] = ("dec2", None); continue
        ss = [v for v in nn if isinstance(v, str)]
        if ss and len(ss) == len(nn):
            if all(UUID.match(v) for v in ss): spec[p] = ("uuid", None); continue
            if all(ISO.match(v) for v in ss): spec[p] = ("datetime", None); continue
            d2 = sorted(set(ss))
            if 1 < len(d2) <= 64 and len(ss) >= 2 * len(d2): spec[p] = ("enum", d2); continue
        spec[p] = ("string", None)
    return spec
def vlen(n): n = abs(int(n)) * 2; return max(1, (n.bit_length() + 6) // 7)
def typed(doc, spec):
    bits, lit = 0, []
    for p, v in paths(doc, "", []):
        t, ex = spec.get(p, ("string", None))
        if v is None: bits += 1; continue
        if t == "const":
            bits += 1
            if v != ex: bits += 8; lit.append(str(v))
            continue
        if t == "bool" and isinstance(v, bool): bits += 1; continue
        if t == "int" and isinstance(v, int) and not isinstance(v, bool): bits += 8 * vlen(v); continue
        if t == "dec2" and isinstance(v, (int, float)): bits += 8 * vlen(round(float(v) * 100)); continue
        if t == "uuid" and isinstance(v, str) and UUID.match(v): bits += 128; continue
        if t == "datetime" and isinstance(v, str) and ISO.match(v): bits += 32; continue
        if t == "enum" and isinstance(v, str):
            if v in ex: bits += max(1, math.ceil(math.log2(len(ex)))); continue
            bits += 8; lit.append(v); continue
        lit.append("" if v is None else str(v))
    return math.ceil(bits / 8), "\x1f".join(lit).encode()

J = ST.REGISTRY["json-shape-v1"]
minify = lambda doc: json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode()
STRUCTS = ("as-file", "minified", "json-shape-v1", "keys-dropped", "typed")

byt = collections.defaultdict(list)
for p in sorted(glob.glob(f"{FHIR}/*.json")):
    if any(x in p for x in (".profile.", ".canonical.", ".schema.")): continue
    try:
        if not (400 <= os.path.getsize(p) <= 60000): continue
        raw = open(p, "rb").read(); doc = json.loads(raw.decode("utf-8"))
    except Exception: continue
    if isinstance(doc, dict) and doc.get("resourceType"):
        byt[doc["resourceType"]].append((os.path.basename(p), raw, doc))
byt = {k: v for k, v in byt.items() if len(v) >= 10}

jobs, rows = [], []
for rt, docs in sorted(byt.items()):
    train, held = docs[:-3], docs[-3:]
    held = [h for h in held if ST.verify("json-shape-v1", h[1])]
    if not held: continue
    spec = infer([d for _, _, d in train])
    arr = {  # each returns (bytes counted uncompressed, bytes handed to the codec)
        "as-file":       lambda raw, doc: (0, raw),
        "minified":      lambda raw, doc: (0, minify(doc)),
        "json-shape-v1": lambda raw, doc: (0, J.encode(raw)),
        "keys-dropped":  lambda raw, doc: (0, vals_only(doc)),
        "typed":         lambda raw, doc, spec=spec: typed(doc, spec),
    }
    dps = {}
    for s in STRUCTS:
        tr = [(r, d) for _, r, d in train if s != "json-shape-v1" or ST.verify("json-shape-v1", r)]
        dps[s] = os.path.join(WORK, f"{rt}-{s}.bin")
        open(dps[s], "wb").write(blob([arr[s](r, d)[1] for r, d in tr]))
    for name, raw, doc in held:
        rec = {"type": rt, "file": name, "raw": len(raw), "cells": {}}
        rows.append(rec)
        for s in STRUCTS:
            fixed, body = arr[s](raw, doc)
            for cn, fn in CODECS.items():
                for dn, dp in (("nodict", None), ("dict", dps[s])):
                    if cn == "none" and dn == "dict": continue
                    jobs.append((rec, f"{cn}|{s}|{dn}", fn, body, dp, fixed))

def work(j):
    rec, key, fn, body, dp, fixed = j
    v = fn(body, dp) if body else 0
    rec["cells"][key] = None if v is None else fixed + v
with ThreadPoolExecutor(8) as ex: list(ex.map(work, jobs))

bad = [(r["file"], k) for r in rows for k, v in r["cells"].items() if v is None]
assert not bad, bad[:5]
json.dump(rows, open(os.path.join(HERE, "results.json"), "w"), indent=0)

med = lambda k: statistics.median(r["cells"][k] for r in rows)
saved = lambda k: 100 * statistics.mean(1 - r["cells"][k] / r["raw"] for r in rows)
print(f"{len(rows)} held-out documents, {len({r['type'] for r in rows})} resource types")
print(f"original: median {statistics.median(r['raw'] for r in rows):.0f} B, "
      f"mean {statistics.mean(r['raw'] for r in rows):.0f} B\n")
for title, f, fmt in (("median bytes", med, "{:>8.0f}"), ("mean saving against the original, %", saved, "{:>8.1f}")):
    print(title)
    print(f"   {'codec':<15}{'dict':<6}" + "".join(f"{s:>15}" for s in STRUCTS))
    for cn in CODECS:
        for dn in ("nodict", "dict"):
            if cn == "none" and dn == "dict": continue
            print(f"   {cn:<15}{'yes' if dn == 'dict' else 'no':<6}"
                  + "".join(fmt.format(f(f"{cn}|{s}|{dn}")).rjust(15) for s in STRUCTS))
    print()
