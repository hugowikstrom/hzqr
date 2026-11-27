#!/usr/bin/env python3
"""E09 — hzQR as it now stands, against the other compressing-QR designs,
across every payload family the catalogue covers.

Stacks
  raw              the text itself, QR byte mode
  deflate-b45      zlib -9 + Base45, no dictionary — the naive implementation
  their-hex-dict   hex -> zlib -9 + pre-trained dictionary -> hex (the proposal)
  hc1              CBOR -> zlib -9 -> Base45 (EU digital covid certificate)
  shc              raw deflate -> base64url -> QR numeric mode (SMART Health Cards)
  hzqr-packed      brotli -q11, no dictionary, HZ1 long header + Base45
  hzqr-today       best of the 63 catalogue dictionaries, long header + Base45
  hzqr-compact     the same payload, 1-character tree header + Base45
  hzqr-packed44    the same payload, 6-bit header packed into base-44

Held-out discipline: every document measured here was excluded from the
training set that built the dictionaries, by reproducing the exact splits the
two catalogue builders used. The CoSPIRIT ResearchStudy was never in any
corpus at all.

    python3 research/E09-multiformat/compare.py <fhir-json-dir> <fhir-xml-dir>
"""
import collections, glob, json, math, os, re, subprocess, sys, statistics, zlib
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "E08-packed-base45"))
from packed45 import encode as pack44

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FHIR, FHIRXML = sys.argv[1], sys.argv[2]
B45 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:"

