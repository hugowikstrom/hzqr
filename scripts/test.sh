#!/bin/sh
# Every test in the repository, both languages, no dependencies.
#
# The one that matters most is the cross-implementation agreement: Python
# emits testdata/*-vectors.json and Node asserts them byte for byte. A
# dictionary is trained on the bytes one implementation produces and matched
# against the bytes the other produces, so a disagreement does not fail — it
# quietly stops compressing, and looks like a measurement problem.
set -e
cd "$(dirname "$0")/.."

echo "== python: v2 payload codec"
python3 python/test_packed44.py -q

echo "== python: transform registry, round-trip over the corpus"
python3 python/structure.py --emit-vectors

echo "== node: v2 payload codec, and agreement with Python"
node --test server/packed44.test.mjs

echo "== node: transform registry, and agreement with Python"
node --test server/structure.test.mjs

echo
echo "all green"
