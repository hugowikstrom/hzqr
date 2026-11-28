#!/bin/sh
# Every example document through the C++ decoder, both readable types.
#
# The C++ tool is the implementation that gets exercised least, and it is
# the one a deployment is most likely to actually run: no Python, no Node,
# one binary. It cannot read encrypted codes -- its core has no scrypt --
# so this covers packed and profile, which is everything it claims.
#
# It found one defect on its first run: `auto` can name a profile that only
# the server has, and this tool looked only in the catalogue. 2 of 154.
set -e
cd "$(dirname "$0")/.."

[ -x cpp/hzqr-cli ] || { echo "cpp/hzqr-cli not built — run make in cpp/" >&2; exit 0; }

PORT=${HZQR_TEST_PORT:-8761}
BASE="http://127.0.0.1:$PORT"
T=$(mktemp -d)
trap 'rm -rf "$T"; [ -n "$SRV" ] && kill "$SRV" 2>/dev/null' EXIT

HZQR_PORT=$PORT HZQR_VARD=127.0.0.1 node server/index.mjs >/dev/null 2>&1 &
SRV=$!
i=0
while [ $i -lt 200 ]; do
  curl -fsS "$BASE/api/health" >/dev/null 2>&1 && break
  i=$((i + 1))
done
[ $i -lt 200 ] || { echo "server did not start on $PORT" >&2; exit 1; }

pass=0; fail=0
for name in $(curl -fsS "$BASE/api/examples" | python3 -c "
import json,sys
for e in json.load(sys.stdin): print(e['name'])"); do
  curl -fsS "$BASE/api/examples/$name" > "$T/d.json"
  for typ in packed profile; do
    P=$(python3 -c "
import json
req={'json':open('$T/d.json').read(),'type':'$typ','codec':'B'}
if '$typ'=='profile': req['profile']='auto'
print(json.dumps(req))" \
      | curl -fsS "$BASE/api/encode" -H 'Content-Type: application/json' \
             --data-binary @- 2>/dev/null \
      | python3 -c "
import json,sys
try: print(json.load(sys.stdin)['payload'])
except Exception: pass")
    [ -z "$P" ] && continue
    if ./cpp/hzqr-cli decode -p "$P" > "$T/out.json" 2>"$T/err.txt" \
       && python3 -c "
import json,sys
a=json.load(open('$T/d.json'))
try: b=json.load(open('$T/out.json'))
except Exception: sys.exit(1)
sys.exit(0 if a==b else 1)"; then
      pass=$((pass + 1))
    else
      fail=$((fail + 1))
      echo "  FAIL $name/$typ: $(head -c 120 "$T/err.txt")" >&2
    fi
  done
done

echo "  c++: $pass payloads read back identically, $fail failures"
[ "$fail" -eq 0 ] || exit 1

# And it must refuse an encrypted code clearly rather than reporting it as
# damaged: the format is known, this build simply has no scrypt.
ENC=$(python3 -c "
import json;print(json.dumps({'json':open('$T/d.json').read(),'type':'packed',
 'codec':'B','encrypt':{'suite':'F','code':'CPPPROV123456'}}))" \
  | curl -fsS "$BASE/api/encode" -H 'Content-Type: application/json' \
         --data-binary @- | python3 -c "import json,sys;print(json.load(sys.stdin)['payload'])")
if ./cpp/hzqr-cli decode -p "$ENC" >/dev/null 2>"$T/e.txt"; then
  echo "  FAIL: the C++ tool claimed to decrypt" >&2; exit 1
fi
grep -q "scrypt" "$T/e.txt" || {
  echo "  FAIL: unhelpful message for an encrypted code: $(cat "$T/e.txt")" >&2
  exit 1; }
echo "  c++: refuses an encrypted code and says why"
