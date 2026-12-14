#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""E27: four codecs x three kinds of prior knowledge x with and without the
structure transform, on documents none of them has seen.

    codec       zstd -19, brotli -q 11, DaVinci (model set 2), Aurgus (model set 1)
    dictionary  none | the catalogue profile brotli does best with | one
                universal prior (the 519 276 bytes compiled into Aurgus)
    schema      off | the shipped structure transform (python/structure.py)

The universal prior is the SAME bytes for all four codecs: a raw dictionary
for zstd and brotli, a priming text for DaVinci, and what Aurgus has built
in.  The catalogue profile is likewise the same file for all four - chosen,
as in E24, by the incumbent: whichever of the 81 profiles brotli packs the
body smallest with.  Aurgus without a prior and Aurgus primed with a profile
are not shipped configurations; they are measured with the same model built
without its prior (codecs/aurgus/aurgus_noprior.c), so that the table has no
empty cells.

Every number is the codec's bytes, which is what a binary frame carries plus
one marker byte.  Every stream is decoded again and compared.

    E27_WORK=/scratch  E26_WORK=/scratch26  measure.py [set ...]
    sets: td-hold (hZqr's 15 holdout documents)  test (275 system files)
"""
import json, os, subprocess, sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(ROOT / 'python'))
sys.path.insert(0, str(ROOT / 'research' / 'E26-smart-pack'))
import hzqr, structure, ev, qr                                # noqa: E402

WORK = Path(os.environ.get('E27_WORK', '/tmp/e27-work'))
AU = str(ROOT / 'codecs' / 'aurgus' / 'aurgus')
AU_NOPRIOR = os.environ.get('AURGUS_NOPRIOR')                 # same tables, no prior
PRIOR = WORK / 'universal.prior'          # as Aurgus holds it: sections
FLAT = WORK / 'universal.flat'            # the same text without section headers
PROF = ROOT / 'catalog' / 'profiles'
IX = json.loads((PROF / 'index.json').read_text())['profiles']
DICTS = {p['id']: (PROF / p['id'] / f"dict-v{p.get('dictVersion', 1)}.bin") for p in IX}
DICTS = {k: v for k, v in DICTS.items() if v.exists()}
TRANSFORMS = ['json-shape-v2', 'markup-split-v1', 'csv-transpose-v1']
JOBS = int(os.environ.get('E27_JOBS', '6'))


def transformed(body):
    """(kind, bytes) under the first shipped transform that applies, else None"""
    for kind in TRANSFORMS:
        t = structure.REGISTRY[kind]
        try:
            if t.applicable(body):
                enc = t.encode(body)
                if t.exact:
                    assert t.decode(enc) == body, kind
                return kind, enc
        except AssertionError:
            raise
        except Exception:
            continue
    return None


def pack(body, k, d):
    out = hzqr.compress(body, k, d)
    assert hzqr.decompress(out, k, d) == body, k
    return len(out)


def lz_cells(args):
    """everything except Aurgus, for one body"""
    rid, variant, body = args
    best = None
    for pid, path in DICTS.items():
        n = len(hzqr.compress(body, 'B', path.read_bytes()))
        if best is None or n < best[0]:
            best = (n, pid)
    prof = DICTS[best[1]].read_bytes()
    uni = FLAT.read_bytes()
    r = {'profile': best[1]}
    for k in 'ZBD':
        r[k] = {'none': pack(body, k, None), 'profile': pack(body, k, prof),
                'universal': pack(body, k, uni)}
    return rid, variant, r


def sections(prior):
    """An Aurgus prior is sections: format byte, 32-bit length, text."""
    i, out = 0, []
    while i < len(prior):
        n = int.from_bytes(prior[i + 1:i + 5], 'little')
        out.append(prior[i + 5:i + 5 + n])
        i += 5 + n
    return out


def as_prior(text, fmt=1):
    """one section holding a dictionary; fmt 1 is JSON, which the profiles are"""
    return bytes([fmt]) + len(text).to_bytes(4, 'little') + text


def aurgus_batch(binary, prior, paths):
    """{path: bytes}; batch decodes each stream again and says so"""
    if not paths:
        return {}
    argv = [binary, 'batch', '-n', '-v', '-j', str(JOBS)] + (['-p', str(prior)] if prior else [])
    r = subprocess.run(argv, input='\n'.join(paths) + '\n', capture_output=True, text=True)
    if r.returncode:
        sys.exit(r.stderr)
    out = {}
    for line in r.stdout.splitlines():
        n, ok, path = line.split('\t')
        if ok != '1':
            sys.exit(f'round trip failed: {path}')
        out[path] = int(n)
    assert len(out) == len(set(paths)), 'aurgus produced nothing for some files'
    return out


def main():
    sets = sys.argv[1:] or ['td-hold', 'test']
    WORK.mkdir(parents=True, exist_ok=True)
    if not PRIOR.exists():
        PRIOR.write_bytes(subprocess.run(
            [sys.executable, str(ROOT / 'codecs' / 'aurgus' / 'prior_c.py'), '--extract',
             str(ROOT / 'codecs' / 'aurgus' / 'aurgus_prior.c')],
            check=True, capture_output=True).stdout)
    FLAT.write_bytes(b''.join(sections(PRIOR.read_bytes())))
    (WORK / 'profiles').mkdir(exist_ok=True)
    empty = WORK / 'empty.prior'
    empty.write_bytes(b'')
    for s in sets:
        rows = ev.load_set(s)
        bodies = {}                                   # (rid, variant) -> bytes
        meta = {}
        for rid, path, fmt, group in rows:
            b = Path(path).read_bytes()
            if not 1 <= len(b) <= hzqr.AU_MAX:
                continue
            bodies[rid, 'plain'] = b
            t = transformed(b)
            meta[rid] = {'format': fmt, 'group': group, 'bytes': len(b),
                         'transform': t[0] if t else None,
                         'transformedBytes': len(t[1]) if t else None}
            # no transform applies: "with schema" is the document as it is
            bodies[rid, 'schema'] = t[1] if t and len(t[1]) <= hzqr.AU_MAX else b
        res = {rid: {'plain': {}, 'schema': {}, **m} for rid, m in meta.items()}
        with ProcessPoolExecutor(JOBS) as ex:
            for rid, variant, r in ex.map(lz_cells, [(rid, v, b) for (rid, v), b in bodies.items()],
                                          chunksize=4):
                res[rid][variant].update(r)
        # Aurgus: write every body to a file, then one batch per prior
        d = WORK / 'bodies' / s
        d.mkdir(parents=True, exist_ok=True)
        files = {}
        for i, ((rid, v), b) in enumerate(bodies.items()):
            f = d / f'{i:05d}.{v}'
            f.write_bytes(b)
            files[rid, v] = str(f)
        uni = aurgus_batch(AU, None, list(files.values()))
        none = aurgus_batch(AU_NOPRIOR, empty, list(files.values())) if AU_NOPRIOR else {}
        byprof = {}
        for (rid, v), f in files.items():
            byprof.setdefault(res[rid][v]['profile'], []).append(f)
        prof = {}
        if AU_NOPRIOR:
            for pid, fs in sorted(byprof.items()):
                pp = WORK / 'profiles' / f'{pid}.prior'
                pp.write_bytes(as_prior(DICTS[pid].read_bytes()))
                prof.update(aurgus_batch(AU_NOPRIOR, pp, fs))
        for (rid, v), f in files.items():
            res[rid][v]['A'] = {'none': none.get(f), 'profile': prof.get(f), 'universal': uni[f]}
        out = HERE / f'results-{s}.json'
        out.write_text(json.dumps(res, indent=1, sort_keys=True) + '\n')
        print(f'{s}: {len(res)} documents -> {out.name}')


if __name__ == '__main__':
    main()
