// Key records: the "crypto matrix" an encrypted code refers to.
//
// ENCRYPTION IS NOT PART OF A PROFILE, and that separation is the whole point
// of this file. A profile is public, immutable and shared by everyone who
// packs that kind of document; a key is per-code, secret and revocable. Fusing
// them would mean either a public key (useless) or a profile nobody else can
// use (pointless). So a profile may *ask* for encryption -- meta.encryption --
// but the matrix and the password live here and in the user's head.
//
// What is on the wire is one 6-character key id and nothing else:
//
//     HZ1:E<ID>:<Base45>
//
// The record holds the envelope -- profile, codec, transform, dictionary --
// so the profile id LEAVES the wire, and with it the leak that `prescriptions`
// is legible to a bystander with a phone.
//
// EXACTLY what encryption costs, since zero growth is the binding constraint:
// the BODY is identical in length, always, because the cipher is
// length-preserving and Base45 is a fixed ratio. The HEADER is 12 characters
// (`HZ1:E` + 6 + `:`) against the profile header's 13, so an encrypted
// profile code is ONE CHARACTER SHORTER than the code it replaces; against a
// self-contained packed code (`HZ1:PB:`, 7 characters) it is five longer,
// because a packed header carries no id at all. Where those twelve
// characters push a code into a larger QR version, index.mjs drops the label
// and the colon and sends the bare `<ID><Base45>` -- six characters, the id
// alone -- which a reader recognises by this record existing (E21: about one
// code in twelve). Those are the two numbers,
// and the tests assert them rather than this comment claiming them.
//
// FOUR SUITES, and the difference between them is what can be revoked and
// where a password can be guessed:
//
//   L  the password is the whole secret. The record holds no secret at all --
//      `material` is public by construction -- so a stolen server database
//      reveals nothing. Works offline forever once the record is cached.
//      Nobody can revoke it and nobody can recover a forgotten password.
//
//   K  password + a 32-byte key held here. Deleting the record revokes every
//      code minted under it, permanently. That is what K buys over L: a
//      printed sheet of paper can be taken out of service.
//
//   P  password + a one-time pad as long as that one payload. Unconditional
//      secrecy against anyone who never obtains the pad (Shannon 1949), and
//      with oneTime set the pad is destroyed on first delivery, so the code
//      can be read exactly once, ever.
//
//   S  password + a 32-byte secret that is NEVER handed out. The reader
//      sends scrypt(password) and the server answers with the value the key
//      is derived from, or refuses and counts the refusal: five wrong
//      passwords per key in fifteen minutes. A password can therefore not be
//      guessed anywhere but here. Revocable like K. Needs the network at
//      every read.
//
// ONE ASYMMETRY IN SUITE P, worth stating because it decides whether a
// document can be lost: WHEN the single delivery is spent depends on who
// decodes. The site's own decoder decrypts first and spends the pad only once
// the content has actually come out, so a mistyped password costs nothing. A
// remote decoder fetches the pad over HTTP, and the server cannot know
// whether the read then succeeded -- so the fetch IS the delivery, and a
// password mistyped after it loses the document. Neither side can do better:
// the server would have to be told the plaintext to tell them apart.
//
// HONEST LIMIT of L, K and P, to be repeated in the UI rather than buried
// here: their key endpoint is public, because every decoder must be able to
// fetch it. So the server key in K and the pad in P do NOT keep the content
// from someone who scanned the code and has a network. THE PASSWORD IS WHAT
// PROTECTS THE CONTENT, and it can be guessed offline, as fast as hardware
// allows. Encryption without a password is obfuscation plus revocability --
// which is why codeRequired defaults to true. Suite S is the one that closes
// this: its secret stays here, and so does the guessing.
//
// What S does NOT do: the server sees scrypt(password) -- never the password
// -- and whoever steals this directory together with a printed code can
// guess offline again, as with K. It protects against the person holding
// the paper, not against the operator.
//
// Nothing about the content is stored: no plaintext, no hash of it, no length
// beyond what the pad's own length unavoidably reveals for suite P.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

import { HttpError } from "./profiles.mjs";
import { MIN_BYTES, assistInput, assistAnswer, assistVerifier } from "./encrypt.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// Overridable so a test can keep its records out of the live store.
const KEY_DIR = process.env.HZQR_KEY_DIR || path.join(ROOT, "data", "nycklar");

