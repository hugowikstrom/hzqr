# Same measurement as 03, restricted to resource types that would plausibly
# travel in a QR code (a patient summary), vs the terminology artifacts that
# dominate the HL7 example set. Reviewers will ask; this answers it.
import sys, subprocess, json, glob, os, collections, zlib
from concurrent.futures import ThreadPoolExecutor
SRC=sys.argv[1]
CLINICAL={'Patient','Observation','Condition','MedicationRequest','MedicationStatement',
 'AllergyIntolerance','Immunization','Procedure','Encounter','Composition','Bundle',
 'DiagnosticReport','CarePlan','Practitioner','Organization','Coverage','Appointment',
 'DocumentReference','Specimen','ServiceRequest','Device','Location','Media','Claim'}
TERMINOLOGY={'ValueSet','CodeSystem','StructureDefinition','ConceptMap','SearchParameter',
 'OperationDefinition','CapabilityStatement','ImplementationGuide','Questionnaire'}
def brotli(b): return len(subprocess.run(['brotli','-q','11','-c','-'],input=b,capture_output=True).stdout)
def keys_of(o,a):
    if isinstance(o,dict):
        for k,v in o.items(): a[k]+=1; keys_of(v,a)
    elif isinstance(o,list):
        for v in o: keys_of(v,a)
def retag(o,m):
    if isinstance(o,dict): return {m.get(k,k):retag(v,m) for k,v in o.items()}
    if isinstance(o,list): return [retag(v,m) for v in o]
    return o
def vals_only(o,a):
    if isinstance(o,dict):
        for k in sorted(o): vals_only(o[k],a)
    elif isinstance(o,list):
        a.append(str(len(o)))
        for v in o: vals_only(v,a)
    else: a.append('' if o is None else str(o))
    return a
def measure(f):
    raw=open(f,'rb').read()
    if not (300<=len(raw)<=60000): return None
    try: doc=json.loads(raw)
    except Exception: return None
    rt=doc.get('resourceType') if isinstance(doc,dict) else None
    if not rt: return None
    c=collections.Counter(); keys_of(doc,c)
    m={k:'%X'%i if i<16 else '%02X'%i for i,(k,_) in enumerate(c.most_common())}
    tok=json.dumps(retag(doc,m),separators=(',',':'),ensure_ascii=False).encode()
    v='\x1f'.join(vals_only(doc,[])).encode()
    return {'rt':rt,'raw':len(raw),'br':brotli(raw),
            'br_hex':brotli(raw.hex().upper().encode()),'tok':brotli(tok),'vals':brotli(v)}
files=[f for f in sorted(glob.glob(os.path.join(SRC,'*.json')))
       if '.profile.' not in f and '.canonical.' not in f and '.schema.' not in f]
with ThreadPoolExecutor(max_workers=12) as ex:
    rows=[r for r in ex.map(measure,files) if r]
def med(xs): xs=sorted(xs); return xs[len(xs)//2] if xs else float('nan')
for lab,sel in (('clinical-ish',CLINICAL),('terminology',TERMINOLOGY),('all',None)):
    g=[r for r in rows if sel is None or r['rt'] in sel]
    if not g: continue
    print(f"{lab:<14} n={len(g):<5} median {med([r['raw'] for r in g]):>6} B | "
          f"hex-first {med([100*(r['br_hex']-r['br'])/r['br'] for r in g]):+6.1f}% | "
          f"hex-tokens {med([100*(r['tok']-r['br'])/r['br'] for r in g]):+6.1f}% | "
          f"no keys {med([100*(r['vals']-r['br'])/r['br'] for r in g]):+6.1f}%")
