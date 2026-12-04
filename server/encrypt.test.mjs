// hZqr-E1, and the cross-implementation agreement that matters most.
// Run: node --test server/encrypt.test.mjs
//
// A disagreement between python/encrypt.py and server/encrypt.mjs does not
// throw -- it decrypts to garbage and looks like a wrong password. So the
// vector file is the test, and the properties the design rests on are asserted
// here rather than argued in prose.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { seal, open, deriveKey, buildTweak, MIN_BYTES, MAX_BYTES, ROUNDS,
         assistInput, assistAnswer, assistKey, assistVerifier,
         SCRYPT_N, SCRYPT_R, SCRYPT_P, VERSION } from "./encrypt.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const V = JSON.parse(fs.readFileSync(
  path.join(ROOT, "testdata", "encrypt-vectors.json"), "utf8"));
const KEY = Buffer.from(V.key, "hex");
const TWEAK = Buffer.from(V.tweak, "hex");
const PAD = Buffer.from(V.pad, "hex");

test("the vector file was emitted by a matching Python", () => {
  assert.equal(V.format, "hzqr-encrypt-vectors-1");
  assert.equal(V.version, VERSION);
  assert.equal(V.rounds, ROUNDS);
  assert.equal(V.minBytes, MIN_BYTES);
  assert.deepEqual(V.scrypt, { n: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
});

test("agrees with Python byte for byte, every vector", () => {
  for (const v of V.vectors) {
    const plain = Buffer.from(v.plaintext, "hex");
    const got = seal(KEY, TWEAK, plain);
    assert.equal(got.toString("hex"), v.ciphertext, `n=${v.n}`);
    assert.deepEqual(open(KEY, TWEAK, got), plain, `n=${v.n}`);
  }
});

test("agrees with Python with the pad applied", () => {
  for (const v of V.withPad) {
    const plain = Buffer.from(v.plaintext, "hex");
    const got = seal(KEY, TWEAK, plain, PAD);
    assert.equal(got.toString("hex"), v.ciphertext, `n=${v.n}`);
    assert.deepEqual(open(KEY, TWEAK, got, PAD), plain, `n=${v.n}`);
  }
});

test("key derivation agrees with Python, with and without a code", () => {
  for (const d of V.derivations) {
    const got = deriveKey(Buffer.from("fetched-key-material-32-bytes!!!", "utf8"),
                          "ABCDE", d.code);
    assert.equal(got.toString("hex"), d.key, `code=${JSON.stringify(d.code)}`);
  }
});

// --- the properties the whole design rests on ------------------------------

test("suite S derivations match Python's, byte for byte", () => {
  assert.ok(V.assist.length >= 3);
  for (const a of V.assist) {
    const x = assistInput(a.code, Buffer.from(a.salt, "hex"));
    const y = assistAnswer(Buffer.from(a.secret, "hex"), a.keyId, x);
    assert.equal(x.toString("hex"), a.x, `x for ${JSON.stringify(a.code)}`);
    assert.equal(y.toString("hex"), a.y);
    assert.equal(assistKey(y).toString("hex"), a.key);
    assert.equal(assistVerifier(y).toString("hex"), a.verifier);
  }
});

test("ZERO GROWTH: the ciphertext is exactly as long as the plaintext", () => {
  // This is the binding requirement. If it ever fails the feature is pointless.
  for (let n = MIN_BYTES; n <= 2953; n = n < 64 ? n + 1 : Math.floor(n * 1.7)) {
    const p = crypto.randomBytes(n);
    assert.equal(seal(KEY, TWEAK, p).length, n, `n=${n}`);
    assert.equal(seal(KEY, TWEAK, p, PAD).length, n, `n=${n} with pad`);
  }
});

test("round-trips at every length, odd and even", () => {
  // Odd lengths are the half-width trap: with a !== n - a, swapping halves
  // makes the two directions asymmetric.
  for (let n = MIN_BYTES; n <= 300; n += 1) {
    const p = crypto.randomBytes(n);
    assert.deepEqual(open(KEY, TWEAK, seal(KEY, TWEAK, p)), p, `n=${n}`);
  }
});

test("AVALANCHE: one ciphertext bit randomises the whole plaintext", () => {
  // This is what the pad alone does not give, and why the permutation is not
  // optional. Measured over 293 real documents: a single flipped bit left the
  // pad-only construction decompressing 90 times out of 293, the permutation
  // 0 times.
  const n = 504;
  const plain = crypto.randomBytes(n);
  const cipher = seal(KEY, TWEAK, plain);
  let worst = n;
  for (let trial = 0; trial < 24; trial += 1) {
    const t = Buffer.from(cipher);
    t[trial * 17 % n] ^= 1 << (trial % 8);
    const back = open(KEY, TWEAK, t);
    let same = 0;
    for (let i = 0; i < n; i += 1) if (back[i] === plain[i]) same += 1;
    worst = Math.min(worst, n - same);
  }
  // A byte matching by chance is Binomial(n, 1/256): mean 1.97, sd 1.40 at
  // n=504, so a 99% bound sits INSIDE the noise and flakes. 95% is 25
  // coincidences, far outside it -- while a stream cipher, the thing this
  // test exists to tell apart from a permutation, changes exactly one byte.
  assert.ok(worst > n * 0.95, `worst case changed only ${worst}/${n} bytes`);
});

test("the tweak is binding: a different envelope decrypts to garbage", () => {
  // Relabelling an encrypted payload as another profile must not work. This is
  // the whole header behaving as associated data at zero byte cost.
  const plain = crypto.randomBytes(504);
  const cipher = seal(KEY, TWEAK, plain);
  const other = buildTweak("P", "ABCDE", "Z", "00008421", "json-shape-v2", "00".repeat(32));
  assert.notDeepEqual(open(KEY, other, cipher), plain);
});

test("refuses a payload under the Luby-Rackoff floor", () => {
  for (const n of [0, 1, 15]) {
    assert.throws(() => seal(KEY, TWEAK, crypto.randomBytes(n)), /under 16 bytes/);
  }
  assert.doesNotThrow(() => seal(KEY, TWEAK, crypto.randomBytes(16)));
});

// The round function's block counter is one byte. Past 255 blocks per half it
// wraps, the keystream repeats inside one message, and -- before this limit
// existed -- nothing said so: this implementation sealed 300 kB happily while
// Python raised an unrelated-looking error for the same input. Found by
// running the C++ tool over every example document.
test("refuses a payload past what the block counter can number", () => {
  const edge = crypto.randomBytes(MAX_BYTES);
  assert.deepEqual(open(KEY, TWEAK, seal(KEY, TWEAK, edge)), edge);
  assert.throws(() => seal(KEY, TWEAK, crypto.randomBytes(MAX_BYTES + 1)),
                /over 16320 bytes/);
  assert.throws(() => open(KEY, TWEAK, crypto.randomBytes(MAX_BYTES + 1)),
                /over 16320 bytes/);
});

test("refuses a pad shorter than the message", () => {
  // A pad of one 5-bit symbol per payload byte supplies 2520 of 4032 bits and
  // leaves three bits of every byte in the clear. That is not a one-time pad
  // but a break, and it is the easiest way to get this wrong.
  const plain = crypto.randomBytes(504);
  assert.throws(() => seal(KEY, TWEAK, plain, crypto.randomBytes(503)),
                /not a one-time pad but a break/);
});

test("the pad is not reversible without it, and the permutation survives reuse", () => {
  // If the server ever reuses a pad, a bare pad hands over C1^C2 == P1^P2.
  // The inner permutation means it does not.
  const pad = crypto.randomBytes(504);
  const p1 = crypto.randomBytes(504);
  const p2 = crypto.randomBytes(504);
  const c1 = seal(KEY, TWEAK, p1, pad);
  const c2 = seal(KEY, TWEAK, p2, pad);
  const xorC = Buffer.from(c1.map((b, i) => b ^ c2[i]));
  const xorP = Buffer.from(p1.map((b, i) => b ^ p2[i]));
  assert.notDeepEqual(xorC, xorP, "pad reuse must not reveal the plaintext xor");
});
