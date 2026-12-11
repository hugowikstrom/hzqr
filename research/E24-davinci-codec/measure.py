#!/usr/bin/env python3
"""Measure DaVinci in hZqr's codec slot: with a dictionary and without.

The comparison is made on the bytes that actually enter Base45, because that
is the only place where a byte costs a QR version.  hZqr's own compress() is
used for brotli and zstd, so the baselines are what hZqr ships, not what a
separate call to a library would give.

Profile selection is the system's current one: for every document the
dictionary is the one BROTLI does best with, found by measuring all of them.
That is deliberately conservative toward DaVinci - the dictionary was chosen
to suit the incumbent - and it answers the question that matters, which is
what hZqr would gain by changing only the codec letter.
"""
import json, os, shutil, subprocess, sys, time
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT / 'python'))
import hzqr, structure                                    # noqa: E402

HERE = Path(__file__).resolve().parent
DV = os.environ.get('HZQR_DAVINCI') or shutil.which('davinci')
if not DV:
    sys.exit('set HZQR_DAVINCI to a davinci binary of model set 2')
PROF = ROOT / 'catalog' / 'profiles'
IX = json.loads((PROF / 'index.json').read_text())['profiles']


def body_for(doc_bytes, prof):
    """The bytes hZqr hands the codec, for this profile."""
    kind = prof.get('transform') or 'none'
    try:
        obj = json.loads(doc_bytes)
        mini = hzqr.minify(obj).encode()
    except Exception:
        mini = doc_bytes
    t = structure.REGISTRY.get(kind)
    if t is None or not t.applicable(mini):
        return mini
    return t.encode(mini)


def dv_raw(body, dictpath, level):
    a = [DV, 'raw', f'-{level}'] + (['-D', str(dictpath)] if dictpath else [])
    return subprocess.run(a, input=body, capture_output=True, check=True).stdout


def dv_check(packed, body, dictpath, level):
    a = [DV, 'unraw', f'-{level}'] + (['-D', str(dictpath)] if dictpath else [])
    return subprocess.run(a, input=packed, capture_output=True, check=True).stdout == body


def one_doc(args):
    path, levels = args
    raw = Path(path).read_bytes()
    try:
        mini = hzqr.minify(json.loads(raw)).encode()
    except Exception:
        mini = raw

    # --- the incumbent picks the dictionary, over every profile ------------
    best = None
    for p in IX:
        d = (PROF / p['id'] / f"dict-v{p.get('dictVersion', 1)}.bin")
        if not d.exists():
            continue
        body = body_for(raw, p)
        n = len(hzqr.compress(body, 'B', d.read_bytes()))
        if best is None or n < best[0]:
            best = (n, p, d, body)
    bn, prof, dpath, body = best
    dbytes = dpath.read_bytes()

    r = {
        'fil': Path(path).name,
        'ra': len(raw), 'mini': len(mini),
        'profil': prof['id'], 'typ': prof['type'],
        'ordbok_byte': len(dbytes),
        'kropp': len(body),
        'B_utan': len(hzqr.compress(body, 'B')),
        'B_med': bn,
        'Z_utan': len(hzqr.compress(body, 'Z')),
        'Z_med': len(hzqr.compress(body, 'Z', dbytes)),
        'dv': {}, 'rundtur': True,
    }
    for lv in levels:
        t0 = time.perf_counter()
        u = dv_raw(body, None, lv)
        t1 = time.perf_counter()
        m = dv_raw(body, dpath, lv)
        t2 = time.perf_counter()
        if not dv_check(u, body, None, lv) or not dv_check(m, body, dpath, lv):
            r['rundtur'] = False
        r['dv'][str(lv)] = {'utan': len(u), 'med': len(m),
                            'sek_utan': t1 - t0, 'sek_med': t2 - t1}
    return r


def main():
    levels = [int(x) for x in (sys.argv[1].split(',') if len(sys.argv) > 1 else ['6'])]
    sets = {
        'catalogue': sorted((ROOT / 'testdata' / 'catalogue').glob('*.json')),
        'holdout': sorted((ROOT / 'testdata' / 'holdout').glob('*.json')),
        'wild': sorted((ROOT / 'testdata' / 'wild').glob('*.json')),
    }
    out = {}
    for name, files in sets.items():
        with ProcessPoolExecutor(max_workers=10) as ex:
            out[name] = list(ex.map(one_doc, [(str(f), levels) for f in files]))
        print(f"{name}: {len(out[name])} dokument klara", file=sys.stderr)
    (HERE / 'results-per-document.json').write_text(json.dumps(out, indent=1))
    print('skrev results-per-document.json')


if __name__ == '__main__':
    main()
