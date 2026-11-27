#!/usr/bin/env python3
"""E12 — the dimensions of packing, crossed, measured in QR characters.

Four separate things have been measured one at a time: the structure layer,
the dictionary, the codec and the alphabet. Measured separately they appear to
sum to more than they deliver (E10). This crosses them and reports the main
effects and, more importantly, the interactions.

    structure   plain | keys-dropped | typed-by-inferred-schema
    dictionary  none  | one trained on the same arrangement
    alphabet    Base45 (RFC 9285) | packed base-44 (E08)

The unit is QR characters, because that is what the symbol charges for. QR
versions are measured with qrencode and read back from the rendered symbol.

    python3 research/E12-dimensions/factorial.py <fhir-json-dir>
"""
import collections, glob, json, math, os, re, statistics, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, "research", "E08-packed-base45"))
from packed45 import encode as pack44
FHIR = sys.argv[1]
WORK = "/tmp/claude-1000/-home-hugo-hzqr/a2282dc3-21dd-4ee5-8ac6-b9b279c04247/scratchpad/e12"
os.makedirs(WORK, exist_ok=True)
DICT_CAP = 32 * 1024
B45 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:"
ISO = re.compile(r"^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?")
UUID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")

def brotli(b, dp=None):
    a = ["brotli","-q","11","-c","-"] if not dp else ["brotli","-q","11","-D",dp,"-c","-"]
    return subprocess.run(a, input=b, capture_output=True).stdout
