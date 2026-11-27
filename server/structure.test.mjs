// The JavaScript registry against the Python one, byte for byte.
// Run: node --test server/structure.test.mjs
//
// This is the test that matters most in the whole transform layer. A
// dictionary is trained on the bytes one implementation emits and matched
// against the bytes the other emits; when they disagree the dictionary stops
// matching silently and the symptom looks like "compression got worse".
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { REGISTRY, applicable, verify } from "./structure.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const VECTORS = JSON.parse(
  fs.readFileSync(path.join(ROOT, "testdata", "transform-vectors.json"), "utf8"));

test("the vector file covers every transform", () => {
  const kinds = new Set(VECTORS.map((v) => v.kind));
  for (const k of ["none", "json-shape-v2", "markup-split-v1", "csv-transpose-v1"])
    assert.ok(kinds.has(k), `no vectors for ${k}`);
  assert.ok(VECTORS.length >= 30, "vector file looks truncated");
});

test("encodes byte-identically to the Python implementation", () => {
  for (const v of VECTORS) {
    if (v.refuses) continue;
    const input = Buffer.from(v.inputHex, "hex");
    const got = REGISTRY.get(v.kind).encode(input);
    assert.equal(got.toString("hex"), v.encodedHex,
      `${v.kind} disagrees on ${JSON.stringify(input.toString("utf8").slice(0, 60))}`);
  }
});

test("decodes Python's bytes back to the original", () => {
  for (const v of VECTORS) {
    if (v.refuses) continue;
    const input = Buffer.from(v.inputHex, "hex");
    const back = REGISTRY.get(v.kind).decode(Buffer.from(v.encodedHex, "hex"));
    if (v.exact) assert.deepEqual(back, input);
    else assert.deepEqual(JSON.parse(back.toString("utf8")), JSON.parse(input.toString("utf8")));
  }
});

test("agrees with Python about which transforms apply", () => {
  const byInput = new Map();
  for (const v of VECTORS) {
    if (!byInput.has(v.inputHex)) byInput.set(v.inputHex, new Set());
    byInput.get(v.inputHex).add(v.kind);
  }
  for (const [hex, pythonKinds] of byInput) {
    const mine = new Set(applicable(Buffer.from(hex, "hex")).filter((k) => k !== "json-shape-v1"));
    assert.deepEqual([...mine].sort(), [...pythonKinds].sort(),
      `applicability differs for ${JSON.stringify(Buffer.from(hex, "hex").toString("utf8").slice(0, 50))}`);
  }
});

test("verify() round-trips every vector it accepts", () => {
  for (const v of VECTORS) {
    if (v.refuses) continue;
    assert.equal(verify(v.kind, Buffer.from(v.inputHex, "hex")), true, v.kind);
  }
});

test("json-shape-v1 refuses loudly rather than guessing", () => {
  const t = REGISTRY.get("json-shape-v1");
  assert.equal(t.applicable(Buffer.from("{}")), false);
  assert.throws(() => t.encode(Buffer.from("{}")), /not portable/);
  assert.throws(() => t.decode(Buffer.from("{}")), /not portable/);
});

test("keys sort by code point, not by UTF-16 code unit", () => {
  // U+FF00 (65280) < U+1F600 (128512) by code point; by code unit the
  // surrogate D83D (55357) sorts first and the order inverts.
  const doc = Buffer.from(JSON.stringify({ "＀": 1, "\u{1F600}": 2 }), "utf8");
  const shape = REGISTRY.get("json-shape-v2").encode(doc).toString("utf8").split("\x1d")[0];
  assert.ok(shape.indexOf("＀") < shape.indexOf("\u{1F600}"),
    "astral key sorted before a BMP key — that is code-unit order");
});

test("numbers keep their source text, so precision above 2^53 survives", () => {
  const doc = Buffer.from('{"e":1152921504606846976,"f":1.0,"g":1e21}', "utf8");
  const enc = REGISTRY.get("json-shape-v2").encode(doc).toString("utf8");
  for (const tok of ["1152921504606846976", "1.0", "1e21"])
    assert.ok(enc.includes(tok), `number token ${tok} was reformatted`);
});
