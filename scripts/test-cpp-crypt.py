#!/usr/bin/env python3
"""The C++ tool against every encrypted form, in both directions.

The C++ decoder was the one implementation that could not read an encrypted
code. It can now, and "can" has to mean the same bytes as the other two: a
cipher that differs by one round constant, or a password normalised by a
different rule, throws nothing -- it reads as a mistyped password. So this
is mostly cross-implementation agreement, and the rest is refusals.

Started by scripts/test-cpp.sh, which owns the server:

    python3 scripts/test-cpp-crypt.py http://127.0.0.1:<port>
"""

import json
import os
import random
import subprocess
import sys
import tempfile
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BASE = sys.argv[1].rstrip("/")
CLI = str(ROOT / "cpp" / "hzqr-cli")
PY = [sys.executable, str(ROOT / "python" / "hzqr.py")]
CODE = "CPPPROV123456"
CATALOG = ROOT / "catalog" / "profiles"

failures = []
minted = []


def ok(cond, text):
    if not cond:
        failures.append(text)
        print(f"  FAIL: {text}", file=sys.stderr)
    return cond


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


def server_encode(body):
    st, d = api("/api/encode", body)
    if st == 200 and d.get("keyId"):
        minted.append(d["keyId"])
    return st, d


def cli(*args, stdin=None, env=None):
    r = subprocess.run([CLI, *args], input=stdin, capture_output=True,
                       text=True, timeout=300,
                       env={**os.environ, **(env or {})})
    return r.returncode, r.stdout, r.stderr


def same(got, want):
    try:
        return json.loads(got) == json.loads(want)
    except ValueError:
        return got.strip() == want.strip()


