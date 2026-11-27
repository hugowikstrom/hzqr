#!/usr/bin/env python3
"""E13 — a real, reversible structure codec, and what it costs to be real.

Every structure measurement before this one used a one-way proxy. A proxy
emits the values and assumes the receiver already knows the shape. That is
true only if the shape never varies, and in FHIR it varies constantly:
optional elements, choice types, arrays of different lengths. A codec that
actually decodes has to transmit the shape, and this file exists to find out
what that costs.

DESIGN
Two streams, walked in lockstep by encoder and decoder:

    shape    O<n> k1 k2 .. kn   an object with n keys, named in sorted order
             A<n>               an array of n elements
             S                  a scalar; its value is next in the value stream
    values   the scalars in depth-first order, tagged by type

The shape stream is nearly identical across documents of one resource type, so
a dictionary trained on it compresses it to very little — which is the bet.
The value stream carries no key names at all, which is where the saving in
E10/E12 came from.

THE PROFILE CARRIES THE TRANSFORM
A dictionary trained on plain JSON does not match this stream. The transform
is therefore frozen into the profile alongside the dictionary it was trained
with, and changing it demands a new dictionary version exactly as changing the
dictionary does.
"""
import json, re

NULL, TRUE, FALSE = "\x00", "\x01", "\x02"
SEP, SEC = "\x1f", "\x1d"

def enc_scalar(v):
    if v is None: return NULL
    if v is True: return TRUE
    if v is False: return FALSE
    if isinstance(v, bool): return TRUE if v else FALSE
    if isinstance(v, int): return "i" + str(v)
    if isinstance(v, float): return "f" + repr(v)
    return "s" + v
def dec_scalar(s):
    if s == NULL: return None
    if s == TRUE: return True
    if s == FALSE: return False
    t, rest = s[0], s[1:]
    return int(rest) if t == "i" else float(rest) if t == "f" else rest

def encode(doc):
    shape, values = [], []
    def walk(o):
        if isinstance(o, dict):
            ks = sorted(o)
            shape.append("O" + str(len(ks)))
            shape.extend(ks)
            for k in ks: walk(o[k])
        elif isinstance(o, list):
            shape.append("A" + str(len(o)))
            for v in o: walk(v)
        else:
            shape.append("S"); values.append(enc_scalar(o))
    walk(doc)
    return (SEP.join(shape) + SEC + SEP.join(values)).encode("utf-8")

def decode(blob):
    text = blob.decode("utf-8")
    shape_s, _, values_s = text.partition(SEC)
    shape = shape_s.split(SEP) if shape_s else []
    values = values_s.split(SEP) if values_s else []
    i = j = 0
    def walk():
        nonlocal i, j
        tok = shape[i]; i += 1
        if tok[0] == "O":
            n = int(tok[1:]); ks = shape[i:i+n]; i += n
            return {k: walk() for k in ks}
        if tok[0] == "A":
            return [walk() for _ in range(int(tok[1:]))]
        v = dec_scalar(values[j]); j += 1
        return v
    return walk() if shape else None

if __name__ == "__main__":
    import collections, glob, os, statistics, subprocess, sys
    FHIR = sys.argv[1]
    WORK = "/tmp/claude-1000/-home-hugo-hzqr/a2282dc3-21dd-4ee5-8ac6-b9b279c04247/scratchpad/e13"
    os.makedirs(WORK, exist_ok=True)
    CAP = 32 * 1024
    def brotli(b, dp=None):
        a = ["brotli","-q","11","-c","-"] if not dp else ["brotli","-q","11","-D",dp,"-c","-"]
        return len(subprocess.run(a, input=b, capture_output=True).stdout)

    byt = collections.defaultdict(list)
    for p in sorted(glob.glob(f"{FHIR}/*.json")):
        if any(x in p for x in (".profile.",".canonical.",".schema.")): continue
        try:
            if not (400 <= os.path.getsize(p) <= 60000): continue
            d = json.load(open(p, encoding="utf-8"))
        except Exception: continue
        if d.get("resourceType"): byt[d["resourceType"]].append((open(p,"rb").read(), d))
    byt = {k: v for k, v in byt.items() if len(v) >= 10}

    ok = fail = 0; bad = collections.Counter()
    rows = []
    for rt, docs in byt.items():
        train, held = docs[:-3], docs[-3:]
        pb = b"\n".join(r for r, _ in train)
        sb = b"\n".join(encode(d) for _, d in train)
        dpp = os.path.join(WORK, f"{rt}-plain.bin"); open(dpp,"wb").write(pb[-CAP:])
        dps = os.path.join(WORK, f"{rt}-struct.bin"); open(dps,"wb").write(sb[-CAP:])
        for raw, d in held:
            blob = encode(d)
            back = decode(blob)
            if json.dumps(back, sort_keys=True) == json.dumps(d, sort_keys=True): ok += 1
            else: fail += 1; bad[rt] += 1
            # split the two streams so each meets a dictionary
            shape_s, _, val_s = blob.decode("utf-8").partition(SEC)
            rows.append({"plain": brotli(raw), "plain_d": brotli(raw, dpp),
                         "struct": brotli(blob), "struct_d": brotli(blob, dps),
                         "shape_d": brotli(shape_s.encode(), dps),
                         "vals_d": brotli(val_s.encode(), dps)})
    print(f"round-trip on held-out documents: {ok} ok, {fail} failed")
    for k, n in bad.most_common(8): print(f"    {k:<34}{n}")
    if not rows: sys.exit()
    med = lambda k: statistics.median(r[k] for r in rows)
    print(f"\nmedian bytes, {len(rows)} held-out documents\n")
    print(f"   {'plain brotli':<36}{med('plain'):>8.0f}")
    print(f"   {'plain + dictionary':<36}{med('plain_d'):>8.0f}   {100*(1-med('plain_d')/med('plain')):>5.1f}%")
    print(f"   {'structure codec':<36}{med('struct'):>8.0f}   {100*(1-med('struct')/med('plain')):>5.1f}%")
    print(f"   {'structure codec + its dictionary':<36}{med('struct_d'):>8.0f}   {100*(1-med('struct_d')/med('plain')):>5.1f}%")
    print(f"\n   real codec vs plain+dictionary: {100*(med('struct_d')-med('plain_d'))/med('plain_d'):+.1f}%")
    print(f"   of the coded stream, the shape costs {med('shape_d'):.0f} B and the values {med('vals_d'):.0f} B")
