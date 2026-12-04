// hZqr-E1: length-preserving encryption for a QR payload.
//
//     write:  M = Feistel(K_code, P)    then   C = M xor pad
//     read:   P = FeistelInverse(K_code, C xor pad)
//
// A port of python/encrypt.py. The two MUST agree byte for byte, which
// testdata/encrypt-vectors.json asserts. A disagreement here does not throw --
// it decrypts to garbage, and looks like a wrong password. See encrypt.test.mjs.
//
// Length-preserving because a QR code's capacity is the binding constraint and
// the requirement was that encrypting must not make the payload longer. Zero
// expansion forces a permutation of the message space, which over a
// variable-length message means a wide-block tweakable PRP. A tag, a nonce and
// a wrapped key all cost bytes, so none of them is here.
//
// A Feistel network over HMAC-SHA256 rather than AES, because HMAC-SHA256 is
// the only keyed primitive present in Python's stdlib, node:crypto, Android's
// javax.crypto.Mac and a short portable C++ file. Python has no AES, which
// rules out HCTR2 and EME2. Four rounds, not three: Luby-Rackoff gives a
// strong PRP (chosen-ciphertext) only at four, and a printed code can be
// photographed and modified.
//
// The pad is the optional outer layer and is for SECRECY; the permutation is
// for DIFFUSION. A one-time pad is unbreakable but perfectly malleable --
// measured over 293 real documents, 90 of 293 single-bit flips still
// decompressed, against 0 of 293 with the permutation. Neither layer
// substitutes for the other.
//
// Zero dependencies: node: built-ins only, so the project's stated property
// holds.

import crypto from "node:crypto";

export const VERSION = 1;
const LABEL = Buffer.from("hZqr/enc/1", "utf8");

// Below this the Luby-Rackoff bound degrades: at 16 bytes the half-width is
// 64 bits. Padding up to a floor would need a length field, which is growth.
export const MIN_BYTES = 16;

// And a ceiling, which the round function sets: its block counter is ONE
// byte, so a half-block is at most 255 * 32 = 8160 bytes. Past that the
// counter wraps and the keystream repeats inside a single message. Nothing
// printable comes near it -- the largest QR code holds 2,953 bytes -- but this
// function was happy to be handed 300 kB and wrap silently, while Python
// raised an unrelated-looking error for the same input. A limit that exists
// has to be a refusal, in every implementation, saying what it is.
export const MAX_BYTES = 2 * 255 * 32;

// Frozen per suite, FOREVER -- bumping N would silently break every code
// already printed. Never configurable, never on the wire.
export const SCRYPT_N = 1 << 15;
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;
// Node's scryptSync REJECTS these parameters at its default memory limit with
// "error:030000AC ... memory limit exceeded", which reads like a bug rather
// than a configuration issue. It has to be raised explicitly.
const SCRYPT_MAXMEM = 128 * SCRYPT_R * SCRYPT_N * 2 + (1 << 20);

export const ROUNDS = 4;

// An explicit set, not String.trim(): trim() and Python's str.strip() do not
// remove the same characters, and a code that derives a different key in two
// implementations fails as "wrong code" rather than as a bug.
const WHITESPACE = new Set([..." \t\n\r\v\f"]);

const u16be = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32be = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const mac = (key, data) => crypto.createHmac("sha256", key).update(data).digest();

function stripWhitespace(s) {
  let i = 0, j = s.length;
  while (i < j && WHITESPACE.has(s[i])) i += 1;
  while (j > i && WHITESPACE.has(s[j - 1])) j -= 1;
  return s.slice(i, j);
}

/** Everything about the envelope, bound into the cipher at zero cost.
 *
 * The tweak is not transmitted -- both sides know it from the key record -- so
 * binding the suite, codec, profile and dictionary into it makes relabelling
 * an encrypted payload as a different profile yield garbage. The whole header
 * behaves as associated data without costing a byte.
 */
