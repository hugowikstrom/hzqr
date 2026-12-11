#!/usr/bin/env python3
"""Two follow-up questions the first measurement raised.

1. The dictionary was chosen by brotli.  Does DaVinci want a different one?
   The three documents where it lost all had dictionaries containing
   near-duplicate text, which an LZ match copies for almost nothing.
2. Does the level matter at this size?  The tables are capped by the input,
   so it may not - and if it does not, the cheapest level is the right one.
"""
import json, os, shutil, subprocess, sys, time
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT / 'python'))
import hzqr, structure                                      # noqa: E402

HERE = Path(__file__).resolve().parent
DV = os.environ.get('HZQR_DAVINCI') or shutil.which('davinci')
if not DV:
    sys.exit('set HZQR_DAVINCI to a davinci binary of model set 2')
PROF = ROOT / 'catalog' / 'profiles'
IX = [p for p in json.loads((PROF / 'index.json').read_text())['profiles']
      if (PROF / p['id'] / f"dict-v{p.get('dictVersion', 1)}.bin").exists()]


def body_for(raw, prof):
    kind = prof.get('transform') or 'none'
    try:
        mini = hzqr.minify(json.loads(raw)).encode()
    except Exception:
        mini = raw
    t = structure.REGISTRY.get(kind)
    return t.encode(mini) if t and t.applicable(mini) else mini


def dv_raw(body, dictpath, level):
    a = [DV, 'raw', f'-{level}'] + (['-D', str(dictpath)] if dictpath else [])
    return subprocess.run(a, input=body, capture_output=True, check=True).stdout


def sweep_profiles(args):
    """Every profile, both codecs, one document."""
    path = args
    raw = Path(path).read_bytes()
    rows = []
    for p in IX:
        d = PROF / p['id'] / f"dict-v{p.get('dictVersion', 1)}.bin"
        body = body_for(raw, p)
        db = d.read_bytes()
        rows.append({'id': p['id'], 'ordbok': len(db),
                     'B': len(hzqr.compress(body, 'B', db)),
                     'D': len(dv_raw(body, d, 6))})
    bB = min(rows, key=lambda r: r['B'])
    bD = min(rows, key=lambda r: r['D'])
    return {'fil': Path(path).name,
            'B_bast': bB['B'], 'B_profil': bB['id'],
            'D_pa_B_profil': bB['D'],
            'D_bast': bD['D'], 'D_profil': bD['id'],
            'B_pa_D_profil': bD['B']}


def sweep_levels(args):
    path, pid = args
    raw = Path(path).read_bytes()
    p = next(x for x in IX if x['id'] == pid)
    d = PROF / pid / f"dict-v{p.get('dictVersion', 1)}.bin"
    body = body_for(raw, p)
    out = {'fil': Path(path).name, 'profil': pid, 'niva': {}}
    for lv in range(1, 10):
        t0 = time.perf_counter()
        n = len(dv_raw(body, d, lv))
        out['niva'][lv] = {'byte': n, 'sek': time.perf_counter() - t0}
    return out


def main():
    files = sorted((ROOT / 'testdata' / 'holdout').glob('*.json'))
    with ProcessPoolExecutor(max_workers=11) as ex:
        prof = list(ex.map(sweep_profiles, [str(f) for f in files]))
    print('profilsvep klart', file=sys.stderr)
    pairs = [(str(f), r['B_profil']) for f, r in zip(files, prof)]
    with ProcessPoolExecutor(max_workers=11) as ex:
        lvl = list(ex.map(sweep_levels, pairs))
    (HERE / 'results-sweeps.json').write_text(
        json.dumps({'profil': prof, 'niva': lvl}, indent=1))
    print('skrev results-sweeps.json')


if __name__ == '__main__':
    main()
