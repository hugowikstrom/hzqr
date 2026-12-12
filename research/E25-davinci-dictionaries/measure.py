#!/usr/bin/env python3
"""E25: does a dictionary built FOR DaVinci beat the catalogue's, and can it
do so while holding general patterns rather than documents?

Every dictionary here is built from catalog/documents only (1000 generated
documents, 200 types x 5 languages).  The documents measured are the 26 short
ones in testdata/catalogue and testdata/holdout, which are hand-written, come
from no generator, and are in no dictionary.  `catalogue` is the tuning set;
`holdout` is read once, for the variants named before it was opened.

A dictionary is described by three choices:

  scope         which training documents may feed it
                  type    the 5 documents of the test document's own type
                  family  every type sharing the first word (contract-*, ...)
                  lang    the 200 documents in the same language
                  all     all 1000
                  family-type, all-type
                          the same with the document's own type REMOVED, so
                          the dictionary has never seen this kind of document
  construction  what is taken from them
                  whole      whole documents, round-robin under the cap: the
                             catalogue's own method (catalog_lib.build_dict)
                  near-last  whole documents, least related first and the
                             document's own type and language last
                  skeleton   key structure only; every string emptied, every
                             number zeroed, identical skeletons kept once
                  skel+vocab skeletons, then every distinct word of the
                             string values once, most frequent last
                  fragments  no document at all: distinct short `"key":value`
                             members and distinct words, most frequent last
                  lang-last, fragments-lang, fragments-flat
                             the same as near-last and fragments, but blind to
                             the document's TYPE (and, for -flat, its language
                             too), so that one dictionary serves a whole
                             family: 125 dictionaries, or 25, instead of 1000
  cap           8, 32 or 128 kB

Both DaVinci and brotli -q 11 are given every dictionary, so that "a better
dictionary" and "a dictionary that suits DaVinci" can be told apart.
"""
import collections, glob, hashlib, json, os, re, shutil, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / 'python'))
import hzqr                                                # noqa: E402

DV = os.environ.get('HZQR_DAVINCI') or shutil.which('davinci')
if not DV:
    sys.exit('set HZQR_DAVINCI to a davinci binary of model set 2')
WORK = Path(sys.argv[1]) if len(sys.argv) > 1 else Path('/tmp/e25-work')
WORK.mkdir(parents=True, exist_ok=True)

SCOPES = ['type', 'family', 'lang', 'all', 'family-type', 'all-type']
CONSTRUCTIONS = ['whole', 'near-last', 'skeleton', 'skel+vocab', 'fragments',
                 'lang-last', 'fragments-lang', 'fragments-flat']
ONLY = os.environ.get('E25_ONLY')          # regex: measure only matching variants, merge
CAPS = [8, 32, 128]
WORD = re.compile(r"[^\W\d_]{2,}", re.UNICODE)


def mini(obj):
    return hzqr.minify(obj).encode()


# ------------------------------------------------------------------ the pool
POOL = []
for p in sorted(glob.glob(str(ROOT / 'catalog' / 'documents' / '*.json'))):
    name = Path(p).stem                         # contract-nda-en
    typ, lang = name.rsplit('-', 1)
    obj = json.loads(Path(p).read_bytes())
    POOL.append({'name': name, 'type': typ, 'family': typ.split('-')[0],
                 'lang': lang, 'obj': obj, 'mini': mini(obj)})


def scope_docs(scope, typ, lang):
    fam = typ.split('-')[0]
    if scope == 'type':
        return [d for d in POOL if d['type'] == typ]
    if scope == 'family':
        return [d for d in POOL if d['family'] == fam]
    if scope == 'lang':
        return [d for d in POOL if d['lang'] == lang]
    if scope == 'family-type':                 # the family, WITHOUT the own type
        return [d for d in POOL if d['family'] == fam and d['type'] != typ]
    if scope == 'all-type':                    # everything, WITHOUT the own type
        return [d for d in POOL if d['type'] != typ]
    return list(POOL)


def nearness(d, typ, lang):
    """Higher is closer to the document that will be coded."""
    return (2 * (d['type'] == typ) + (d['family'] == typ.split('-')[0])
            + 1.5 * (d['lang'] == lang))


# ------------------------------------------------------------- constructions
def skeleton(x):
    if isinstance(x, dict):
        return {k: skeleton(v) for k, v in x.items()}
    if isinstance(x, list):
        seen, out = set(), []
        for v in x:
            s = skeleton(v)
            key = json.dumps(s, sort_keys=True)
            if key not in seen:
                seen.add(key); out.append(s)
        return out
    if isinstance(x, str):
        return ''
    if isinstance(x, bool) or x is None:
        return x
    return 0


def strings(x):
    if isinstance(x, dict):
        for v in x.values():
            yield from strings(v)
    elif isinstance(x, list):
        for v in x:
            yield from strings(v)
    elif isinstance(x, str):
        yield x


def members(x):
    """Short `"key":value` members, and `"key":{` / `"key":[` openers."""
    if isinstance(x, dict):
        for k, v in x.items():
            kk = json.dumps(k, ensure_ascii=False)
            if isinstance(v, dict):
                yield kk + ':{'
            elif isinstance(v, list):
                yield kk + ':['
            else:
                vv = json.dumps(v, ensure_ascii=False, separators=(',', ':'))
                yield kk + ':' + (vv if len(vv.encode()) <= 40 else '"')
            yield from members(v)
    elif isinstance(x, list):
        for v in x:
            yield from members(v)


