#!/usr/bin/env python3
"""The comparison: every coder hZqr has, and the new one (Aurgus), on all four sets.

    E26_WORK=<dir with the priors in s4/ and s4u/> python3 final.py [sets...]

Reads `test` and `td-hold`, so run it once, after the coder is frozen.
Writes results.json and prints the tables.

Rows
    PZ PB PD      today, no profile: zstd -19, brotli -q 11, DaVinci -6 as text
                  ("HZ1:P<c>:" + base45, alphanumeric QR)
    RB RZ RD      today with the matching catalogue profile (testdata only;
                  bytes from E24, which measured exactly this)
    D+E25         DaVinci with E25's family dictionary (testdata only)
    B+u D+u       brotli / DaVinci given the new coder's universal prior
    B+f D+f       ... and its family prior (testdata only)
    new u         the new coder, universal prior only, binary QR
    new f         the new coder, family prior, binary QR (one more byte)

A new payload is counted as 1 marker byte + the coder's output (which holds
its own two header bytes) + 1 byte naming the family where one is used.
"""
import json, os, sys
from pathlib import Path
import ev, qr

HERE = Path(__file__).resolve().parent
W = Path(os.environ['E26_WORK'])
U, F = W / 's4u', W / 's4'


def load_e24_e25():
    e24 = json.loads((HERE.parent / 'E24-davinci-codec' / 'results-per-document.json').read_text())
    e25 = json.loads((HERE.parent / 'E25-davinci-dictionaries' / 'results.json').read_text())
    out = {}
    for s in ('catalogue', 'holdout'):
        for r in e24[s]:
            out.setdefault(f"{s}/{r['fil']}", {}).update(
                RB=r['B_med'], RZ=r['Z_med'], RD=r['dv']['6']['med'], profile=r['profil'])
    for r in e25:
        v = dict(r['varianter']).get('family/whole/32')
        if v:
            out.setdefault(f"{r['set']}/{r['fil']}", {})['D+E25'] = v['D']
    return out


def main():
    sets = sys.argv[1:] or ['dev', 'test', 'td-dev', 'td-hold']
    ev.cmd_base(sets)
    ev.cmd_basep('u', U, sets)
    td = [s for s in sets if s.startswith('td')]
    if td:
        ev.cmd_basep('f', F, td)
    base = json.loads((HERE / 'results' / 'baseline.json').read_text())
    old = load_e24_e25()
    res = {}
    for s in sets:
        rows = ev.load_set(s)
        nu = ev.measure(rows, 'a', None, U, None, verify=True)
        nf = ev.measure(rows, 'a', None, F, None, verify=True) if s in td else {}
        docs = []
        for rid, path, fmt, grp in rows:
            b = base[s][rid]
            d = {'id': rid, 'format': fmt, 'group': grp, 'raw': b['raw'],
                 'bytes': {'PZ': b['Z'], 'PB': b['B'], 'PD': b['D'],
                           'B+u': b['B+u'], 'D+u': b['D+u'], 'new u': 1 + nu[rid]}}
            if rid in nf and grp != 'wild':
                d['bytes'].update({'B+f': b['B+f'], 'D+f': b['D+f'], 'new f': 2 + nf[rid]})
            o = old.get(rid.replace('td-', ''), {})
            for k in ('RB', 'RZ', 'RD', 'D+E25'):
                if k in o:
                    d['bytes'][k] = o[k]
            v = {}
            for k, n in d['bytes'].items():
                if k.startswith('new'):
                    v[k] = [qr.binary_version(n, e) for e in 'LM']
                else:
                    hdr = 13 if k[0] == 'R' or k in ('D+E25', 'B+f', 'D+f') else 7
                    v[k] = [qr.text_version(n, hdr, e) for e in 'LM']
                    v[k + ' bin'] = [qr.binary_version(n + (2 if hdr == 13 else 1), e) for e in 'LM']
            d['qr'] = v
            docs.append(d)
        res[s] = docs
    (HERE / 'results.json').write_text(json.dumps(res, indent=0))
    show(res)


def show(res):
    for s, docs in res.items():
        keys = [k for k in ('PZ', 'PB', 'PD', 'RZ', 'RB', 'RD', 'D+E25', 'B+u', 'D+u', 'B+f', 'D+f',
                            'new u', 'new f') if any(k in d['bytes'] for d in docs)]
        print(f"\n== {s}: {len(docs)} documents, {sum(d['raw'] for d in docs)} bytes")
        print(f"{'row':<8}{'docs':>5}{'bytes':>9}{'vs PB':>8}{'fits L':>8}{'mean v L':>10}{'mean v M':>10}"
              f"{'smaller QR than PB':>20}")
        for k in keys:
            ds = [d for d in docs if k in d['bytes']]
            tot = sum(d['bytes'][k] for d in ds)
            pb = sum(d['bytes']['PB'] for d in ds)
            vl = [d['qr'][k][0] for d in ds]
            vm = [d['qr'][k][1] for d in ds]
            fit = [v for v in vl if v]
            both = [(d['qr'][k][0], d['qr']['PB'][0]) for d in ds if d['qr'][k][0] and d['qr']['PB'][0]]
            mv = lambda xs: sum(x for x in xs if x) / max(1, sum(1 for x in xs if x))
            print(f"{k:<8}{len(ds):>5}{tot:>9}{100 * (tot / pb - 1):>+7.1f}%{len(fit):>8}"
                  f"{mv(vl):>10.2f}{mv(vm):>10.2f}{sum(a < b for a, b in both):>14} of {len(both)}")


if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'show':
        show(json.loads((HERE / 'results.json').read_text()))
    else:
        main()