// The same alphabet as a profile id: no I, L, O, 0 or 1, so a key id read off
// paper cannot be mistyped into a different valid id. 31^6 = 8.9e8.
const ID_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const KEY_ID = /^[A-Z2-9]{6}$/;

export const SUITES = ["L", "K", "P", "S"];

// Suite S: how many wrong passwords one key tolerates, and for how long they
// are remembered. PER KEY, not per address -- an attacker has as many
// addresses as they care to rent, and one printed code has one key. Five in a
// quarter of an hour is 480 guesses a day, so a 30-bit password lasts some
// three thousand years on average whatever hardware is brought.
//
// The cost is stated rather than hidden: anyone holding the code can type
// five wrong passwords and lock its owner out for fifteen minutes. That is
// why this is a delay and not "destroyed after N failures".
export const ASSIST_TRIES = 5;
export const ASSIST_WINDOW_MS = 15 * 60 * 1000;

// A password worth issuing rather than choosing. 16 characters from 31
// symbols = 79 bits. It was 13 (64 bits); three more make an offline search
// about 30,000 times dearer and cost nothing in the code, and for every suite
// but S an offline search is what the password has to withstand. Codes
// already printed keep their 13: length is not checked on the way in.
// Entropy is the cheap lever -- raising scrypt's N from 2^15 to
// 2^17 buys 4x and costs a phone half a second, while 14 more bits of
// password buys 16384x and costs nothing.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const CODE_CHARS = 16;

/** Unbiased id. `profiles.mjs`'s newId uses randomBytes % alphabet, which is
 * biased toward the first 8 symbols -- harmless for a name, wrong for
 * anything that is also a salt. Rejection sampling instead. */
function randomFrom(alphabet, n) {
  const limit = 256 - (256 % alphabet.length);
  let out = "";
  while (out.length < n) {
    for (const b of crypto.randomBytes(n * 2)) {
      if (b >= limit) continue;           // reject, or the low symbols win
      out += alphabet[b % alphabet.length];
      if (out.length === n) break;
    }
  }
  return out;
}

export const newCode = () => randomFrom(CODE_ALPHABET, CODE_CHARS);

/** The per-code salt the fetch-free suite carries on the wire. Six symbols,
 * ~29.7 bits, generated fresh per code so that two identical documents under
 * one password still produce unrelated codes -- the determinism that mode K,
 * having no nonce, cannot avoid. It is not secret and is not meant to be. */
export const SALT_CHARS = 6;
export const newSalt = () => randomFrom(ID_ALPHABET, SALT_CHARS);

function ensureDir() {
  fs.mkdirSync(KEY_DIR, { recursive: true });
}

const recordPath = (id) => path.join(KEY_DIR, `${id}.json`);

function newKeyId() {
  ensureDir();
  for (let i = 0; i < 64; i += 1) {
    const id = randomFrom(ID_ALPHABET, 6);
    if (!fs.existsSync(recordPath(id))) return id;
  }
  throw new HttpError(500, "Could not allocate a key id");
}

/** Mint a record for exactly one payload.
 *
 * `payloadBytes` is required for suite P and ignored otherwise: a pad must be
 * at least as long as the message, and a pad shorter than its message is not
 * a one-time pad but a break, so it is generated here against the actual
 * length rather than against a guess.
 */
