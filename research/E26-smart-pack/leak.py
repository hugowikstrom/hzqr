#!/usr/bin/env python3
"""Does a prior contain the documents it is measured on?

For every document of a set, against the prior it is coded with:
    lcs       longest byte run of the document that also stands in the prior
    cover24   share of the document's bytes inside a 24-byte run that does

A general prior shares keys and phrases (short runs); a copy shares long ones.

    E26_WORK=... python3 leak.py [sets...]
"""
import os, sys
from pathlib import Path
import ev

W = Path(os.environ['E26_WORK'])
_grams = {}


def grams(path, k):
    key = (path, k)
    if key not in _grams:
        b = Path(ev.flat_prior(path)).read_bytes()
        _grams[key] = {b[i:i + k] for i in range(len(b) - k + 1)}
    return _grams[key]


def has(doc, path, k):
    g = grams(path, k)
    return any(doc[i:i + k] in g for i in range(len(doc) - k + 1))


def lcs(doc, path):
    lo, hi = 0, 1
    while hi <= len(doc) and has(doc, path, hi):
        lo, hi = hi, hi * 2
    hi = min(hi, len(doc) + 1)
    while hi - lo > 1:                      # has(lo) true, has(hi) false
        mid = (lo + hi) // 2
        if has(doc, path, mid):
            lo = mid
        else:
            hi = mid
    return lo


def cover(doc, path, k=24):
    g = grams(path, k)
    hit = bytearray(len(doc))
    for i in range(len(doc) - k + 1):
        if doc[i:i + k] in g:
            hit[i:i + k] = b'\x01' * k
    return sum(hit) / max(1, len(doc))


def main():
    for s in sys.argv[1:] or ['dev', 'test', 'td-dev', 'td-hold']:
        for name, d in (('universal', W / 's4u'), ('family', W / 's4')):
            if name == 'family' and not s.startswith('td'):
                continue
            rows = ev.load_set(s)
            out = []
            for r in rows:
                p = ev.prior_for(r, d)
                doc = Path(r[1]).read_bytes()
                out.append((lcs(doc, p), cover(doc, p), len(doc), r[0]))
            out.sort()
            n = len(out)
            tot = sum(o[2] for o in out)
            print(f"{s:<8}{name:<10} lcs median {out[n // 2][0]:>4}  p90 {out[int(n * .9)][0]:>4}  "
                  f"max {out[-1][0]:>5}   cover24 total {sum(o[1] * o[2] for o in out) / tot:.3f}  "
                  f"worst: {out[-1][3].split('/')[-1]} ({out[-1][2]} B)")


if __name__ == '__main__':
    main()
