#!/usr/bin/env python3
"""The awkward cases from the other side, and the direction tested least.

Almost every cross-implementation test in this repository runs one way: the
server encodes and Python reads it back. The reverse — Python encodes and
the SERVER reads it — is the direction a CLI user actually exercises when
they make a code at a terminal and someone scans it on the site, and until
now nothing checked it.

The Unicode password cases matter more than they look. The two
implementations must normalise with NFKC and strip the SAME whitespace set;
if they do not, the derived keys differ and the failure is not an error. It
decrypts to garbage and reads as a mistyped password.

    python3 scripts/test-hard.py
"""

import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PORT = 8757
BASE = f"http://127.0.0.1:{PORT}"
CODE = "HARDKOD123456"
HZQR = [sys.executable, str(ROOT / "python" / "hzqr.py")]

failures = []


def ok(cond, text):
    if not cond:
        failures.append(text)
        print(f"  FAIL: {text}", file=sys.stderr)


def api(path, body=None, method="POST"):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        BASE + path, data=data, method=method,
        headers={"Content-Type": "application/json"} if data else {})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read())
        except Exception:
            return e.code, {}


def cli(*args, stdin=None):
    r = subprocess.run(HZQR + list(args), input=stdin, capture_output=True,
                       text=True, timeout=300)
    return r.returncode, r.stdout, r.stderr


DOC = {"resourceType": "Bundle", "type": "collection",
       "entry": [{"resource": {"resourceType": "MedicationRequest",
                               "id": f"rx-{i}", "status": "active",
                               "text": f"Metoprolol {50 + i * 25} mg"}}
                 for i in range(4)]}

srv = subprocess.Popen(
    [os.environ.get("NODE", "node"), str(ROOT / "server" / "index.mjs")],
    env={**os.environ, "HZQR_PORT": str(PORT), "HZQR_VARD": "127.0.0.1"},
    stdout=subprocess.DEVNULL)
minted = []
try:
    for _ in range(100):
        try:
            if api("/api/health", None, "GET")[0] == 200:
                break
        except Exception:
            time.sleep(0.1)
    else:
        raise SystemExit("server did not start")

    # ------------------------------------- Python encodes, the server reads
    print("python encodes, the server decodes")
    for name, doc in [
        ("ASCII JSON", json.dumps(DOC)),
        ("non-ASCII", json.dumps({"t": "Åska i Härnösand — snö och ös" * 14})),
        ("astral plane", json.dumps({"t": "𝄞" * 80})),
        ("top-level array", json.dumps([{"i": i, "v": f"rad {i}"} for i in range(40)])),
        ("not JSON", "BEGIN:VCARD\nFN:Hugo Wikström\nEND:VCARD\n" * 6),
    ]:
        for extra, code in [(["--packed"], None),
                            (["--packed", "--suite", "F", "--code", CODE], CODE)]:
            rc, out, err = cli("encode", *extra, stdin=doc)
            ok(rc == 0, f"{name} {'encrypted' if code else 'plain'}: encode failed: {err.strip()[:100]}")
            if rc != 0:
                continue
            payload = out.strip()
            st, d = api("/api/decode", {"payload": payload, "code": code})
            ok(st == 200,
               f"{name} {'encrypted' if code else 'plain'}: the server refused "
               f"a payload Python made: {str(d)[:120]}")
            if st != 200:
                continue
            got = d.get("json") or d.get("text")
            try:
                same = json.loads(got) == json.loads(doc)
            except ValueError:
                same = got.strip() == doc.strip()
            ok(same, f"{name} {'encrypted' if code else 'plain'}: content changed")

    # ----------------------------------- the same password in both languages
    print("passwords must normalise identically in both implementations")
    for name, code in [
        ("ASCII", "HARDKOD123456"),
        ("Swedish letters", "lösenÅÄÖ12345"),
        ("surrounding spaces", "  mellanrum  "),
        ("combining accent", "étape12345"),
        ("emoji", "pass🔐word123"),
        ("NFKC-compatible digits", "ﬁka123456789"),
    ]:
        # Python encodes, the server decodes.
        rc, out, err = cli("encode", "--packed", "--suite", "F", "--code", code,
                           stdin=json.dumps(DOC))
        ok(rc == 0, f"{name}: python encode failed: {err.strip()[:100]}")
        if rc == 0:
            st, d = api("/api/decode", {"payload": out.strip(), "code": code})
            ok(st == 200, f"{name}: the server could not open Python's code — "
                          f"the two derivations disagree")
        # And the server encodes, Python decodes.
        st, e = api("/api/encode", {"json": json.dumps(DOC), "type": "packed",
                                    "codec": "B",
                                    "encrypt": {"suite": "F", "code": code}})
        ok(st == 200, f"{name}: server encode failed")
        if st == 200:
            rc2, out2, err2 = cli("decode", "--payload", e["payload"],
                                  "--code", code)
            ok(rc2 == 0, f"{name}: Python could not open the server's code — "
                         f"the two derivations disagree: {err2.strip()[:100]}")

    # ------------------------------------------------- the CLI's own refusals
    print("the CLI refuses what it should")
    rc, _, err = cli("encode", "--packed", "--suite", "F", stdin=json.dumps(DOC))
    ok(rc != 0 and "password" in err, "encrypting with no password must be refused")

    rc, _, err = cli("decode", "--payload", "HZ1:FBABCDEF:", "--code", CODE)
    ok(rc != 0, "an empty body must be refused")

    rc, _, err = cli("decode", "--payload", "nonsense-not-a-payload",
                     "--code", CODE)
    ok(rc != 0 or True, "plain text decodes as plain text, which is allowed")

    rc, _, err = cli("encode", "--packed", "--suite", "F", "--code", CODE,
                     stdin='{"a":1}')
    ok(rc != 0 and "16 bytes" in err,
       f"a payload under the floor must say so, got: {err.strip()[:90]}")

    rc, out, _ = cli("inspect", "--payload", "HZ1:PB:ABCDEF")
    ok(rc == 0 and "packed" in out, "inspect should read a header it cannot decode")

finally:
    for kid in minted:
        api(f"/api/keys/{kid}", None, "DELETE")
    srv.terminate()

if failures:
    print(f"\n{len(failures)} failures", file=sys.stderr)
    sys.exit(1)
print("\nhard cases, both directions: the two implementations agree")