# ---------------------------------------------------------------- encodings
def base45(b):
    out = []
    for i in range(0, len(b) - 1, 2):
        x = b[i] * 256 + b[i + 1]
        out += [B45[x % 45], B45[(x // 45) % 45], B45[x // 2025]]
    if len(b) % 2:
        x = b[-1]; out += [B45[x % 45], B45[x // 45]]
    return "".join(out)
def hexs(b): return b.hex().upper()
def shc_numeric(b):
    import base64
    s = base64.urlsafe_b64encode(b).decode().rstrip("=")
    return "".join(str(ord(c) - 45).zfill(2) for c in s)
def cbor_bytes(v):                       # enough of RFC 8949 for the comparison
    out = []
    def head(m, n):
        if n < 24: out.append(bytes([m << 5 | n]))
        elif n < 256: out.append(bytes([m << 5 | 24, n]))
        elif n < 65536: out.append((m << 5 | 25).to_bytes(1,"big") + n.to_bytes(2,"big"))
        else: out.append((m << 5 | 26).to_bytes(1,"big") + n.to_bytes(4,"big"))
    def enc(v):
        if v is None: out.append(b"\xf6")
        elif isinstance(v, bool): out.append(b"\xf5" if v else b"\xf4")
        elif isinstance(v, int): head(0, v) if v >= 0 else head(1, -v - 1)
        elif isinstance(v, float): out.append(b"\xfb" + __import__("struct").pack(">d", v))
        elif isinstance(v, str):
            s = v.encode(); head(3, len(s)); out.append(s)
        elif isinstance(v, bytes): head(2, len(v)); out.append(v)
        elif isinstance(v, list):
            head(4, len(v)); [enc(x) for x in v]
        else:
            ks = sorted(v, key=lambda k: k.encode()); head(5, len(ks))
            for k in ks: s = k.encode(); head(3, len(s)); out.append(s); enc(v[k])
    enc(v); return b"".join(out)

def dz(b, d=b""):
    c = zlib.compressobj(9, zlib.DEFLATED, -15, zdict=d) if d else zlib.compressobj(9, zlib.DEFLATED, -15)
    return c.compress(b) + c.flush()
def brotli(b, dp=None):
    a = ["brotli","-q","11","-c","-"] if not dp else ["brotli","-q","11","-D",dp,"-c","-"]
    return subprocess.run(a, input=b, capture_output=True).stdout

_qr = {}
def qr_version(text, byte_mode=False):
    key = (len(text), byte_mode, text[:1])
    argv = ["qrencode","-l","L","-s","1","-m","0","-o","-"] + (["-8"] if byte_mode else [])
    for extra in ([], ["-v","40"]):
        try:
            png = subprocess.run(argv + extra, input=text.encode("utf-8","surrogateescape"),
                                 capture_output=True, check=True).stdout
            return (int.from_bytes(png[16:20],"big") - 17)//4
        except subprocess.CalledProcessError: continue
    return None

# ---------------------------------------------------------------- held-out corpora
def jload(p):
    try: return json.load(open(p, encoding="utf-8"))
    except Exception: return None

# JSON families: reproduce E05's stratified striding split exactly
def json_corpus():
    def load(g, paths):
        out=[]
        for p in sorted(paths):
            try:
                if not (200 <= os.path.getsize(p) <= 80000): continue
                d = json.load(open(p, encoding="utf-8"))
            except Exception: continue
            out.append({"group":g,"path":p,"bytes":json.dumps(d,separators=(",",":"),ensure_ascii=False).encode(),"doc":d})
        return out
    c  = load("examples", glob.glob(f"{ROOT}/examples/*.json"))
    c += load("testdata", glob.glob(f"{ROOT}/testdata/**/*.json", recursive=True))
    c += load("catalog",  glob.glob(f"{ROOT}/catalog/documents/*.json"))
    c += load("fhir", [p for p in glob.glob(f"{FHIR}/*.json") if not any(x in p for x in (".profile.",".canonical.",".schema."))])
    held=[]
    for g in ("examples","testdata","catalog","fhir"):
        grp=[d for d in c if d["group"]==g]; want=max(1,round(300*len(grp)/len(c))); step=max(1,len(grp)//want)
        n=0
        for i,d in enumerate(grp):
            if i%step==0 and n<want: held.append(d); n+=1
    return held

# non-JSON: every fifth document, as the non-JSON builder held out
def nonjson_corpus():
    def collect(label, paths, cap=None):
        out=[]
        for p in (sorted(paths)[:cap] if cap else sorted(paths)):
            try:
                if not (300 <= os.path.getsize(p) <= 80000): continue
                b=open(p,"rb").read(); b.decode("utf-8")
            except Exception: continue
            out.append({"group":label,"path":p,"bytes":b,"doc":None})
        return out
    c  = collect("fhir-xml",[p for p in glob.glob(f"{FHIRXML}/*.xml") if ".profile." not in p])
    c += collect("system-xml", glob.glob("/usr/share/*/*.xml")+glob.glob("/usr/share/*/*/*.xml"), cap=1200)
    c += collect("markdown", glob.glob(f"{ROOT}/**/*.md", recursive=True))
    c += collect("plain-text", glob.glob(f"{ROOT}/**/*.txt", recursive=True))
    c += collect("source-js", glob.glob(f"{ROOT}/**/*.mjs", recursive=True)+glob.glob(f"{ROOT}/**/*.js", recursive=True))
    return [d for i,d in enumerate(c) if i%5==0]

held = json_corpus() + nonjson_corpus()
# relabel the JSON groups into something meaningful for the report
for d in held:
    if d["group"]=="testdata": d["group"] = "wild-json" if "/wild/" in d["path"] else "testdata-json"
    elif d["group"]=="catalog": d["group"]="catalog-json"
    elif d["group"]=="fhir": d["group"]="fhir-json"
    elif d["group"]=="examples": d["group"]="examples-json"
# cap each family so the run stays bounded, deterministically
byg=collections.defaultdict(list)
for d in held: byg[d["group"]].append(d)
held=[]
for g,v in byg.items():
    step=max(1,len(v)//30)
    held += v[::step][:30]
cos = json.load(open("/home/hugo/Downloads/FOI605663.json"))
held.append({"group":"cospirit (never trained on)","path":"FOI605663.json",
             "bytes":json.dumps(cos,separators=(",",":"),ensure_ascii=False).encode(),"doc":cos})
print(f"{len(held)} held-out documents: " + ", ".join(f"{g} {n}" for g,n in sorted(collections.Counter(d["group"] for d in held).items())))

# ---------------------------------------------------------------- dictionaries
idx = json.load(open(f"{ROOT}/catalog/profiles/index.json"))
PROFS = [{"id":p["id"],"slot":p["slot"],"path":f"{ROOT}/catalog/profiles/{p['id']}/dict-v1.bin"} for p in idx["profiles"]]
# a zlib dictionary for the competing stacks, from the same catalogue material
zd = b"".join(open(p["path"],"rb").read() for p in PROFS[:2])[-32768:]

STACKS = ["raw","deflate-b45","their-hex-dict","hc1","shc","hzqr-packed","hzqr-today","hzqr-compact","hzqr-packed44"]

def measure(d):
    b = d["bytes"]; out = {"group":d["group"],"path":os.path.basename(d["path"]),"raw":len(b)}
    cand = {}
    cand["raw"] = (b.decode("utf-8","replace"), True, len(b))
    c = dz(b); cand["deflate-b45"] = (base45(c), False, len(c))
    h = hexs(b).encode(); ch = dz(h, zd); cand["their-hex-dict"] = (hexs(ch), False, len(ch))
    payload = cbor_bytes(d["doc"]) if d["doc"] is not None else cbor_bytes(b)
    c = zlib.compress(payload, 9); cand["hc1"] = ("HC1:"+base45(c), False, len(c))
    c = dz(b); cand["shc"] = ("shc:/"+shc_numeric(c), False, len(c))
    c = brotli(b); cand["hzqr-packed"] = (f"HZ1:PB:{base45(c)}", False, len(c))
    best=None
    for p in PROFS:
        cc = brotli(b, p["path"])
        if best is None or len(cc) < len(best[0]): best = (cc, p)
    cb, bp = best
    cand["hzqr-today"]    = (f"HZ1:RB{bp['id']}:{base45(cb)}", False, len(cb))
    tree = B45[bp["slot"]] if bp["slot"] < 43 else B45[43] + B45[bp["slot"]-43]
    cand["hzqr-compact"]  = (tree + base45(cb), False, len(cb))
    cand["hzqr-packed44"] = (pack44(cb, bp["slot"]), False, len(cb))
    out["slot"] = bp["slot"]
    for k in STACKS:
        t, bm, n = cand[k]
        out[k] = {"bytes": n, "chars": len(t), "qr": qr_version(t, bm)}
    return out

with ThreadPoolExecutor(max_workers=12) as ex:
    rows = list(ex.map(measure, held))
json.dump(rows, open(f"{ROOT}/research/E09-multiformat/results.json","w"))

def med(xs): xs=sorted(xs); return xs[len(xs)//2]
print(f"\nmedian QR characters by payload family (ECC L, versions measured)\n")
fams = sorted({r["group"] for r in rows})
w = max(len(f) for f in fams)+2
print(" "*w + "".join(f"{s[:13]:>15}" for s in STACKS))
for f in fams:
    g=[r for r in rows if r["group"]==f]
    print(f"{f:<{w}}" + "".join(f"{med([r[s]['chars'] for r in g]):>15}" for s in STACKS))
print("\nmedian QR VERSION by family (— = does not fit any QR code)\n")
print(" "*w + "".join(f"{s[:13]:>15}" for s in STACKS))
for f in fams:
    g=[r for r in rows if r["group"]==f]
    cells=[]
    for s in STACKS:
        v=[r[s]["qr"] for r in g if r[s]["qr"] is not None]
        cells.append(f"{med(v)} ({len(v)}/{len(g)})" if v else "—")
    print(f"{f:<{w}}" + "".join(f"{c:>15}" for c in cells))
print("\noverall, all families pooled:\n")
base=med([r["hzqr-packed44"]["chars"] for r in rows])
print(f"  {'stack':<16}{'median chars':>14}{'vs hzqr-packed44':>20}{'fits in one QR':>18}")
for s in STACKS:
    m=med([r[s]["chars"] for r in rows]); fits=sum(1 for r in rows if r[s]["qr"] is not None)
    print(f"  {s:<16}{m:>14}{m/base:>19.2f}x{f'{fits}/{len(rows)}':>18}")
