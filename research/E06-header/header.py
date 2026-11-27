#!/usr/bin/env python3
"""E06 — how much of the QR is spent on the header, and what a tighter one buys.

Today:   HZ1:R<K><ID>[.<V>]:<Base45>      13 characters before the payload
         HZ1:P<K>:<Base45>                 7 characters

The compact HZ1 form: one marker character plus a two-character packed header.
QR alphanumeric mode has 45 symbols, so two characters carry 45*45 = 2025
distinct values. The fields that need to be in there:

    format version   2    (long form, compact form)
    payload type     4    (standard / packed / profile / link)
    codec            2    (brotli / zstd)
    dictionary id  100    (the standard library)
                        -> 2 * 4 * 2 * 100 = 1600 <= 2025, it fits

So a 100-dictionary standard library is exactly what makes a three-character
header possible. 1000 dictionaries would need 16,000 values — three characters
(91,125) — and the fourth character is the whole saving.

Values 1600..2024 are left as escapes. One of them means "a six-character
private profile id follows", so a user's own profile costs 3+6 = 9 characters,
still below today's 13. Another means "a dictionary version varint follows",
keeping printed codes decodable forever without spending bits on version 1,
which is what every code carries today.

Version boundaries are measured with qrencode, not computed from the tables.
"""
import subprocess, json, os, statistics

def qr_version(nchars):
    """Smallest QR version at ECC L holding nchars alphanumeric characters."""
    s = ("A" * nchars)
    for extra in ([], ["-v", "40"]):
        try:
            png = subprocess.run(["qrencode", "-l", "L", "-s", "1", "-m", "0", "-o", "-", *extra],
                                 input=s.encode(), capture_output=True, check=True).stdout
            return (int.from_bytes(png[16:20], "big") - 17) // 4
        except subprocess.CalledProcessError:
            continue
    return None

def b45(nbytes): return (nbytes // 2) * 3 + (nbytes % 2) * 2

OLD, NEW = 13, 3
rows = json.load(open("research/E02-stack-comparison/results.json"))
sizes = sorted(r["hzqr-profile"]["bytes"] for r in rows)

cache = {}
def ver(n):
    if n not in cache: cache[n] = qr_version(n)
    return cache[n]

print(f"E02's 64 held-out documents, profile payloads {sizes[0]}..{sizes[-1]} B\n")
drop, same, saved_chars = 0, 0, []
for p in sizes:
    c = b45(p)
    vo, vn = ver(c + OLD), ver(c + NEW)
    saved_chars.append(OLD - NEW)
    if vo is not None and vn is not None and vn < vo: drop += 1
    else: same += 1
print(f"header 13 -> 3 characters = {(OLD-NEW)*5.5:.1f} QR bits = {(OLD-NEW)*5.5/8:.2f} payload bytes equivalent")
print(f"documents that drop at least one QR version: {drop}/{len(sizes)}")

print("\nshare of the QR string spent on the header:")
for lab, f in (("today (13 ch)", OLD), ("compact (3 ch)", NEW)):
    sh = [100 * f / (b45(p) + f) for p in sizes]
    print(f"  {lab:<15} median {statistics.median(sh):4.1f}%   worst {max(sh):4.1f}%   >10% on {sum(1 for x in sh if x>10)}/{len(sh)} documents")

print("\nwhere the saving changes the QR version (sweep, payload bytes -> version):")
print("  payload   chars+13  ver   chars+3   ver   gain")
prev = None
for p in list(range(20, 320, 10)) + list(range(350, 1200, 50)) + [1500, 2000, 2500, 2900]:
    c = b45(p); vo, vn = ver(c + OLD), ver(c + NEW)
    if vo != vn:
        print(f"  {p:>6} B   {c+OLD:>7}  {vo:>3}   {c+NEW:>7}  {vn:>3}   -1 version")

print("\ncapacity at the top end (version 40-L, 4296 alphanumeric characters):")
for lab, f in (("today", OLD), ("compact", NEW)):
    maxp = max(p for p in range(1, 3000) if b45(p) + f <= 4296)
    print(f"  {lab:<6} largest payload that still fits in one QR: {maxp} B")
