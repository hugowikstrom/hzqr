#!/usr/bin/env python3
"""Round-trip and refusal tests for the v2 codec. Run: python3 python/test_packed44.py"""
import json, os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from packed44 import (encode, decode, classify, MAX_ID, ID_BITS, RADIX, ALPHABET,
                      ID_PACKED_BROTLI, ID_PACKED_ZSTD, PERMANENT_MIN, PERMANENT_MAX,
                      EXPERIMENTAL_BIT)

PAYLOADS = [b"", b"\x00", b"\x00" * 40, b"\x00\x00\x01", bytes(range(256)),
            b"\xff" * 99, b"a", b"hello world", bytes([0]) + b"\xff" * 7]
IDS = [ID_PACKED_BROTLI, ID_PACKED_ZSTD, PERMANENT_MIN, PERMANENT_MIN + 1,
       1000, PERMANENT_MAX, EXPERIMENTAL_BIT, EXPERIMENTAL_BIT + 7, MAX_ID]

class RoundTrip(unittest.TestCase):
    def test_every_pair(self):
        for p in PAYLOADS:
            for i in IDS:
                back, pid = decode(encode(p, i))
                self.assertEqual(back, p, f"payload {len(p)} B, id {i}")
                self.assertEqual(pid, i)

    def test_leading_zero_bytes_survive(self):
        for n in range(1, 12):
            p = bytes(n) + b"\x7f"
            self.assertEqual(decode(encode(p, 300))[0], p)

    def test_alphabet_has_no_space(self):
        self.assertNotIn(" ", ALPHABET)
        self.assertEqual(RADIX, 44)
        for p in PAYLOADS:
            s = encode(p, 300)
            self.assertFalse(s.startswith(" ") or s.endswith(" "))

class Refusals(unittest.TestCase):
    def test_reserved_ids_refused(self):
        for i in (2, 3, 100, 255):
            with self.assertRaises(ValueError): decode(encode(b"x", i))

    def test_id_too_large(self):
        with self.assertRaises(ValueError): encode(b"x", MAX_ID + 1)

    def test_non_byte_aligned_refused(self):
        """A string whose value has a bit length that is not 24 + 8N + 1."""
        bad = 0
        for ch in encode(b"abc", 300): bad = bad * RADIX + ALPHABET.index(ch)
        bad >>= 3                                  # shift off three bits
        s, v = [], bad
        while v: v, r = divmod(v, RADIX); s.append(ALPHABET[r])
        with self.assertRaises(ValueError): decode("".join(reversed(s)))

    def test_foreign_character_refused(self):
        with self.assertRaises(ValueError): decode("ABC ")   # space is not ours
        with self.assertRaises(ValueError): decode("abc")    # lowercase is not ours

    def test_empty_refused(self):
        with self.assertRaises(ValueError): decode("")

class Classify(unittest.TestCase):
    def test_ranges(self):
        self.assertEqual(classify(0), "packed")
        self.assertEqual(classify(1), "packed")
        self.assertEqual(classify(2), "reserved")
        self.assertEqual(classify(255), "reserved")
        self.assertEqual(classify(256), "permanent")
        self.assertEqual(classify(PERMANENT_MAX), "permanent")
        self.assertEqual(classify(EXPERIMENTAL_BIT), "experimental")
        self.assertEqual(classify(MAX_ID), "experimental")

class Vectors(unittest.TestCase):
    """Emit the file the Node implementation must agree with, byte for byte."""
    def test_emit(self):
        out = [{"payloadHex": p.hex(), "id": i, "text": encode(p, i)}
               for p in PAYLOADS for i in IDS]
        path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                            "testdata", "packed44-vectors.json")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as fh: json.dump(out, fh, indent=1)
        self.assertEqual(len(out), len(PAYLOADS) * len(IDS))

if __name__ == "__main__":
    unittest.main(verbosity=2)
