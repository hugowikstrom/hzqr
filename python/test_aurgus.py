"""Codec A: Aurgus, and the binary frame.

Aurgus is a context-mixing coder with its prior compiled in, so the letter A
pins a model set exactly as D does - and here the model set is the model AND
519 276 bytes of prior.  Three things are worth proving:

  * the bytes are the pinned ones.  testdata/codec-ad-vectors.json holds what
    model set 1 writes for every test document; the Node server and the C++
    tool assert the same file, so four implementations cannot drift apart
    without one of them failing here;
  * the two ways of using it wrongly are refused: with a profile (it takes no
    dictionary - its prior is what a dictionary would be) and over 8192 bytes;
  * the binary frame is an exact re-packaging of the text payload, for every
    form that has one, and refuses the forms that do not.

    python3 python/test_aurgus.py --emit-vectors     rewrite the vectors file

Skipped, not failed, where the programs have not been built (make -C codecs).
"""

import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import hzqr  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
VECTORS = ROOT / "testdata" / "codec-ad-vectors.json"


def _have():
    try:
        hzqr._aurgus(); hzqr._davinci()
        return True
    except RuntimeError:
        return False


def documents():
    """every test document that fits Aurgus, minified as the payload path does"""
    out = []
    for sub in ("catalogue", "holdout", "wild"):
        for f in sorted((ROOT / "testdata" / sub).glob("*.json")):
            body = hzqr.minify(json.loads(f.read_text()))
            if len(body.encode()) <= hzqr.AU_MAX:
                out.append((f"{sub}/{f.name}", body))
    return out


def make_vectors():
    rows = []
    for name, body in documents():
        row = {"document": name, "bytes": len(body.encode())}
        for k in ("A", "D"):
            text = hzqr.encode(body, None, k)
            row[k] = {"payload": text, "binary": hzqr.payload_to_binary(text).hex()}
        rows.append(row)
    return {"format": "codecs/FORMAT.md", "aurgusModelSet": hzqr.AU_CODEC["A"],
            "davinciModelSet": hzqr.DV_CODEC["D"], "vectors": rows}


@unittest.skipUnless(_have(), "run `make -C codecs` first")
class Aurgus(unittest.TestCase):
    def test_the_bytes_are_the_pinned_ones(self):
        self.assertEqual(make_vectors(), json.loads(VECTORS.read_text()))

    def test_every_vector_decodes_from_text_and_from_binary(self):
        for row in json.loads(VECTORS.read_text())["vectors"]:
            sub, name = row["document"].split("/")
            doc = json.loads((ROOT / "testdata" / sub / name).read_text())
            for k in ("A", "D"):
                self.assertEqual(hzqr.decode(row[k]["payload"]), doc)
                text = hzqr.payload_from_binary(bytes.fromhex(row[k]["binary"]))
                self.assertEqual(text, row[k]["payload"])

    def test_plain_text_goes_through_unchanged(self):
        for s in ("x", "Hello, world.\n", "a: 1\nb:\n  - 2\n", "<a b='1'>c</a>"):
            self.assertEqual(hzqr.decode(hzqr.encode(s, None, "A")), s)

    def test_a_profile_is_refused(self):
        prof = hzqr.Profile(ROOT / "catalog" / "profiles" / "42PPK3" / "profile.json",
                            offline=True)
        with self.assertRaisesRegex(ValueError, "takes no dictionary"):
            hzqr.compress(b"{}", "A", b"dictionary")
        with self.assertRaisesRegex(ValueError, "takes no dictionary"):
            hzqr.encode({"a": 1}, prof, "B", override="A")

    def test_more_than_8192_bytes_is_refused_not_repacked(self):
        with self.assertRaisesRegex(ValueError, "8192"):
            hzqr.compress(b"a" * 8193, "A")
        with self.assertRaisesRegex(ValueError, "8192"):
            hzqr.compress(b"", "A")
        self.assertEqual(hzqr.decompress(hzqr.compress(b"a" * 8192, "A"), "A"), b"a" * 8192)

    def test_the_model_set_the_letter_pins_is_the_one_the_build_has(self):
        got = subprocess.run([hzqr._aurgus(), "modelset"], capture_output=True)
        self.assertEqual(got.stdout.decode().strip(), str(hzqr.AU_CODEC["A"]))

    def test_a_wrong_model_set_is_refused_rather_than_packed(self):
        saved, exe = hzqr.AU_CODEC["A"], hzqr._AU_EXE
        try:
            hzqr.AU_CODEC["A"] = 99
            hzqr._AU_EXE = None
            with self.assertRaisesRegex(RuntimeError, "model set"):
                hzqr.compress(b"{}", "A")
        finally:
            hzqr.AU_CODEC["A"] = saved
            hzqr._AU_EXE = exe

    def test_noise_is_an_answer_or_an_error_never_a_crash(self):
        # The stream has no checksum, so noise may decode to noise; what it
        # may not do is take the process down or return more than 8192 bytes.
        for i in range(30):
            blob = bytes((i * 37 + j * 101) & 255 for j in range(5 + i * 7))
            try:
                out = hzqr.decompress(blob, "A")
            except ValueError:
                continue
            self.assertLessEqual(len(out), hzqr.AU_MAX)