export function createKeyRecord({
  suite = "L", code = null, codeRequired = true, oneTime = false,
  envelope, payloadBytes = null, note = "",
}) {
  if (!SUITES.includes(suite))
    throw new HttpError(400, `Unknown suite ${suite} (L, K or P)`);
  if (codeRequired && !code)
    throw new HttpError(400, "This suite requires a password",
                        { needsCode: true });
  if (suite === "L" && !code)
    throw new HttpError(400,
      "Suite L has no secret but the password, so a code is not optional for it",
      { needsCode: true });
  if (suite === "S" && !code)
    throw new HttpError(400,
      "Suite S counts wrong passwords, so it cannot exist without one",
      { needsCode: true });
  if (suite === "P") {
    if (!Number.isInteger(payloadBytes) || payloadBytes < MIN_BYTES)
      throw new HttpError(400, `Suite P needs the payload length (>= ${MIN_BYTES} bytes)`);
  }

  ensureDir();
  const id = newKeyId();
  const record = {
    id,
    suite,
    // Secret for K and P, PUBLIC for L. The field is the same either way so
    // that encrypt.mjs needs no suite-specific branch: for L it is a public
    // random value whose only job is to salt scrypt per code, which 31^6 ids
    // alone could not do.
    material: crypto.randomBytes(32).toString("hex"),
    materialPublic: suite === "L",
    pad: suite === "P" ? crypto.randomBytes(payloadBytes).toString("hex") : null,
    oneTime: suite === "P" ? !!oneTime : false,
    padSpent: false,
    codeRequired: !!codeRequired,
    envelope,
    note: String(note).slice(0, 200),
    created: new Date().toISOString(),
    reads: 0,
  };
  let assistY = null;
  if (suite === "S") {
    // The salt is public; the material and the verifier never leave.
    record.salt = crypto.randomBytes(16).toString("hex");
    assistY = assistAnswer(Buffer.from(record.material, "hex"), id,
                           assistInput(code, Buffer.from(record.salt, "hex")));
    record.verifier = assistVerifier(assistY).toString("hex");
    record.failures = [];
    record.codeRequired = true;
  }
  fs.writeFileSync(recordPath(id), JSON.stringify(record, null, 2));
  // assistY is returned to the caller that is about to seal, and is NOT in
  // the file: it would be the key itself, one HMAC away.
  return assistY ? { ...record, assistY } : record;
}

/** Suite S: answer one guess, or refuse to.
 *
 * `x` is what the reader computed from the password. A right one returns y,
 * from which the reader derives the key. A wrong one is written down BEFORE
 * the refusal goes out, and if it cannot be written the answer is an error,
 * not a free guess. Once the window is full nothing is evaluated at all --
 * not even a correct x -- because an oracle that still says "yes" to the
 * right answer is still an oracle.
 */
export function assistUnlock(id, x, now = Date.now()) {
  const record = readKeyRecord(id);
  if (record.suite !== "S")
    throw new HttpError(400, `Key ${id} is not a suite S key`);
  if (!Buffer.isBuffer(x) || x.length !== 32)
    throw new HttpError(400, "x must be 32 bytes");
  const recent = (record.failures ?? []).filter((t) => t > now - ASSIST_WINDOW_MS);
  if (recent.length >= ASSIST_TRIES) {
    const retryAfter = Math.ceil((recent[0] + ASSIST_WINDOW_MS - now) / 1000);
    throw new HttpError(429,
      `Too many wrong passwords for key ${id}. It opens again in ` +
      `${Math.ceil(retryAfter / 60)} minutes.`,
      { assistLocked: true, keyId: id, retryAfter });
  }
  const y = assistAnswer(Buffer.from(record.material, "hex"), id, x);
  const right = crypto.timingSafeEqual(
    assistVerifier(y), Buffer.from(record.verifier, "hex"));
  if (right) return y;
  record.failures = [...recent, now];
  fs.writeFileSync(recordPath(id), JSON.stringify(record, null, 2));
  const triesLeft = ASSIST_TRIES - record.failures.length;
  throw new HttpError(403,
    triesLeft > 0
      ? `Wrong password. ${triesLeft} ${triesLeft === 1 ? "try" : "tries"} left ` +
        "before this key locks for fifteen minutes."
      : "Wrong password. This key is now locked for fifteen minutes.",
    { wrongCode: true, keyId: id, triesLeft });
}

/** Whether a record exists, without reading it. The bare wire form has no
 * marker, so the decoder's only way to tell an encrypted code from six
 * characters of something else is to ask whether that key was ever minted. */
export function keyRecordExists(id) {
  return KEY_ID.test(id) && fs.existsSync(recordPath(id));
}

export function readKeyRecord(id) {
  if (!KEY_ID.test(id)) throw new HttpError(400, `Invalid key id: ${id}`);
  let record;
  try { record = JSON.parse(fs.readFileSync(recordPath(id), "utf8")); }
  // keyMissing lets a client say this in its own language: a revoked key is
  // an expected outcome, not a fault, and deserves a sentence, not "No key".
  catch { throw new HttpError(404, `No key ${id}`, { keyMissing: true, keyId: id }); }
  return record;
}