export function buildTweak(suite, keyId, codec, profileId, transform, dictHash) {
  const parts = [
    Buffer.from([VERSION]),
    Buffer.from(suite, "ascii"),
    Buffer.from(keyId, "ascii"),
    Buffer.from(codec, "ascii"),
    Buffer.from(profileId, "ascii"),
    Buffer.from(transform || "", "ascii"),
    dictHash ? Buffer.from(dictHash, "hex") : Buffer.alloc(0),
  ];
  return Buffer.concat(parts.flatMap((p) => [u16be(p.length), p]));
}

/** The inner permutation's key.
 *
 * The salt is DERIVED FROM THE SECRET, not transmitted and not public --
 * strictly better than a public salt, because without keyMaterial there is no
 * precomputation at all. With no code the key still comes from keyMaterial, so
 * the permutation, and the tamper diffusion the pad alone does not provide, is
 * always present. The code is optional; the permutation is not.
 */
export function deriveKey(keyMaterial, keyId, code = null) {
  const salt = mac(keyMaterial,
    Buffer.concat([LABEL, Buffer.from("/salt", "utf8"), Buffer.from(keyId, "ascii")])
  ).subarray(0, 16);
  let kCode;
  if (code) {
    const normalised = Buffer.from(
      stripWhitespace(code.normalize("NFKC")), "utf8");
    kCode = crypto.scryptSync(normalised, salt, 32, {
      N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: SCRYPT_MAXMEM,
    });
  } else {
    kCode = mac(keyMaterial, Buffer.concat([LABEL, Buffer.from("/nocode", "utf8")]));
  }
  return mac(keyMaterial,
    Buffer.concat([LABEL, Buffer.from("/key", "utf8"), kCode]));
}

// ---------------------------------------------------------------- suite S
//
// THE SERVER HOLDS THE LOCK. In suites L, K and P the key record is handed to
// whoever asks, so a person who photographed a code fetches the record once
// and then guesses passwords on their own machines, as fast as they can buy
// hardware. Suite S takes that away: one 32-byte secret never leaves the
// server, and the key cannot be computed without it.
//
//     x   = scrypt(password, salt)            the reader computes this
//     y   = HMAC(secret, "/assist" | id | x)  ONLY the server can
//     key = HMAC(y, "/key-assist")            the reader again
//
// So every guess is a request, and the server counts them (keys.mjs). The
// server sees x, never the password, and for a remote reader never the
// content. HMAC and scrypt only -- the same two primitives as everything
// else here, so Python and C++ need nothing new. A blinded exchange (an
// OPRF) would hide x from the server as well, at the price of elliptic-curve
// arithmetic in every implementation; that is a later suite, not this one.

/** What a reader sends to be unlocked. The salt is public and per key. */
export function assistInput(code, salt) {
  if (!code) throw new Error("suite S has no meaning without a password");
  const normalised = Buffer.from(stripWhitespace(code.normalize("NFKC")), "utf8");
  return crypto.scryptSync(normalised, salt, 32, {
    N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: SCRYPT_MAXMEM,
  });
}

/** The server's half. Whoever can evaluate this can test a guess. */
export function assistAnswer(secret, keyId, x) {
  return mac(secret, Buffer.concat(
    [LABEL, Buffer.from("/assist", "utf8"), Buffer.from(keyId, "ascii"), x]));
}

export const assistKey = (y) =>
  mac(y, Buffer.concat([LABEL, Buffer.from("/key-assist", "utf8")]));

/** Stored beside the secret, so the server can tell a wrong password from a
 * right one and count only the wrong ones. It reveals nothing the secret
 * next to it does not. */
export const assistVerifier = (y) =>
  mac(y, Buffer.concat([LABEL, Buffer.from("/verify", "utf8")]));

/** The fetch-free suite's two-step key derivation.
 *
 * The password is entered into the reader ONCE PER PROFILE, so the expensive
 * step must happen once per profile and not once per scan: scrypt is ~100 ms
 * here and 150-400 ms on a phone, which is fine once and unusable per code.
 *
 * So scrypt's salt is the PROFILE, and the per-code salt from the wire keys
 * the individual code with a cheap HMAC. A reader runs deriveProfileKey once,
 * caches the 32 bytes, and every later scan is one HMAC.
 *
 * A shared scrypt salt per profile is not a weakening here: every code of a
 * profile shares one password anyway, so breaking one already breaks all of
 * them, and a per-code scrypt salt would have bought nothing against that
 * attacker while costing the cached derivation. The password's entropy and
 * scrypt's cost remain the whole defence.
 *
 * Nothing in here comes from a server. That is the point: paper plus
 * password, offline, for as long as the paper lasts.
 */
