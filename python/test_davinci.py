"""Codec D: DaVinci, with the catalogue's own dictionaries.

What is worth proving here is not that it compresses - that is measured, not
asserted - but that the two ways of getting it WRONG are refused.

A context-mixing stream is decodable only by the exact model stack that
produced it, and a printed QR code has to decode forever. So the letter D
pins model set 2, the build is asked which set it has, and a mismatch must be
refused rather than producing a payload nothing can read back. The same
discipline already governs the dictionaries, for the same reason.

The other failure is quieter: raw mode carries no magic, no version and no
checksum, because every one of those is something hZqr's header already
says. That makes a length read out of a scanned symbol attacker-chosen, so
the limit is passed in rather than trusted.

Skipped, not failed, where the binary is absent: codec D is not part of any
catalogue profile, so the rest of hZqr does not depend on it.
"""

import json
import os
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import hzqr  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
PROF = ROOT / "catalog" / "profiles"


def _exe():
    return (os.environ.get("HZQR_DAVINCI") or hzqr._built("davinci")
            or shutil.which("davinci"))


@unittest.skipUnless(_exe(), "the davinci binary is not available")
class DaVinciCodec(unittest.TestCase):
    PROFILE = "42PPK3"

    def setUp(self):
        self.dict = (PROF / self.PROFILE / "dict-v1.bin").read_bytes()
        doc = (ROOT / "testdata" / "holdout" / "product-specs-de.json")
        self.body = hzqr.minify(json.loads(doc.read_text())).encode()

    def test_round_trip_with_a_dictionary(self):
        p = hzqr.compress(self.body, "D", self.dict)
        self.assertEqual(hzqr.decompress(p, "D", self.dict), self.body)

    def test_round_trip_without_a_dictionary(self):
        p = hzqr.compress(self.body, "D")
        self.assertEqual(hzqr.decompress(p, "D"), self.body)

    def test_the_wrong_dictionary_does_not_return_the_wrong_document(self):
        """It may refuse or it may return nonsense; what it must never do is
        return the document, because that would mean the dictionary was not
        actually used and the measurement was of something else."""
        other = (PROF / "T5W4LP" / "dict-v1.bin").read_bytes()
        p = hzqr.compress(self.body, "D", self.dict)
        try:
            got = hzqr.decompress(p, "D", other)
        except ValueError:
            return
        self.assertNotEqual(got, self.body)

    def test_the_payload_header_names_the_codec(self):
        prof = hzqr.Profile(PROF / self.PROFILE / "profile.json", offline=True)
        doc = json.loads(
            (ROOT / "testdata" / "holdout" / "product-specs-de.json").read_text())
        payload = hzqr.encode(doc, prof, override="D")
        self.assertTrue(payload.startswith(f"HZ1:RD{self.PROFILE}"))
        self.assertEqual(hzqr.decode(payload, profile=prof, offline=True), doc)

    def test_a_profile_keeps_its_own_letter_when_nothing_overrides_it(self):
        prof = hzqr.Profile(PROF / self.PROFILE / "profile.json", offline=True)
        doc = json.loads(
            (ROOT / "testdata" / "holdout" / "product-specs-de.json").read_text())
        self.assertTrue(hzqr.encode(doc, prof).startswith(f"HZ1:R{prof.codec}"))

    def test_the_model_set_the_letter_pins_is_the_one_the_build_has(self):
        got = subprocess.run([_exe(), "modelset"], capture_output=True,
                             check=True).stdout.decode().strip()
        self.assertEqual(
            got, str(hzqr.DV_CODEC["D"]),
            "letter D pins a model set this build does not have; it needs a "
            "new letter, not a new meaning for D")

    def test_a_wrong_model_set_is_refused_rather_than_packed(self):
        """The guard, exercised with a stand-in that reports another set."""
        import tempfile
        with tempfile.TemporaryDirectory() as t:
            fake = Path(t) / "davinci"
            fake.write_text("#!/bin/sh\nexit 0\n")   # no `modelset` answer
            fake.chmod(0o755)
            old_exe, old_env = hzqr._DV_EXE, os.environ.get("HZQR_DAVINCI")
            hzqr._DV_EXE = None
            os.environ["HZQR_DAVINCI"] = str(fake)
            try:
                with self.assertRaises(RuntimeError):
                    hzqr.compress(self.body, "D", self.dict)
            finally:
                hzqr._DV_EXE = old_exe
                if old_env is None:
                    os.environ.pop("HZQR_DAVINCI", None)
                else:
                    os.environ["HZQR_DAVINCI"] = old_env

    def test_noise_does_not_decide_how_much_memory_to_ask_for(self):
        """Raw mode has no header: 200 bytes of noise declare any length they
        like, and the limit is what stops the decoder from obeying."""
        for i in range(8):
            noise = os.urandom(200)
            try:
                got = hzqr.decompress(noise, "D", self.dict)
            except ValueError:
                continue
            self.assertLess(len(got), 1 << 20)

    def test_an_encrypted_code_refuses_the_override(self):
        """The codec letter is part of the key-derivation tweak, which is
        built where this override is not visible; a mismatch there decrypts to
        garbage and reads as a mistyped password."""
        src = (ROOT / "python" / "hzqr.py").read_text()
        self.assertIn("--codec cannot be overridden for an encrypted code", src)


if __name__ == "__main__":
    unittest.main(verbosity=2)