/** Count a delivery, and for a one-time pad make the second one impossible.
 *
 * Reuse is the single failure that destroys suite P's guarantee outright: two
 * payloads under one pad give C1^C2 = Feistel(P1)^Feistel(P2), and a bare
 * reused pad would give P1^P2 outright. So the refusal is structural here
 * rather than a rule someone has to remember.
 *
 * RETURNS THE RECORD AS IT WAS AT THE MOMENT OF DELIVERY -- pad included --
 * while persisting the destroyed one. Getting this backwards is not a subtle
 * bug: the caller hands the pad to the decoder, so returning the already
 * emptied record means the very first read fails. It did, and a test caught
 * it.
 */
export function recordDelivery(id, { spend = true } = {}) {
  const record = readKeyRecord(id);
  const engangs = record.suite === "P" && record.oneTime;
  if (engangs && record.padSpent)
    throw new HttpError(410,
      `Key ${id} was a one-time pad and has already been delivered. ` +
      "The code cannot be read again -- that is what one-time means.");
  const levererad = { ...record };
  record.reads += 1;
  record.lastRead = new Date().toISOString();
  const persist = () =>
    fs.writeFileSync(recordPath(id), JSON.stringify(record, null, 2));

  if (engangs && spend) {
    record.padSpent = true;
    // Destroyed, not merely flagged. A flag is a promise; deleting the bytes
    // is the property. This write MUST succeed: delivering a pad we failed to
    // record as spent would let it be delivered twice, which is the one
    // failure that destroys suite P outright.
    record.pad = null;
    persist();
  } else {
    // A read counter is not worth failing a decode for. This used to be
    // unguarded, so a bookkeeping write error turned a successful decode into
    // a 500 -- and for a one-time pad, lost the plaintext the caller never
    // received. readLink has wrapped its hit counter this way all along.
    try { persist(); } catch { /* counted or not, the read happened */ }
  }
  return levererad;
}

/** What `GET /api/keys/<id>` returns.
 *
 * The material and the pad are included, because a decoder that cannot fetch
 * them cannot decode at all, and that is the documented design: the password
 * is the secret the server never holds. `materialPublic` says plainly which
 * of the two cases a caller is in.
 */
export function publicKeyView(record, { withPad = true } = {}) {
  // A one-time pad is withheld from a plain GET. Fetching a URL is something
  // crawlers, link previews and retries do by themselves, and the invite
  // links already taught this lesson: a GET that consumes a single-use thing
  // empties it before the person it was meant for arrives. Collecting the
  // pad is a POST, which nothing does unasked.
  const haller = record.pad && (withPad || !record.oneTime);
  // Suite S is the one record that does NOT give its material away: handing
  // it out is exactly what makes a password guessable offline. The reader
  // gets the salt and must ask (POST .../unlock) for the rest.
  const assist = record.suite === "S";
  return {
    id: record.id,
    suite: record.suite,
    material: assist ? null : record.material,
    assist,
    salt: assist ? record.salt : undefined,
    materialPublic: record.materialPublic,
    pad: haller ? record.pad : null,
    padWithheld: !!(record.pad && !haller),
    oneTime: record.oneTime,
    padSpent: record.padSpent,
    codeRequired: record.codeRequired,
    envelope: record.envelope,
    created: record.created,
  };
}

export function listKeyRecords() {
  ensureDir();
  return fs.readdirSync(KEY_DIR)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const r = JSON.parse(fs.readFileSync(path.join(KEY_DIR, f), "utf8"));
      // No material, no pad: a listing is for an operator deciding what to
      // revoke, and it does not need the secrets to do that.
      return { id: r.id, suite: r.suite, codeRequired: r.codeRequired,
               oneTime: r.oneTime, padSpent: r.padSpent, reads: r.reads,
               profile: r.envelope?.profile ?? null, note: r.note,
               created: r.created };
    })
    .sort((a, b) => b.created.localeCompare(a.created));
}

/** Revoke. For K and P this makes every code under the key unreadable
 * forever, which is the one thing those suites offer over L. */
export function revokeKey(id) {
  if (!KEY_ID.test(id)) throw new HttpError(400, `Invalid key id: ${id}`);
  try { fs.unlinkSync(recordPath(id)); return true; }
  catch { return false; }
}
