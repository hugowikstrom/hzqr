import glob, json, os, subprocess, zlib, collections, sys
from concurrent.futures import ThreadPoolExecutor
from compression import zstd
SRC=sys.argv[1]
def brotli(b): return len(subprocess.run(['brotli','-q','11','-c','-'],input=b,capture_output=True).stdout)
def zl(b):
    c=zlib.compressobj(9,zlib.DEFLATED,-15); return len(c.compress(b)+c.flush())
def keys_of(o,acc):
    if isinstance(o,dict):
        for k,v in o.items(): acc[k]+=1; keys_of(v,acc)
    elif isinstance(o,list):
        for v in o: keys_of(v,acc)
def retag(o,m):
    if isinstance(o,dict): return {m.get(k,k):retag(v,m) for k,v in o.items()}
    if isinstance(o,list): return [retag(v,m) for v in o]
    return o
def values_only(o,acc):
    if isinstance(o,dict):
        for k in sorted(o): values_only(o[k],acc)
    elif isinstance(o,list):
        acc.append(str(len(o)))
        for v in o: values_only(v,acc)
    else: acc.append('' if o is None else str(o))
    return acc

files=[f for f in sorted(glob.glob(os.path.join(SRC,'*.json')))
       if '.profile.' not in f and '.canonical.' not in f and '.schema.' not in f]
def measure(f):
    raw=open(f,'rb').read()
    if not (300 <= len(raw) <= 60000): return None
    try: doc=json.loads(raw)
    except Exception: return None
    if not isinstance(doc,dict) or 'resourceType' not in doc: return None
    c=collections.Counter(); keys_of(doc,c)
    m={k:'%X'%i if i<16 else '%02X'%i for i,(k,_) in enumerate(c.most_common())}
    tok=json.dumps(retag(doc,m),separators=(',',':'),ensure_ascii=False).encode()
    vals='\x1f'.join(values_only(doc,[])).encode()
    return ({'f':os.path.basename(f),'rt':doc['resourceType'],'raw':len(raw),
        'br':brotli(raw),'br_hex':brotli(raw.hex().upper().encode()),
        'zl':zl(raw),'zl_hex':zl(raw.hex().upper().encode()),
        'tok':brotli(tok),'vals':brotli(vals)})

with ThreadPoolExecutor(max_workers=12) as ex:
    rows=[r for r in ex.map(measure,files) if r]
types=collections.Counter(r['rt'] for r in rows)

def med(xs): xs=sorted(xs); return xs[len(xs)//2]
print(f"{len(rows)} FHIR R4 instance examples, 300 B .. 60 kB")
print(f"median size {med([r['raw'] for r in rows])} B, {len(types)} resource types; "
      f"top: {', '.join(f'{k} {v}' for k,v in types.most_common(6))}\n")
print("A. hex-first, then compress (vs compressing directly)")
for k,lab in (('br','brotli -q11'),('zl','zlib -9 raw')):
    d=sorted(100*(r[k+'_hex']-r[k])/r[k] for r in rows)
    print(f"   {lab:<13} {d[len(d)//2]:+.1f}% median, {d[0]:+.1f}% .. {d[-1]:+.1f}%, worse in {sum(1 for x in d if x>0)}/{len(d)}")
print("\nB. what the key table buys (brotli, vs plain)")
print(f"   hex-tokenised keys   {med([100*(r['tok']-r['br'])/r['br'] for r in rows]):+.1f}% median")
print(f"   keys not sent at all {med([100*(r['vals']-r['br'])/r['br'] for r in rows]):+.1f}% median")
