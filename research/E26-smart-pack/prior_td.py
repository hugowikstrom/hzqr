#!/usr/bin/env python3
"""Priors for the catalogue's own document types.

Built ONLY from catalog/documents (the generated training documents) and the
system corpus' train part; never from testdata/.

    prior_td.py OUT --sys KB --uni KB --fam KB [--drop-own-type]

OUT/json.prior        universal: system JSON, then catalogue documents spread
                      over all families (round-robin, smallest first)
OUT/fam/<family>.prior  the universal part, then that family's documents
"""
import argparse, json, sys
from pathlib import Path
import prior as P

ROOT = P.ROOT


def pool():
    out = []
    for f in sorted((ROOT / 'catalog' / 'documents').glob('*.json')):
        typ, lang = f.stem.rsplit('-', 1)
        b = json.dumps(json.loads(f.read_bytes()), separators=(',', ':'), ensure_ascii=False).encode()
        out.append({'type': typ, 'family': typ.split('-')[0], 'lang': lang, 'b': b})
    return out


def prose(lang_kb):
    """General prose per language from the desktop help pages (not in any
    corpus part): the text of the pages with the markup removed."""
    import re
    out = []
    for lang in ('C', 'de', 'es', 'fr', 'sv'):
        seen, buf = set(), []
        n = 0
        for f in sorted(Path('/usr/share/help', lang).rglob('*.page')):
            try:
                t = f.read_text('utf-8')
            except (OSError, UnicodeDecodeError):
                continue
            for para in re.findall(r'<p>(.*?)</p>', t, re.S):
                para = re.sub(r'<[^>]+>', '', para)
                para = re.sub(r'\s+', ' ', para).strip()
                para = para.replace('&lt;', '<').replace('&gt;', '>').replace('&amp;', '&')
                if len(para) < 40 or para in seen:
                    continue
                seen.add(para)
                buf.append(para)
                n += len(para.encode()) + 1
            if n > lang_kb * 4000:
                break
        # spread over the pages instead of taking the first ones
        step = max(1, n // (lang_kb * 1000)) if lang_kb else 1
        text = '\n'.join(buf[::step]).encode()[:lang_kb * 1000]
        out.append(text)
    return out


def round_robin(docs, key, cap):
    groups = {}
    for d in sorted(docs, key=lambda d: (len(d['b']), d['type'], d['lang'])):
        groups.setdefault(d[key], []).append(d)
    out, n, i = [], 0, 0
    while True:
        took = False
        for g in sorted(groups):
            if i < len(groups[g]):
                b = groups[g][i]['b']
                if n + len(b) <= cap:
                    out.append(b); n += len(b); took = True
        if not took:
            break
        i += 1
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out')
    ap.add_argument('--sys', type=int, default=60)
    ap.add_argument('--uni', type=int, default=100)
    ap.add_argument('--fam', type=int, default=32)
    ap.add_argument('--lang', type=int, default=0)
    a = ap.parse_args()
    out = Path(a.out)
    (out / 'fam').mkdir(parents=True, exist_ok=True)
    docs = pool()
    sysj = P.take(P.sources(['sys'])['json'], a.sys * 1000)
    uni = round_robin(docs, 'family', a.uni * 1000)
    base = b''.join(P.section('none', b) for b in (prose(a.lang) if a.lang else []))
    base += b''.join(P.section('json', b) for b in sysj + uni)
    (out / 'json.prior').write_bytes(base)
    tot = len(base)
    for fam in sorted({d['family'] for d in docs}):
        mine = [d for d in docs if d['family'] == fam]
        # every type and language of the family gets a turn
        own = round_robin(mine, 'type', a.fam * 1000)
        blob = base + b''.join(P.section('json', b) for b in own)
        (out / 'fam' / f'{fam}.prior').write_bytes(blob)
        tot += len(blob) - len(base)
    print('universal', len(base), 'families add', tot - len(base))


if __name__ == '__main__':
    main()
