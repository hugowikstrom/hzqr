import glob, json, os, subprocess, zlib, math
from compression import zstd

def brotli(b):
    return subprocess.run(['brotli','-q','11','-c','-'],input=b,capture_output=True).stdout

def zl(b):
    c=zlib.compressobj(9,zlib.DEFLATED,-15); return c.compress(b)+c.flush()

def zs(b):
    return zstd.compress(b,level=22)

def alnum_bits(n):          # QR alphanumeric mode: 11 bits per 2 chars, 6 for a leftover
    return (n//2)*11 + (n%2)*6

def b45_len(nbytes):        # RFC 9285: 2 bytes -> 3 chars, trailing byte -> 2
    return (nbytes//2)*3 + (nbytes%2)*2

files=sorted(glob.glob('examples/*.json'))+sorted(glob.glob('testdata/**/*.json',recursive=True))
rows=[]
for f in files:
    raw=open(f,'rb').read()
    if len(raw)<200: continue
    h=raw.hex().upper().encode()
    r={'f':os.path.relpath(f),'raw':len(raw),
       'br':len(brotli(raw)),'br_hex':len(brotli(h)),
       'zl':len(zl(raw)),  'zl_hex':len(zl(h)),
       'zs':len(zs(raw)),  'zs_hex':len(zs(h))}
    rows.append(r)

def pct(a,b): return 100*(a-b)/b
print(f"{len(rows)} documents\n")
print("A. Does hex-first help or hurt the compressor?  (hex-then-compress vs compress)")
for k,lab in (('br','brotli -q11'),('zl','zlib -9 raw'),('zs','zstd -22')):
    d=[pct(r[k+'_hex'],r[k]) for r in rows]
    d.sort()
    print(f"  {lab:<13} hex costs median {d[len(d)//2]:+.1f}%   range {d[0]:+.1f}% .. {d[-1]:+.1f}%   (worse in {sum(1 for x in d if x>0)}/{len(d)})")

print("\nB. Transport alphabet for the SAME compressed bytes (QR alphanumeric bits)")
tb=sum(r['br'] for r in rows)
print(f"  compressed payload total: {tb} B")
print(f"  Base45  -> {b45_len(tb)} chars, {alnum_bits(b45_len(tb))} bits = {alnum_bits(b45_len(tb))/tb:.2f} bits/byte")
print(f"  hex     -> {2*tb} chars, {alnum_bits(2*tb)} bits = {alnum_bits(2*tb)/tb:.2f} bits/byte")
print(f"  byte mode                      {8*tb} bits = 8.00 bits/byte")
print(f"  => hex costs {100*(alnum_bits(2*tb)-alnum_bits(b45_len(tb)))/alnum_bits(b45_len(tb)):+.1f}% of QR capacity vs Base45")

print("\nC. Worst and best cases for hex-first (brotli)")
rows.sort(key=lambda r: pct(r['br_hex'],r['br']))
for r in rows[:3]+rows[-3:]:
    print(f"  {r['f']:<42} {r['raw']:>7} B  br {r['br']:>6} -> hex+br {r['br_hex']:>6}  {pct(r['br_hex'],r['br']):+6.1f}%")
