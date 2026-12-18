#!/bin/sh
# SPDX-License-Identifier: GPL-3.0-or-later
# Aurgus: what has to hold for a printed code to decode forever.
#
#   1. model set 1 writes exactly the bytes in tests/vectors.tsv
#   2. a build with other compiler flags writes the same bytes
#   3. the decoder, in a process of its own, gives the document back
#   4. with and without the cache file the bytes are the same, and a damaged
#      cache file is rebuilt instead of believed
#   5. truncated, flipped and random streams never crash the decoder
#      (address and undefined-behaviour sanitisers on)
set -e
cd "$(dirname "$0")/.."
ROOT=../..
T=$(mktemp -d)
trap 'rm -rf "$T"' EXIT
export AURGUS_CACHE="$T/cache"
FL="-std=c11 -D_POSIX_C_SOURCE=200809L"
SRC="aurgus.c aurgus_prior.c aurgus_cli.c"
${CC:-cc} -O2 $FL -o tests/aurgus-o2 $SRC
${CC:-cc} -O3 -march=native -funroll-loops $FL -o tests/aurgus-native $SRC
${CC:-cc} -O1 -g -fsanitize=address,undefined -fno-sanitize-recover=undefined $FL -o tests/aurgus-asan $SRC
export ASAN_OPTIONS=detect_leaks=0

DOCS=$(find $ROOT/testdata/catalogue $ROOT/testdata/holdout $ROOT/testdata/wild -name '*.json' -size -8193c | sort)
n=0; fail=0
: > "$T/got.tsv"
for f in $DOCS; do
    tests/aurgus-o2 c < "$f" > "$T/a"
    tests/aurgus-native c < "$f" > "$T/b"
    tests/aurgus-o2 c -n < "$f" > "$T/c"
    cmp -s "$T/a" "$T/b" || { echo "FAIL other flags, other bytes: $f"; fail=1; }
    cmp -s "$T/a" "$T/c" || { echo "FAIL cache changes the bytes: $f"; fail=1; }
    tests/aurgus-native d < "$T/a" | cmp -s - "$f" || { echo "FAIL round trip: $f"; fail=1; }
    printf '%s\t%s\t%s\n' "$(sha256sum < "$T/a" | cut -c1-64)" "$(wc -c < "$T/a" | tr -d ' ')" "${f#$ROOT/}" >> "$T/got.tsv"
    n=$((n + 1))
done
if [ "$1" = "--write-vectors" ]; then cp "$T/got.tsv" tests/vectors.tsv; echo "wrote tests/vectors.tsv ($n documents)"; fi
cmp -s "$T/got.tsv" tests/vectors.tsv || { echo "FAIL the streams differ from tests/vectors.tsv: this is not model set 1"; fail=1; }
echo "== $n documents: pinned bytes, two builds, cache on and off, round trip"

# formats other than JSON, and the size limits
printf '<?xml version="1.0"?>\n<a b="1"><c>text</c><c>text</c></a>\n' > "$T/x"
printf 'name: x\nlist:\n  - 1\n  - 2\n[section]\nkey = value\n' > "$T/y"
printf 'x' > "$T/one"
head -c 8192 /dev/zero | tr '\0' 'a' > "$T/max"
for f in "$T/x" "$T/y" "$T/one" "$T/max"; do
    tests/aurgus-o2 c < "$f" | tests/aurgus-asan d | cmp -s - "$f" || { echo "FAIL round trip: $f"; fail=1; }
done
head -c 8193 /dev/zero > "$T/big"
if tests/aurgus-o2 c < "$T/big" > /dev/null 2>&1; then echo "FAIL 8193 bytes accepted"; fail=1; fi
if tests/aurgus-o2 c < /dev/null > /dev/null 2>&1; then echo "FAIL empty input accepted"; fail=1; fi
echo "== xml, lines, 1 byte, 8192 bytes; 0 and 8193 refused"

# a damaged cache is rebuilt
S=$(ls "$T"/cache/*.state)
first=$(set -- $DOCS; echo $1)
tests/aurgus-o2 c < "$first" > "$T/good"
printf '\377' | dd of="$S" bs=1 seek=30000000 conv=notrunc 2>/dev/null
tests/aurgus-o2 c < "$first" | cmp -s - "$T/good" || { echo "FAIL a damaged cache was believed"; fail=1; }
tests/aurgus-o2 c < "$first" | cmp -s - "$T/good" || { echo "FAIL the rebuilt cache is wrong"; fail=1; }
head -c 5000 "$S" > "$S.t" && mv "$S.t" "$S"
tests/aurgus-asan c < "$first" | cmp -s - "$T/good" || { echo "FAIL a truncated cache was believed"; fail=1; }
echo "== damaged and truncated cache files are rebuilt"

# hostile streams
python3 - "$T" $DOCS <<'PY' || fail=1
import random, subprocess, sys
T, docs = sys.argv[1], sys.argv[2:8]
random.seed(1)
bad = 0; n = 0
def dec(b):
    global bad, n
    n += 1
    r = subprocess.run(['tests/aurgus-asan', 'd'], input=b, capture_output=True)
    if r.returncode not in (0, 1) or b'Sanitizer' in r.stderr or b'runtime error' in r.stderr:
        bad += 1; print('CRASH', r.returncode, r.stderr[-300:])
for d in docs:
    s = subprocess.run(['tests/aurgus-o2', 'c'], stdin=open(d, 'rb'), capture_output=True).stdout
    for cut in (0, 1, 2, 3, len(s) // 2, len(s) - 1):
        dec(s[:cut])
    for _ in range(12):
        b = bytearray(s); i = random.randrange(len(b)); b[i] ^= 1 << random.randrange(8); dec(bytes(b))
for _ in range(40):
    dec(bytes(random.randrange(256) for _ in range(random.randrange(1, 400))))
for hd in (0x0000, 0x1fff, 0x3fff, 0x7fff, 0x8000, 0xffff):
    dec(hd.to_bytes(2, 'big') + bytes(50))
print(f'== {n} hostile streams, {bad} crashes')
sys.exit(1 if bad else 0)
PY

[ $fail = 0 ] && echo "aurgus: all green" || { echo "aurgus: FAILED"; exit 1; }
