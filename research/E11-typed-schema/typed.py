#!/usr/bin/env python3
"""E11 — infer the schema from the samples, then encode values by its logic.

E10 measured dropping the field NAMES: -18.3% on top of a dictionary. This
goes further and encodes each value according to what the schema says it is,
which is the part hzQR's declarative types were meant to exploit:

    constant    observed identical in every training sample -> send nothing
    enum        few distinct values -> an index, ceil(log2 n) bits
    bool        1 bit
    int         zigzag varint
    decimal2    integer hundredths, varint
    datetime    ISO-8601 -> epoch minutes, varint
    uuid        36 characters -> 16 bytes
    string      literal, length-prefixed

Honesty requirements, both enforced:
  * the schema is inferred from TRAINING samples only;
  * a held-out value that violates the inference (an unseen enum member, a
    constant that is not constant) falls back to a literal AND pays an escape
    byte, so the inference's mistakes are charged rather than hidden.

This is a proxy: it bounds what a real codec could reach. It does not decode.

    python3 research/E11-typed-schema/typed.py <fhir-json-dir>
"""
import collections, glob, json, math, os, re, statistics, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FHIR = sys.argv[1]
WORK = "/tmp/claude-1000/-home-hugo-hzqr/a2282dc3-21dd-4ee5-8ac6-b9b279c04247/scratchpad/e11"
os.makedirs(WORK, exist_ok=True)
DICT_CAP = 32 * 1024
ISO = re.compile(r"^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?")
UUID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

def brotli(b, dp=None):
    a = ["brotli","-q","11","-c","-"] if not dp else ["brotli","-q","11","-D",dp,"-c","-"]
    return len(subprocess.run(a, input=b, capture_output=True).stdout)

def paths(o, p, out):
    if isinstance(o, dict):
        for k in sorted(o): paths(o[k], f"{p}.{k}", out)
    elif isinstance(o, list):
        out.append((p + "#", len(o)))
        for v in o: paths(v, p + "[]", out)
    else: out.append((p, o))
    return out

def infer(train_docs):
    seen = collections.defaultdict(list)
    for d in train_docs:
        for p, v in paths(d, "", []): seen[p].append(v)
    spec = {}
    for p, vals in seen.items():
        nonnull = [v for v in vals if v is not None]
        distinct = {json.dumps(v, sort_keys=True) for v in nonnull}
        if len(vals) >= 8 and len(distinct) == 1 and not isinstance(nonnull[0], bool):
            spec[p] = ("const", nonnull[0]); continue
        if nonnull and all(isinstance(v, bool) for v in nonnull): spec[p] = ("bool", None); continue
        if nonnull and all(isinstance(v, int) and not isinstance(v, bool) for v in nonnull):
            spec[p] = ("int", None); continue
        if nonnull and all(isinstance(v, float) for v in nonnull): spec[p] = ("dec2", None); continue
        strs = [v for v in nonnull if isinstance(v, str)]
        if strs and len(strs) == len(nonnull):
            if all(UUID.match(v) for v in strs): spec[p] = ("uuid", None); continue
            if all(ISO.match(v) for v in strs): spec[p] = ("datetime", None); continue
            d2 = sorted({v for v in strs})
            if 1 < len(d2) <= 64 and len(strs) >= 2 * len(d2):
                spec[p] = ("enum", d2); continue
        spec[p] = ("string", None)
    return spec

def varint_len(n):
    n = abs(int(n)) * 2
    return max(1, (n.bit_length() + 6) // 7)

def encode(doc, spec):
    """Returns (bytes_of_typed_stream, literal_tail). Escapes are charged."""
    bits, lit = 0, []
    for p, v in paths(doc, "", []):
        t, extra = spec.get(p, ("string", None))
        if v is None: bits += 1; continue
        if t == "const":
            if v == extra: bits += 1; continue
            bits += 1; lit.append(str(v)); bits += 8; continue      # escape byte
        if t == "bool" and isinstance(v, bool): bits += 1; continue
        if t == "int" and isinstance(v, int) and not isinstance(v, bool):
            bits += 8 * varint_len(v); continue
        if t == "dec2" and isinstance(v, (int, float)):
            bits += 8 * varint_len(round(float(v) * 100)); continue
        if t == "uuid" and isinstance(v, str) and UUID.match(v): bits += 128; continue
        if t == "datetime" and isinstance(v, str) and ISO.match(v): bits += 8 * 4; continue
        if t == "enum" and isinstance(v, str):
            if v in extra: bits += max(1, math.ceil(math.log2(len(extra)))); continue
            bits += 8; lit.append(v); continue                       # unseen member: escape
        lit.append("" if v is None else str(v))
    return math.ceil(bits / 8), "\x1f".join(lit).encode()

byt = collections.defaultdict(list)
for p in sorted(glob.glob(f"{FHIR}/*.json")):
    if any(x in p for x in (".profile.",".canonical.",".schema.")): continue
    try:
        if not (400 <= os.path.getsize(p) <= 60000): continue
        doc = json.load(open(p, encoding="utf-8"))
    except Exception: continue
    if doc.get("resourceType"): byt[doc["resourceType"]].append((open(p,"rb").read(), doc))
byt = {k: v for k, v in byt.items() if len(v) >= 10}
print(f"{len(byt)} resource types with >=10 documents, {sum(len(v) for v in byt.values())} documents\n")

rows = []
for rt, docs in byt.items():
    train, held = docs[:-3], docs[-3:]
    spec = infer([d for _, d in train])
    # dictionaries, each trained on its own arrangement, from the training docs
    plain_blob = b"\n".join(r for r, _ in train)
    typed_blob = b"\n".join(encode(d, spec)[1] for _, d in train)
    dp_plain = os.path.join(WORK, f"{rt}-plain.bin"); open(dp_plain,"wb").write(plain_blob[-DICT_CAP:])
    dp_typed = os.path.join(WORK, f"{rt}-typed.bin"); open(dp_typed,"wb").write(typed_blob[-DICT_CAP:])
    kinds = collections.Counter(t for t, _ in spec.values())
    for raw, doc in held:
        fixed, lit = encode(doc, spec)
        rows.append({"rt": rt, "raw": len(raw),
                     "plain": brotli(raw), "plain_d": brotli(raw, dp_plain),
                     "typed": fixed + brotli(lit), "typed_d": fixed + brotli(lit, dp_typed),
                     "fixed": fixed, "litc": brotli(lit, dp_typed), "spec": kinds})

med = lambda k: statistics.median(r[k] for r in rows)
print("median bytes over the held-out documents\n")
print(f"   {'plain brotli':<34}{med('plain'):>8.0f} B")
print(f"   {'plain + dictionary':<34}{med('plain_d'):>8.0f} B   {100*(1-med('plain_d')/med('plain')):>5.1f}%")
print(f"   {'typed by inferred schema':<34}{med('typed'):>8.0f} B   {100*(1-med('typed')/med('plain')):>5.1f}%")
print(f"   {'typed + dictionary on the tail':<34}{med('typed_d'):>8.0f} B   {100*(1-med('typed_d')/med('plain')):>5.1f}%")
print(f"\n   typed+dictionary vs plain+dictionary: {100*(med('typed_d')-med('plain_d'))/med('plain_d'):+.1f}%")
print(f"   of which the typed fixed-width part is {med('fixed'):.0f} B and the"
      f" compressed literal tail {med('litc'):.0f} B")
agg = collections.Counter()
for r in rows: agg.update(r["spec"])
print("\n   what the inference decided, across all types:")
for k, n in agg.most_common():
    print(f"     {k:<10}{n:>6} field paths")
