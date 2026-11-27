import glob, json, os, subprocess, collections
def brotli(b): return len(subprocess.run(['brotli','-q','11','-c','-'],input=b,capture_output=True).stdout)

def keys_of(o,acc):
    if isinstance(o,dict):
        for k,v in o.items(): acc[k]+=1; keys_of(v,acc)
    elif isinstance(o,list):
        for v in o: keys_of(v,acc)

def retag(o,m):
    if isinstance(o,dict): return {m.get(k,k):retag(v,m) for k,v in o.items()}
    if isinstance(o,list): return [retag(v,m) for v in o]
    return o

def values_only(o,acc):          # proxy for schema encoding: keys never transmitted
    if isinstance(o,dict):
        for k in sorted(o): values_only(o[k],acc)
    elif isinstance(o,list):
        acc.append(str(len(o)))
        for v in o: values_only(v,acc)
    else: acc.append('' if o is None else str(o))
    return acc

files=sorted(glob.glob('examples/*.json'))+sorted(glob.glob('testdata/**/*.json',recursive=True))
res=[]
for f in files:
    raw=open(f,'rb').read()
    if len(raw)<200: continue
    try: doc=json.loads(raw)
    except Exception: continue
    c=collections.Counter(); keys_of(doc,c)
    # global hex tokens, most frequent key gets the shortest code
    m={k:'%X'%i if i<16 else '%02X'%i for i,(k,_) in enumerate(c.most_common())}
    tok=json.dumps(retag(doc,m),separators=(',',':'),ensure_ascii=False).encode()
    vals='\x1f'.join(values_only(doc,[])).encode()
    res.append((os.path.relpath(f),len(raw),brotli(raw),brotli(tok),brotli(vals),len(c)))

def med(xs): xs=sorted(xs); return xs[len(xs)//2]
print(f"{len(res)} documents, brotli -q11 throughout\n")
print("hex-tokenised keys vs plain:   median %+.1f%%" % med([100*(t-b)/b for _,_,b,t,_,_ in res]))
print("keys removed entirely vs plain: median %+.1f%%" % med([100*(v-b)/b for _,_,b,_,v,_ in res]))
print()
print(f"{'document':<42}{'raw':>7}{'brotli':>8}{'hex-tok':>9}{'no keys':>9}{'keys':>6}")
for n,r,b,t,v,k in res[:6]+res[-6:]:
    print(f"{n:<42}{r:>7}{b:>8}{t:>9}{v:>9}{k:>6}")