export function deriveProfileKey(code, profileId = "", dictVersion = 0) {
  if (!code) throw new Error("the fetch-free suite has no secret but the password");
  const salt = mac(
    Buffer.concat([LABEL, Buffer.from("/salt-free", "utf8")]),
    Buffer.concat([Buffer.from(profileId, "ascii"), u16be(dictVersion)])
  ).subarray(0, 16);
  const normalised = Buffer.from(stripWhitespace(code.normalize("NFKC")), "utf8");
  return crypto.scryptSync(normalised, salt, 32, {
    N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: SCRYPT_MAXMEM,
  });
}

/** Per code, from the cached per-profile key. One HMAC, so a second scan of
 * the same profile costs nothing measurable. */
export function deriveCodeKey(profileKey, salt) {
  return mac(profileKey,
    Buffer.concat([LABEL, Buffer.from("/key-free", "utf8"),
                   Buffer.from(salt, "ascii")]));
}

/** Round function. Deliberately UNCHAINED -- each block keyed on [i, j] || X
 * rather than on the previous block, because chaining is equally sound and
 * harder to reimplement identically in four languages. The single-byte
 * counter caps output at 8160 bytes, above the largest half-block (1477).
 */
function prf(kMsg, i, x, outLen) {
  const chunks = [];
  let have = 0;
  for (let j = 1; have < outLen; j += 1) {
    const d = mac(kMsg, Buffer.concat([Buffer.from([i, j]), x]));
    chunks.push(d);
    have += d.length;
  }
  return Buffer.concat(chunks).subarray(0, outLen);
}

function xorInto(a, b) {
  const out = Buffer.allocUnsafe(a.length);
  for (let i = 0; i < a.length; i += 1) out[i] = a[i] ^ b[i];
  return out;
}

function feistel(key, tweak, data, decrypt = false) {
  const n = data.length;
  if (n < MIN_BYTES) {
    throw new Error(`hZqr-E1 refuses payloads under ${MIN_BYTES} bytes, got ${n}`);
  }
  if (n > MAX_BYTES) {
    throw new Error(`hZqr-E1 refuses payloads over ${MAX_BYTES} bytes, got ${n}`);
  }
  const kMsg = mac(key,
    Buffer.concat([LABEL, u16be(tweak.length), tweak, u32be(n)]));
  const a = n >> 1;
  // L and R keep FIXED widths and the rounds alternate which side is
  // modified. Do NOT swap halves: with a !== n - a swapping makes the two
  // directions asymmetric, and that is the classic place implementations
  // silently diverge.
  let left = Buffer.from(data.subarray(0, a));
  let right = Buffer.from(data.subarray(a));
  const order = decrypt
    ? Array.from({ length: ROUNDS }, (_, k) => ROUNDS - 1 - k)
    : Array.from({ length: ROUNDS }, (_, k) => k);
  for (const i of order) {
    if (i % 2 === 0) left = xorInto(left, prf(kMsg, i, right, left.length));
    else right = xorInto(right, prf(kMsg, i, left, right.length));
  }
  return Buffer.concat([left, right]);
}

/** Encrypt. The permutation first, then the pad, so the wire carries the pad. */
export function seal(key, tweak, plaintext, pad = null) {
  let out = feistel(key, tweak, plaintext);
  if (pad) {
    if (pad.length < out.length) {
      throw new Error(
        `pad is ${pad.length} bytes for a ${out.length}-byte payload: a pad ` +
        "shorter than the message is not a one-time pad but a break");
    }
    out = xorInto(out, pad.subarray(0, out.length));
  }
  return out;
}

/** Decrypt. Exactly the inverse, in the opposite order. */
export function open(key, tweak, ciphertext, pad = null) {
  let data = ciphertext;
  if (pad) {
    if (pad.length < data.length) throw new Error("pad shorter than the ciphertext");
    data = xorInto(data, pad.subarray(0, data.length));
  }
  return feistel(key, tweak, data, true);
}
