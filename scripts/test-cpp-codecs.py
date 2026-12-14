#!/usr/bin/env python3
"""Codecs D and A and the binary frame: the C++ tool against the reference
programs, against Python, and against its own refusals.

Started by scripts/test-cpp-codecs.sh.  Every JSON document of at most 8192
bytes under testdata/catalogue, testdata/holdout and testdata/wild goes
through; the numbers printed are counts of documents, not of assertions.

The comparison that carries the weight is byte equality with `aurgus c` and
`davinci raw -1`.  The document handed to the C++ tool is the file as it
lies on disk, and the reference programs get Python's minify() of it - so
the same check also proves the two minifiers agree, which they must, since
one byte of difference in front of a context mixer changes every byte after.
"""

import json
import os
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "python"))
import hzqr  # noqa: E402

CLI = str(ROOT / "cpp" / "hzqr-cli")
AURGUS = str(ROOT / "codecs" / "aurgus" / "aurgus")
DAVINCI = str(ROOT / "codecs" / "davinci" / "davinci")
PY = [sys.executable, str(ROOT / "python" / "hzqr.py")]
CODE = "CPPCODEC123456"
LIMIT = 8192

tmp = Path(tempfile.mkdtemp())
# The password store and the profile cache stay out of the real ones.
ENV = {**os.environ, "HZQR_DAVINCI": DAVINCI, "HZQR_AURGUS": AURGUS,
       "XDG_CONFIG_HOME": str(tmp / "config"), "HZQR_CODE": ""}
# The cache variables are left alone on purpose: the C++ tool, the reference
# program and Python then share the one primed Aurgus model the user has.

failures = []


def ok(cond, text):
    if not cond:
        failures.append(text)
        print(f"  FAIL: {text}", file=sys.stderr)
    return bool(cond)


def run(argv, stdin=b""):
    r = subprocess.run(argv, input=stdin, capture_output=True, cwd=ROOT,
                       env=ENV, timeout=600)
    return r.returncode, r.stdout, r.stderr.decode("utf-8", "replace")


def cli(*args, stdin=b""):
    return run([CLI, *args], stdin)


def py(*args, stdin=b""):
    return run([*PY, *args], stdin)


def ref(codec, data, dictionary=None):
    if codec == "A":
        rc, out, err = run([AURGUS, "c"], data)
    else:
        rc, out, err = run([DAVINCI, "raw", "-1"] +
                           (["-D", str(dictionary)] if dictionary else []), data)
    if rc != 0:
        raise RuntimeError(f"reference {codec} failed: {err}")
    return out


def same(out, doc):
    try:
        return json.loads(out) == doc
    except ValueError:
        return False


def refused(rc, err=""):
    """Said no, in words: exit 1 with a message, not a signal and not a 0."""
    return rc == 1 and err.startswith("hzqr-cli: ")


docs = []
for d in ("catalogue", "holdout", "wild"):
    for f in sorted((ROOT / "testdata" / d).rglob("*.json")):
        raw = f.read_bytes()
        if len(raw) > LIMIT:
            continue
        try:
            doc = json.loads(raw)
        except ValueError:
            continue
        if isinstance(doc, (dict, list)):
            docs.append((f"{d}/{f.name}", raw, doc, hzqr.minify(doc).encode()))
ok(len(docs) >= 20, f"only {len(docs)} documents of at most {LIMIT} bytes found")

# Profiles without a schema take any JSON document: the dictionary is the
# whole profile, which is exactly what D is primed with.
profiles = []
for p in sorted((ROOT / "catalog" / "profiles").glob("*/profile.json")):
    c = json.loads(p.read_text())
    v = c.get("dictVersion", 1)
    if c.get("schema") is None and not c.get("hasJsCodec") \
            and (p.parent / f"dict-v{v}.bin").is_file():
        profiles.append((c["id"], v, p.parent / f"dict-v{v}.bin"))
    if len(profiles) == 5:
        break
ok(profiles, "no schema-less profile in catalog/profiles to test D against")

vectors = {}
vf = ROOT / "testdata" / "codec-ad-vectors.json"
if vf.is_file():
    vectors = {v["document"]: v for v in json.loads(vf.read_text())["vectors"]}

