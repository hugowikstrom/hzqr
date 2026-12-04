#!/usr/bin/env python3
"""hZqr-E1: length-preserving encryption for a QR payload.

    write:  M = Feistel(K_code, P)    then   C = M xor pad
    read:   P = Feistel_inverse(K_code, C xor pad)

WHY LENGTH-PRESERVING
A QR code's capacity is the binding constraint, so the requirement was that
encrypting must not make the payload longer. Zero expansion forces a cipher
that is a permutation of the message space, which over a variable-length
message means a wide-block tweakable PRP. There is no third option: an
authentication tag, a transmitted nonce and a wrapped key all cost bytes.

WHY A FEISTEL NETWORK AND NOT AES
HMAC-SHA256 is the only keyed primitive present in Python's stdlib, Node's
node:crypto, Android's javax.crypto.Mac and a short portable C++ file. Python
has no AES at all, which rules out HCTR2 and EME2 (they also need GF(2^128)
arithmetic) and the NIST FF1/FF3 constructions. Selecting the primitive on the
weakest implementation is what keeps four implementations in agreement -- and
a silent disagreement here does not fail loudly, it decrypts to garbage.

WHY FOUR ROUNDS
Luby-Rackoff: three rounds give a PRP secure under chosen plaintext, four give
a strong PRP, secure under chosen ciphertext. A printed code can be
photographed and modified, so four.

WHY THE PAD IS SEPARATE AND OPTIONAL
A pad as long as the payload, used once, is information-theoretically
unbreakable (Shannon 1949) and costs nothing in length -- it is the right
outer layer. But it is perfectly MALLEABLE: flipping a ciphertext bit flips
exactly that plaintext bit, so an attacker who cannot read a prescription can
still change a dose, and measured over 293 real documents the decompressor
accepted 90 of 293 single-bit flips. The inner permutation removes that for
free: any change then randomises the whole document, and the plaintext's own
structure rejects it (0 of 293). So the pad is for secrecy and the permutation
is for diffusion, and neither substitutes for the other.

The pad must be measured in BITS, not symbols. An alphabet of 32 symbols
carries 5 bits each, so a 504-byte payload needs 807 symbols and not 504 --
one symbol per byte supplies 2520 of the 4032 bits needed and leaves three
bits of every byte in the clear. That is not a one-time pad, it is a broken
cipher, and it is the easiest way to get this wrong.

WHAT THIS DOES NOT PROVIDE
No authentication and no issuer signature: anyone holding the key can mint a
code that decodes perfectly. That is inherent to zero growth, and it is what
suite C (RSA-PSS over the payload) exists to fix by paying for the bytes.
Tamper DETECTION here rests on the plaintext's own redundancy, measured at
about 15 bits for brotli -- and QR's own Reed-Solomon already covers accidental
damage, so that redundancy guards something that was not the problem.
"""
import hashlib
import hmac
import json
import os
import sys
import unicodedata

VERSION = 1
LABEL = b"hZqr/enc/1"

# Below this the Luby-Rackoff bound degrades: at 16 bytes the half-width is 64
# bits. A 16-byte brotli output is a near-empty document, so refusing costs
# nothing real -- and padding up to a floor would need a length field, which is
# growth, which is the one thing this module exists to avoid.
MIN_BYTES = 16
# The round function's block counter is one byte, so a half-block is at most
# 255 * 32 = 8160 bytes; past that the counter cannot be written. Far above
# anything a QR code holds (2,953 bytes), and refused by name rather than by
# whatever error bytes([i, 256]) happens to raise.
MAX_BYTES = 2 * 255 * 32

# Frozen per suite, FOREVER. Bumping N would silently break every code already
# printed, because the key would differ and the failure is "does not decode".
# These are never configurable and never on the wire.
SCRYPT_N = 1 << 15
SCRYPT_R = 8
SCRYPT_P = 1
SCRYPT_MAXMEM = 128 * SCRYPT_R * SCRYPT_N * 2 + (1 << 20)

ROUNDS = 4

WHITESPACE = " \t\n\r\x0b\x0c"


def _u16be(n):
    return n.to_bytes(2, "big")


def _u32be(n):
    return n.to_bytes(4, "big")


def build_tweak(suite, key_id, codec, profile_id, transform, dict_hash):
    """Everything about the envelope, bound into the cipher at zero cost.

    The tweak is not transmitted -- both sides know it from the key record --
    so binding the suite, codec, profile and dictionary into it makes
    relabelling an encrypted payload as a different profile yield garbage.
    The whole header then behaves as associated data without costing a byte.
    """
    parts = [
        bytes([VERSION]),
        suite.encode("ascii"),
        key_id.encode("ascii"),
        codec.encode("ascii"),
        profile_id.encode("ascii"),
        (transform or "").encode("ascii"),
        bytes.fromhex(dict_hash) if dict_hash else b"",
    ]
    out = bytearray()
    for p in parts:
        out += _u16be(len(p)) + p
    return bytes(out)


