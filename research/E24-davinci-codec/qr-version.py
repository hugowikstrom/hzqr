#!/usr/bin/env python3
"""The only unit that matters: the QR version the real encoder lands on.

Bytes are a proxy.  A symbol is one of forty fixed sizes, so a 12 % saving is
worth something only when it crosses a boundary - and worth a great deal when
it does, because a smaller version is a physically smaller or more scannable
printed code.  qrencode is asked, exactly as hZqr's own Analyze step does.
"""
import json, os, shutil, struct, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT / 'python'))
import hzqr, structure                                      # noqa: E402

HERE = Path(__file__).resolve().parent
DV = os.environ.get('HZQR_DAVINCI') or shutil.which('davinci')
if not DV:
    sys.exit('set HZQR_DAVINCI to a davinci binary of model set 2')
PROF = ROOT / 'catalog' / 'profiles'


def qr_version(text, ecc='L'):
    p = subprocess.run(['qrencode', '-l', ecc, '-m', '0', '-s', '1',
                        '-t', 'PNG', '-o', '-'],
                       input=text.encode(), capture_output=True)
    if p.returncode:
        return None                  # does not fit any version
    w = struct.unpack('>I', p.stdout[16:20])[0]
    return (w - 17) // 4


def body_for(raw, prof):
    kind = prof.get('transform') or 'none'
    try:
        mini = hzqr.minify(json.loads(raw)).encode()
    except Exception:
        mini = raw
    t = structure.REGISTRY.get(kind)
    return t.encode(mini) if t and t.applicable(mini) else mini


def main():
    mat = json.load(open(HERE / 'results-per-document.json'))
    ix = {p['id']: p for p in json.loads((PROF / 'index.json').read_text())['profiles']}
    rows = []
    for setname in ('catalogue', 'holdout'):
        for r in mat[setname]:
            p = ix[r['profil']]
            d = PROF / p['id'] / f"dict-v{p.get('dictVersion', 1)}.bin"
            src = next((ROOT / 'testdata' / setname).glob(r['fil']))
            body = body_for(src.read_bytes(), p)
            pb = hzqr.compress(body, 'B', d.read_bytes())
            pd = subprocess.run([DV, 'raw', '-1', '-D', str(d)],
                                input=body, capture_output=True, check=True).stdout
            sb = f"HZ1:RB{p['id']}:{hzqr.base45_encode(pb)}"
            sd = f"HZ1:RD{p['id']}:{hzqr.base45_encode(pd)}"
            rows.append({'set': setname, 'fil': r['fil'],
                         'B_byte': len(pb), 'D_byte': len(pd),
                         'B_tecken': len(sb), 'D_tecken': len(sd),
                         'B_ver': qr_version(sb), 'D_ver': qr_version(sd)})
    (HERE / 'results-qr-version.json').write_text(json.dumps(rows, indent=1))
    print(f"{'fil':<32}{'B tkn':>7}{'D tkn':>7}{'B ver':>7}{'D ver':>7}  vinst")
    lower = 0
    for r in rows:
        win = 'ja' if r['D_ver'] < r['B_ver'] else ''
        lower += r['D_ver'] < r['B_ver']
        print(f"{r['fil'][:31]:<32}{r['B_tecken']:>7}{r['D_tecken']:>7}"
              f"{r['B_ver']:>7}{r['D_ver']:>7}  {win}")
    print(f"\nlägre QR-version: {lower} av {len(rows)}")


if __name__ == '__main__':
    main()
