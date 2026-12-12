#!/usr/bin/env python3
"""The measuring harness for E26.

    ev.py base [sets...]                 cold baselines: zstd -19, brotli -q 11, DaVinci -6
    ev.py run NAME [--sets a,b] [--fmt a|n|j|x|l|best] [--prior FILE | --prior-by-fmt DIR]
                   [--params k=v,...] [--verify]

Sets: train, dev, test (system corpus, by package) and td-dev (testdata/catalogue
+ testdata/wild, minified), td-hold (testdata/holdout, minified).  `test` and
`td-hold` are only read when named explicitly.

Sizes are bytes of coder output; the QR accounting is done in qr.py.
"""
import argparse, json, os, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
WORK = Path(os.environ.get('E26_WORK', '/tmp/e26-work'))
SP = HERE / 'src' / 'sp'
DV = os.environ.get('HZQR_DAVINCI', 'davinci')
FMT = {'json': 'j', 'xml': 'x', 'lines': 'l'}


def minify(b):
    return json.dumps(json.loads(b), separators=(',', ':'), ensure_ascii=False).encode()


def corpus_paths():
    """sha256 -> path on this machine; written by corpus.py, never committed"""
    f = HERE / 'corpus.local.json'
    if not f.exists():
        sys.exit('corpus.local.json is missing: run corpus.py first')
    return json.loads(f.read_text())


def load_set(name):
    """-> list of (id, path-on-disk, format, group)"""
    if name in ('train', 'dev', 'test'):
        rows = json.loads((HERE / 'corpus.json').read_text())
        where = corpus_paths()
        return [(r['sha256'], where[r['sha256']], r['format'], r['ext'])
                for r in rows if r['split'] == name]
    dirs = {'td-dev': ['catalogue', 'wild'], 'td-hold': ['holdout']}[name]
    out = []
    d = WORK / 'td'
    d.mkdir(parents=True, exist_ok=True)
    for sub in dirs:
        for f in sorted((ROOT / 'testdata' / sub).glob('*.json')):
            m = minify(f.read_bytes())
            if len(m) > 8192:
                continue
            p = d / f'{sub}-{f.name}'
            p.write_bytes(m)
            out.append((f'{sub}/{f.name}', str(p), 'json', sub))
    return out


def run(cmd, data):
    return subprocess.run(cmd, input=data, capture_output=True, check=True).stdout


def base_one(row):
    _, path, _, _ = row
    b = Path(path).read_bytes()
    return {'raw': len(b),
            'Z': len(run(['zstd', '-19', '-c', '--no-check'], b)),
            'B': len(run(['brotli', '-q', '11', '-c'], b)),
            'D': len(run([DV, 'raw', '-6'], b))}


def flat_prior(path):
    """the same prior as raw bytes, for brotli -D and davinci -D"""
    b = Path(path).read_bytes()
    out, i = b'', 0
    while i < len(b):
        n = int.from_bytes(b[i + 1:i + 5], 'little')
        out += b[i + 5:i + 5 + n] + b'\n'
        i += 5 + n
    p = Path(str(path) + '.flat')
    p.write_bytes(out)
    return str(p)


def cmd_basep(tag, prior_dir, sets):
    """brotli and DaVinci given the SAME prior the new coder gets"""
    store = HERE / 'results' / 'baseline.json'
    res = json.loads(store.read_text())
    flats = {}

    def one(row):
        b = Path(row[1]).read_bytes()
        p = prior_for(row, prior_dir)
        if p is None:
            return (len(run(['brotli', '-q', '11', '-c'], b)), len(run([DV, 'raw', '-6'], b)))
        d = flats[p]
        return (len(run(['brotli', '-q', '11', '-c', '-D', d], b)),
                len(run([DV, 'raw', '-6', '-D', d], b)))
    for s in sets:
        rows = load_set(s)
        for r in rows:
            p = prior_for(r, prior_dir)
            if p and p not in flats:
                flats[p] = flat_prior(p)
        with ThreadPoolExecutor(20) as ex:
            out = list(ex.map(one, rows))
        for r, (bb, dd) in zip(rows, out):
            res[s][r[0]]['B+' + tag] = bb
            res[s][r[0]]['D+' + tag] = dd
        by = {}
        for r, o in zip(rows, out):
            g = by.setdefault(r[3], [0, 0]); g[0] += o[0]; g[1] += o[1]
        print(s, tag, 'B', sum(o[0] for o in out), 'D', sum(o[1] for o in out), by)
    store.write_text(json.dumps(res, indent=0))


def cmd_base(sets):
    store = HERE / 'results' / 'baseline.json'
    store.parent.mkdir(exist_ok=True)
    res = json.loads(store.read_text()) if store.exists() else {}
    for s in sets:
        rows = load_set(s)
        with ThreadPoolExecutor(12) as ex:
            out = list(ex.map(base_one, rows))
        res[s] = {r[0]: o for r, o in zip(rows, out)}
        t = {k: sum(o[k] for o in out) for k in ('raw', 'Z', 'B', 'D')}
        print(s, len(rows), t)
    store.write_text(json.dumps(res, indent=0))