def derive_key(key_material, key_id, code=None):
    """The inner permutation's key.

    The salt is DERIVED FROM THE SECRET, not transmitted and not public. That
    is strictly better than a public salt: without key_material there is no
    precomputation and no rainbow table at all. Including key_id makes it
    per-code.

    With no code the key still comes from key_material, so the permutation --
    and with it the tamper diffusion the pad alone does not provide -- is
    always present. The code is optional; the permutation is not.
    """
    salt = hmac.new(key_material, LABEL + b"/salt" + key_id.encode("ascii"),
                    hashlib.sha256).digest()[:16]
    if code:
        # An explicit set, not str.strip()/String.trim(): those do not remove
        # the same characters (Python strips \x1c-\x1f, JS does not), and a
        # code that derives a different key in two implementations fails as
        # "wrong code" rather than as a bug.
        normalised = unicodedata.normalize("NFKC", code)
        normalised = normalised.strip(WHITESPACE).encode("utf-8")
        k_code = hashlib.scrypt(normalised, salt=salt, n=SCRYPT_N, r=SCRYPT_R,
                                p=SCRYPT_P, dklen=32, maxmem=SCRYPT_MAXMEM)
    else:
        k_code = hmac.new(key_material, LABEL + b"/nocode", hashlib.sha256).digest()
    return hmac.new(key_material, LABEL + b"/key" + k_code, hashlib.sha256).digest()


# ------------------------------------------------------------------ suite S
#
# The server holds the lock. A reader computes x from the password, the
# server -- and only the server -- turns x into y with a secret that never
# leaves it, and the reader derives the key from y. So a password cannot be
# tested without asking, and the server counts the asking. See
# server/encrypt.mjs for the reasoning; these four MUST match it byte for byte.

def assist_input(code, salt):
    """x: what a reader sends to be unlocked. The salt is public, per key."""
    if not code:
        raise ValueError("suite S has no meaning without a password")
    normalised = unicodedata.normalize("NFKC", code).strip(WHITESPACE).encode("utf8")
    return hashlib.scrypt(normalised, salt=salt, n=SCRYPT_N, r=SCRYPT_R,
                          p=SCRYPT_P, dklen=32, maxmem=SCRYPT_MAXMEM)


def assist_answer(secret, key_id, x):
    """y: the server's half. Whoever can evaluate this can test a guess."""
    return hmac.new(secret, LABEL + b"/assist" + key_id.encode("ascii") + x,
                    hashlib.sha256).digest()


def assist_key(y):
    return hmac.new(y, LABEL + b"/key-assist", hashlib.sha256).digest()


def assist_verifier(y):
    return hmac.new(y, LABEL + b"/verify", hashlib.sha256).digest()


def derive_profile_key(code, profile_id="", dict_version=0):
    """The fetch-free suite's expensive step, run once per profile.

    The password is entered into the reader ONCE PER PROFILE, so scrypt's
    salt is the profile and the per-code salt from the wire keys the
    individual code with a cheap HMAC (derive_code_key). A reader runs this
    once, caches the 32 bytes, and every later scan is one HMAC.

    A shared scrypt salt per profile is not a weakening: every code of a
    profile shares one password anyway, so breaking one already breaks all of
    them. The password's entropy and scrypt's cost remain the whole defence.

    Nothing here comes from a server -- paper plus password, offline.

    MUST match server/encrypt.mjs deriveProfileKey byte for byte.
    """
    if not code:
        raise ValueError("the fetch-free suite has no secret but the password")
    salt = hmac.new(LABEL + b"/salt-free",
                    profile_id.encode("ascii") + _u16be(dict_version),
                    hashlib.sha256).digest()[:16]
    normalised = unicodedata.normalize("NFKC", code).strip(WHITESPACE).encode("utf8")
    return hashlib.scrypt(normalised, salt=salt, n=SCRYPT_N, r=SCRYPT_R,
                          p=SCRYPT_P, dklen=32, maxmem=SCRYPT_MAXMEM)


def derive_code_key(profile_key, salt):
    """Per code, from the cached per-profile key. One HMAC."""
    return hmac.new(profile_key, LABEL + b"/key-free" + salt.encode("ascii"),
                    hashlib.sha256).digest()


def _prf(k_msg, i, x, out_len):
    """Round function. Deliberately UNCHAINED.

    Each block is keyed on [i, j] || X rather than on the previous block.
    Chaining would be equally sound and harder to reimplement identically in
    four languages. The single-byte counter caps output at 8160 bytes, well
    above the largest half-block a QR code can hold (1477).
    """
    out = bytearray()
    j = 1
    while len(out) < out_len:
        out += hmac.new(k_msg, bytes([i, j]) + x, hashlib.sha256).digest()
        j += 1
    return bytes(out[:out_len])


def _xor(a, b):
    return bytes(x ^ y for x, y in zip(a, b))


