#!/bin/sh
# The awkward cases: malformed headers, non-ASCII documents, Unicode
# passwords, non-JSON content, and the C++ tool over the whole example set.
#
# The ordinary suite checks that the good path works. This one checks that
# the bad paths fail the way they are supposed to, which is where the
# defects have actually been: a wrong password returning an empty document
# with HTTP 200, a lowercase payload reported as plain text, a GET spending
# a one-time pad. None of those were found by testing success.
set -e
cd "$(dirname "$0")/.."
node scripts/test-hard.mjs
python3 scripts/test-hard.py