@unittest.skipUnless(_have(), "run `make -C codecs` first")
class WrongPassword(unittest.TestCase):
    """A context mixer turns any bits into likely text, so decompression does
    not reject a wrong password the way brotli's does.  Without the two-byte
    check 18 of 180 wrong passwords were accepted with A.  With it, none of
    these may be - the chance of one slipping through 80 tries is 1 in 800."""

    DOC = {"ticketId": "TKT-2071", "seat": "14C", "from": "Luleå", "to": "Kiruna",
           "holder": "A. Lindqvist", "valid": "2027-03-05"}

    def test_no_wrong_password_opens_a_code(self):
        for k in ("A", "D"):
            payload = hzqr.encode_free(self.DOC, "RIGHTPASSWORD22", codec=k)
            self.assertEqual(hzqr.decode(payload, code="RIGHTPASSWORD22"), self.DOC)
            for i in range(40):
                with self.assertRaisesRegex(ValueError, "wrong password"):
                    hzqr.decode(payload, code=f"WRONGPASSWORD{i:02d}")

    def test_the_check_is_the_one_in_the_contract(self):
        self.assertEqual(hzqr._crc16(b"123456789"), 0x29B1)
        self.assertEqual(hzqr._sealed_stream(b"xy", b"123456789", "A"), b"xy\x29\xb1")
        self.assertEqual(hzqr._sealed_stream(b"xy", b"123456789", "D"), b"xy\x29\xb1")
        self.assertEqual(hzqr._sealed_stream(b"xy", b"123456789", "B"), b"xy")

    def test_the_binary_frame_carries_the_same_sealed_bytes(self):
        payload = hzqr.encode_free(self.DOC, "RIGHTPASSWORD22", codec="A")
        back = hzqr.payload_from_binary(hzqr.payload_to_binary(payload))
        self.assertEqual(hzqr.decode(back, code="RIGHTPASSWORD22"), self.DOC)


class BinaryFrame(unittest.TestCase):
    def test_every_packed_form_round_trips(self):
        for text in ("HZ1:PB:+8D VDL2", "HZ1:PZ:+8D VDL2", "HZ1:PD:+8D VDL2", "HZ1:PA:+8D VDL2",
                     "HZ1:FBAB2CD3:+8D VDL2", "HZ1:FAZZ99ZZ:+8D VDL2", "HZ1:FDAB2CD3:+8D VDL2"):
            b = hzqr.payload_to_binary(text)
            self.assertGreaterEqual(b[0], 0x80)
            self.assertEqual(hzqr.payload_from_binary(b), text)

    def test_the_markers_are_the_ones_in_the_contract(self):
        self.assertEqual(hzqr.payload_to_binary("HZ1:PA:+8D VDL2")[0], 0xA1)
        self.assertEqual(hzqr.payload_to_binary("HZ1:PB:+8D VDL2")[0], 0xB1)
        self.assertEqual(hzqr.payload_to_binary("HZ1:PZ:+8D VDL2")[0], 0xC1)
        self.assertEqual(hzqr.payload_to_binary("HZ1:PD:+8D VDL2")[0], 0xD2)
        self.assertEqual(hzqr.payload_to_binary("HZ1:FAAB2CD3:+8D VDL2")[:7], b"\xfaAB2CD3")

    def test_forms_without_a_frame_are_refused(self):
        for text in ("HZ1:RB42PPK3:+8D VDL2", "HZ1:EAB2CD3:+8D VDL2",
                     "HZ1:FB42PPK3.AB2CD3:+8D VDL2", "NOT A PAYLOAD"):
            with self.assertRaises(ValueError):
                hzqr.payload_to_binary(text)

    def test_damaged_frames_are_refused(self):
        for blob in (b"", b"\xa1", b"\x99abc", b"\xfaAB2", b"\xfaab2cd3xx", b"\xfaAB2CD3"):
            with self.assertRaises(ValueError):
                hzqr.payload_from_binary(blob)


if __name__ == "__main__":
    if "--emit-vectors" in sys.argv:
        VECTORS.write_text(json.dumps(make_vectors(), indent=1, ensure_ascii=False) + "\n")
        print(f"wrote {VECTORS.relative_to(ROOT)}")
        sys.exit(0)
    unittest.main()
