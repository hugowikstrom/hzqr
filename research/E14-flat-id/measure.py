#!/usr/bin/env python3
"""E14 — what a flat 24-bit profile id costs, before any code is written.

E08 measured an 8-bit slot field moving 27 of 64 held-out documents to a lower
QR version. v2 fixes the id at 24 bits, which adds ~2.9 characters to every
payload, so that number must fall. This measures how far rather than assuming,
because if it falls to nothing the id width is worth revisiting first.
"""
import json, math, statistics, subprocess
L44 = math.log2(44)
def qr(n):
    for extra in ([], ["-v", "40"]):
        try:
            png = subprocess.run(["qrencode","-l","L","-s","1","-m","0","-o","-",*extra],
                                 input=("A"*n).encode(), capture_output=True, check=True).stdout
            return (int.from_bytes(png[16:20], "big") - 17) // 4
        except subprocess.CalledProcessError: continue
    return None
_c = {}
def v(n):
    if n not in _c: _c[n] = qr(n)
    return _c[n]
def b45(n): return (n // 2) * 3 + (n % 2) * 2
def packed(n, idbits, marker): return marker + math.ceil((idbits + 1 + 8 * n) / L44)

rows = json.load(open("research/E02-stack-comparison/results.json"))
sizes = sorted(r["hzqr-profile"]["bytes"] for r in rows)
LEGACY = lambda n: 13 + b45(n)          # HZ1:R<K><ID>: + Base45

print(f"{len(sizes)} held-out payloads, {sizes[0]}..{sizes[-1]} B\n")
print("  form                              median chars   drops >=1 QR version   gains one")
base = [LEGACY(p) for p in sizes]
for lab, f in (("HZ1:R<K><ID>: + Base45 (today)", LEGACY),
               ("HZ: + 8-bit id, packed",  lambda n: packed(n, 8, 3)),
               ("HZ: + 16-bit id, packed", lambda n: packed(n, 16, 3)),
               ("HZ: + 24-bit id, packed", lambda n: packed(n, 24, 3)),
               ("HZ2: + 24-bit id, packed", lambda n: packed(n, 24, 4))):
    cur = [f(p) for p in sizes]
    down = sum(1 for a, b in zip(base, cur) if (va := v(a)) and (vb := v(b)) and vb < va)
    up   = sum(1 for a, b in zip(base, cur) if (va := v(a)) and (vb := v(b)) and vb > va)
    print(f"  {lab:<34}{statistics.median(cur):>10.0f}{down:>23}{up:>12}")

print(f"\n  header widths, in characters:")
print(f"    today, profile form   13.00")
print(f"    today, packed form     7.00")
print(f"    HZ: + 24-bit id       {3 + (24+1)/L44:.2f}")
print(f"\n  so the profile form saves {13 - (3 + 25/L44):.1f} characters and the packed form")
print(f"  {'saves' if 7 > 3 + 25/L44 else 'costs'} {abs(7 - (3 + 25/L44)):.1f} — the packed case is a wash and wins only")
print(f"  through the 2.3% Base45 gives away on every body character.")
print(f"\n  v40-L ceiling (4296 chars):")
for lab, f in (("today", LEGACY), ("HZ: + 24-bit", lambda n: packed(n, 24, 3))):
    print(f"    {lab:<14}{max(x for x in range(1, 4000) if f(x) <= 4296)} B")
