#!/usr/bin/env python3
"""hZqr-E1: the properties the design rests on, asserted rather than argued.

Run: python3 python/test_encrypt.py -q

The cross-implementation half lives in server/encrypt.test.mjs, which asserts
testdata/encrypt-vectors.json that this module emits. Here we assert the
properties: zero growth, avalanche, and -- the one that decides the design --
that tampering is actually rejected where a bare pad would let it through.
"""
import glob
import os
import secrets
import shutil
import subprocess
import tempfile
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import encrypt as E

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KEY = bytes(range(32))
TWEAK = E.build_tweak("P", "ABCDE", "B", "00008421", "json-shape-v2", "00" * 32)


class Codec(unittest.TestCase):
    def test_zero_growth(self):
        """The binding requirement. If this fails the feature is pointless."""
        n = E.MIN_BYTES
        while n <= 2953:
            p = secrets.token_bytes(n)
            self.assertEqual(len(E.seal(KEY, TWEAK, p)), n)
            n = n + 1 if n < 64 else int(n * 1.7)

    def test_round_trip_odd_and_even(self):
        """Odd lengths are the half-width trap: with a != n - a, swapping
        halves makes the two directions asymmetric."""
        for n in range(E.MIN_BYTES, 300):
            p = secrets.token_bytes(n)
            self.assertEqual(E.open_(KEY, TWEAK, E.seal(KEY, TWEAK, p)), p)

    def test_refuses_short_payload(self):
        for n in (0, 1, 15):
            with self.assertRaises(ValueError):
                E.seal(KEY, TWEAK, secrets.token_bytes(n))
        E.seal(KEY, TWEAK, secrets.token_bytes(16))

    def test_refuses_what_the_block_counter_cannot_number(self):
        # One byte of counter: 255 blocks per half, 16320 bytes in all. The
        # edge must work and one byte past it must be refused BY NAME -- it
        # used to surface as "bytes must be in range(0, 256)".
        edge = os.urandom(E.MAX_BYTES)
        self.assertEqual(E.open_(KEY, TWEAK, E.seal(KEY, TWEAK, edge)), edge)
        with self.assertRaisesRegex(ValueError, "over 16320 bytes"):
            E.seal(KEY, TWEAK, os.urandom(E.MAX_BYTES + 1))

    def test_refuses_short_pad(self):
        """A pad of one 5-bit symbol per payload byte covers 2520 of 4032 bits
        and leaves three bits of every byte in the clear."""
        with self.assertRaises(ValueError):
            E.seal(KEY, TWEAK, secrets.token_bytes(504), pad=secrets.token_bytes(503))

    def test_tweak_is_binding(self):
        p = secrets.token_bytes(504)
        c = E.seal(KEY, TWEAK, p)
        other = E.build_tweak("P", "ABCDE", "Z", "00008421", "json-shape-v2", "00" * 32)
        self.assertNotEqual(E.open_(KEY, other, c), p)

    def test_avalanche(self):
        n = 504
        p = secrets.token_bytes(n)
        c = E.seal(KEY, TWEAK, p)
        for trial in range(24):
            t = bytearray(c)
            t[trial * 17 % n] ^= 1 << (trial % 8)
            back = E.open_(KEY, TWEAK, bytes(t))
            same = sum(1 for i in range(n) if back[i] == p[i])
            # A byte matching by chance is Binomial(n, 1/256): mean 1.97,
            # sd 1.40 at n=504, so a 99% bound sits INSIDE the noise and
            # flakes. 95% is 25 coincidences, far outside it -- while a
            # stream cipher, the thing this test exists to tell us apart
            # from, would change exactly one byte.
            self.assertGreater(n - same, n * 0.95)

    def test_pad_reuse_does_not_reveal_the_plaintext_xor(self):
        """A bare pad hands over C1^C2 == P1^P2 if it is ever reused. The
        inner permutation is insurance against the operator's worst mistake."""
        pad = secrets.token_bytes(504)
        p1, p2 = secrets.token_bytes(504), secrets.token_bytes(504)
        c1 = E.seal(KEY, TWEAK, p1, pad=pad)
        c2 = E.seal(KEY, TWEAK, p2, pad=pad)
        self.assertNotEqual(bytes(a ^ b for a, b in zip(c1, c2)),
                            bytes(a ^ b for a, b in zip(p1, p2)))


class Tampering(unittest.TestCase):
    """The regression that decides pad-only against pad-plus-permutation.

    A one-time pad is unbreakable but perfectly malleable: a flipped
    ciphertext bit flips exactly that plaintext bit, so the document
    decompresses as a NEARLY CORRECT document with one bit changed -- a dose
    of 10 becoming 11. Measured over 293 real documents the decompressor
    accepted 90 of 293. The permutation accepted 0. That gap is the reason the
    construction has two layers, so it is a test and not a note.
    """

    @classmethod
    def setUpClass(cls):
        cls.docs = []
        for p in sorted(glob.glob(os.path.join(ROOT, "catalog/documents/*.json")))[:120]:
            if 400 <= os.path.getsize(p) <= 20000:
                with open(p, "rb") as fh:
                    cls.docs.append(fh.read())
        if not cls.docs:
            raise unittest.SkipTest("no corpus in catalog/documents/")
        cls.tmp = tempfile.mkdtemp(prefix="hzqr-test-")
        cls.dict_path = os.path.join(cls.tmp, "dict.bin")
        with open(cls.dict_path, "wb") as fh:
            fh.write(b"\n".join(cls.docs[:60])[:32768])

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def _brotli(self, data, decompress=False):
        args = (["brotli", "-d"] if decompress else ["brotli", "-q", "11"]) + \
               ["-D", self.dict_path, "-c", "-"]
        r = subprocess.run(args, input=data, capture_output=True)
        return r.stdout if r.returncode == 0 else None

    def test_single_bit_flip_is_rejected(self):
        pad = secrets.token_bytes(4096)
        accepted = {"pad_only": 0, "both": 0}
        tried = 0
        for i, doc in enumerate(self.docs[:60]):
            body = self._brotli(doc)
            if not body or len(body) < E.MIN_BYTES:
                continue
            tried += 1
            pos, bit = (i * 7) % len(body), i % 8

            bare = bytearray(x ^ y for x, y in zip(body, pad))
            bare[pos] ^= 1 << bit
            if self._brotli(bytes(x ^ y for x, y in zip(bare, pad)),
                            decompress=True) is not None:
                accepted["pad_only"] += 1

            sealed = bytearray(E.seal(KEY, TWEAK, body, pad=pad))
            sealed[pos] ^= 1 << bit
            if self._brotli(E.open_(KEY, TWEAK, bytes(sealed), pad=pad),
                            decompress=True) is not None:
                accepted["both"] += 1

        self.assertGreater(tried, 20, "corpus too small to mean anything")
        # The permutation must reject every one of them. The bare pad is
        # expected to let some through -- that is the finding, and if it ever
        # stops letting them through the test has stopped testing anything.
        self.assertEqual(accepted["both"], 0,
                         f"permutation accepted {accepted['both']}/{tried} tampered codes")
        print(f"\n    tampered codes accepted: pad alone "
              f"{accepted['pad_only']}/{tried}, pad+permutation "
              f"{accepted['both']}/{tried}")


if __name__ == "__main__":
    unittest.main()
