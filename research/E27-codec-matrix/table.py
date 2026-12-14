#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""The E27 tables, from results-*.json.   table.py [set ...]"""
import json, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / 'E26-smart-pack'))
import qr                                                     # noqa: E402

NAMES = {'Z': 'zstd -19', 'B': 'brotli -q 11', 'D': 'DaVinci', 'A': 'Aurgus'}
DICT = ['none', 'profile', 'universal']


def main():
    for s in sys.argv[1:] or ['td-hold', 'test']:
        res = json.loads((HERE / f'results-{s}.json').read_text())
        n = len(res)
        raw = sum(r['bytes'] for r in res.values())
        tr = sum(1 for r in res.values() if r['transform'])
        print(f'\n## {s}: {n} documents, {raw} bytes; a transform applies to {tr}\n')
        print('| codec | schema | no dictionary | catalogue profile | universal prior |')
        print('|---|---|---:|---:|---:|')
        cells = {}
        for k in 'ZBDA':
            for v in ('plain', 'schema'):
                row = []
                for d in DICT:
                    xs = [r[v][k][d] for r in res.values()]
                    cells[k, v, d] = None if None in xs else sum(xs)
                    row.append('n/a' if cells[k, v, d] is None else f'{cells[k, v, d]:,}'.replace(',', ' '))
                print(f"| {NAMES[k]} | {'with' if v == 'schema' else 'without'} | " + ' | '.join(row) + ' |')
        best = min((x, c) for c, x in cells.items() if x is not None)
        print(f'\nsmallest cell: {NAMES[best[1][0]]}, {best[1][1]}, {best[1][2]}: {best[0]} bytes')

        print('\nMean QR version at level L, binary frame (codec bytes + 1) / text frame (Base45 + 7):\n')
        print('| codec | schema | no dictionary | catalogue profile | universal prior |')
        print('|---|---|---:|---:|---:|')
        for k in 'ZBDA':
            for v in ('plain', 'schema'):
                row = []
                for d in DICT:
                    xs = [r[v][k][d] for r in res.values()]
                    if None in xs:
                        row.append('n/a'); continue
                    # a profile code has a longer text header and no binary frame
                    b = [qr.binary_version(x + 1) for x in xs]
                    t = [qr.text_version(x, 14 if d == 'profile' else 7) for x in xs]
                    f = lambda vs: 'does not fit' if None in vs else f'{sum(vs) / len(vs):.1f}'
                    row.append(f'{f(b)} / {f(t)}')
                print(f"| {NAMES[k]} | {'with' if v == 'schema' else 'without'} | " + ' | '.join(row) + ' |')

        print('\nDocuments on which each configuration is the smallest of the shippable ones')
        ship = [('Z', 'none'), ('B', 'none'), ('D', 'none'), ('Z', 'profile'), ('B', 'profile'),
                ('D', 'profile'), ('A', 'universal')]
        wins = {}
        for r in res.values():
            c = min(ship, key=lambda kd: r['plain'][kd[0]][kd[1]])
            wins[c] = wins.get(c, 0) + 1
        for (k, d), w in sorted(wins.items(), key=lambda x: -x[1]):
            print(f'  {NAMES[k]:13s} {d:10s} {w:4d} of {n}')
        if s == 'test':
            print('\nBy format (without schema; bytes):\n')
            print('| format | documents | bytes | brotli | brotli + universal | DaVinci | DaVinci + universal | Aurgus |')
            print('|---|---:|---:|---:|---:|---:|---:|---:|')
            for f in sorted({r['format'] for r in res.values()}):
                rs = [r for r in res.values() if r['format'] == f]
                g = lambda k, d: sum(r['plain'][k][d] for r in rs)
                print(f"| {f} | {len(rs)} | {sum(r['bytes'] for r in rs)} | {g('B', 'none')} | "
                      f"{g('B', 'universal')} | {g('D', 'none')} | {g('D', 'universal')} | {g('A', 'universal')} |")


if __name__ == '__main__':
    main()
