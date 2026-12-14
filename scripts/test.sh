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

echo "== python: codec D, the model set its letter pins, and raw-mode limits"
python3 python/test_davinci.py -q

echo "== codecs: Aurgus model set 1 - pinned bytes, two builds, hostile streams"
make -s -C codecs
make -s -C codecs/aurgus check

echo "== python: codec A, the binary frame, and the vectors every implementation shares"
python3 python/test_aurgus.py -q

echo "== node: codecs A and D write Python's bytes, and the binary frame"
node --test server/codec-ad.test.mjs

echo "== node: a byte-mode QR image through the web scanner's own decoder"
node --test server/scan-binary.test.mjs

echo "== python: transform registry, round-trip over the corpus"
python3 python/structure.py --emit-vectors

echo "== node: v2 payload codec, and agreement with Python"
node --test server/packed44.test.mjs

echo "== node: transform registry, and agreement with Python"
node --test server/structure.test.mjs

echo "== node: the catalogue, both trees"
node --test server/catalog.test.mjs

echo "== node: one invite link, five clients and not a sixth"
node --test server/invite.test.mjs

echo "== node: asking for repository access, and the admin page"
node --test server/access.test.mjs

echo "== python: hZqr-E1, and that tampering is actually rejected"
python3 python/encrypt.py --emit-vectors >/dev/null
python3 python/test_encrypt.py -q

echo "== node: hZqr-E1, and agreement with Python"
node --test server/encrypt.test.mjs

echo "== node: encryption wired into the payload layer, over real HTTP"
node --test server/encrypted-payload.test.mjs

echo "== node: suite S, where the server holds the lock and counts the guesses"
node --test server/assist.test.mjs

echo "== node: the log says what happened and never what was in it"
node --test server/log.test.mjs

echo "== node: every combination of type, codec, suite, password, mode"
node --test server/combination-matrix.test.mjs

echo "== node: the stored encrypted payloads open offline, with no server"
node --test server/payload-vectors.test.mjs

echo "== python: the same stored payloads, and that the two encoders agree"
python3 python/test_payload_vectors.py -q

echo "== the CLI: every stage, and the whole way round through a QR image"
sh scripts/test-cli.sh

echo "== both: pack, encrypt, unpack — server encodes, Python decodes"
sh scripts/test-crypto-e2e.sh

echo "== the awkward cases: malformed headers, Unicode passwords, odd documents"
sh scripts/test-hard.sh

echo "== c++: every example document, and every encrypted form in both directions"
sh scripts/test-cpp.sh

echo "== c++: codecs D and A against the reference programs, and the binary frame"
sh scripts/test-cpp-codecs.sh

echo
echo "all green"