tmp = Path(tempfile.mkdtemp())
try:
    # ------------------------------------------------- 1. the cipher itself
    rc, out, _ = cli("crypt-vectors", str(ROOT / "testdata" / "encrypt-vectors.json"))
    ok(rc == 0 and " 0 mismatched" in out, f"cipher vectors: {out.strip()}")
    print(f"  c++ crypt: {out.strip()}")

    # ------------------------- 2. the stored codes, with no server involved
    # --offline, and the key records come from the vector file itself, so a
    # pass here is a pass with the server, the store and the network gone.
    stored = json.loads((ROOT / "testdata" / "encrypted-payload-vectors.json").read_text())
    n = 0
    for v in stored["vectors"]:
        args = ["decode", "--offline", "-p", v["payload"], "--code", v["password"]]
        if v["keyId"]:
            rec = tmp / f"{v['keyId']}.json"
            rec.write_text(json.dumps({
                "suite": v["suite"], "material": v["material"], "pad": v["pad"],
                "envelope": v["envelope"], "codeRequired": True}))
            args += ["--key-record", str(rec)]
        rc, out, err = cli(*args)
        n += ok(rc == 0 and same(out, v["expected"]),
                f"stored vector {v['name']}: {err.strip()[:120]}")
    print(f"  c++ crypt: {n} of {len(stored['vectors'])} stored codes opened offline")

    # --------------------------- 3. every example document, both directions
    st, examples = api("/api/examples", None, "GET")
    read_ok = wrote_ok = prof_ok = refused = 0
    for e in examples:
        with urllib.request.urlopen(f"{BASE}/api/examples/{e['name']}") as r:
            doc = r.read().decode()
        for typ in ("packed", "profile"):
            req = {"json": doc, "type": typ, "codec": "B",
                   "encrypt": {"suite": "F", "code": CODE}}
            if typ == "profile":
                req["profile"] = "auto"
            st, d = server_encode(req)
            if st != 200:
                continue   # too small to encrypt, or no profile fits: not ours
            rc, out, err = cli("decode", "-p", d["payload"], "--code", CODE)
            read_ok += ok(rc == 0 and same(out, doc),
                          f"{e['name']}/{typ}: C++ could not read the server's "
                          f"code: {err.strip()[:120]}")
            pid = d.get("profile")
            if typ == "profile" and pid and (CATALOG / pid).is_dir():
                rc, out, err = cli("encode", "-i", pid, "--suite", "F",
                                   "--code", CODE, stdin=doc)
                if ok(rc == 0, f"{e['name']}: C++ profile encode: {err.strip()[:120]}"):
                    st2, d2 = api("/api/decode", {"payload": out.strip(), "code": CODE})
                    prof_ok += ok(st2 == 200 and same(d2.get("json") or d2.get("text") or "", doc),
                                  f"{e['name']}: the server could not read C++'s "
                                  f"profile code: {str(d2)[:120]}")
        rc, out, err = cli("encode", "--packed", "--suite", "F", "--code", CODE, stdin=doc)
        if rc != 0:
            # Outside the cipher's range in one direction or the other, and
            # said so. The upper bound is the one this test found: a 300 kB
            # document used to be sealed with the block counter wrapping.
            ok("16 bytes" in err or "16320 bytes" in err,
               f"{e['name']}: C++ packed encode: {err.strip()[:120]}")
            refused += 1
            continue
        payload = out.strip()
        st, d = api("/api/decode", {"payload": payload, "code": CODE})
        a = ok(st == 200 and same(d.get("json") or d.get("text") or "", doc),
               f"{e['name']}: the server could not read C++'s code: {str(d)[:120]}")
        r = subprocess.run(PY + ["decode", "--payload", payload, "--code", CODE],
                           capture_output=True, text=True, timeout=300)
        b = ok(r.returncode == 0 and same(r.stdout, doc),
               f"{e['name']}: Python could not read C++'s code: {r.stderr.strip()[:120]}")
        wrote_ok += a and b
    print(f"  c++ crypt: read {read_ok} of the server's codes; wrote {wrote_ok} "
          f"packed codes the server and Python read back, and {prof_ok} "
          f"profile codes the server read back; {refused} outside the "
          f"cipher's range, refused by name")
    ok(read_ok > 100 and wrote_ok > 60 and prof_ok > 20,
       "too few documents were exercised for the counts above to mean anything")

    # ------------------------------------------ 4. key records: L, K and P
    doc = json.dumps({"resourceType": "Bundle", "type": "collection", "entry": [
        {"resource": {"resourceType": "MedicationRequest", "id": f"rx-{i}",
                      "status": "active", "text": f"Metoprolol {50 + i * 25} mg"}}
        for i in range(4)]})
    for suite in ("L", "K"):
        st, d = server_encode({"json": doc, "type": "packed", "codec": "B",
                               "encrypt": {"suite": suite, "code": CODE}})
        if not ok(st == 200, f"suite {suite}: server encode failed: {d}"):
            continue
        rc, out, err = cli("decode", "-p", d["payload"], "--code", CODE, "--server", BASE)
        ok(rc == 0 and same(out, doc), f"suite {suite}: {err.strip()[:120]}")
        rc, _, err = cli("decode", "-p", d["payload"], "--code", CODE + "x", "--server", BASE)
        ok(rc != 0 and "wrong password" in err, f"suite {suite}: a wrong password was not refused")
        rc, _, err = cli("decode", "-p", d["payload"], "--code", CODE, "--offline")
        ok(rc != 0 and "--offline" in err, f"suite {suite}: --offline must say why it cannot")
    # Suite S: the server holds the lock. The record gives no key away, both
    # readers have to ask, and a wrong password is refused BY NAME with the
    # number of tries left -- the one suite that can tell.
    for marker in (True, False):
        st, d = server_encode({"json": doc, "type": "packed", "codec": "B",
                               "encrypt": {"suite": "S", "code": CODE, "marker": marker}})
        if not ok(st == 200, f"suite S: server encode failed: {d}"):
            continue
        _, rec = api(f"/api/keys/{d['keyId']}")
        ok(rec.get("assist") is True and rec.get("material") is None
           and "verifier" not in rec, "suite S: the key record gave something away")
        rc, out, err = cli("decode", "-p", d["payload"], "--code", CODE, "--server", BASE)
        ok(rc == 0 and same(out, doc), f"suite S, C++: {err.strip()[:120]}")
        r = subprocess.run(PY + ["decode", "--payload", d["payload"], "--code", CODE,
                                 "--base", BASE], capture_output=True, text=True)
        ok(r.returncode == 0 and same(r.stdout, doc),
           f"suite S, Python: {r.stderr.strip()[:120]}")
        rc, _, err = cli("decode", "-p", d["payload"], "--code", CODE + "x", "--server", BASE)
        ok(rc != 0 and "Wrong password. 4 tries left" in err,
           f"suite S: C++ must pass on the server's count: {err.strip()[:120]}")
        r = subprocess.run(PY + ["decode", "--payload", d["payload"], "--code", CODE + "y",
                                 "--base", BASE], capture_output=True, text=True)
        ok(r.returncode != 0 and "Wrong password. 3 tries left" in r.stderr,
           f"suite S: Python must pass on the server's count: {r.stderr.strip()[:120]}")
        for i in range(3):
            cli("decode", "-p", d["payload"], "--code", f"{CODE}{i}", "--server", BASE)
        rc, _, err = cli("decode", "-p", d["payload"], "--code", CODE, "--server", BASE)
        ok(rc != 0 and "Too many wrong passwords" in err,
           "suite S: the sixth try must be refused even with the right password")
        if marker:
            rc, _, err = cli("decode", "-p", d["payload"], "--code", CODE, "--offline")
            ok(rc != 0 and "--offline" in err, "suite S: --offline must say why it cannot")
    print("  c++ crypt: suite S read by C++ and Python through the server's lock; "
          "wrong passwords counted, the sixth refused")
    st, d = server_encode({"json": doc, "type": "packed", "codec": "B",
                           "encrypt": {"suite": "P", "code": CODE, "oneTime": True}})
    if ok(st == 200, f"suite P: server encode failed: {d}"):
        rc, out, err = cli("decode", "-p", d["payload"], "--code", CODE, "--server", BASE)
        ok(rc == 0 and same(out, doc), f"suite P, first read: {err.strip()[:120]}")
        rc, _, err = cli("decode", "-p", d["payload"], "--code", CODE, "--server", BASE)
        ok(rc != 0 and "one-time pad" in err, "suite P: the second read must be refused")
    st, d = server_encode({"json": doc, "type": "packed", "codec": "B",
                           "encrypt": {"suite": "K", "code": CODE}})
    if st == 200:
        api(f"/api/keys/{d['keyId']}", None, "DELETE")
        rc, _, err = cli("decode", "-p", d["payload"], "--code", CODE, "--server", BASE)
        ok(rc != 0 and "revoked" in err, "a revoked key must end the paper, by name")
    # The same codes with the "HZ1:E" label dropped, which the server does by
    # itself only when the label costs a QR version. Asked for outright here,
    # so the reading path is tested on every run and not only on a boundary.
    bare_ok = 0
    for suite, extra in (("L", {}), ("K", {}), ("P", {"oneTime": True})):
        st, d = server_encode({"json": doc, "type": "packed", "codec": "B",
                               "encrypt": {"suite": suite, "code": CODE,
                                           "marker": False, **extra}})
        if not ok(st == 200, f"bare {suite}: server encode failed: {d}"):
            continue
        p_bare = d["payload"]
        ok(p_bare.startswith(d["keyId"]) and not p_bare.startswith("HZ1:"),
           f"bare {suite}: the payload still carries a label: {p_bare[:16]}")
        rc, _, err = cli("decode", "-p", p_bare, "--code", CODE, "--offline")
        ok(rc != 0 and "without its HZ1:E label" in err,
           f"bare {suite}: --offline must say what the string might be")
        if suite != "P":
            rc, _, err = cli("decode", "-p", p_bare, "--code", CODE + "x", "--server", BASE)
            ok(rc != 0 and "wrong password" in err,
               f"bare {suite}: a wrong password was not refused")
            r = subprocess.run(PY + ["decode", "--payload", p_bare, "--code", CODE,
                                     "--base", BASE], capture_output=True, text=True)
            ok(r.returncode == 0 and same(r.stdout, doc),
               f"bare {suite}: Python: {r.stderr.strip()[:120]}")
        rc, out, err = cli("decode", "-p", p_bare, "--code", CODE, "--server", BASE)
        if ok(rc == 0 and same(out, doc), f"bare {suite}: C++: {err.strip()[:120]}"):
            bare_ok += 1
        if suite == "K":
            api(f"/api/keys/{d['keyId']}", None, "DELETE")
            rc, _, err = cli("decode", "-p", p_bare, "--code", CODE, "--server", BASE)
            ok(rc != 0 and "unrecognized" in err and "revoked" in err,
               "bare K, revoked: must say it MIGHT be a revoked code, not claim it")
    rc, _, err = cli("decode", "-p", "HELLO WORLD", "--server", BASE)
    ok(rc != 0 and "unrecognized payload format" in err and "Base45" not in err,
       f"uppercase text must be 'unrecognized', not a Base45 error: {err.strip()[:90]}")
    print("  c++ crypt: key records L, K and one-time P; revocation; --offline")
    print(f"  c++ crypt: {bare_ok} of 3 suites read without the HZ1:E label, "
          "and Python agrees")

    # ----------------------------- 5. passwords normalise the same way here
    for name, code in [
        ("ASCII", "HARDKOD123456"),
        ("Swedish letters", "lösenÅÄÖ12345"),
        ("surrounding spaces", "  mellanrum  "),
        ("combining accent", "étape12345"),
        ("emoji", "pass🔐word123"),
        ("NFKC-compatible ligature", "ﬁka123456789"),
    ]:
        st, d = server_encode({"json": doc, "type": "packed", "codec": "B",
                               "encrypt": {"suite": "F", "code": code}})
        rc, out, err = cli("decode", "-p", d["payload"], "--code", code)
        ok(rc == 0 and same(out, doc),
           f"password ({name}): C++ could not open the server's code -- the "
           f"two derivations disagree")
        rc, out, err = cli("encode", "--packed", "--suite", "F", "--code", code, stdin=doc)
        st, d2 = api("/api/decode", {"payload": out.strip(), "code": code})
        ok(rc == 0 and st == 200,
           f"password ({name}): the server could not open C++'s code -- the "
           f"two derivations disagree")
    # The same password, written two ways, must be one password.
    rc, out, _ = cli("encode", "--packed", "--suite", "F", "--code", "  ﬁka123456789 ", stdin=doc)
    rc, out, err = cli("decode", "-p", out.strip(), "--code", "fika123456789")
    ok(rc == 0, "NFKC and stripping are part of the derivation")
    print("  c++ crypt: six awkward passwords agree in both directions")

    # ------------------------------------- 6. where the password comes from
    rc, enc, _ = cli("encode", "--packed", "--suite", "F", stdin=doc, env={"HZQR_CODE": CODE})
    ok(rc == 0, "the password should be accepted from $HZQR_CODE")
    payload = enc.strip()
    cfg = tmp / "xdg" / "hzqr"
    cfg.mkdir(parents=True)
    (cfg / "codes.json").write_text(json.dumps({"-": CODE}))
    env = {"XDG_CONFIG_HOME": str(tmp / "xdg"), "HZQR_CODE": ""}
    rc, out, err = cli("decode", "-p", payload, env=env)
    ok(rc == 0 and same(out, doc), f"the password store should supply it: {err.strip()[:100]}")
    rc, out, err = cli("decode", "-p", payload, "--code", "-", stdin=CODE + "\n",
                       env={"HZQR_CODE": ""})
    ok(rc == 0 and same(out, doc), "--code - should read the password from stdin")

    # ---------------------------------------------------------- 7. refusals
    clean = {"HZQR_CODE": "", "XDG_CONFIG_HOME": str(tmp / "empty")}
    rc, _, err = cli("decode", "-p", payload, env=clean)
    ok(rc != 0 and "needs its password" in err, "no password must be refused, by name")
    rc, _, err = cli("encode", "--packed", "--suite", "F", stdin=doc, env=clean)
    ok(rc != 0 and "password" in err, "encrypting with no password must be refused")
    rc, _, err = cli("encode", "--packed", "--suite", "F", "--code", CODE, stdin='{"a":1}')
    ok(rc != 0 and "16 bytes" in err, f"a payload under the floor must say so: {err.strip()[:90]}")
    rc, _, err = cli("encode", "--packed", "--suite", "K", "--code", CODE, stdin=doc)
    ok(rc != 0 and "suite F only" in err, "a suite this tool cannot mint must be refused")
    for cut in range(14, len(payload), 9):
        rc, out, _ = cli("decode", "-p", payload[:cut], "--code", CODE)
        ok(rc != 0, f"a payload truncated at {cut} decoded as success")

    # A wrong password must never come back as a document. This was 2 in 25
    # on the server before the empty-document check; the same check is here.
    rng = random.Random(7)
    accepted = 0
    for _ in range(200):
        wrong = "".join(rng.choice("ABCDEFGHJKMNPQRSTUVWXYZ23456789") for _ in range(13))
        rc, out, _ = cli("decode", "-p", payload, "--code", wrong)
        accepted += (rc == 0)
    ok(accepted == 0, f"{accepted} of 200 wrong passwords were accepted")
    print(f"  c++ crypt: refusals named; {accepted} of 200 wrong passwords accepted")
finally:
    for kid in minted:
        api(f"/api/keys/{kid}", None, "DELETE")

if failures:
    print(f"\n{len(failures)} failures", file=sys.stderr)
    sys.exit(1)
