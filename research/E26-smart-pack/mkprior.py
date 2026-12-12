#!/usr/bin/env python3
"""The one prior builder used for the reported results.

    mkprior.py OUT [--own KB] [--other KB] [--prose KB] [--cat KB] [--fam KB] [--sysprose KB]

Sources (never dev, test or testdata):
    system corpus, train part   whole small files, round-robin over packages
    desktop help pages          prose in en/de/es/fr/sv, markup removed
    catalog/documents           the catalogue's generated documents (JSON only)

OUT/xml.prior, OUT/lines.prior   [english prose] other formats, own format last
OUT/json.prior                   prose x5, other formats, system JSON, catalogue
OUT/fam/<family>.prior           json.prior + that family's catalogue documents
"""
import argparse
from pathlib import Path
import prior as P
import prior_td as T


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out')
    ap.add_argument('--own', type=int, default=60)
    ap.add_argument('--other', type=int, default=60)
    ap.add_argument('--prose', type=int, default=10)
    ap.add_argument('--sysprose', type=int, default=0)
    ap.add_argument('--cat', type=int, default=100)
    ap.add_argument('--fam', type=int, default=32)
    ap.add_argument('--langlast', type=int, default=-1)
    a = ap.parse_args()
    out = Path(a.out)
    (out / 'fam').mkdir(parents=True, exist_ok=True)
    src = P.sources(['sys'])
    pr = T.prose(a.prose) if a.prose else []
    if a.langlast >= 0:
        pr.append(pr.pop(a.langlast))
    en = T.prose(a.sysprose)[:1] if a.sysprose else []
    sizes = {}
    for target in ('xml', 'lines', 'json'):
        blob = b''
        for t in (pr if target == 'json' else en):
            blob += P.section('none', t)
        for f in [f for f in src if f != target] + [target]:
            cap = (a.own if f == target else a.other) * 1000
            for b in P.rr(src[f], cap) if cap else []:
                blob += P.section(f, b)
        if target == 'json':
            docs = T.pool()
            for b in T.round_robin(docs, 'family', a.cat * 1000) if a.cat else []:
                blob += P.section('json', b)
            if a.fam:
                for fam in sorted({d['family'] for d in docs}):
                    own = T.round_robin([d for d in docs if d['family'] == fam], 'type', a.fam * 1000)
                    fb = blob + b''.join(P.section('json', b) for b in own)
                    (out / 'fam' / f'{fam}.prior').write_bytes(fb)
                    sizes['fam'] = sizes.get('fam', 0) + len(fb) - len(blob)
        (out / f'{target}.prior').write_bytes(blob)
        sizes[target] = len(blob)
    print(sizes)


if __name__ == '__main__':
    main()