try:
    # ------------------------- 1. the same bytes as the reference programs
    KEYS = ("A", "D", "bin", "inv", "vec", "pyD", "pyA", "prof", "free", "freebin", "unflagged")

    def one(i, name, raw, doc, mini):
        n = {k: 0 for k in KEYS}
        framefile = tmp / f"frame-{i}.bin"
        payloads = {}
        for k in ("A", "D"):
            want = f"HZ1:P{k}:" + hzqr.base45_encode(ref(k, mini))
            rc, out, err = cli("encode", "--packed", "-k", k, stdin=raw)
            got = out.decode().strip()
            if got != want:
                # Which half disagreed: the minifier, or the codec?
                rc2, out2, _ = cli("encode", "--packed", "-k", k, stdin=mini)
                why = ("the minifiers differ" if out2.decode().strip() == want
                       else "the codec bytes differ")
                ok(False, f"{name}: -k {k} is not the reference stream ({why}) {err[:80]}")
                continue
            rc, out, err = cli("decode", "-p", got)
            if ok(rc == 0 and same(out, doc), f"{name}: P{k} does not read back: {err[:80]}"):
                n[k] += 1
            payloads[k] = got

            v = vectors.get(name, {}).get(k)
            if v:
                n["vec"] += ok(v["payload"] == got, f"{name}: P{k} differs from the vector file")

        # ------------------------------------- 2. the binary frame, all four
        frames_ok = inverse_ok = True
        for k in ("A", "D", "B", "Z"):
            text = payloads.get(k)
            if text is None:
                rc, out, _ = cli("encode", "--packed", "-k", k, stdin=raw)
                text = out.decode().strip()
            want = hzqr.payload_to_binary(text)
            rc, frame, err = cli("encode", "--packed", "-k", k, "--binary", stdin=raw)
            frames_ok &= ok(rc == 0 and frame == want, f"{name}: --binary -k {k} is not Python's frame")
            v = vectors.get(name, {}).get(k)
            if v:
                frames_ok &= ok(frame.hex() == v["binary"], f"{name}: frame {k} differs from the vector file")
            rc, out, err = cli("decode", stdin=frame)
            frames_ok &= ok(rc == 0 and same(out, doc), f"{name}: frame {k} on stdin does not decode: {err[:80]}")
            (framefile).write_bytes(frame)
            rc, out, err = cli("decode", "--payload-file", str(framefile))
            frames_ok &= ok(rc == 0 and same(out, doc), f"{name}: frame {k} from a file does not decode: {err[:80]}")
            # payload_from_binary(payload_to_binary(x)) == x, and the reverse.
            rc, b, _ = cli("to-binary", stdin=text.encode())
            rc2, t, _ = cli("from-binary", stdin=b)
            inverse_ok &= ok(rc == 0 and rc2 == 0 and b == want and t.decode().strip() == text,
                             f"{name}: to-binary/from-binary are not inverses for {k}")
            inverse_ok &= ok(hzqr.payload_from_binary(b) == text,
                             f"{name}: Python reads the C++ frame {k} differently")
        n["bin"] += frames_ok
        n["inv"] += inverse_ok

        # ------------------------------------------ 3. Python, both directions
        if "D" in payloads:
            rc, out, err = py("encode", "--packed", "--codec", "D", stdin=raw)
            a = ok(rc == 0 and out.decode().strip() == payloads["D"],
                   f"{name}: Python's packed D is not the C++ one: {err[:80]}")
            rc, out, err = py("decode", "--payload", payloads["D"])
            a &= ok(rc == 0 and same(out, doc), f"{name}: Python cannot read the C++ PD: {err[:80]}")
            n["pyD"] += a
        if "A" in payloads:
            rc, out, err = py("encode", "--packed", "--codec", "A", stdin=raw)
            a = ok(rc == 0 and out.decode().strip() == payloads["A"],
                   f"{name}: Python's packed A is not the C++ one: {err[:80]}")
            rc, out, err = py("decode", "--payload", payloads["A"])
            a &= ok(rc == 0 and same(out, doc), f"{name}: Python cannot read the C++ PA: {err[:80]}")
            n["pyA"] += a

        if profiles:
            pid, ver, dictfile = profiles[i % len(profiles)]
            suffix = f".{ver}" if ver > 1 else ""
            want = f"HZ1:RD{pid}{suffix}:" + hzqr.base45_encode(ref("D", mini, dictfile))
            rc, out, err = cli("encode", "-i", pid, "-k", "D", "--offline", stdin=raw)
            mine = out.decode().strip()
            a = ok(rc == 0 and mine == want, f"{name}: RD for {pid} is not `davinci raw -1 -D`: {err[:80]}")
            rc, out, err = py("encode", "--id", pid, "--codec", "D", "--offline", stdin=raw)
            theirs = out.decode().strip()
            a &= ok(rc == 0 and theirs == want, f"{name}: Python's RD for {pid} differs: {err[:80]}")
            rc, out, err = cli("decode", "--offline", "-p", theirs or want)
            a &= ok(rc == 0 and same(out, doc), f"{name}: C++ cannot read Python's RD: {err[:80]}")
            rc, out, err = py("decode", "--offline", "--payload", mine or want)
            a &= ok(rc == 0 and same(out, doc), f"{name}: Python cannot read the C++ RD: {err[:80]}")
            n["prof"] += a

        # -------------------------- 4. encrypted, fetch-free: text and frame
        # scrypt makes each of these slow on purpose, so every third document.
        if i % 3 == 0:
            a = b = True
            for k in ("A", "D"):
                rc, out, err = cli("encode", "--packed", "-k", k, "--suite", "F", "--code", CODE, stdin=raw)
                sealed = out.decode().strip()
                a &= ok(rc == 0 and sealed.startswith(f"HZ1:F{k}"), f"{name}: F{k} not written: {err[:80]}")
                rc, out, err = cli("decode", "-p", sealed, "--code", CODE)
                a &= ok(rc == 0 and same(out, doc), f"{name}: C++ cannot open its own F{k}: {err[:80]}")
                rc, out, err = py("decode", "--payload", sealed, "--code", CODE)
                a &= ok(rc == 0 and same(out, doc), f"{name}: Python cannot open the C++ F{k}: {err[:80]}")
                rc, out, err = py("encode", "--packed", "--codec", k, "--suite", "F", "--code", CODE, stdin=raw)
                rc2, out2, err2 = cli("decode", "-p", out.decode().strip(), "--code", CODE)
                a &= ok(rc == 0 and rc2 == 0 and same(out2, doc),
                        f"{name}: C++ cannot open Python's F{k}: {(err + err2)[:80]}")
                # A wrong password must never give the document. It is NOT
                # required to be refused: there is no authentication tag, a
                # context mixer has no checksum either, and it turns any bits
                # into text its model finds likely. Measured on three of
                # these documents, 180 wrong passwords per codec: A read 18
                # of them as a document, D 1, B and Z none. Counted below.
                rc, out, err = cli("decode", "-p", sealed, "--code", CODE + "x")
                a &= ok(rc in (0, 1) and not same(out, doc), f"{name}: F{k} opened with the wrong password")
                n["unflagged"] += rc == 0

                rc, frame, err = cli("encode", "--packed", "-k", k, "--binary", "--suite", "F", "--code", CODE, stdin=raw)
                b &= ok(rc == 0 and frame[:1] == bytes([{"A": 0xFA, "D": 0xFD}[k]]),
                        f"{name}: F{k} frame has the wrong marker: {err[:80]}")
                rc, out, err = cli("decode", "--code", CODE, stdin=frame)
                b &= ok(rc == 0 and same(out, doc), f"{name}: C++ cannot open its F{k} frame: {err[:80]}")
                text = hzqr.payload_from_binary(frame) if frame[:1] >= b"\x80" else ""
                rc, out, _ = cli("from-binary", stdin=frame)
                rc2, back, _ = cli("to-binary", stdin=out)
                b &= ok(rc == 0 and rc2 == 0 and out.decode().strip() == text and back == frame,
                        f"{name}: F{k} frame and text are not inverses")
                rc, out, err = py("decode", "--payload", text, "--code", CODE)
                b &= ok(rc == 0 and same(out, doc), f"{name}: Python cannot open the C++ F{k} frame: {err[:80]}")
            if profiles:
                pid = profiles[i % len(profiles)][0]
                rc, out, err = cli("encode", "-i", pid, "-k", "D", "--offline", "--suite", "F", "--code", CODE, stdin=raw)
                sealed = out.decode().strip()
                a &= ok(rc == 0 and sealed.startswith(f"HZ1:FD{pid}"), f"{name}: FD with a profile not written: {err[:80]}")
                rc, out, err = cli("decode", "--offline", "-p", sealed, "--code", CODE)
                a &= ok(rc == 0 and same(out, doc), f"{name}: C++ cannot open its profile FD: {err[:80]}")
                rc, out, err = py("decode", "--offline", "--payload", sealed, "--code", CODE)
                a &= ok(rc == 0 and same(out, doc), f"{name}: Python cannot open the C++ profile FD: {err[:80]}")
                rc, _, err = cli("to-binary", stdin=sealed.encode())
                a &= ok(refused(rc, err), f"{name}: a profile F payload was given a binary frame")
            n["free"] += a
            n["freebin"] += b
        return n

    # A thousand short processes; a few at a time. HZQR_TEST_JOBS=1 for a
    # machine that is busy with something that is being measured.
    jobs = max(1, min(6, int(os.environ.get("HZQR_TEST_JOBS", "4"))))
    n = {k: 0 for k in KEYS}
    with ThreadPoolExecutor(max_workers=jobs) as pool:
        for got in pool.map(lambda a: one(a[0], *a[1]), enumerate(docs)):
            for k in KEYS:
                n[k] += got[k]

    total = len(docs)
    third = len(range(0, total, 3))
    print(f"  c++ codecs: {n['A']} of {total} documents: -k A is byte for byte `aurgus c`, and reads back")
    print(f"  c++ codecs: {n['D']} of {total} documents: -k D is byte for byte `davinci raw -1`, and reads back")
    if vectors:
        print(f"  c++ codecs: {n['vec']} payloads equal to testdata/codec-ad-vectors.json")
    print(f"  c++ codecs: {n['bin']} of {total}: --binary is Python's frame for A, D, B, Z and decodes from stdin and from a file")
    print(f"  c++ codecs: {n['inv']} of {total}: to-binary and from-binary are inverses, and Python agrees")
    print(f"  c++ codecs: {n['pyD']} of {total} packed D, {n['pyA']} of {total} packed A: identical to Python's, and Python reads them")
    print(f"  c++ codecs: {n['prof']} of {total}: profile D is `davinci raw -1 -D dict`, identical to Python's, read in both directions")
    print(f"  c++ codecs: {n['free']} of {third}: fetch-free A and D (and D with a profile) open in both tools; "
          f"{n['freebin']} of {third} as binary frames too")

    # Before the two-byte check (codecs/FORMAT.md) a context mixer accepted a
    # wrong password about one time in ten.  With it, one in 65 536.
    if n['unflagged']:
        sys.exit(f"FAIL: {n['unflagged']} of {2 * third} wrong passwords were ACCEPTED for A or D")
    print(f"  c++ codecs: {2 * third} of {2 * third} wrong passwords refused for A and D "
          f"(the two-byte check under encryption)")

    # ------------------------------------------------------- 5. the limits
    edge = 0
    checks = 0

    def check(cond, text):
        global edge, checks
        checks += 1
        edge += ok(cond, text)

    big = (b'{"k":"' + b"abcdefghij" * 900)[:LIMIT - 2] + b'"}'
    assert len(big) == LIMIT
    rc, out, err = cli("encode", "--packed", "-k", "A", stdin=big)
    check(rc == 0 and out.decode().strip() == "HZ1:PA:" + hzqr.base45_encode(ref("A", big)),
          "8192 bytes, the largest Aurgus document, is not the reference stream")
    rc, back, err = cli("decode", "-p", out.decode().strip())
    check(rc == 0 and json.loads(back) == json.loads(big), "8192 bytes does not read back")
    over = big[:-2] + b'x"}'
    rc, out, err = cli("encode", "--packed", "-k", "A", stdin=over)
    check(refused(rc, err) and "8192" in err and "8193" in err and not out,
          f"8193 bytes was not refused in so many words: {err[:100]}")
    rc, out, err = cli("encode", "--packed", "-k", "A", stdin=b"")
    check(refused(rc, err) and "8192" in err and not out, f"an empty document was not refused by A: {err[:100]}")
    rc, out, err = cli("encode", "--packed", "-k", "D", stdin=over)
    check(rc == 0 and out.decode().strip() == "HZ1:PD:" + hzqr.base45_encode(ref("D", over)),
          "D has no 8192 limit, and 8193 bytes should be the reference stream")
    rc, out, err = cli("encode", "--packed", "-k", "A", stdin=b"plain text, not JSON\n")
    check(rc == 0 and out.decode().strip() ==
          "HZ1:PA:" + hzqr.base45_encode(ref("A", b"plain text, not JSON\n")),
          "plain content is not packed as it was written")

    # A and a profile do not go together, in either direction.
    if profiles:
        pid = profiles[0][0]
        rc, out, err = cli("encode", "-i", pid, "-k", "A", "--offline", stdin=docs[0][1])
        check(refused(rc, err) and "profile" in err and not out, f"-k A with a profile was not refused: {err[:100]}")
        rc, out, err = cli("decode", "--offline", "-p", f"HZ1:RA{pid}:6BF6BF")
        check(refused(rc, err), f"HZ1:RA was not an unknown payload: {err[:100]}")
        rc, out, err = cli("decode", "--offline", "-p", f"HZ1:FA{pid}.ABCDEF:" + "6BF" * 8, "--code", CODE)
        check(refused(rc, err), f"HZ1:FA with a profile was not an unknown payload: {err[:100]}")
        rc, out, err = cli("encode", "-i", pid, "--binary", "--offline", stdin=docs[0][1])
        check(refused(rc, err) and not out, f"--binary with a profile was not refused: {err[:100]}")
        rc, out, err = cli("to-binary", stdin=f"HZ1:RB{pid}:6BF".encode())
        check(refused(rc, err) and not out, "a profile payload was given a binary frame")
    rc, out, err = cli("encode", "--packed", "-k", "Q", stdin=docs[0][1])
    check(refused(rc, err), f"-k Q was not refused: {err[:100]}")
    rc, out, err = cli("to-binary", stdin=b"HZ1:EABCDEF:6BF6BF")
    check(refused(rc, err) and not out, "a key-record payload was given a binary frame")

    # Malformed frames: refused, on every path a frame can come in by.
    salt = b"ABCDEF"
    bad = {
        "empty": b"",
        "unknown marker 0x80": b"\x80abc",
        "unknown marker 0xA2": b"\xa2abc",
        "unknown marker 0xFF": b"\xffABCDEFxyz",
        "marker and nothing else": b"\xa1",
        "sealed marker and nothing else": b"\xfa",
        "truncated salt": b"\xfdABC",
        "salt and no body": b"\xfb" + salt,
        "salt outside its alphabet": b"\xfcabc:01" + b"x" * 20,
    }
    for what, frame in bad.items():
        (tmp / "bad.bin").write_bytes(frame)
        for how, (rc, out, err) in {
            "stdin": cli("decode", stdin=frame),
            "file": cli("decode", "--payload-file", str(tmp / "bad.bin")),
            "from-binary": cli("from-binary", stdin=frame),
        }.items():
            check(refused(rc, err) and not out, f"malformed frame ({what}) via {how}: rc={rc} {err[:80]}")

    # Damaged streams: any answer but a crash. Neither codec has a checksum,
    # so wrong bytes may come back; a signal may not.
    import random
    rnd = random.Random(20261213)
    crashed = 0
    tried = 0
    sample = docs[0][3]
    for k in ("A", "D"):
        good = ref(k, sample)
        cases = [good[:1], good[:2], good[:len(good) // 2], good + b"\x00" * 7,
                 b"\xff" * 40, b"\x00", b"\x7f\xff" + good[2:]]
        for _ in range(8):
            b = bytearray(good)
            b[rnd.randrange(len(b))] ^= 1 << rnd.randrange(8)
            cases.append(bytes(b))
        for c in cases:
            marker = {"A": 0xA1, "D": 0xD2}[k]
            for rc, out, err in (cli("decode", "-p", f"HZ1:P{k}:" + hzqr.base45_encode(c)),
                                 cli("decode", stdin=bytes([marker]) + c)):
                tried += 1
                crashed += rc not in (0, 1)
    check(crashed == 0, f"{crashed} of {tried} damaged A/D streams took the tool down")
    # A length field that asks for more than the limit is a refusal, not an
    # allocation: 2^40 as a LEB128 length in front of nothing.
    huge = bytes([0x80] * 5 + [0x20])
    rc, out, err = cli("decode", "-p", "HZ1:PD:" + hzqr.base45_encode(huge))
    check(refused(rc, err), f"a D stream declaring 2^40 bytes was not refused: rc={rc} {err[:80]}")

    print(f"  c++ codecs: {edge} of {checks} limits and refusals hold "
          f"({tried} damaged streams, none fatal)")
finally:
    import shutil
    shutil.rmtree(tmp, ignore_errors=True)

if failures:
    print(f"  c++ codecs: {len(failures)} failures", file=sys.stderr)
    sys.exit(1)
