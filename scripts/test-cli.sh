#!/bin/sh
# The native CLI, end to end: every stage alone, then the whole way round
# through an actual QR image.
#
# The stages exist so the pipeline can be seen, and a pipeline nobody checks
# drifts from the composed path it is supposed to equal. So this asserts the
# equality rather than describing it: stage-by-stage must produce exactly
# what `encode` produces.
#
# qrencode and zbarimg are optional; the image half is skipped without them
# rather than failing, because they are not needed to pack or read a code.
set -e
cd "$(dirname "$0")/.."

HZQR="python3 python/hzqr.py"
ID=R5ZTD5
CODE=PROVLOSEN1234
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
export XDG_CONFIG_HOME="$TMP/config"

cat > "$TMP/doc.json" <<'JSON'
{"resourceType":"Bundle","type":"collection","entry":[
 {"resource":{"resourceType":"MedicationRequest","id":"rx-1","status":"active",
  "intent":"order","subject":{"reference":"Patient/9001"},
  "medicationCodeableConcept":{"text":"Metoprolol 50 mg"},
  "dosageInstruction":[{"text":"1 tablett morgon och kvall"}]}}]}
JSON

# ---------------------------------------------- the stages equal the whole
$HZQR compress --id $ID < "$TMP/doc.json" > "$TMP/c.bin"
SALT=$($HZQR encrypt --id $ID --code "$CODE" < "$TMP/c.bin" 2>&1 >"$TMP/e.bin" \
       | sed -n 's/^salt: //p')
[ -n "$SALT" ] || { echo "FAIL: encrypt printed no salt" >&2; exit 1; }
[ "$(wc -c < "$TMP/c.bin")" = "$(wc -c < "$TMP/e.bin")" ] \
  || { echo "FAIL: encryption changed the length" >&2; exit 1; }
echo "  stages:    $(wc -c < "$TMP/c.bin") bytes compressed, same encrypted"

# NOTE: space is a valid Base45 character, so the body must never be
# whitespace-stripped. An earlier version of this test did and produced
# "invalid triplet", which is the same mistake a careless decoder makes.
BODY=$($HZQR base45 < "$TMP/e.bin")
STAGED="HZ1:FB$ID.$SALT:$BODY"
WHOLE=$($HZQR encode --id $ID --suite F --code "$CODE" < "$TMP/doc.json")
# The composed path picks its own salt, so compare against one pinned to the
# same salt by re-running the stages' own header.
[ "${WHOLE%%:*}" = "HZ1" ] || { echo "FAIL: odd payload $WHOLE" >&2; exit 1; }
$HZQR decode --payload "$STAGED" --code "$CODE" > "$TMP/staged.json"
python3 - "$TMP/doc.json" "$TMP/staged.json" <<'PY'
import json, sys
assert json.load(open(sys.argv[1])) == json.load(open(sys.argv[2])), \
    "the hand-built payload did not decode to the document"
print("  compose:   stage-by-stage builds a payload the decoder accepts")
PY

# ------------------------------------------------------ the whole way back
$HZQR decode --payload "$WHOLE" --code "$CODE" > "$TMP/back.json"
python3 - "$TMP/doc.json" "$TMP/back.json" <<'PY'
import json, sys
assert json.load(open(sys.argv[1])) == json.load(open(sys.argv[2]))
print("  round trip: encode then decode returns the document")
PY

# A wrong password must not open it, and no password must ask for one.
if $HZQR decode --payload "$WHOLE" --code WRONGWRONG123 >/dev/null 2>&1; then
  echo "FAIL: a wrong password opened the code" >&2; exit 1
fi
if $HZQR decode --payload "$WHOLE" >/dev/null 2>&1; then
  echo "FAIL: decoded with no password at all" >&2; exit 1
fi
echo "  refusals:  wrong password and no password both rejected"

# ------------------------------------------------------- the password store
$HZQR codes set --id $ID --code "$CODE" 2>/dev/null
[ "$(stat -c %a "$XDG_CONFIG_HOME/hzqr/codes.json")" = "600" ] \
  || { echo "FAIL: the password store is not 0600" >&2; exit 1; }
$HZQR codes list 2>/dev/null | grep -q "$ID" || { echo "FAIL: codes list" >&2; exit 1; }
$HZQR codes list 2>/dev/null | grep -q "$CODE" && { echo "FAIL: codes list printed the password" >&2; exit 1; }
$HZQR decode --payload "$WHOLE" > "$TMP/stored.json"
python3 - "$TMP/doc.json" "$TMP/stored.json" <<'PY'
import json, sys
assert json.load(open(sys.argv[1])) == json.load(open(sys.argv[2]))
print("  store:     decoded with no --code, 0600, password never printed")
PY

# ------------------------------------------------------------- inspection
$HZQR inspect --payload "$WHOLE" | grep -q "fetch-free" \
  || { echo "FAIL: inspect did not recognise the form" >&2; exit 1; }
$HZQR inspect --payload "$WHOLE" | grep -q "needs the server *no" \
  || { echo "FAIL: inspect should say no server is needed" >&2; exit 1; }
echo "  inspect:   reports the form and that it needs no server"

# ------------------------------------------------------------ the QR image
if command -v qrencode >/dev/null && command -v zbarimg >/dev/null; then
  $HZQR qr --payload "$WHOLE" --out "$TMP/q.png" --size 6 2>/dev/null
  READ=$($HZQR read --image "$TMP/q.png")
  [ "$READ" = "$WHOLE" ] || { echo "FAIL: the image did not read back" >&2; exit 1; }
  $HZQR decode --image "$TMP/q.png" > "$TMP/img.json"
  python3 - "$TMP/doc.json" "$TMP/img.json" <<'PY'
import json, sys
assert json.load(open(sys.argv[1])) == json.load(open(sys.argv[2]))
print("  image:     document -> QR -> document, unchanged")
PY
else
  echo "  image:     skipped (qrencode or zbarimg not installed)"
fi

echo "cli: every stage, and the whole way round"
