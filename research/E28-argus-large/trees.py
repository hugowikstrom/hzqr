#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""E28, part two: what Argus is worth inside hz, on whole trees.

hz chooses a codec per block from a sample.  With Argus vendored it asks one
more question when DaVinci has won a block: is Argus 2 % smaller on the
sample?  This packs each tree twice with the same hz binary - once with that
question switched off (HZ_NO_ARGUS=1), once as shipped - and unpacks the
second archive and compares it with the tree, file by file.

    trees.py HZ NAME=DIR [NAME=DIR ...]     appends to results-trees.json

Times are wall time on a shared machine at -j 8 and are indicative.
"""
import json, os, subprocess, sys, tempfile, time
from pathlib import Path

HERE = Path(__file__).resolve().parent


def pack(hz, tree, out, env):
    t = time.time()
    subprocess.run([hz, 'pack', tree, out, '-q', '-j', '8'], check=True, env=env)
    return os.path.getsize(out), time.time() - t


def blocks(hz, archive):
    """codec name -> number of blocks, from hz list"""
    n = {}
    for line in subprocess.run([hz, 'list', archive], capture_output=True, text=True).stdout.splitlines():
        p = line.split()
        if len(p) > 3 and p[0] == 'block':
            n[p[3]] = n.get(p[3], 0) + 1
    return n


def main():
    hz = sys.argv[1]
    f = HERE / 'results-trees.json'
    res = json.loads(f.read_text()) if f.exists() else {}
    for arg in sys.argv[2:]:
        name, tree = arg.split('=', 1)
        raw = sum(p.stat().st_size for p in Path(tree).rglob('*') if p.is_file() and not p.is_symlink())
        with tempfile.TemporaryDirectory(dir=os.environ.get('E28_WORK')) as w:
            dv, tdv = pack(hz, tree, f'{w}/dv.hz', dict(os.environ, HZ_NO_ARGUS='1'))
            ag, tag = pack(hz, tree, f'{w}/ag.hz', dict(os.environ, HZ_NO_ARGUS='0'))
            b = blocks(hz, f'{w}/ag.hz')
            t = time.time()
            subprocess.run([hz, 'unpack', f'{w}/ag.hz', f'{w}/out', '-q', '-j', '8'], check=True)
            tun = time.time() - t
            same = subprocess.run(['diff', '-r', '--no-dereference', tree, f'{w}/out/{Path(tree).name}'],
                                  capture_output=True).returncode == 0
        if not same:
            sys.exit(f'{name}: the archive did NOT unpack to the same tree')
        res[name] = {'files': sum(1 for p in Path(tree).rglob('*') if p.is_file()), 'rawBytes': raw,
                     'withoutArgus': dv, 'withArgus': ag, 'percent': round(100 * (ag - dv) / dv, 2),
                     'packSecondsWithout': round(tdv), 'packSecondsWith': round(tag),
                     'unpackSecondsWith': round(tun), 'blocksWithArgus': b, 'unpackedIdentical': True}
        f.write_text(json.dumps(res, indent=1) + '\n')
        print(name, json.dumps(res[name]), flush=True)


if __name__ == '__main__':
    main()