def take_last(parts, cap, sep=b'\n'):
    """Keep the END of the list under the cap: the last part is the most
    valuable one for an adaptive model, and the nearest one for an LZ window."""
    out, total = [], 0
    for b in reversed(parts):
        if total + len(b) + len(sep) > cap:
            break
        out.append(b); total += len(b) + len(sep)
    return sep.join(reversed(out))


def ranked(counter):
    """Least frequent first, so the most frequent ends up last."""
    return [k for k, _ in sorted(counter.items(), key=lambda kv: (kv[1], kv[0]))]


def build(scope, construction, cap_kb, typ, lang):
    cap = cap_kb * 1024
    docs = scope_docs(scope, typ, lang)
    if construction == 'whole':
        bs = sorted((d['mini'] for d in docs), key=len)
        parts, total, i = [], 0, 0
        while bs and total < cap and i < len(bs):          # each document once
            b = bs[i]; i += 1
            if total + len(b) > cap:
                b = b[: cap - total]
            parts.append(b); total += len(b)
        return b'\n'.join(parts)[:cap]
    if construction == 'near-last':
        order = sorted(docs, key=lambda d: (nearness(d, typ, lang), d['name']))
        return take_last([d['mini'] for d in order], cap)
    if construction == 'lang-last':
        order = sorted(docs, key=lambda d: (d['lang'] == lang, d['name']))
        return take_last([d['mini'] for d in order], cap)
    blind = construction in ('fragments-lang', 'fragments-flat')
    flat = construction == 'fragments-flat'
    if blind:
        typ_w, construction = None, 'fragments'
    else:
        typ_w = typ
    order = sorted(docs, key=lambda d: (nearness(d, typ, lang), d['name']))
    seen, skels = set(), []
    for d in order:
        s = mini(skeleton(d['obj']))
        if s not in seen:
            seen.add(s); skels.append(s)
    if construction == 'skeleton':
        return take_last(skels, cap)
    words = collections.Counter()
    for d in docs:
        w = 3 if (d['lang'] == lang and not flat) else 1  # own language counts more
        for s in strings(d['obj']):
            for m in WORD.finditer(s):
                words[m.group()] += w
    if construction == 'skel+vocab':
        sk = take_last(skels, cap // 2)
        vocab = take_last([w.encode() for w in ranked(words)], cap - len(sk) - 1, b' ')
        return vocab + b'\n' + sk
    if construction == 'fragments':
        mem = collections.Counter()
        for d in docs:
            for m in set(members(d['obj'])):
                mem[m] += 2 if d['type'] == typ_w else 1
        fr = take_last([m.encode() for m in ranked(mem)], cap // 2, b',')
        vocab = take_last([w.encode() for w in ranked(words)], cap - len(fr) - 1, b' ')
        return vocab + b'\n' + fr
    raise ValueError(construction)


# ------------------------------------------------------------------- measure
def dv(verb, data, dictpath):
    a = [DV, verb, '-6'] + (['-D', str(dictpath)] if dictpath else [])
    return subprocess.run(a, input=data, capture_output=True, check=True).stdout


def overlap(doc, d, k=24):
    """Longest common substring (by k-gram doubling) and the share of the
    document lying inside a k-byte run that also occurs in the dictionary."""
    grams = {d[i:i + k] for i in range(len(d) - k + 1)}
    hit = bytearray(len(doc))
    for i in range(len(doc) - k + 1):
        if doc[i:i + k] in grams:
            hit[i:i + k] = b'\x01' * k
    longest, n = 0, 8
    while n <= len(doc):
        g = {d[i:i + n] for i in range(len(d) - n + 1)}
        if not any(doc[i:i + n] in g for i in range(len(doc) - n + 1)):
            break
        longest, n = n, n + 4
    return longest, sum(hit) / max(1, len(doc))


def one(job):
    setname, path = job
    raw = Path(path).read_bytes()
    obj = json.loads(raw)
    body = mini(obj)
    name = Path(path).stem
    typ, lang = name.rsplit('-', 1)
    in_pool = any(d['type'] == typ for d in POOL)
    r = {'set': setname, 'fil': Path(path).name, 'kropp': len(body),
         'typ_i_poolen': in_pool, 'B_utan': len(hzqr.compress(body, 'B')),
         'D_utan': len(dv('raw', body, None)), 'varianter': {}}
    for scope in SCOPES:
        for con in CONSTRUCTIONS:
            for cap in CAPS:
                d = build(scope, con, cap, typ, lang)
                if not d:
                    continue
                key = f'{scope}/{con}/{cap}'
                if ONLY and not re.search(ONLY, key):
                    continue
                dp = WORK / (hashlib.sha256(d).hexdigest()[:24] + '.bin')
                if not dp.exists():
                    dp.write_bytes(d)
                packed = dv('raw', body, dp)
                ok = dv('unraw', packed, dp) == body
                lcs, cov = overlap(body, d)
                r['varianter'][key] = {
                    'ordbok': len(d), 'D': len(packed),
                    'B': len(hzqr.compress(body, 'B', d)),
                    'rundtur': ok, 'lcs': lcs, 'tackning24': round(cov, 4)}
    return r


def main():
    jobs = [(s, str(f)) for s in ('catalogue', 'holdout')
            for f in sorted((ROOT / 'testdata' / s).glob('*.json'))]
    with ThreadPoolExecutor(max_workers=12) as ex:
        rows = list(ex.map(one, jobs))
    if ONLY:
        old = {r['fil']: r for r in json.loads((HERE / 'results.json').read_text())}
        for r in rows:
            old[r['fil']]['varianter'].update(r['varianter'])
        rows = [old[r['fil']] for r in rows]
    (HERE / 'results.json').write_text(json.dumps(rows, indent=1))
    print('skrev results.json,', len(rows), 'dokument')


if __name__ == '__main__':
    main()
