#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""E27: what one code costs in time and memory, per codec, as a program.

Every hZqr client reaches the context-mixing codecs the same way - the Python
tool and the server run the programs, the C++ tool and the Android library
link the same sources - so the program's wall time and peak memory are the
cost in all of them, give or take a process start.  brotli and zstd are run
as programs too, for a like-for-like figure.

Median of 9 runs on the median-sized holdout document; peak resident memory
from wait4.  A child's peak includes the moment before exec, when it is still
a copy of this script, so nothing below this script's own size can be seen:
such figures are printed as "< floor", not as a number.  The universal prior is given to the three codecs that take a
dictionary as a file; Aurgus has it built in and maps a cached, primed model.

    E27_WORK=/scratch timing.py
"""
import json, os, resource, statistics, subprocess, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(ROOT / 'python'))
import hzqr                                                   # noqa: E402

WORK = Path(os.environ.get('E27_WORK', '/tmp/e27-work'))
DV = str(ROOT / 'codecs' / 'davinci' / 'davinci')
AU = str(ROOT / 'codecs' / 'aurgus' / 'aurgus')
FLAT = str(WORK / 'universal.flat')
PROFILE = str(ROOT / 'catalog' / 'profiles' / '42PPK3' / 'dict-v1.bin')


def run(argv, data, env=None):
    """(seconds, peak RSS in MB, stdout)"""
    t = time.perf_counter()
    p = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                         stderr=subprocess.DEVNULL, env=env)
    p.stdin.write(data); p.stdin.close()
    out = p.stdout.read()
    _, status, ru = os.wait4(p.pid, 0)
    p.returncode = status
    assert status == 0, argv
    return time.perf_counter() - t, ru.ru_maxrss / 1024, out


def med(argv, data, env=None, n=9):
    rs = [run(argv, data, env) for _ in range(n)]
    return statistics.median(r[0] for r in rs), max(r[1] for r in rs), rs[0][2]


def main():
    docs = sorted((ROOT / 'testdata' / 'holdout').glob('*.json'), key=lambda f: f.stat().st_size)
    doc = hzqr.minify(json.loads(docs[len(docs) // 2].read_text())).encode()
    cache = WORK / 'timing-cache'
    env = dict(os.environ, AURGUS_CACHE=str(cache))
    rows = []
    floor = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024 + 1

    def mb(x):
        return None if x is None else (f'< {floor:.0f}' if x <= floor else f'{x:.1f}')

    def both(name, enc, dec, env=None):
        te, me, packed = med(enc, doc, env)
        td, md, back = med(dec, packed, env)
        assert back == doc, name
        rows.append({'configuration': name, 'bytes': len(packed), 'encodeMs': round(te * 1000),
                     'decodeMs': round(td * 1000), 'encodeMB': mb(me), 'decodeMB': mb(md)})

    for label, d in (('no dictionary', None), ('catalogue profile, 32 kB', PROFILE),
                     ('universal prior, 518 kB', FLAT)):
        D = ['-D', d] if d else []
        both(f'zstd -19, {label}', ['zstd', '-19', '-q', '-c'] + D, ['zstd', '-d', '-q', '-c'] + D)
        both(f'brotli -q 11, {label}', ['brotli', '-q', '11', '-c'] + D, ['brotli', '-d', '-c'] + D)
        both(f'DaVinci, {label}', [DV, 'raw', '-1'] + D, [DV, 'unraw', '-1', '-n', '1048576'] + D)
    # Aurgus: the first run primes the model and writes the cache; then warm
    if cache.exists():
        for f in cache.iterdir():
            f.unlink()
    t, m, packed = run([AU, 'c'], doc, env)
    first = {'configuration': 'Aurgus, first run on a machine (primes and caches)',
             'bytes': len(packed), 'encodeMs': round(t * 1000), 'decodeMs': None,
             'encodeMB': mb(m), 'decodeMB': None,
             'cacheBytes': sum(f.stat().st_size for f in cache.iterdir())}
    both('Aurgus, built-in prior (cached)', [AU, 'c'], [AU, 'd'], env)
    rows.append(first)
    out = {'document': docs[len(docs) // 2].name, 'documentBytes': len(doc), 'runs': 9, 'memoryFloorMB': round(floor), 'rows': rows}
    (HERE / 'results-timing.json').write_text(json.dumps(out, indent=1) + '\n')
    print(f"{out['document']}, {len(doc)} bytes\n")
    print('| configuration | bytes | encode ms | decode ms | encode MB | decode MB |')
    print('|---|---:|---:|---:|---:|---:|')
    for r in rows:
        print(f"| {r['configuration']} | {r['bytes']} | {r['encodeMs']} | {r['decodeMs'] if r['decodeMs'] is not None else ''} "
              f"| {r['encodeMB']} | {r['decodeMB'] if r['decodeMB'] is not None else ''} |")


if __name__ == '__main__':
    main()
