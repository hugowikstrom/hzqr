#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""E29 - Argus at QR scale: does hZqr want its successor codec?

Argus (nvpack src/argus, model set 1) is Aurgus's parser and column
predictor grafted onto DaVinci's model stack, with a CSV parser added and
NO prior.  E28 showed it earns its place on files of any size.  This asks
the opposite question, the one hZqr cares about: on documents of a few
kilobytes, is Argus a replacement for Aurgus?

Three conditions, the same ones E27 used, because the whole hZqr thesis is
that at this scale prior knowledge decides and the model is secondary:

    cold       no dictionary at all
    prior      primed with Aurgus's own 518 471 bytes, flattened out of
               aurgus_prior.c - the SAME bytes Aurgus has compiled in, so
               the comparison is model against model, not prior against none
    aurgus     Aurgus as shipped, prior built in

Unit: bytes of the codec's own stream, headers included - what a binary
frame carries, not what a QR version costs.  Every stream is decoded again
and compared with the document; a document that fails to round trip in any
codec is counted and excluded rather than quietly scored.
"""
import json, os, subprocess, sys
from pathlib import Path

ROOT = Path('/home/hugo/hzqr')
DOCS = sorted((ROOT / 'catalog' / 'documents').glob('*.json'))
ARGUS = os.environ.get('E29_ARGUS', '/home/hugo/argus/src/argus')
AURGUS = str(ROOT / 'codecs' / 'aurgus' / 'aurgus')
PRIOR = Path(os.environ.get('E29_PRIOR', '/tmp/e29/universal.flat'))
AU_MAX = 8192                      # Aurgus's documented ceiling


def run(argv, data):
    r = subprocess.run(argv, input=data, capture_output=True)
    return r.stdout if r.returncode == 0 else None


def roundtrip(enc, dec, body):
    """(bytes, ok) - a stream only counts if it decodes back to the document"""
    out = run(enc, body)
    if out is None:
        return None, False
    return len(out), run(dec, out) == body


def main():
    prior = str(PRIOR)
    cond = {
        'cold':   ([ARGUS, 'raw'], [ARGUS, 'unraw']),
        'prior':  ([ARGUS, 'raw', '-D', prior], [ARGUS, 'unraw', '-D', prior]),
        'aurgus': ([AURGUS, 'c'], [AURGUS, 'd']),
    }
    tot = {k: 0 for k in cond}
    raw = n = skipped = 0
    broken = {k: 0 for k in cond}
    per = []
    for p in DOCS:
        body = p.read_bytes()
        if len(body) > AU_MAX:     # outside what Aurgus claims to do
            skipped += 1
            continue
        sizes, ok = {}, True
        for k, (enc, dec) in cond.items():
            s, good = roundtrip(enc, dec, body)
            if not good:
                broken[k] += 1
                ok = False
            sizes[k] = s
        if not ok:
            continue
        n += 1
        raw += len(body)
        for k in cond:
            tot[k] += sizes[k]
        per.append({'doc': p.name, 'ra': len(body), **sizes})

    out = {'documents': n, 'skipped_over_8192': skipped, 'raw_bytes': raw,
           'broken': broken, 'totals': tot, 'per_document': per}
    (Path(__file__).resolve().parent / 'results.json').write_text(
        json.dumps(out, indent=1))
    print(f'{n} documents, {raw:,} B raw (mean {raw/max(n,1):.0f} B); '
          f'{skipped} over {AU_MAX} B skipped')
    base = tot['aurgus']
    for k in ('aurgus', 'prior', 'cold'):
        print(f'  {k:<7} {tot[k]:>9,} B   x{raw/max(tot[k],1):>5.2f}   '
              f'vs aurgus {100*(tot[k]-base)/max(base,1):+6.1f} %')
    print('round-trip failures:', broken)


if __name__ == '__main__':
    sys.exit(main())