def sp_batch(paths, fmt, prior, params, verify=False):
    cmd = [str(SP), 'batch', '-j', '20']
    if fmt != 'a':
        cmd += ['-f', fmt]
    if prior:
        cmd += ['-D', str(prior)]
    if verify:
        cmd += ['-v']
    env = dict(os.environ)
    if params:
        env['SP_PARAMS'] = params
    p = subprocess.run(cmd, input='\n'.join(paths).encode(), capture_output=True, env=env)
    if p.returncode:
        sys.exit(p.stderr.decode())
    out = {}
    for line in p.stdout.decode().splitlines():
        n, ok, path = line.split('\t', 2)
        if ok != '1':
            sys.exit(f'ROUND TRIP FAILED: {path}')
        out[path] = int(n)
    if len(out) != len(set(paths)):
        sys.exit(f'batch returned {len(out)} of {len(set(paths))}: {p.stderr.decode()[:500]}')
    return out


def family_of(rid):
    """testdata ids are <set>/<family>-<type>-<lang>.json"""
    return rid.split('/')[-1].split('-')[0]


def prior_for(r, pbf):
    """the prior file a row gets from a prior directory (None if there is none)"""
    pbf = Path(pbf)
    p = pbf / 'fam' / f'{family_of(r[0])}.prior'
    if not p.exists() or r[3] == 'wild' or r[0].startswith('/'):
        p = pbf / f'{r[2]}.prior'
    return str(p) if p.exists() and p.stat().st_size else None


def measure(rows, fmt='a', prior=None, prior_by_fmt=None, params=None, verify=False):
    """group rows by the prior each one gets, then measure each group"""
    if not prior_by_fmt:
        return measure1(rows, fmt, prior, None, params, verify)
    groups = {}
    for r in rows:
        groups.setdefault(prior_for(r, prior_by_fmt), []).append(r)
    res = {}
    for p, rs in groups.items():
        res.update(measure1(rs, fmt, p, None, params, verify))
    return res


def measure1(rows, fmt='a', prior=None, prior_by_fmt=None, params=None, verify=False):
    """-> {id: bytes}.  fmt 'best' tries every parser and keeps the smallest
    (the format is in the two-byte header either way)."""
    res = {}
    by = {}
    for r in rows:
        by.setdefault(r[2], []).append(r)
    for f, rs in by.items():
        paths = [r[1] for r in rs]
        pr = prior
        if prior_by_fmt:
            pr = Path(prior_by_fmt) / f'{f}.prior'
            pr = pr if pr.exists() else None
        fmts = ['n', 'j', 'x', 'l'] if fmt == 'best' else [FMT[f] if fmt == 'a' else fmt]
        best = None
        for fm in fmts:
            o = sp_batch(paths, fm, pr, params, verify)
            best = o if best is None else {k: min(best[k], o[k]) for k in o}
        for r in rs:
            res[r[0]] = best[r[1]]
    return res


def report(name, s, rows, res, base):
    b = base[s]
    groups = {}
    for r in rows:
        groups.setdefault(r[3], []).append(r[0])
    tot = {k: 0 for k in ('raw', 'Z', 'B', 'D', 'sp', 'best')}
    print(f"-- {name} / {s}")
    print(f"{'group':<10}{'n':>4}{'raw':>9}{'Z':>8}{'B':>8}{'D':>8}{'sp':>8}{'vs best':>9}{'vs B':>8}")
    for g, ids in sorted(groups.items()):
        t = {k: sum(b[i][k] for i in ids) for k in ('raw', 'Z', 'B', 'D')}
        t['sp'] = sum(res[i] for i in ids)
        t['best'] = sum(min(b[i]['Z'], b[i]['B'], b[i]['D']) for i in ids)
        for k in tot:
            tot[k] += t[k]
        print(f"{g:<10}{len(ids):>4}{t['raw']:>9}{t['Z']:>8}{t['B']:>8}{t['D']:>8}{t['sp']:>8}"
              f"{100 * (t['sp'] / t['best'] - 1):>8.1f}%{100 * (t['sp'] / t['B'] - 1):>7.1f}%")
    print(f"{'TOTAL':<10}{len(rows):>4}{tot['raw']:>9}{tot['Z']:>8}{tot['B']:>8}{tot['D']:>8}{tot['sp']:>8}"
          f"{100 * (tot['sp'] / tot['best'] - 1):>8.1f}%{100 * (tot['sp'] / tot['B'] - 1):>7.1f}%")
    return tot


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd')
    ap.add_argument('rest', nargs='*')
    ap.add_argument('--sets', default='dev,td-dev')
    ap.add_argument('--fmt', default='a')
    ap.add_argument('--prior')
    ap.add_argument('--prior-by-fmt')
    ap.add_argument('--params')
    ap.add_argument('--verify', action='store_true')
    a = ap.parse_args()
    if a.cmd == 'basep':
        cmd_basep(a.rest[0], a.rest[1], a.sets.split(','))
        return
    if a.cmd == 'base':
        cmd_base(a.rest or ['train', 'dev', 'td-dev'])
        return
    name = a.rest[0] if a.rest else 'adhoc'
    base = json.loads((HERE / 'results' / 'baseline.json').read_text())
    store = HERE / 'results' / 'runs.json'
    runs = json.loads(store.read_text()) if store.exists() else {}
    for s in a.sets.split(','):
        rows = load_set(s)
        res = measure(rows, a.fmt, a.prior, a.prior_by_fmt, a.params, a.verify)
        tot = report(name, s, rows, res, base)
        runs.setdefault(name, {})[s] = {'total': tot, 'fmt': a.fmt, 'prior': a.prior or a.prior_by_fmt,
                                        'params': a.params, 'per': res}
    store.write_text(json.dumps(runs, indent=0))


if __name__ == '__main__':
    main()
