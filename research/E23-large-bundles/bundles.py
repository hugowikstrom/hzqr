#!/usr/bin/env python3
"""E23 — large bundles: the window, a token table, the fading dictionary, time.

E22 measured documents of 0.4-60 kB. A working paper (Nilsson 2026, "Optimizing
zlib Compression for Repetitive Structured Medical Data (HL7 FHIR)",
doi:10.5281/zenodo.24584625) states five expectations about payloads far larger
than that. This measures them.

    H1  zlib alone saves about 80 % on minified FHIR JSON bundles
    H2  the 32 KiB window loses matches in large bundles
    H3  a 2-byte token table before zlib reaches 86.3 % on a ~1 MB bundle of
        ~1,200 Observations, 31.6 % smaller than zlib alone
    H4  a preset dictionary helps small payloads (and how the gain fades)
    H5  tokenising first lowers total CPU time, since zlib sees fewer bytes

Corpus, two parts:
    REAL       every JSON file in HL7's R4 example pack over 60 kB
    ASSEMBLED  Bundles built by cycling held-out example resources, each copy
               with its own id and fullUrl, at 4 kB ... 1 MB. Cycling a limited
               set OVERSTATES redundancy; the README says by how much it can.

Baseline everywhere: minified JSON. saving = 1 - compressed / minified.

    python3 research/E23-large-bundles/bundles.py <fhir-json-dir> <work-dir>

A third argument "timing-only" keeps the sizes in results.json and measures
the time again (the sizes take about 40 CPU-minutes, the timing seconds).
"""
import collections, glob, hashlib, json, os, re, statistics, subprocess, sys, time, tracemalloc, uuid, zlib
from concurrent.futures import ThreadPoolExecutor
HERE = os.path.dirname(os.path.abspath(__file__))
FHIR, WORK = sys.argv[1], sys.argv[2]
os.makedirs(WORK, exist_ok=True)
CAP = 32 * 1024
ESC = b"\x1f"
minify = lambda doc: json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode()

# ---------------------------------------------------------------- corpus
small, real = collections.defaultdict(list), []
for p in sorted(glob.glob(f"{FHIR}/*.json")):
    if any(x in p for x in (".profile.", ".canonical.", ".schema.")): continue
    try: doc = json.loads(open(p, "rb").read().decode("utf-8"))
    except Exception: continue
    if not (isinstance(doc, dict) and doc.get("resourceType")): continue
    size = os.path.getsize(p)
    if size > 60000: real.append((os.path.basename(p), doc["resourceType"], doc))
    elif size >= 400: small[doc["resourceType"]].append((os.path.basename(p), doc))

def split(rt):                      # every fourth trains, the rest are bundled
    docs = small[rt]
    return [d for i, (_, d) in enumerate(docs) if i % 4 == 0], [d for i, (_, d) in enumerate(docs) if i % 4]

def blob(bs):                       # as E22: shortest first, cycled, cut at 32 kB
    bs = sorted([x for x in bs if x], key=len); parts, tot, i = [], 0, 0
    while bs and tot < CAP and i <= 4 * len(bs):
        x = bs[i % len(bs)]; i += 1
        if tot + len(x) > CAP: x = x[:CAP - tot]
        parts.append(x); tot += len(x)
    return b"\n".join(parts)[:CAP]

MIX = ("Patient", "Observation", "Condition", "Encounter", "MedicationRequest", "DiagnosticReport")
train_obs, held_obs = split("Observation")
train_mix, held_mix = [], {}
for rt in MIX:
    t, h = split(rt); train_mix += t; held_mix[rt] = h
