#!/bin/sh
# Pack, encrypt, scan, unpack -- across two implementations.
#
# server/encrypted-payload.test.mjs proves the server agrees with itself.
# This proves the thing that actually matters for a printed code: that a code
# the SERVER produced can be read by a DIFFERENT implementation, with nothing
# but the key id on the paper and the password in the reader's head.
#
# A disagreement between the two does not throw. It decrypts to garbage and
# looks exactly like a wrong password, which is why this test exists rather
# than a comment claiming the ports agree.
set -e
cd "$(dirname "$0")/.."

PORT=${HZQR_TEST_PORT:-8457}
BASE="http://127.0.0.1:$PORT"
CODE="PROVKODABCDEF"
TMP=$(mktemp -d)
# The trap used to remove only the temp dir and the server, so any early
# `set -e` exit left live key records behind in data/nycklar -- a leak that
# grew with every failed run, and did: a killed run left 684 of them. MINTED
# collects what this script made and the trap revokes it. On a FAILED run
# the keys are KEPT and printed instead, because without them the payload
# can never be opened again, and a failure is exactly when someone wants to
# open it.
MINTED=""
sluta() {
  kod=$?
  if [ "$kod" -eq 0 ]; then
    for id in $MINTED; do rm -f "data/nycklar/$id.json"; done
  elif [ -n "$MINTED" ]; then
    echo "keys kept for investigation (password: $CODE):$MINTED" >&2
  fi
  rm -rf "$TMP"
  [ -n "$SRV" ] && kill "$SRV" 2>/dev/null
  exit $kod
}
trap sluta EXIT

# A document big enough to clear the 16-byte floor once compressed, and
# recognisable enough that a half-correct decode could not pass for it.
cat > "$TMP/doc.json" <<'JSON'
{
  "resourceType": "Bundle",
  "type": "collection",
  "entry": [
    { "resource": { "resourceType": "MedicationRequest", "id": "rx-1",
      "status": "active", "intent": "order",
      "subject": { "reference": "Patient/9001" },
      "medicationCodeableConcept": { "text": "Metoprolol 50 mg" },
      "dosageInstruction": [ { "text": "1 tablett morgon och kvall" } ] } },
    { "resource": { "resourceType": "MedicationRequest", "id": "rx-2",
      "status": "active", "intent": "order",
      "subject": { "reference": "Patient/9001" },
      "medicationCodeableConcept": { "text": "Enalapril 10 mg" },
      "dosageInstruction": [ { "text": "1 tablett till natten" } ] } }
  ]
}
JSON

HZQR_PORT=$PORT HZQR_VARD=127.0.0.1 node server/index.mjs >/dev/null 2>&1 &
SRV=$!
i=0
while [ $i -lt 100 ]; do
  curl -fsS "$BASE/api/health" >/dev/null 2>&1 && break
  i=$((i + 1))
done
[ $i -lt 100 ] || { echo "server did not start on $PORT" >&2; exit 1; }

jsonstr() { python3 -c 'import json,sys;print(json.dumps(sys.stdin.read()))' < "$1"; }

# ---------------------------------------------------- 1. pack and unpack
printf '{"json":%s,"type":"packed","codec":"B"}' "$(jsonstr "$TMP/doc.json")" \
  > "$TMP/req-plain.json"
curl -fsS "$BASE/api/encode" -H 'Content-Type: application/json' \
  --data-binary @"$TMP/req-plain.json" > "$TMP/plain.json"
PLAIN=$(python3 -c 'import json;print(json.load(open("'"$TMP"'/plain.json"))["payload"])')
python3 python/hzqr.py decode --payload "$PLAIN" > "$TMP/back-plain.json"
python3 - "$TMP/doc.json" "$TMP/back-plain.json" <<'PY'
import json, sys
a = json.load(open(sys.argv[1])); b = json.load(open(sys.argv[2]))
assert a == b, "unencrypted round trip changed the document"
print("  packed:    Python read back what the server packed")
PY

# ------------------------------------------- 2. encrypt, then unpack in Python
printf '{"json":%s,"type":"packed","codec":"B","encrypt":{"suite":"L","code":"%s"}}' \
  "$(jsonstr "$TMP/doc.json")" "$CODE" > "$TMP/req-enc.json"
curl -fsS "$BASE/api/encode" -H 'Content-Type: application/json' \
  --data-binary @"$TMP/req-enc.json" > "$TMP/enc.json"
