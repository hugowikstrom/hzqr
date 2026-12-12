#!/usr/bin/env python3
"""Tables for E25 from results.json and E24's per-document results."""
import json, sys
from pathlib import Path
H = Path(__file__).resolve().parent
rows = json.loads((H / 'results.json').read_text())
e24 = json.loads((H.parent / 'E24-davinci-codec' / 'results-per-document.json').read_text())
base = {r['fil']: r for s in ('catalogue', 'holdout') for r in e24[s]}
sets = sys.argv[1:] or ['catalogue', 'holdout']
for s in sets:
    rs = [r for r in rows if r['set'] == s]
    B0 = sum(base[r['fil']]['B_med'] for r in rs); D0 = sum(base[r['fil']]['dv']['6']['med'] for r in rs)
    print(f"\n== {s}: {len(rs)} dok, minifierat {sum(r['kropp'] for r in rs)} B; utan ordbok B {sum(r['B_utan'] for r in rs)} D {sum(r['D_utan'] for r in rs)}; katalogens ordbok B {B0} D {D0}; rundtur alla: {all(v['rundtur'] for r in rs for v in r['varianter'].values())}")
    print(f"{'variant':28}{'ordbok':>8}{'B':>7}{'D':>7}{'D mot B':>9}{'D mot kat-D':>12}{'D mot kat-B':>12}{'max lcs':>8}{'medel täckn':>12}{'D<kat-D':>9}")
    keys = list(rs[0]['varianter'])
    for k in keys:
        if not all(k in r['varianter'] for r in rs): continue
        B = sum(r['varianter'][k]['B'] for r in rs); D = sum(r['varianter'][k]['D'] for r in rs)
        n = sum(r['varianter'][k]['ordbok'] for r in rs) // len(rs)
        lcs = max(r['varianter'][k]['lcs'] for r in rs); cov = sum(r['varianter'][k]['tackning24'] for r in rs)/len(rs)
        wins = sum(r['varianter'][k]['D'] < base[r['fil']]['dv']['6']['med'] for r in rs)
        print(f"{k:28}{n:8}{B:7}{D:7}{(D/B-1)*100:8.1f}%{(D/D0-1)*100:11.1f}%{(D/B0-1)*100:11.1f}%{lcs:8}{cov:12.2f}{wins:6}/{len(rs)}")
