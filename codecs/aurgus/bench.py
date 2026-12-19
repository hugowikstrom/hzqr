#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Total bytes per set for one Aurgus binary and one prior.

    bench.py BINARY PRIOR [set ...]        sets: dev test td-dev td-hold train

Uses E26's sets (research/E26-smart-pack/ev.py).  Every stream is decoded
again in a process other than the one that wrote it; a failed round trip is
an error, not a number.  PRIOR may be "-" for the binary's built-in prior.
"""
import os, subprocess, sys, time
from pathlib import Path

E26 = Path(__file__).resolve().parent.parent.parent / 'research' / 'E26-smart-pack'
sys.path.insert(0, str(E26))
import ev  # noqa: E402


def run(binary, prior, rows, jobs=10):
    argv = [binary, 'batch', '-n', '-v', '-j', str(jobs)] + ([] if prior == '-' else ['-p', prior])
    r = subprocess.run(argv, input='\n'.join(p for _, p, _, _ in rows) + '\n',
                       capture_output=True, text=True)
    if r.returncode:
        sys.exit(r.stderr)
    by = {}
    for line in r.stdout.splitlines():
        n, ok, path = line.split('\t')
        if ok != '1':
            sys.exit(f'round trip failed: {path}')
        by[path] = int(n)
    if len(by) != len(rows):
        sys.exit(f'{len(rows) - len(by)} files produced nothing')
    return {rid: by[p] for rid, p, _, _ in rows}


def main():
    binary, prior = sys.argv[1], sys.argv[2]
    sets = sys.argv[3:] or ['dev', 'td-dev']
    out = []
    for s in sets:
        rows = ev.load_set(s)
        t = time.time()
        res = run(binary, prior, rows)
        fm = {}
        for rid, _, f, _ in rows:
            fm[f] = fm.get(f, 0) + res[rid]
        out.append(f'{s} {sum(res.values())} {fm} {time.time() - t:.0f}s')
    print(f'{Path(binary).name} {Path(prior).name}: ' + ' | '.join(out))


if __name__ == '__main__':
    main()
