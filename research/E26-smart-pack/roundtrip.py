#!/usr/bin/env python3
"""Round trip through the command line: `sp c` and `sp d` as two separate
processes that share nothing but the prior file and the coded bytes.

    E26_WORK=... python3 roundtrip.py [sets...]     (default: td-dev td-hold)
"""
import os, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import ev

W = Path(os.environ['E26_WORK'])


def one(r):
    p = ev.prior_for(r, W / 's4')
    raw = Path(r[1]).read_bytes()
    t = time.time()
    c = subprocess.run([str(ev.SP), 'c', '-D', p], input=raw, capture_output=True, check=True).stdout
    tc = time.time() - t
    t = time.time()
    d = subprocess.run([str(ev.SP), 'd', '-D', p], input=c, capture_output=True, check=True).stdout
    return r[0], len(raw), len(c), d == raw, tc, time.time() - t


rows = [r for s in (sys.argv[1:] or ['td-dev', 'td-hold']) for r in ev.load_set(s)]
with ThreadPoolExecutor(8) as ex:
    out = list(ex.map(one, rows))
for o in out:
    print(f"{o[0]:<44}{o[1]:>6}{o[2]:>6}  {'OK' if o[3] else 'FAIL'}  c {o[4]:.1f}s d {o[5]:.1f}s")
print('documents', len(out), 'failures', sum(not o[3] for o in out))