def base45(b):
    o=[]
    for i in range(0, len(b)-1, 2):
        x=b[i]*256+b[i+1]; o += [B45[x%45], B45[(x//45)%45], B45[x//2025]]
    if len(b)%2: x=b[-1]; o += [B45[x%45], B45[x//45]]
    return "".join(o)
_qr={}
def qr_version(text):
    k=len(text)
    if k in _qr: return _qr[k]
    for extra in ([], ["-v","40"]):
        try:
            png=subprocess.run(["qrencode","-l","L","-s","1","-m","0","-o","-",*extra],
                input=("A"*k).encode(), capture_output=True, check=True).stdout
            _qr[k]=(int.from_bytes(png[16:20],"big")-17)//4; return _qr[k]
        except subprocess.CalledProcessError: continue
    _qr[k]=None; return None

def paths(o,p,out):
    if isinstance(o,dict):
        for k in sorted(o): paths(o[k],f"{p}.{k}",out)
    elif isinstance(o,list):
        out.append((p+"#",len(o)))
        for v in o: paths(v,p+"[]",out)
    else: out.append((p,o))
    return out
def vals_only(doc): return "\x1f".join("" if v is None else str(v) for _,v in paths(doc,"",[])).encode()
def infer(docs):
    seen=collections.defaultdict(list)
    for d in docs:
        for p,v in paths(d,"",[]): seen[p].append(v)
    spec={}
    for p,vals in seen.items():
        nn=[v for v in vals if v is not None]
        dis={json.dumps(v,sort_keys=True) for v in nn}
        if len(vals)>=8 and len(dis)==1 and not isinstance(nn[0],bool): spec[p]=("const",nn[0]); continue
        if nn and all(isinstance(v,bool) for v in nn): spec[p]=("bool",None); continue
        if nn and all(isinstance(v,int) and not isinstance(v,bool) for v in nn): spec[p]=("int",None); continue
        if nn and all(isinstance(v,float) for v in nn): spec[p]=("dec2",None); continue
        ss=[v for v in nn if isinstance(v,str)]
        if ss and len(ss)==len(nn):
            if all(UUID.match(v) for v in ss): spec[p]=("uuid",None); continue
            if all(ISO.match(v) for v in ss): spec[p]=("datetime",None); continue
            d2=sorted(set(ss))
            if 1<len(d2)<=64 and len(ss)>=2*len(d2): spec[p]=("enum",d2); continue
        spec[p]=("string",None)
    return spec
def vlen(n): n=abs(int(n))*2; return max(1,(n.bit_length()+6)//7)
def typed(doc,spec):
    bits,lit=0,[]
    for p,v in paths(doc,"",[]):
        t,ex=spec.get(p,("string",None))
        if v is None: bits+=1; continue
        if t=="const":
            bits+=1
            if v!=ex: bits+=8; lit.append(str(v))
            continue
        if t=="bool" and isinstance(v,bool): bits+=1; continue
        if t=="int" and isinstance(v,int) and not isinstance(v,bool): bits+=8*vlen(v); continue
        if t=="dec2" and isinstance(v,(int,float)): bits+=8*vlen(round(float(v)*100)); continue
        if t=="uuid" and isinstance(v,str) and UUID.match(v): bits+=128; continue
        if t=="datetime" and isinstance(v,str) and ISO.match(v): bits+=32; continue
        if t=="enum" and isinstance(v,str):
            if v in ex: bits+=max(1,math.ceil(math.log2(len(ex)))); continue
            bits+=8; lit.append(v); continue
        lit.append("" if v is None else str(v))
    return math.ceil(bits/8), "\x1f".join(lit).encode()

byt=collections.defaultdict(list)
for p in sorted(glob.glob(f"{FHIR}/*.json")):
    if any(x in p for x in (".profile.",".canonical.",".schema.")): continue
    try:
        if not (400<=os.path.getsize(p)<=60000): continue
        doc=json.load(open(p,encoding="utf-8"))
    except Exception: continue
    if doc.get("resourceType"): byt[doc["resourceType"]].append((open(p,"rb").read(),doc))
byt={k:v for k,v in byt.items() if len(v)>=10}

STRUCT=("plain","keys-dropped","typed")
rows=[]
for rt,docs in byt.items():
    train,held=docs[:-3],docs[-3:]
    spec=infer([d for _,d in train])
    arrs={"plain":      lambda raw,doc:(0,raw),
          "keys-dropped":lambda raw,doc:(0,vals_only(doc)),
          "typed":      lambda raw,doc:typed(doc,spec)}
    dps={}
    for s in STRUCT:
        blob=b"\n".join(arrs[s](r,d)[1] for r,d in train)
        dp=os.path.join(WORK,f"{rt}-{s}.bin"); open(dp,"wb").write(blob[-DICT_CAP:]); dps[s]=dp
    for raw,doc in held:
        rec={"rt":rt,"raw":len(raw)}
        for s in STRUCT:
            fixed,body=arrs[s](raw,doc)
            for dname,dp in (("nodict",None),("dict",dps[s])):
                c=brotli(body,dp)
                payload=fixed+len(c)
                rec[f"{s}|{dname}|base45"]=len(base45(b"\x00"*fixed+c))+4   # 4-char long-ish header
                rec[f"{s}|{dname}|packed"]=len(pack44(b"\x00"*fixed+c, slot=0))
        rows.append(rec)

print(f"{len(rows)} held-out documents across {len(byt)} FHIR resource types")
print("median QR characters (ECC L)\n")
print(f"   {'structure':<14}{'dictionary':<12}{'Base45':>10}{'packed b44':>13}{'QR ver':>9}")
best=None
for s in STRUCT:
    for d in ("nodict","dict"):
        b45=statistics.median(r[f'{s}|{d}|base45'] for r in rows)
        pk =statistics.median(r[f'{s}|{d}|packed'] for r in rows)
        v  =qr_version("A"*int(pk))
        print(f"   {s:<14}{d:<12}{b45:>10.0f}{pk:>13.0f}{v if v else '—':>9}")
        if best is None or pk<best[0]: best=(pk,s,d)
print(f"\n   best cell: {best[1]} + {best[2]} + packed = {best[0]:.0f} characters")

def med(k): return statistics.median(r[k] for r in rows)
print("\nmain effects, each holding the others at their best:\n")
print(f"   dictionary  (plain, packed):      {med('plain|nodict|packed'):>6.0f} -> {med('plain|dict|packed'):>6.0f}"
      f"   {100*(1-med('plain|dict|packed')/med('plain|nodict|packed')):>6.1f}%")
print(f"   structure   (no dict, packed):    {med('plain|nodict|packed'):>6.0f} -> {med('typed|nodict|packed'):>6.0f}"
      f"   {100*(1-med('typed|nodict|packed')/med('plain|nodict|packed')):>6.1f}%")
print(f"   alphabet    (plain+dict):         {med('plain|dict|base45'):>6.0f} -> {med('plain|dict|packed'):>6.0f}"
      f"   {100*(1-med('plain|dict|packed')/med('plain|dict|base45')):>6.1f}%")
print("\ninteraction — what the structure layer adds ON TOP of the dictionary:\n")
for s in ("keys-dropped","typed"):
    a,b=med('plain|dict|packed'), med(f'{s}|dict|packed')
    alone=100*(1-med(f'{s}|nodict|packed')/med('plain|nodict|packed'))
    ontop=100*(1-b/a)
    print(f"   {s:<14} alone {alone:>5.1f}%   on top of the dictionary {ontop:>5.1f}%"
          f"   -> {100*(1-ontop/alone) if alone else 0:>4.0f}% of it was already collected")