allsmall = [d for rt in sorted(small) for _, d in small[rt]]
train_gen = allsmall[::max(1, len(allsmall) // 120)]      # none is over 60 kB, so disjoint from REAL

def entry(res, n, tag, first):
    r = dict(res)
    if not first: r["id"] = f"{r.get('id', 'x')}-{n}"
    u = uuid.UUID(hashlib.md5(f"{tag}-{n}".encode()).hexdigest())
    return b'{"fullUrl":"urn:uuid:' + str(u).encode() + b'","resource":' + minify(r) + b"}"

def assemble(target, pick, tag):
    parts, tot, n, seen = [], 60, 0, set()
    while tot < target:
        key, res = pick(n)
        e = entry(res, n, tag, key not in seen); seen.add(key)
        parts.append(e); tot += len(e) + 1; n += 1
    b = b'{"resourceType":"Bundle","type":"collection","entry":[' + b",".join(parts) + b"]}"
    assert minify(json.loads(b)) == b
    return b, n, len(seen)

pick_obs = lambda n: (n % len(held_obs), held_obs[n % len(held_obs)])
def pick_mix(n):
    rt = MIX[n % len(MIX)]; h = held_mix[rt]; i = (n // len(MIX)) % len(h)
    return (rt, i), h[i]

SIZES = (4, 16, 32, 64, 128, 256, 512, 1024)
payloads = []                       # name, kind, group, bytes, entries, distinct, training set
for kb in SIZES:
    for tag, pick, tr in (("observation", pick_obs, "obs"), ("mixed", pick_mix, "mix")):
        b, n, dis = assemble(kb * 1024, pick, tag)
        payloads.append(dict(name=f"{tag}-{kb}k", kind="assembled", group=tag, target_kb=kb,
                             data=b, entries=n, distinct=dis, train=tr))
for name, rt, doc in real:
    payloads.append(dict(name=name, kind="real", group=rt, data=minify(doc), train="gen"))

# ---------------------------------------------------------------- token tables
PAPER = [  # the working paper's section 3, in its order; ids 0x01..0x15
    '"resourceType":"Observation"', '"resourceType":"Patient"', '"resourceType":"Condition"',
    '"resourceType":"DiagnosticReport"', '"resourceType":"MedicationRequest"',
    '"effectiveDateTime":', '"valueQuantity":{"value":', '"subject":{"reference":"Patient/',
    '"status":"final"', '"category":[{"coding":[{', '"system":"http://loinc.org"',
    '"system":"http://snomed.info/sct"', '"system":"http://unitsofmeasure.org"',
    '"code":"8867-4","display":"Heart rate"', '"code":"8480-6","display":"Systolic blood pressure"',
    '"code":"8462-4","display":"Diastolic blood pressure"', '"code":"29463-7","display":"Body Weight"',
    '"unit":"beats/min","code":"/min"', '"unit":"mmHg","code":"mm[Hg]"', '"unit":"kg","code":"kg"',
    '"interpretation":[{"coding":[{']
PAPER = [s.encode() for s in PAPER]

def derive(docs, n=255, limit=200_000):
    """Greedy: count every substring of a few fixed lengths in the training
    text, take those worth most as (length - 2) x occurrences, blank them out,
    count again. Eight are taken per round so a round's picks do not overlap."""
    text = bytearray(b"\x00".join(docs)[:limit]); table = []
    while len(table) < n:
        cnt = collections.Counter()
        for L in (4, 6, 8, 12, 16, 24, 32, 48, 64):
            for i in range(len(text) - L + 1):
                s = bytes(text[i:i + L])
                if 0 not in s: cnt[s] += 1
        best = sorted(((len(s) - 2) * c, s) for s, c in cnt.items() if c >= 2)[::-1]
        took = []
        for worth, s in best:
            if worth <= 0 or len(took) == 8 or len(table) + len(took) == n: break
            if any(s in t or t in s or s[:4] in t or t[:4] in s for t in took): continue
            took.append(s)
        if not took: break
        for s in took: text = bytearray(bytes(text).replace(s, b"\x00"))
        table += took
    return table

class Table:
    def __init__(self, strings):
        self.s = strings
        self.ids = {s: bytes([i + 1]) for i, s in enumerate(strings)}
        self.back = {bytes([i + 1]): s for i, s in enumerate(strings)}
        self.rx = re.compile(b"|".join(re.escape(s) for s in sorted(strings, key=len, reverse=True)))
        self.un = re.compile(b"\x1f(.)", re.S)
        self.safe = all(all(0x20 <= c < 0x7f for c in s) for s in strings) and len(strings) < 0x1f
    def enc(self, b):               # one pass, longest alternative first
        return self.rx.sub(lambda m: ESC + self.ids[m.group()], b)
    def enc_chain(self, b):         # C-speed; valid only when no id byte can start a pattern
        for s in self.s: b = b.replace(s, ESC + self.ids[s])
        return b
    def dec(self, b):
        return self.un.sub(lambda m: self.back[m.group(1)], b)

TRAIN = {"obs": [minify(d) for d in train_obs], "mix": [minify(d) for d in train_mix],
         "gen": [minify(d) for d in train_gen]}
T_PAPER = Table(PAPER)
T_DER = {k: Table(derive(v)) for k, v in TRAIN.items()}
DICT = {}
for k, docs in TRAIN.items():
    for arr, f in (("plain", lambda b: b), ("paper", T_PAPER.enc), ("derived", T_DER[k].enc)):
        DICT[k, arr] = os.path.join(WORK, f"dict-{k}-{arr}.bin")
        open(DICT[k, arr], "wb").write(blob([f(d) for d in docs]))

# ---------------------------------------------------------------- codecs
def run(argv, data):
    r = subprocess.run(argv, input=data, capture_output=True)
    return len(r.stdout) if r.returncode == 0 and r.stdout else None
def deflate(level):
    def f(b, d):
        c = (zlib.compressobj(level, zlib.DEFLATED, -15, zdict=open(d, "rb").read()[-32768:]) if d
             else zlib.compressobj(level, zlib.DEFLATED, -15))
        return len(c.compress(b) + c.flush())
    return f
D = lambda d: ["-D", d] if d else []
CODECS = {
    "zlib -6":            deflate(6),
    "zlib -9":            deflate(9),
    "brotli -q11 -w15":   lambda b, d: run(["brotli", "-q", "11", "-w", "15", "-c", "-"] + D(d), b),
    "brotli -q11":        lambda b, d: run(["brotli", "-q", "11", "-w", "24", "-c", "-"] + D(d), b),
    "brotli -q11 large":  lambda b, d: run(["brotli", "-q", "11", "--large_window=30", "-c", "-"] + D(d), b),
    "zstd -19 wlog15":    lambda b, d: run(["zstd", "-19", "--zstd=wlog=15", "-q", "-c"] + D(d), b),
    "zstd -19":           lambda b, d: run(["zstd", "-19", "-q", "-c"] + D(d), b),
    "zstd -19 --long=27": lambda b, d: run(["zstd", "-19", "--long=27", "-q", "-c"] + D(d), b),
}
ARR = ("plain", "plain+dict", "paper", "derived", "derived+dict")

jobs = []
for p in payloads:
    raw = p["data"]; assert ESC not in raw      # json.dumps escapes U+001F, so this always holds
    tp, td = T_PAPER.enc(raw), T_DER[p["train"]].enc(raw)
    assert T_PAPER.dec(tp) == raw and T_DER[p["train"]].dec(td) == raw
    assert T_PAPER.enc_chain(raw) == tp or T_PAPER.dec(T_PAPER.enc_chain(raw)) == raw
    p["minified"] = len(raw); p["tokenised"] = {"paper": len(tp), "derived": len(td)}
    p["cells"] = {}
    for a, body, dk in (("plain", raw, None), ("plain+dict", raw, "plain"), ("paper", tp, None),
                        ("derived", td, None), ("derived+dict", td, "derived")):
        for cn, fn in CODECS.items():
            jobs.append((p, f"{cn}|{a}", fn, body, DICT[p["train"], dk] if dk else None))
def work(j):
    p, key, fn, body, dp = j
    p["cells"][key] = fn(body, dp)
if len(sys.argv) > 3 and sys.argv[3] == "timing-only":   # reuse the sizes, measure time again
    old = {q["name"]: q["cells"] for q in json.load(open(os.path.join(HERE, "results.json")))["payloads"]}
    for p in payloads: p["cells"] = old[p["name"]]
else:
    with ThreadPoolExecutor(12) as ex: list(ex.map(work, jobs))
bad = [(p["name"], k) for p in payloads for k, v in p["cells"].items() if v is None]
assert not bad, bad[:5]

# ---------------------------------------------------------------- timing (zlib, in process)
def best(f, n=7):
    out = []
    for _ in range(n):
        t = time.process_time(); f(); out.append(time.process_time() - t)
    return min(out)
def peak(f):
    tracemalloc.start(); f(); m = tracemalloc.get_traced_memory()[1]; tracemalloc.stop(); return m
def z(level): return lambda b: zlib.compressobj(level, zlib.DEFLATED, -15)
def comp(level, b):
    c = zlib.compressobj(level, zlib.DEFLATED, -15); return c.compress(b) + c.flush()
inflate = lambda b: zlib.decompress(b, -15)
timing = []
for p in payloads:
    if p["kind"] != "assembled" or p["group"] != "observation" or p["target_kb"] not in (32, 128, 1024): continue
    raw = p["data"]; mb = len(raw) / 1e6; td = T_DER["obs"]
    for level in (6, 9):
        rows = {
            "zlib alone":                   (lambda: comp(level, raw), comp(level, raw), inflate),
            "paper table (chained replace) + zlib": (lambda: comp(level, T_PAPER.enc_chain(raw)),
                                             comp(level, T_PAPER.enc_chain(raw)), lambda c: T_PAPER.dec(inflate(c))),
            "derived table (regex) + zlib": (lambda: comp(level, td.enc(raw)), comp(level, td.enc(raw)),
                                             lambda c: td.dec(inflate(c))),
        }
        for name, (cf, packed, df) in rows.items():
            assert df(packed) == raw
            timing.append(dict(payload=p["name"], level=level, pipeline=name, bytes=len(packed),
                               compress_MBps=round(mb / best(cf), 1),
                               decompress_MBps=round(mb / best(lambda: df(packed)), 1),
                               compress_peak_kB=round(peak(cf) / 1024),
                               decompress_peak_kB=round(peak(lambda: df(packed)) / 1024)))
        tok = best(lambda: T_PAPER.enc_chain(raw)); tokd = best(lambda: td.enc(raw))
        pre_p, pre_d = T_PAPER.enc_chain(raw), td.enc(raw)   # zlib's share, the token pass already paid
        timing.append(dict(payload=p["name"], level=level, pipeline="token pass alone",
                           paper_chain_MBps=round(mb / tok, 1), derived_regex_MBps=round(mb / tokd, 1),
                           zlib_on_paper_tokens_MBps=round(mb / best(lambda: comp(level, pre_p)), 1),
                           zlib_on_derived_tokens_MBps=round(mb / best(lambda: comp(level, pre_d)), 1)))

# brotli and zstd only exist here as command-line tools: wall time of the process, for scale only
cli = []
big = next(p for p in payloads if p["name"] == "observation-1024k")
f = os.path.join(WORK, "obs-1024k.json"); open(f, "wb").write(big["data"])
for name, argv in (("zlib -9 (python -c, for the same overhead)", [sys.executable, "-I", "-c",
                    "import sys,zlib;c=zlib.compressobj(9,8,-15);d=open(sys.argv[1],'rb').read();sys.stdout.buffer.write(c.compress(d)+c.flush())", f]),
                   ("brotli -q11", ["brotli", "-q", "11", "-w", "24", "-c", f]),
                   ("zstd -19", ["zstd", "-19", "-q", "-c", f])):
    ts = []
    for _ in range(3):
        t = time.perf_counter(); subprocess.run(argv, capture_output=True); ts.append(time.perf_counter() - t)
    cli.append(dict(tool=name, seconds=round(min(ts), 3), MBps=round(len(big["data"]) / 1e6 / min(ts), 2)))

out = dict(
    corpus=dict(real_files=len(real), real_by_type=collections.Counter(rt for _, rt, _ in real),
                held_observation=len(held_obs), train_observation=len(train_obs),
                held_mixed={k: len(v) for k, v in held_mix.items()}, train_mixed=len(train_mix),
                train_general=len(train_gen)),
    tables=dict(paper=[s.decode() for s in PAPER],
                derived={k: [s.decode("utf-8", "replace") for s in t.s] for k, t in T_DER.items()}),
    payloads=[{k: v for k, v in p.items() if k != "data"} for p in payloads],
    timing=timing, cli=cli)
json.dump(out, open(os.path.join(HERE, "results.json"), "w"), indent=0)

# ---------------------------------------------------------------- report
sv = lambda p, k: 100 * (1 - p["cells"][k] / p["minified"])
print(json.dumps(out["corpus"]))
for grp in ("observation", "mixed"):
    ps = [p for p in payloads if p["kind"] == "assembled" and p["group"] == grp]
    print(f"\nASSEMBLED {grp}: saving against minified, %")
    print(f"{'cell':<36}" + "".join(f"{p['target_kb']:>8}k" for p in ps))
    print(f"{'minified bytes':<36}" + "".join(f"{p['minified']:>9}" for p in ps))
    print(f"{'entries / distinct':<36}" + "".join(f"{str(p['entries']) + '/' + str(p['distinct']):>9}" for p in ps))
    print(f"{'after paper table, bytes':<36}" + "".join(f"{p['tokenised']['paper']:>9}" for p in ps))
    print(f"{'after derived table, bytes':<36}" + "".join(f"{p['tokenised']['derived']:>9}" for p in ps))
    for cn in CODECS:
        for a in ARR:
            print(f"{cn + ' | ' + a:<36}" + "".join(f"{sv(p, cn + '|' + a):>9.1f}" for p in ps))
    print("bytes:")
    for cn in CODECS:
        for a in ARR:
            print(f"{cn + ' | ' + a:<36}" + "".join(f"{p['cells'][cn + '|' + a]:>9}" for p in ps))

R = [p for p in payloads if p["kind"] == "real"]
bins = (("60-128 kB", 0, 128e3), ("128-512 kB", 128e3, 512e3), ("0.5-4 MB", 512e3, 4e6), ("over 4 MB", 4e6, 1e12), ("all", 0, 1e12))
print("\nREAL: saving of the total (sum compressed / sum minified), %, and [median per file]")
print(f"{'cell':<36}" + "".join(f"{b[0]:>20}" for b in bins))
sel = lambda lo, hi: [p for p in R if lo <= p["minified"] < hi]
print(f"{'files':<36}" + "".join(f"{len(sel(lo, hi)):>20}" for _, lo, hi in bins))
print(f"{'minified bytes':<36}" + "".join(f"{sum(p['minified'] for p in sel(lo, hi)):>20}" for _, lo, hi in bins))
for cn in CODECS:
    for a in ARR:
        k = f"{cn}|{a}"; row = ""
        for _, lo, hi in bins:
            ps = sel(lo, hi)
            if not ps: row += f"{'-':>20}"; continue
            tot = 100 * (1 - sum(p["cells"][k] for p in ps) / sum(p["minified"] for p in ps))
            row += f"{tot:>11.1f} [{statistics.median(sv(p, k) for p in ps):>5.1f}]"
        print(f"{cn + ' | ' + a:<36}" + row)
print("\nREAL by type (files, minified bytes, zlib -9 plain total saving, brotli -q11 plain)")
for rt in sorted({p["group"] for p in R}):
    ps = [p for p in R if p["group"] == rt]; m = sum(p["minified"] for p in ps)
    print(f"  {rt:<24}{len(ps):>4}{m:>12}"
          f"{100 * (1 - sum(p['cells']['zlib -9|plain'] for p in ps) / m):>8.1f}"
          f"{100 * (1 - sum(p['cells']['brotli -q11|plain'] for p in ps) / m):>8.1f}")
print("\nTIMING"); [print("  ", t) for t in timing]; print("CLI"); [print("  ", c) for c in cli]
