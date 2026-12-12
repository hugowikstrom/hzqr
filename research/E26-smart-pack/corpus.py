#!/usr/bin/env python3
"""A corpus that is not ours: structured files shipped by installed packages.

The catalogue's own test documents have been measured many times; a codec
evolved against them alone would learn them.  This script collects real
structured files (JSON, XML, YAML, CSV, INI/TOML, .desktop) of 200 B to 8 kB
from /usr/share and /usr/lib and splits them BY PACKAGE into three parts:

    train  priors and parameters may be built from these
    dev    every decision during the evolution is measured here
    test   opened once, at the end

A package is never in two parts, so a prior cannot have seen a sibling of a
test file.  /etc and home directories are not read (they hold local
configuration and credentials).  The files themselves stay where the
distribution put them, and so do their names: corpus.json identifies a file
by the SHA-256 of its content and a package by an opaque number, so the
published manifest does not list what is installed on the machine that made
it.  The paths go to corpus.local.json, which is not committed.

    python3 corpus.py            # writes corpus.json and corpus.local.json
"""
import hashlib, json, os, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOTS = ['/usr/share', '/usr/lib']
FORMATS = {'.json': 'json', '.xml': 'xml', '.yaml': 'lines', '.yml': 'lines',
           '.csv': 'lines', '.tsv': 'lines', '.ini': 'lines', '.toml': 'lines',
           '.desktop': 'lines', '.conf': 'lines'}
LO, HI = 200, 8192
PER_GROUP = 12            # per package and extension, so no one vendor dominates
PER_VENDOR = 60           # per top-level directory and extension


def group_of(p):
    parts = p.split('/')
    # /usr/lib/node_modules/<pkg>/node_modules/<dep>/... -> the dependency
    if 'node_modules' in parts:
        i = len(parts) - 1 - parts[::-1].index('node_modules')
        return '/'.join(parts[:i + 2])
    return '/'.join(parts[:5]) if len(parts) > 5 else '/'.join(parts[:4])


def vendor_of(p):
    return '/'.join(p.split('/')[:4])


def split_of(vendor):
    # by VENDOR directory, the coarsest unit, so a large package
    # is wholly in one part
    h = int(hashlib.sha256(vendor.encode()).hexdigest()[:8], 16) % 100
    return 'train' if h < 50 else 'dev' if h < 75 else 'test'


def main():
    cands = []
    for root in ROOTS:
        for d, dirs, files in os.walk(root):
            dirs.sort()
            for f in sorted(files):
                ext = os.path.splitext(f)[1].lower()
                if ext not in FORMATS:
                    continue
                p = os.path.join(d, f)
                try:
                    if os.path.islink(p):
                        continue
                    n = os.path.getsize(p)
                except OSError:
                    continue
                if LO <= n <= HI:
                    cands.append((p, ext))
    seen, per_group, per_vendor, out = set(), {}, {}, []
    # deterministic order that spreads over a group instead of taking its
    # first alphabetical files
    cands.sort(key=lambda c: hashlib.sha256(c[0].encode()).hexdigest())
    for p, ext in cands:
        try:
            b = Path(p).read_bytes()
        except OSError:
            continue
        try:
            b.decode('utf-8')
        except UnicodeDecodeError:
            continue
        if b'\x00' in b:
            continue
        h = hashlib.sha256(b).hexdigest()
        if h in seen:
            continue
        g, v = group_of(p), vendor_of(p)
        if per_group.get((g, ext), 0) >= PER_GROUP or per_vendor.get((v, ext), 0) >= PER_VENDOR:
            continue
        seen.add(h)
        per_group[(g, ext)] = per_group.get((g, ext), 0) + 1
        per_vendor[(v, ext)] = per_vendor.get((v, ext), 0) + 1
        out.append({'path': p, 'sha256': h, 'bytes': len(b), 'ext': ext,
                    'format': FORMATS[ext], 'vendor': v, 'split': split_of(v)})
    out.sort(key=lambda r: r['path'])
    vid = {v: f'v{i:03d}' for i, v in enumerate(sorted({r['vendor'] for r in out}))}
    (HERE / 'corpus.local.json').write_text(
        json.dumps({r['sha256']: r['path'] for r in out}, indent=0))
    for r in out:
        del r['path']
        r['vendor'] = vid[r['vendor']]
    (HERE / 'corpus.json').write_text(json.dumps(out, indent=0))
    for s in ('train', 'dev', 'test'):
        rows = [r for r in out if r['split'] == s]
        by = {}
        for r in rows:
            by[r['ext']] = by.get(r['ext'], 0) + 1
        print(f"{s:<6}{len(rows):>5} files {sum(r['bytes'] for r in rows):>9} B "
              f"{len({r['vendor'] for r in rows}):>4} vendors  {by}")


if __name__ == '__main__':
    main()
