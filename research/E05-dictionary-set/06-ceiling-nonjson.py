#!/usr/bin/env python3
"""The same saturation test for the non-JSON half. The 13 slots were a budget
decision, not a measured one — this asks how many that corpus actually earns.
    python3 research/E05-dictionary-set/06-ceiling-nonjson.py <fhir-xml-dir> <work>
"""
import collections, glob, os, re, subprocess, sys, statistics, json
from concurrent.futures import ThreadPoolExecutor
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FHIRXML, WORK = sys.argv[1], sys.argv[2]
C_CAND, DICT_CAP = 120, 32*1024
os.makedirs(WORK, exist_ok=True)
def collect(label, paths, cap=None):
    out=[]
    for p in (sorted(paths)[:cap] if cap else sorted(paths)):
        try:
            if not (300 <= os.path.getsize(p) <= 80000): continue
            b=open(p,"rb").read(); b.decode("utf-8")
        except Exception: continue
        out.append({"kind":label,"path":p,"bytes":b})
    return out
corpus  = collect("fhir-xml",[p for p in glob.glob(f"{FHIRXML}/*.xml") if ".profile." not in p])
corpus += collect("system-xml", glob.glob("/usr/share/*/*.xml")+glob.glob("/usr/share/*/*/*.xml"), cap=1200)
corpus += collect("markdown", glob.glob(f"{ROOT}/**/*.md", recursive=True))
corpus += collect("plain-text", glob.glob(f"{ROOT}/**/*.txt", recursive=True))
corpus += collect("source-js", glob.glob(f"{ROOT}/**/*.mjs", recursive=True)+glob.glob(f"{ROOT}/**/*.js", recursive=True))
corpus += collect("html-css", glob.glob(f"{ROOT}/**/*.html", recursive=True)+glob.glob(f"{ROOT}/**/*.css", recursive=True))
held=[d for i,d in enumerate(corpus) if i%5==0]; train=[d for i,d in enumerate(corpus) if i%5!=0]
TOK=re.compile(rb"[A-Za-z_][A-Za-z0-9_]{2,}")
def feat(d):
    c=collections.Counter(m.group().lower() for m in TOK.finditer(d["bytes"][:40000]))
    return frozenset([f"t:{w.decode()}" for w,_ in c.most_common(60)]+[f"kind:{d['kind']}"])
for d in train+held: d["f"]=feat(d)
def jac(a,b):
    i=len(a&b); return 1.0 if not i else 1.0-i/(len(a)+len(b)-i)
seeds=[max(range(len(train)),key=lambda i:len(train[i]["f"]))]
dmin=[jac(train[i]["f"],train[seeds[0]]["f"]) for i in range(len(train))]
while len(seeds)<C_CAND:
    nxt=max(range(len(train)),key=lambda i:dmin[i]); seeds.append(nxt)
    for i in range(len(train)):
        dd=jac(train[i]["f"],train[nxt]["f"])
        if dd<dmin[i]: dmin[i]=dd
members=collections.defaultdict(list)
for i,d in enumerate(train): members[min(seeds,key=lambda s:jac(d["f"],train[s]["f"]))].append(i)
paths=[]
for ci,s in enumerate(seeds):
    mem=sorted(members[s],key=lambda i:len(train[i]["bytes"]))
    parts,total,idx=[],0,0
    while mem and total<DICT_CAP and idx<=4*len(mem):
        b=train[mem[idx%len(mem)]]["bytes"]; idx+=1
        if total+len(b)>DICT_CAP: b=b[:DICT_CAP-total]
        parts.append(b); total+=len(b)
    p=os.path.join(WORK,f"nj-{ci:03d}.bin"); open(p,"wb").write(b"\n".join(parts)[:DICT_CAP]); paths.append(p)
def brotli(buf,dp=None):
    a=["brotli","-q","11","-c","-"] if not dp else ["brotli","-q","11","-D",dp,"-c","-"]
    return len(subprocess.run(a,input=buf,capture_output=True).stdout)
def row(d): return {"kind":d["kind"],"none":brotli(d["bytes"]),"with":[brotli(d["bytes"],p) for p in paths]}
with ThreadPoolExecutor(max_workers=12) as ex: rows=list(ex.map(row,held))
none=[r["none"] for r in rows]; cur=list(none); curve=[]; avail=set(range(len(paths)))
while avail:
    g={j:sum(max(0,cur[i]-rows[i]["with"][j]) for i in range(len(rows))) for j in avail}
    j=max(g,key=lambda x:g[x])
    if g[j]<=0: break
    avail.discard(j); cur=[min(cur[i],rows[i]["with"][j]) for i in range(len(rows))]
    curve.append({"K":len(curve)+1,"median":statistics.median(cur),"gain":sum(none)-sum(cur)})
mx=curve[-1]["gain"]
print(f"non-JSON: {len(train)} training, {len(held)} held out, {C_CAND} candidates")
print(f"greedy ran dry after {len(curve)} dictionaries\n")
print("   K   median payload   % of total gain")
for e in curve:
    if e["K"] in (4,8,13,16,24,32,48,64) or e["K"]==len(curve):
        print(f"{e['K']:>4}   {e['median']:>10.0f} B   {100*e['gain']/mx:>14.1f}%")
for frac in (0.95,0.99,1.0):
    print(f"  {frac*100:>5.1f}% of the gain at K={next(e['K'] for e in curve if e['gain']>=frac*mx)}")