def _feistel(key, tweak, data, decrypt=False):
    n = len(data)
    if n < MIN_BYTES:
        raise ValueError(f"hZqr-E1 refuses payloads under {MIN_BYTES} bytes, got {n}")
    if n > MAX_BYTES:
        raise ValueError(f"hZqr-E1 refuses payloads over {MAX_BYTES} bytes, got {n}")
    k_msg = hmac.new(key, LABEL + _u16be(len(tweak)) + tweak + _u32be(n),
                     hashlib.sha256).digest()
    a = n >> 1
    b = n - a
    # L and R keep FIXED widths and the rounds alternate which side is
    # modified. Do NOT swap halves: with a != b swapping makes the two
    # directions asymmetric, and that is the classic place four
    # implementations silently diverge.
    left = data[:a]
    right = data[a:]
    rounds = range(ROUNDS - 1, -1, -1) if decrypt else range(ROUNDS)
    for i in rounds:
        if i % 2 == 0:
            left = _xor(left, _prf(k_msg, i, right, a))
        else:
            right = _xor(right, _prf(k_msg, i, left, b))
    return left + right


def seal(key, tweak, plaintext, pad=None):
    """Encrypt. The permutation first, then the pad, so the wire carries the pad."""
    out = _feistel(key, tweak, plaintext)
    if pad is not None:
        if len(pad) < len(out):
            raise ValueError(
                f"pad is {len(pad)} bytes for a {len(out)}-byte payload: a pad "
                "shorter than the message is not a one-time pad but a break")
        out = _xor(out, pad[:len(out)])
    return out


def open_(key, tweak, ciphertext, pad=None):
    """Decrypt. Exactly the inverse, in the opposite order."""
    data = ciphertext
    if pad is not None:
        if len(pad) < len(data):
            raise ValueError("pad shorter than the ciphertext")
        data = _xor(data, pad[:len(data)])
    return _feistel(key, tweak, data, decrypt=True)


# --- vectors ---------------------------------------------------------------
# Python emits, Node asserts. The two MUST agree byte for byte; a disagreement
# here decrypts to garbage rather than failing, which is why this file is the
# oracle and not merely one of two implementations.

VECTOR_LENGTHS = [16, 17, 31, 32, 63, 64, 503, 504, 1477, 2953]


def _emit_vectors(path):
    key = bytes(range(32))
    tweak = build_tweak("P", "ABCDE", "B", "00008421", "json-shape-v2",
                        "00" * 32)
    vectors = []
    for n in VECTOR_LENGTHS:
        # deterministic, implementation-independent plaintext
        plain = bytes((i * 37 + 11) % 256 for i in range(n))
        cipher = seal(key, tweak, plain)
        assert open_(key, tweak, cipher) == plain
        assert len(cipher) == n, "hZqr-E1 must not change the length"
        vectors.append({
            "n": n,
            "plaintext": plain.hex(),
            "ciphertext": cipher.hex(),
        })

    pad = bytes((i * 131 + 7) % 256 for i in range(2953))
    padded = []
    for n in (16, 504, 2953):
        plain = bytes((i * 37 + 11) % 256 for i in range(n))
        cipher = seal(key, tweak, plain, pad=pad)
        assert open_(key, tweak, cipher, pad=pad) == plain
        padded.append({"n": n, "plaintext": plain.hex(), "ciphertext": cipher.hex()})

    derivations = []
    for code in (None, "0123456789ABC", "  hello world  "):
        derivations.append({
            "code": code,
            "key": derive_key(b"fetched-key-material-32-bytes!!!", "ABCDE",
                              code).hex(),
        })

    assist = []
    for code in ("0123456789ABCDEF", "  korrekt häst batteri  ", "ﬁ"):
        salt = bytes(range(16, 32))
        secret = b"server-secret-never-leaves-32-b!"
        x = assist_input(code, salt)
        y = assist_answer(secret, "ABCDEF", x)
        assist.append({"code": code, "salt": salt.hex(), "secret": secret.hex(),
                       "keyId": "ABCDEF", "x": x.hex(), "y": y.hex(),
                       "key": assist_key(y).hex(),
                       "verifier": assist_verifier(y).hex()})

    doc = {
        "format": "hzqr-encrypt-vectors-1",
        "note": ("Python emits, Node asserts. hZqr-E1 is a 4-round unbalanced "
                 "Feistel with HMAC-SHA256; the pad is the optional outer "
                 "layer. Lengths are preserved exactly."),
        "version": VERSION,
        "rounds": ROUNDS,
        "minBytes": MIN_BYTES,
        "scrypt": {"n": SCRYPT_N, "r": SCRYPT_R, "p": SCRYPT_P},
        "key": key.hex(),
        "tweak": tweak.hex(),
        "pad": pad.hex(),
        "vectors": vectors,
        "withPad": padded,
        "derivations": derivations,
        "assist": assist,
    }
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(doc, fh, indent=1, sort_keys=True)
        fh.write("\n")
    return doc


if __name__ == "__main__":
    if "--emit-vectors" in sys.argv:
        here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        out = os.path.join(here, "testdata", "encrypt-vectors.json")
        doc = _emit_vectors(out)
        print(f"wrote {out}: {len(doc['vectors'])} vectors, "
              f"{len(doc['withPad'])} with a pad, "
              f"{len(doc['derivations'])} derivations")
    else:
        print(__doc__)
