// The v2 codec, and the cross-implementation agreement that matters most.
// Run: node --test server/packed44.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { encode, decode, classify, ALPHABET, MAX_ID, PERMANENT_MIN, PERMANENT_MAX,
         EXPERIMENTAL_BIT } from "./packed44.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PAYLOADS = [Buffer.alloc(0), Buffer.from([0]), Buffer.alloc(40),
  Buffer.from([0, 0, 1]), Buffer.from(Array.from({length: 256}, (_, i) => i)),
  Buffer.alloc(99, 0xff), Buffer.from("a"), Buffer.from("hello world"),
  Buffer.concat([Buffer.from([0]), Buffer.alloc(7, 0xff)])];
const IDS = [0, 1, PERMANENT_MIN, PERMANENT_MIN + 1, 1000, PERMANENT_MAX,
             EXPERIMENTAL_BIT, EXPERIMENTAL_BIT + 7, MAX_ID];

test("round-trips every payload against every id", () => {
  for (const p of PAYLOADS) for (const i of IDS) {
    const { payload, id } = decode(encode(p, i));
    assert.deepEqual(payload, p, `payload ${p.length} B, id ${i}`);
    assert.equal(id, i);
  }
});

test("leading zero bytes survive", () => {
  for (let n = 1; n < 12; n++) {
    const p = Buffer.concat([Buffer.alloc(n), Buffer.from([0x7f])]);
    assert.deepEqual(decode(encode(p, 300)).payload, p);
  }
});

test("the alphabet has no space, so no payload starts or ends with one", () => {
  assert.equal(ALPHABET.includes(" "), false);
  assert.equal(ALPHABET.length, 44);
  for (const p of PAYLOADS) {
    const s = encode(p, 300);
    assert.equal(s.startsWith(" ") || s.endsWith(" "), false);
  }
});

test("reserved ids are refused on decode", () => {
  for (const i of [2, 3, 100, 255])
    assert.throws(() => decode(encode(Buffer.from("x"), i)), /reserved/);
});

test("an id that does not fit 24 bits is refused on encode", () => {
  assert.throws(() => encode(Buffer.from("x"), MAX_ID + 1), /24 bits/);
});

test("a value whose bit length is not 24 + 8N + 1 is refused", () => {
  const RAD = BigInt(ALPHABET.length);
  let v = 0n;
  for (const ch of encode(Buffer.from("abc"), 300)) v = v * RAD + BigInt(ALPHABET.indexOf(ch));
  v >>= 3n;
  let s = "";
  while (v) { s = ALPHABET[Number(v % RAD)] + s; v /= RAD; }
  assert.throws(() => decode(s), /whole number of bytes/);
});

test("characters outside the alphabet are refused", () => {
  assert.throws(() => decode("ABC "), /alphabet/);
  assert.throws(() => decode("abc"), /alphabet/);
});

test("the empty string is refused", () => {
  assert.throws(() => decode(""), /empty/);
});

test("id ranges classify as specified", () => {
  assert.equal(classify(0), "packed");
  assert.equal(classify(1), "packed");
  assert.equal(classify(2), "reserved");
  assert.equal(classify(255), "reserved");
  assert.equal(classify(256), "permanent");
  assert.equal(classify(PERMANENT_MAX), "permanent");
  assert.equal(classify(EXPERIMENTAL_BIT), "experimental");
  assert.equal(classify(MAX_ID), "experimental");
});

test("agrees with the Python implementation byte for byte", () => {
  const file = path.join(ROOT, "testdata", "packed44-vectors.json");
  const vectors = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.ok(vectors.length >= 81, "vector file looks truncated");
  for (const v of vectors) {
    const payload = Buffer.from(v.payloadHex, "hex");
    assert.equal(encode(payload, v.id), v.text,
      `encode disagrees for id ${v.id}, payload ${v.payloadHex.slice(0, 24)}`);
    const back = decode(v.text);
    assert.deepEqual(back.payload, payload);
    assert.equal(back.id, v.id);
  }
});
