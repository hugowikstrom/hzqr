// Open the stored encrypted payloads with no server and no key store.
//
// This is the test that did not exist: every other encryption test needs a
// running server, and the ones that produced an encrypted payload deleted
// its key afterwards, so nothing in the repository could be decrypted later.
// testdata/encrypted-payload-vectors.json carries the payloads together with
// the password and the key material, and this reads them using the cipher
// and the codecs directly -- no HTTP, no data/nycklar, no index.mjs.
//
// The decryption below is written out rather than imported from the server
// on purpose. A conformance test that calls the implementation it is
// checking proves only that the implementation is consistent with itself.
// If these two ever disagree, one of them is wrong and that is the point.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { open as unseal, deriveKey, deriveProfileKey, deriveCodeKey,
         buildTweak } from "./encrypt.mjs";
import { decompress } from "./codec.mjs";
import { base45Decode } from "./base45.mjs";
import { readProfile, untransform, dictionaryPathForVersion } from "./profiles.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const VEKTORER = JSON.parse(fs.readFileSync(
  path.join(ROOT, "testdata", "encrypted-payload-vectors.json"), "utf8"));

const E = /^HZ1:E([A-Z2-9]{6}):(.+)$/s;
const F_PROF = /^HZ1:F([BZ])([A-Z2-9]{6})\.(?:([0-9]+)\.)?([A-Z2-9]{6}):(.+)$/s;
const F = /^HZ1:F([BZ])([A-Z2-9]{6}):(.+)$/s;

const tweak = (suite, idOrSalt, env) =>
  buildTweak(suite, idOrSalt, env.codec, env.profile ?? "",
             env.dictVersion ? `dict-v${env.dictVersion}` : "", null);

/** Decompress and un-transform, exactly as a decoder must. */
async function unpack(plain, env) {
  if (!env.profile) return (await decompress(plain, env.codec)).toString("utf8");
  const { meta, jsCode } = readProfile(env.profile);
  const dictPath = dictionaryPathForVersion(env.profile, env.dictVersion || 1);
  const buf = await decompress(plain, env.codec, dictPath);
  return JSON.stringify(await untransform(buf, meta, jsCode), null, 2);
}

/** The whole decryption, from a payload string and a password. */
async function oppna(v) {
  let m;
  if ((m = v.payload.match(E))) {
    // A fetched suite: the envelope came out of the key record, which the
    // vector inlines so that this works with the record long since deleted.
    const env = v.envelope;
    const key = deriveKey(Buffer.from(v.material, "hex"), m[1], v.password);
    const pad = v.pad ? Buffer.from(v.pad, "hex") : null;
    return await unpack(unseal(key, tweak(v.suite, m[1], env),
                               base45Decode(m[2]), pad), env);
  }
  if ((m = v.payload.match(F_PROF))) {
    const env = { codec: m[1], profile: m[2],
                  dictVersion: m[3] ? Number(m[3]) : 1 };
    const key = deriveCodeKey(
      deriveProfileKey(v.password, env.profile, env.dictVersion), m[4]);
    return await unpack(unseal(key, tweak("F", m[4], env),
                               base45Decode(m[5]), null), env);
  }
  if ((m = v.payload.match(F))) {
    const env = { codec: m[1], profile: null, dictVersion: 0 };
    const key = deriveCodeKey(deriveProfileKey(v.password, "", 0), m[2]);
    return await unpack(unseal(key, tweak("F", m[2], env),
                               base45Decode(m[3]), null), env);
  }
  throw new Error(`unrecognised payload: ${v.payload.slice(0, 24)}`);
}

test("the vector file is what it claims to be", () => {
  assert.equal(VEKTORER.format, "hzqr-encrypted-payload-vectors-1");
  assert.ok(VEKTORER.vectors.length >= 7);
  const sviter = new Set(VEKTORER.vectors.map((v) => v.suite));
  for (const s of ["F", "L", "K", "P"])
    assert.ok(sviter.has(s), `no vector for suite ${s}`);
  // A fetch-free vector must inline nothing, because there is nothing to
  // inline -- that is the property it records.
  for (const v of VEKTORER.vectors.filter((x) => x.suite === "F")) {
    assert.equal(v.keyId, null);
    assert.equal(v.material, null);
    assert.equal(v.envelope, null);
  }
  // A fetched vector must inline everything, or it could not be opened.
  for (const v of VEKTORER.vectors.filter((x) => x.suite !== "F")) {
    assert.ok(v.keyId && v.material && v.envelope, `${v.name} is not self-contained`);
  }
});

for (const v of VEKTORER.vectors) {
  test(`${v.name}: opens offline, from the file alone`, async () => {
    const ut = await oppna(v);
    if (v.expectedIsText) assert.equal(ut, v.expected);
    else assert.deepEqual(JSON.parse(ut), JSON.parse(v.expected));
  });

  test(`${v.name}: the wrong password does not open it`, async () => {
    // Zero growth leaves no tag, so what rejects a wrong password is the
    // document's own redundancy. Either the cipher output fails to
    // decompress, or it decompresses to something that is not the document.
    let ut = null;
    try { ut = await oppna({ ...v, password: v.password + "X" }); }
    catch { return; }
    assert.notEqual(ut, v.expected, `${v.name}: a wrong password opened it`);
  });
}

test("no vector needs the key store", () => {
  // Stated as a test rather than a comment: if any of these ever starts
  // reading data/nycklar, the file has stopped being self-contained and the
  // payloads are back to being unopenable once a record is deleted.
  const store = path.join(ROOT, "data", "nycklar");
  const ids = VEKTORER.vectors.map((v) => v.keyId).filter(Boolean);
  for (const id of ids) {
    assert.ok(!fs.existsSync(path.join(store, `${id}.json`)),
      `${id} still has a live key record — the vector is not proving anything`);
  }
});
