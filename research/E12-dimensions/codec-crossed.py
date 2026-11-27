#!/usr/bin/env python3
"""The last dimension: the codec, crossed with structure and dictionary.

E09 compared codecs on untransformed documents and found Brotli 10.1% ahead
of Zstandard. E12 crossed structure, dictionary and alphabet but held the
codec fixed. This closes the sweep.

The hypothesis worth testing: Brotli's lead is widely attributed to its
mandatory 120 kB static dictionary of natural-language and web vocabulary.
A shape stream ("O7 code id meta resourceType ...") and a value stream of
numbers and codes contain far less of that, so the lead should narrow once
the structure transform has run. If it does not, the explanation is wrong.

    python3 research/E12-dimensions/codec-crossed.py <fhir-json-dir>
"""
import collections, glob, json, os, statistics, subprocess, sys, zlib
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(
    os.path.abspath(__file__)))), "python"))
import structure as ST
FHIR = sys.argv[1]
WORK = "/tmp/claude-1000/-home-hugo-hzqr/a2282dc3-21dd-4ee5-8ac6-b9b279c04247/scratchpad/e12c"
os.makedirs(WORK, exist_ok=True)
CAP = 32 * 1024

def run(argv, data):
    r = subprocess.run(argv, input=data, capture_output=True)
    return len(r.stdout) if r.returncode == 0 and r.stdout else None
CODECS = {
  "brotli -q11": lambda b, d: run(["brotli","-q","11","-c","-"] if not d
                                  else ["brotli","-q","11","-D",d,"-c","-"], b),
  "zstd -19":    lambda b, d: run(["zstd","-19","-q","-c"] if not d
                                  else ["zstd","-19","-q","-D",d,"-c"], b),
  "zstd -22":    lambda b, d: run(["zstd","--ultra","-22","-q","-c"] if not d
                                  else ["zstd","--ultra","-22","-q","-D",d,"-c"], b),
  "zlib -9":     lambda b, d: len((lambda c: c.compress(b) + c.flush())(
                      zlib.compressobj(9, zlib.DEFLATED, -15,
                                       zdict=open(d,"rb").read()[-32768:]) if d
                      else zlib.compressobj(9, zlib.DEFLATED, -15))),
}

def blob(bs):
    bs = sorted([x for x in bs if x], key=len); parts, tot, i = [], 0, 0
    while bs and tot < CAP and i <= 4*len(bs):
        x = bs[i % len(bs)]; i += 1
        if tot + len(x) > CAP: x = x[:CAP-tot]
        parts.append(x); tot += len(x)
    return b"\n".join(parts)[:CAP]

byt = collections.defaultdict(list)
for p in sorted(glob.glob(f"{FHIR}/*.json")):
    if any(x in p for x in (".profile.",".canonical.",".schema.")): continue
    try:
        if not (400 <= os.path.getsize(p) <= 60000): continue
        d = json.load(open(p, encoding="utf-8"))
    except Exception: continue
    if d.get("resourceType"): byt[d["resourceType"]].append(open(p,"rb").read())
byt = {k: v for k, v in byt.items() if len(v) >= 10}

J = ST.REGISTRY["json-shape-v1"]
cells = collections.defaultdict(list)
for rt, docs in byt.items():
    train, held = docs[:-3], docs[-3:]
    held = [d for d in held if ST.verify("json-shape-v1", d)]
    if not held: continue
    dp_plain = os.path.join(WORK, f"{rt}-p.bin"); open(dp_plain,"wb").write(blob(train))
    dp_shape = os.path.join(WORK, f"{rt}-s.bin")
    open(dp_shape,"wb").write(blob([J.encode(d) for d in train if ST.verify("json-shape-v1", d)]))
    for d in held:
        s = J.encode(d)
        for cn, fn in CODECS.items():
            for struct, body, dp in (("plain", d, dp_plain), ("json-shape", s, dp_shape)):
                for dn, dd in (("nodict", None), ("dict", dp)):
                    v = fn(body, dd)
                    if v: cells[(cn, struct, dn)].append(v)

n = min(len(v) for v in cells.values())
print(f"{n} held-out documents per cell, {len(byt)} resource types\n")
print(f"   {'codec':<14}{'plain nodict':>14}{'plain dict':>12}{'shape nodict':>14}{'shape dict':>12}")
med = lambda k: statistics.median(cells[k])
for cn in CODECS:
    print(f"   {cn:<14}{med((cn,'plain','nodict')):>14.0f}{med((cn,'plain','dict')):>12.0f}"
          f"{med((cn,'json-shape','nodict')):>14.0f}{med((cn,'json-shape','dict')):>12.0f}")
print("\n   each codec against brotli, in the same cell:\n")
print(f"   {'codec':<14}{'plain+dict':>12}{'shape+dict':>14}{'change in the gap':>20}")
for cn in CODECS:
    if cn.startswith("brotli"): continue
    a = 100*(med((cn,'plain','dict'))/med(('brotli -q11','plain','dict')) - 1)
    b = 100*(med((cn,'json-shape','dict'))/med(('brotli -q11','json-shape','dict')) - 1)
    print(f"   {cn:<14}{a:>+11.1f}%{b:>+13.1f}%{b-a:>+19.1f} pt")