SEALED=$(python3 -c 'import json;print(json.load(open("'"$TMP"'/enc.json"))["payload"])')
KEYID=$(python3 -c 'import json;print(json.load(open("'"$TMP"'/enc.json"))["keyId"])')
MINTED="$MINTED $KEYID"

# Zero growth, checked on the two strings themselves rather than on a report.
python3 - "$PLAIN" "$SEALED" <<'PY'
import sys
plain, sealed = sys.argv[1], sys.argv[2]
body = lambda s: s[s.index(":", 4) + 1:]
assert len(body(plain)) == len(body(sealed)), (
    f"the body grew: {len(body(plain))} -> {len(body(sealed))}")
assert sealed.startswith("HZ1:E")
print(f"  zero growth: body {len(body(plain))} characters either way, "
      f"header {len(plain) - len(body(plain))} -> {len(sealed) - len(body(sealed))}")
PY

# The password is not optional, and the error says so rather than failing oddly.
if python3 python/hzqr.py decode --payload "$SEALED" --base "$BASE" \
     > "$TMP/nocode.out" 2> "$TMP/nocode.err"; then
  echo "FAIL: decoded an encrypted payload with no password" >&2; exit 1
fi
grep -q "needs its password" "$TMP/nocode.err" \
  || { echo "FAIL: unhelpful error with no password:" >&2; cat "$TMP/nocode.err" >&2; exit 1; }
echo "  no password: refused, by name"

# A wrong password is rejected by the plaintext's own redundancy, not a tag.
if python3 python/hzqr.py decode --payload "$SEALED" --code "PROVKODABCDEG" \
     --base "$BASE" > /dev/null 2> "$TMP/wrong.err"; then
  echo "FAIL: a wrong password decoded the payload" >&2; exit 1
fi
echo "  wrong password: rejected"

# And the real one works, in the other implementation.
python3 python/hzqr.py decode --payload "$SEALED" --code "$CODE" \
  --base "$BASE" > "$TMP/back-enc.json"
python3 - "$TMP/doc.json" "$TMP/back-enc.json" <<'PY'
import json, sys
a = json.load(open(sys.argv[1])); b = json.load(open(sys.argv[2]))
assert a == b, "the decrypted document differs from the original"
print("  encrypted: Python decrypted and read back the server's code")
PY

# --------------------------------------------- 3. revocation ends the paper
curl -fsS -X DELETE "$BASE/api/keys/$KEYID" >/dev/null
if python3 python/hzqr.py decode --payload "$SEALED" --code "$CODE" \
     --base "$BASE" > /dev/null 2>&1; then
  echo "FAIL: a revoked key still decoded" >&2; exit 1
fi
echo "  revoked:   the printed code is unreadable, with the right password"

# --------------------------------- 4. a one-time pad is delivered exactly once
printf '{"json":%s,"type":"packed","codec":"B","encrypt":{"suite":"P","code":"%s","oneTime":true}}' \
  "$(jsonstr "$TMP/doc.json")" "$CODE" > "$TMP/req-p.json"
curl -fsS "$BASE/api/encode" -H 'Content-Type: application/json' \
  --data-binary @"$TMP/req-p.json" > "$TMP/p.json"
PPAY=$(python3 -c 'import json;print(json.load(open("'"$TMP"'/p.json"))["payload"])')
PKEY=$(python3 -c 'import json;print(json.load(open("'"$TMP"'/p.json"))["keyId"])')
MINTED="$MINTED $PKEY"
python3 python/hzqr.py decode --payload "$PPAY" --code "$CODE" --base "$BASE" \
  > "$TMP/back-p.json"
python3 - "$TMP/doc.json" "$TMP/back-p.json" <<'PY'
import json, sys
assert json.load(open(sys.argv[1])) == json.load(open(sys.argv[2]))
print("  one-time:  first read works")
PY
if python3 python/hzqr.py decode --payload "$PPAY" --code "$CODE" \
     --base "$BASE" > /dev/null 2>&1; then
  echo "FAIL: a one-time pad was delivered twice" >&2; exit 1
fi
echo "  one-time:  second read refused, pad destroyed"
curl -fsS -X DELETE "$BASE/api/keys/$PKEY" >/dev/null 2>&1 || true

echo "crypto end to end: server and Python agree"
