#!/bin/sh
# Codec letters D (DaVinci) and A (Aurgus), and the binary frame, in the C++
# tool — against the two reference programs and against Python.
#
# Both codecs are context mixers: a stream is readable only by the exact
# model that wrote it. So "works" is not the test. The test is that the C++
# tool, which links the libraries, writes the SAME BYTES as the reference
# programs built from the same source, for every document small enough to
# be an Aurgus document. codecs/FORMAT.md is the contract.
#
# Needs no server. Aurgus primes its model once (about 12 s) into the cache
# directory the reference program uses too ($AURGUS_CACHE, else
# ~/.cache/aurgus); after that the whole run is a few seconds per codec.
set -e
cd "$(dirname "$0")/.."

[ -x cpp/hzqr-cli ] || { echo "cpp/hzqr-cli not built — run make in cpp/" >&2; exit 0; }
[ -x codecs/aurgus/aurgus ] && [ -x codecs/davinci/davinci ] || make -s -C codecs >/dev/null

exec python3 scripts/test-cpp-codecs.py
