"""Open the stored encrypted payloads from Python, with no server at all.

The companion to server/payload-vectors.test.mjs. Together they are the only
cross-implementation check at the PAYLOAD layer: encrypt-vectors.json checks
the raw cipher, and everything else needs a running server.

The fetch-free vectors go through hzqr.decode() -- the real shipped entry
point, called exactly as a person would -- because for those there is nothing
to fetch and the claim worth proving is that the CLI reads them offline. The
fetched vectors are opened here by hand from the inlined key record, since
their record was deleted when the vector file was written; that is the whole
reason the material is in the file.

A disagreement between this and the Node side does not raise. It decrypts to
garbage and looks like a wrong password, which is why both exist.
"""

import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import encrypt  # noqa: E402
import hzqr  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
VECTORS = json.loads(
    (ROOT / "testdata" / "encrypted-payload-vectors.json").read_text())


def _unpack(plain, env):
    """Decompress and un-transform, exactly as a decoder must."""
    if not env.get("profile"):
        return hzqr.decompress(plain, env["codec"]).decode("utf8")
    local = hzqr.local_profile(env["profile"])
    assert local, f"profile {env['profile']} is not installed"
    prof = hzqr.Profile(local)
    raw = hzqr.decompress(plain, env["codec"],
                          prof.dictionary(env.get("dictVersion") or 1))
    packed = json.loads(raw)
    doc = hzqr.schema_decode(packed, prof.schema) if prof.schema else packed
    return json.dumps(doc, indent=2, ensure_ascii=False)


def _open_fetched(v, password):
    """A suite that would normally fetch a key record, opened from the
    record inlined in the vector."""
    m = hzqr._HZ1_E.match(v["payload"])
    assert m, v["payload"][:24]
    env = v["envelope"]
    version = env.get("dictVersion") or 0
    tweak = encrypt.build_tweak(
        v["suite"], m[1], env["codec"], env.get("profile") or "",
        f"dict-v{version}" if version else "", None)
    key = encrypt.derive_key(bytes.fromhex(v["material"]), m[1], password)
    pad = bytes.fromhex(v["pad"]) if v["pad"] else None
    plain = encrypt.open_(key, tweak, hzqr.base45_decode(m[2]), pad)
    return _unpack(plain, env)


def _open(v, password):
    if v["suite"] == "F":
        # The real entry point. No base, no network, no key store.
        out = hzqr.decode(v["payload"], code=password)
        return out if isinstance(out, str) else json.dumps(
            out, indent=2, ensure_ascii=False)
    return _open_fetched(v, password)


class PayloadVectors(unittest.TestCase):
    def test_file_is_what_it_claims(self):
        self.assertEqual(VECTORS["format"], "hzqr-encrypted-payload-vectors-1")
        self.assertGreaterEqual(len(VECTORS["vectors"]), 7)
        suites = {v["suite"] for v in VECTORS["vectors"]}
        for s in ("F", "L", "K", "P"):
            self.assertIn(s, suites, f"no vector for suite {s}")

    def test_every_vector_opens_offline(self):
        for v in VECTORS["vectors"]:
            with self.subTest(v["name"]):
                out = _open(v, v["password"])
                if v["expectedIsText"]:
                    self.assertEqual(out, v["expected"])
                else:
                    self.assertEqual(json.loads(out), json.loads(v["expected"]))

    def test_wrong_password_does_not_open_any_of_them(self):
        # Zero growth leaves no tag, so the document's own redundancy is what
        # rejects a wrong password: either decompression refuses the bytes,
        # or what comes out is not the document.
        for v in VECTORS["vectors"]:
            with self.subTest(v["name"]):
                try:
                    out = _open(v, v["password"] + "X")
                except Exception:
                    continue
                self.assertNotEqual(out, v["expected"],
                                    f"{v['name']}: a wrong password opened it")

    def test_fetch_free_vectors_carry_no_key_material(self):
        # The property, asserted rather than described: a fetch-free payload
        # has nothing stored anywhere, so there is nothing to lose, leak or
        # revoke. Its envelope is in its own header.
        for v in VECTORS["vectors"]:
            if v["suite"] != "F":
                continue
            with self.subTest(v["name"]):
                self.assertIsNone(v["keyId"])
                self.assertIsNone(v["material"])
                self.assertIsNone(v["envelope"])
                self.assertTrue(v["payload"].startswith("HZ1:F"))


if __name__ == "__main__":
    unittest.main()
