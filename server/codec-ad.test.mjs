// Codec letters A (Aurgus) and D (DaVinci), and the binary frame.
//
// Both codecs are context mixers: a stream is readable only by the exact
// model that wrote it. testdata/codec-ad-vectors.json is what Python wrote
// with model set 1 (Aurgus) and model set 2 (DaVinci) for every test
// document, and this asserts that the programs this server runs read those
// streams and write THE SAME BYTES back. If they ever do not, a code printed
// from one implementation is unreadable in another, and nothing else would
// say so until someone scanned it.
//
// The comparison is on the codec's bytes, not on the documents: Python and
// JavaScript serialise 1240.0 differently, which is a difference in what is
// packed, not in how.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compress, decompress, haveCodec, payloadToBinary, payloadFromBinary,
         PACKED_CODECS, AURGUS_MAX, crc16, sealedStream, openStream } from "./codec.mjs";
import { base45Decode, base45Encode } from "./base45.mjs";

const V = JSON.parse(readFileSync(new URL("../testdata/codec-ad-vectors.json", import.meta.url)));
const built = haveCodec("A") && haveCodec("D");
const opt = { skip: built ? false : "run `make -C codecs` first" };

test("the vectors are for the model sets this server runs", opt, () => {
  assert.equal(V.aurgusModelSet, 1);
  assert.equal(V.davinciModelSet, 2);
  assert.ok(V.vectors.length >= 20);
});

test("every stream decodes, and packs again to the same bytes", opt, async () => {
  for (const row of V.vectors)
    for (const k of ["A", "D"]) {
      const m = row[k].payload.match(/^HZ1:P([AD]):(.+)$/s);
      assert.equal(m[1], k);
      const stream = base45Decode(m[2]);
      const body = await decompress(stream, k);
      assert.equal(body.length, row.bytes, `${row.document} ${k}`);
      JSON.parse(body.toString("utf8"));
      assert.deepEqual(await compress(body, k), stream, `${row.document} ${k}: other bytes`);
    }
});

test("the binary frame is the text payload, re-packaged and nothing else", () => {
  for (const row of V.vectors)
    for (const k of ["A", "D"]) {
      const frame = payloadToBinary(row[k].payload);
      assert.equal(frame.toString("hex"), row[k].binary);
      assert.equal(payloadFromBinary(frame), row[k].payload);
    }
  const body = base45Encode(Buffer.from("hello"));
  const markers = { A: 0xa1, B: 0xb1, Z: 0xc1, D: 0xd2 };
  for (const k of PACKED_CODECS) {
    const p = `HZ1:P${k}:${body}`, f = `HZ1:F${k}AB2CD3:${body}`;
    assert.equal(payloadToBinary(p)[0], markers[k]);
    assert.equal(payloadFromBinary(payloadToBinary(p)), p);
    assert.equal(payloadFromBinary(payloadToBinary(f)), f);
    assert.equal(payloadToBinary(f).subarray(1, 7).toString(), "AB2CD3");
  }
});

test("forms without a frame, and damaged frames, are refused", () => {
  const body = base45Encode(Buffer.from("hello"));
  for (const p of [`HZ1:RB42PPK3:${body}`, `HZ1:EAB2CD3:${body}`, `HZ1:FB42PPK3.AB2CD3:${body}`, "hello"])
    assert.equal(payloadToBinary(p), null);
  for (const hex of ["", "a1", "99616263", "fa414232", "fa61623263643378", "fa414232434433"])
    assert.throws(() => payloadFromBinary(Buffer.from(hex, "hex")));
});

test("Aurgus refuses a dictionary and anything over 8192 bytes", opt, async () => {
  await assert.rejects(compress(Buffer.from("{}"), "A", "/dev/null"), /no dictionary/);
  await assert.rejects(compress(Buffer.alloc(AURGUS_MAX + 1, 97), "A"), /8192/);
  await assert.rejects(compress(Buffer.alloc(0), "A"), /8192/);
  const max = Buffer.alloc(AURGUS_MAX, 97);
  assert.deepEqual(await decompress(await compress(max, "A"), "A"), max);
});

test("DaVinci with a dictionary: the profile dictionary primes it", opt, async () => {
  const dict = new URL("../catalog/profiles/42PPK3/dict-v1.bin", import.meta.url).pathname;
  const doc = Buffer.from(JSON.stringify({ name: "x", items: [1, 2, 3] }));
  const packed = await compress(doc, "D", dict);
  assert.deepEqual(await decompress(packed, "D", dict), doc);
});

test("under encryption A and D carry a two-byte check, B and Z do not", opt, async () => {
  assert.equal(crc16(Buffer.from("123456789")), 0x29b1);
  const raw = Buffer.from(JSON.stringify({ ticketId: "TKT-2071", seat: "14C" }));
  for (const k of ["A", "D"]) {
    const stream = await compress(raw, k);
    const sealed = sealedStream(stream, raw, k);
    assert.equal(sealed.length, stream.length + 2);
    assert.deepEqual(await openStream(sealed, k), raw);
    // Any other plaintext of the same length is what a wrong key produces.
    let accepted = 0;
    for (let i = 1; i <= 60; i += 1) {
      const noise = Buffer.from(sealed.map((b, j) => b ^ ((i * 73 + j * 151) & 255)));
      try { await openStream(noise, k); accepted += 1; } catch { /* refused */ }
    }
    assert.equal(accepted, 0, `codec ${k} accepted ${accepted} of 60 noise plaintexts`);
  }
  const b = await compress(raw, "B");
  assert.deepEqual(sealedStream(b, raw, "B"), b);
});
