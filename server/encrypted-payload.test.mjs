// End to end over real HTTP: pack, encrypt, scan, unpack -- and every way it
// is supposed to fail.
//
// This is the only test in the repository that starts the server, and it does
// so deliberately. encrypt.test.mjs proves the cipher agrees with Python;
// this proves the cipher is actually WIRED -- that a password typed into the
// site reaches scrypt, that a code read back needs it, and above all that
// ZERO GROWTH survives the whole pipeline rather than only the cipher. A
// length-preserving cipher behind a payload layer that lengthens the header
// would satisfy every unit test and break the one constraint that matters.
//
// It writes real key records into data/nycklar and deletes each one again at
// the end, so a test run leaves the store as it found it.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { revokeKey } from "./keys.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 8400 + (process.pid % 300);
const BASE = `http://127.0.0.1:${PORT}`;

// Large enough to be a real document and to clear hZqr-E1's 16-byte floor
// once compressed, which an "ok": 1 would not.
const DOC = {
  resourceType: "Bundle", type: "collection",
  entry: Array.from({ length: 6 }, (_, i) => ({
    resource: {
      resourceType: "MedicationRequest", id: `rx-${i}`, status: "active",
      intent: "order", subject: { reference: "Patient/9001" },
      medicationCodeableConcept: { text: `Metoprolol ${50 + i * 25} mg` },
      dosageInstruction: [{ text: "1 tablett morgon och kväll" }],
    },
  })),
};
const JSON_IN = JSON.stringify(DOC, null, 2);
const CODE = "PASSORD123ABC";

const minted = new Set();
// Keys a failing test minted. They are NOT revoked, because a deleted key
// makes its payload unopenable by anyone forever -- and the moment you want
// to open it is exactly the moment a test failed. The after() hook runs
// whatever the outcome, so the old unconditional revoke destroyed the
// evidence precisely when it mattered.
const behallna = [];
const minnen = new Map();   // keyId -> {payload, password}
let child;

/** test(), except that a failure keeps what it minted. */
function provi(namn, fn) {
  test(namn, async (...a) => {
    const innan = new Set(minted);
    try {
      await fn(...a);
    } catch (e) {
      for (const id of minted) {
        if (innan.has(id)) continue;
        minted.delete(id);
        behallna.push({ test: namn, keyId: id, ...(minnen.get(id) ?? {}) });
      }
      throw e;
    }
  });
}

async function api(vag, metod = "GET", kropp = null) {
  const svar = await fetch(BASE + vag, {
    method: metod,
    headers: kropp ? { "Content-Type": "application/json" } : {},
    body: kropp ? JSON.stringify(kropp) : null,
  });
  const data = await svar.json().catch(() => ({}));
  return { status: svar.status, data, headers: svar.headers };
}

async function encode(extra = {}) {
  const r = await api("/api/encode", "POST",
    { json: JSON_IN, type: "packed", codec: "B", ...extra });
  if (r.data.keyId) {
    minted.add(r.data.keyId);
    minnen.set(r.data.keyId, { payload: r.data.payload, password: CODE });
  }
  return r;
}

before(async () => {
  child = spawn(process.execPath, [path.join(ROOT, "server", "index.mjs")], {
    env: { ...process.env, HZQR_PORT: String(PORT), HZQR_VARD: "127.0.0.1" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let fel = "";
  child.stderr.on("data", (d) => { fel += d; });
  // Poll rather than sleep: the server is ready when it answers, and a fixed
  // wait is either slower than needed or flaky on a loaded machine.
  for (let i = 0; i < 100; i += 1) {
    try {
      const r = await fetch(`${BASE}/api/health`);
      if (r.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server did not start on ${PORT}: ${fel}`);
});

after(async () => {
  for (const id of minted) revokeKey(id);
  if (behallna.length) {
    process.stderr.write(
      `\n${behallna.length} key(s) kept, because the test that made them ` +
      `failed and without the key the payload can never be opened again:\n`);
    for (const k of behallna) process.stderr.write(`  ${JSON.stringify(k)}\n`);
  }
  child?.kill("SIGTERM");
});

// --------------------------------------------------------------- the baseline

provi("packing and unpacking still works, unencrypted", async () => {
  const enc = await encode();
  assert.equal(enc.status, 200);
  assert.match(enc.data.payload, /^HZ1:PB:/);
  assert.equal(enc.data.keyId, null);

  const dec = await api("/api/decode", "POST", { payload: enc.data.payload });
  assert.equal(dec.status, 200);
  assert.equal(dec.data.type, "packed");
  assert.deepEqual(JSON.parse(dec.data.json), DOC);
});

// ------------------------------------------------------- the constraint itself

provi("encrypting does not lengthen the payload body, at all", async () => {
  const plain = await encode();
  const sealt = await encode({ encrypt: { suite: "L", code: CODE } });
  assert.equal(sealt.status, 200, JSON.stringify(sealt.data));

  const kropp = (s) => s.slice(s.indexOf(":", 4) + 1);
  assert.equal(kropp(sealt.data.payload).length, kropp(plain.data.payload).length,
    "the cipher is length-preserving, so the Base45 body must match exactly");
  assert.equal(sealt.data.sizes.compressed, plain.data.sizes.compressed);

  // The whole payload differs only by the header: HZ1:PB: against
  // HZ1:E<6 chars>:. Five characters for a packed code; against the profile
  // header it stands in for, HZ1:R<K><ID>:, it is one character shorter.
  assert.equal(sealt.data.sizes.payloadChars - plain.data.sizes.payloadChars, 5);
  assert.equal("HZ1:E______:".length - "HZ1:RB______:".length, -1);
});

// ------------------------------------------------------- the password actually

provi("a password is required, asked for by name, and must be right", async () => {
  const enc = await encode({ encrypt: { suite: "L", code: CODE } });
  assert.match(enc.data.payload, /^HZ1:E[A-Z2-9]{6}:/);
  assert.equal(enc.data.suite, "L");
  assert.equal(enc.data.codeRequired, true);

  // No password: a 401 the client can act on, not an opaque failure.
  const utan = await api("/api/decode", "POST", { payload: enc.data.payload });
  assert.equal(utan.status, 401);
  assert.equal(utan.data.needsCode, true);
  assert.equal(utan.data.keyId, enc.data.keyId);

  // Wrong password: rejected by the plaintext's own redundancy, since there
  // is no tag to reject it with.
  const fel = await api("/api/decode", "POST",
    { payload: enc.data.payload, code: "PASSORD123ABD" });
  assert.equal(fel.status, 400);
  assert.equal(fel.data.wrongCodeOrCorrupt, true);

  const ratt = await api("/api/decode", "POST",
    { payload: enc.data.payload, code: CODE });
  assert.equal(ratt.status, 200, JSON.stringify(ratt.data));
  assert.equal(ratt.data.type, "encrypted");
  assert.equal(ratt.data.codeUsed, true);
  assert.deepEqual(JSON.parse(ratt.data.json), DOC);
});

provi("a single altered character in the body is rejected", async () => {
  const enc = await encode({ encrypt: { suite: "L", code: CODE } });
  const p = enc.data.payload;
  const i = p.length - 5;
  const bytt = p[i] === "A" ? "B" : "A";
  const skadad = p.slice(0, i) + bytt + p.slice(i + 1);

  const dec = await api("/api/decode", "POST", { payload: skadad, code: CODE });
  assert.equal(dec.status, 400);
  // One changed character randomises the entire document through the Feistel
  // permutation, and brotli then refuses it. The pad alone would not do this:
  // measured, 90 of 293 single-bit flips still decompressed.
  assert.equal(dec.data.wrongCodeOrCorrupt, true);
});

provi("encryption without a password is refused rather than quietly weakened",
  async () => {
    const r = await encode({ encrypt: { suite: "L" } });
    assert.equal(r.status, 400);
    assert.equal(r.data.needsCode, true);
  });

// ------------------------------------------------------------------- the suites

provi("suite K can be revoked, which is the whole point of it", async () => {
  const enc = await encode({ encrypt: { suite: "K", code: CODE } });
  assert.equal(enc.data.suite, "K");

  const forst = await api("/api/decode", "POST",
    { payload: enc.data.payload, code: CODE });
  assert.equal(forst.status, 200);

  // The key record is public and has to be: every decoder resolves it.
  const nyckel = await api(`/api/keys/${enc.data.keyId}`);
  assert.equal(nyckel.status, 200);
  assert.equal(nyckel.data.materialPublic, false);
  assert.equal(nyckel.data.envelope.codec, "B");
  assert.equal(nyckel.headers.get("cache-control"), "no-store");

  const bort = await api(`/api/keys/${enc.data.keyId}`, "DELETE");
  assert.equal(bort.status, 200);
  minted.delete(enc.data.keyId);

  const efter = await api("/api/decode", "POST",
    { payload: enc.data.payload, code: CODE });
  assert.equal(efter.status, 404, "a revoked key must make the paper unreadable");
});

provi("suite L keeps nothing secret on the server", async () => {
  const enc = await encode({ encrypt: { suite: "L", code: CODE } });
  const nyckel = await api(`/api/keys/${enc.data.keyId}`);
  assert.equal(nyckel.data.materialPublic, true);
  assert.equal(nyckel.data.pad, null);
  // Everything the server holds, handed over -- and still useless without the
  // password, which is the property suite L is for.
  const utan = await api("/api/decode", "POST", { payload: enc.data.payload });
  assert.equal(utan.status, 401);
});

provi("a one-time pad is spent once, and only by a successful read", async () => {
  const enc = await encode({ encrypt: { suite: "P", code: CODE, oneTime: true } });
  assert.equal(enc.data.suite, "P");
  assert.equal(enc.data.oneTime, true);

  // A mistyped password must NOT burn the pad, or one slip destroys the
  // document for good.
  const fel = await api("/api/decode", "POST",
    { payload: enc.data.payload, code: "HELTFELORDXYZ" });
  assert.equal(fel.status, 400);

  const forst = await api("/api/decode", "POST",
    { payload: enc.data.payload, code: CODE });
  assert.equal(forst.status, 200, JSON.stringify(forst.data));
  assert.deepEqual(JSON.parse(forst.data.json), DOC);

  const andra = await api("/api/decode", "POST",
    { payload: enc.data.payload, code: CODE });
  assert.equal(andra.status, 410, "the pad was destroyed, not merely flagged");
});

// -------------------------------------------------- the profile may ask for it

provi("a profile can demand encryption, and then refuses to print in the clear",
  async () => {
    // The samples must not be near-copies of what is then encoded. A
    // dictionary trained on this document compresses it to 14 bytes -- below
    // hZqr-E1's 16-byte floor -- and the encode is then refused. That is a
    // real consequence of the floor rather than a quirk of the test: the
    // better the dictionary fits, the likelier the floor bites, and it bites
    // hardest on exactly the documents a profile was trained for.
    const prov = Array.from({ length: 3 }, (_, i) => JSON.stringify({
      resourceType: "Bundle", type: "collection",
      entry: [{ resource: {
        resourceType: "Observation", id: `obs-${i}`, status: "final",
        code: { text: "Blodtryck" },
        valueQuantity: { value: 120 + i, unit: "mmHg" },
      } }],
    }));
    const skapad = await api("/api/profiles", "POST", {
      name: "test-krypterad", codec: "B", samples: prov, schema: null,
      encryption: { required: true, suite: "L", code: "required" },
    });
    assert.equal(skapad.status, 201, JSON.stringify(skapad.data));
    const id = skapad.data.id;
    try {
      assert.deepEqual(skapad.data.encryption,
        { required: true, suite: "L", code: "required" });

      // The key material is NOT in the profile. That separation is the design.
      const lista = await api("/api/profiles");
      const rad = lista.data.find((p) => p.id === id);
      assert.deepEqual(rad.encryption, { required: true, suite: "L", code: "required" });
      assert.equal(rad.material, undefined);

      const utan = await api("/api/encode", "POST",
        { json: JSON_IN, type: "profile", profile: id });
      assert.equal(utan.status, 400);
      assert.equal(utan.data.needsEncryption, true);
      assert.equal(utan.data.suite, "L");

      const med = await api("/api/encode", "POST", {
        json: JSON_IN, type: "profile", profile: id,
        encrypt: { suite: "L", code: CODE },
      });
      assert.equal(med.status, 200, JSON.stringify(med.data));
      minted.add(med.data.keyId);
      assert.match(med.data.payload, /^HZ1:E[A-Z2-9]{6}:/);
      assert.equal(med.data.profile, id);

      const dec = await api("/api/decode", "POST",
        { payload: med.data.payload, code: CODE });
      assert.equal(dec.status, 200, JSON.stringify(dec.data));
      assert.equal(dec.data.profile, id);
      assert.deepEqual(JSON.parse(dec.data.json), DOC);
    } finally {
      await api(`/api/profiles/${id}`, "DELETE");
    }
  });

// ----------------------------------------------------------------- the refusals

provi("the 16-byte floor is refused rather than padded", async () => {
  const r = await api("/api/encode", "POST", {
    json: '{"a":1}', type: "packed", codec: "B",
    encrypt: { suite: "L", code: CODE },
  });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /under 16 bytes/);
});

provi("encrypting a link or plain text is refused, since it protects nothing",
  async () => {
    const lank = await api("/api/encode", "POST", {
      json: JSON_IN, type: "link", encrypt: { suite: "L", code: CODE },
    });
    assert.equal(lank.status, 400);
    assert.match(lank.data.error, /server reads it either way/);

    const ren = await api("/api/encode", "POST", {
      json: JSON_IN, type: "standard", encrypt: { suite: "L", code: CODE },
    });
    assert.equal(ren.status, 400);
  });

// ------------------------------------------------- the label, and when it goes
//
// "HZ1:E" and its colon are six characters. They stay by default, because
// they are what tells a reader it has never met what it is holding; they go
// only when they are what stands between the code and a smaller QR version.

provi("the HZ1:E label stays when dropping it would buy nothing", async () => {
  const enc = await encode({ encrypt: { suite: "L", code: CODE } });
  assert.equal(enc.status, 200);
  const { marked, bare } = enc.data.markerVersions;
  assert.equal(marked, bare, "this document is expected to sit inside a version");
  assert.equal(enc.data.marker, true);
  assert.equal(enc.data.markerDropped, null);
  assert.match(enc.data.payload, /^HZ1:E[A-Z2-9]{6}:/);
});

/** Grow a document until six characters are the difference between two QR
 *  versions. Incompressible filler, two characters at a time: each step moves
 *  the Base45 body by about three characters, under the six-wide window. */
async function onTheEdge(extra = {}) {
  let fill = "";
  for (let i = 0; i < 120; i += 1) {
    fill += Math.random().toString(36).slice(2, 4);
    const r = await api("/api/encode", "POST", {
      json: JSON.stringify({ ...DOC, fill }), type: "packed", codec: "B",
      encrypt: { suite: "L", code: CODE, ...extra },
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    if (r.data.markerDropped === "smaller-version") {
      minted.add(r.data.keyId);
      minnen.set(r.data.keyId, { payload: r.data.payload, password: CODE });
      return { r, fill };
    }
    revokeKey(r.data.keyId);
  }
  throw new Error("no version boundary within 120 steps");
}

provi("the label is dropped when it costs a QR version, and the code still reads",
  async () => {
    const { r, fill } = await onTheEdge();
    const { marked, bare } = r.data.markerVersions;
    assert.equal(bare, marked - 1);
    assert.equal(r.data.marker, false);
    assert.equal(r.data.fits.L, bare, "the code that was returned is the smaller one");
    assert.ok(r.data.payload.startsWith(r.data.keyId), "bare: key id, then body");
    assert.doesNotMatch(r.data.payload, /^HZ1:/);

    const dec = await api("/api/decode", "POST", { payload: r.data.payload, code: CODE });
    assert.equal(dec.status, 200, JSON.stringify(dec.data));
    assert.equal(dec.data.type, "encrypted");
    assert.deepEqual(JSON.parse(dec.data.json), { ...DOC, fill });

    // Bare changes nothing about what the code demands.
    const utan = await api("/api/decode", "POST", { payload: r.data.payload });
    assert.equal(utan.status, 401);
    assert.equal(utan.data.needsCode, true);
    const fel = await api("/api/decode", "POST",
      { payload: r.data.payload, code: "FELFELFELFEL1" });
    assert.equal(fel.status, 400);
    assert.equal(fel.data.wrongCodeOrCorrupt, true);

    // And the two spellings are the same code: put the label back by hand.
    const labelled = `HZ1:E${r.data.keyId}:${r.data.payload.slice(6)}`;
    const dec2 = await api("/api/decode", "POST", { payload: labelled, code: CODE });
    assert.equal(dec2.status, 200);
    assert.equal(dec2.data.json, dec.data.json);

    // marker: true keeps the label on the very same document, a version up.
    const kept = await api("/api/encode", "POST", {
      json: JSON.stringify({ ...DOC, fill }), type: "packed", codec: "B",
      encrypt: { suite: "L", code: CODE, marker: true },
    });
    minted.add(kept.data.keyId);
    assert.match(kept.data.payload, /^HZ1:E/);
    assert.equal(kept.data.fits.L, marked);
  });

provi("marker: false always drops the label; anything else odd is refused",
  async () => {
    const bar = await encode({ encrypt: { suite: "K", code: CODE, marker: false } });
    assert.equal(bar.status, 200);
    assert.equal(bar.data.marker, false);
    assert.equal(bar.data.markerDropped, "requested");
    assert.ok(bar.data.payload.startsWith(bar.data.keyId));
    const dec = await api("/api/decode", "POST", { payload: bar.data.payload, code: CODE });
    assert.equal(dec.status, 200);
    assert.deepEqual(JSON.parse(dec.data.json), DOC);

    const fel = await encode({ encrypt: { suite: "L", code: CODE, marker: "sometimes" } });
    assert.equal(fel.status, 400);
    assert.match(fel.data.error, /marker/);
  });

// What dropping the label costs, stated as a test. Revoking deletes the
// record, and for a bare code the record was the only thing that said what it
// was. The server can no longer KNOW it is an encrypted code -- but it must
// not hand it back as ordinary text without saying so.
provi("a bare code whose key is revoked is not passed off as plain text silently",
  async () => {
    const bar = await encode({ encrypt: { suite: "K", code: CODE, marker: false } });
    await api(`/api/keys/${bar.data.keyId}`, "DELETE");
    minted.delete(bar.data.keyId);
    const efter = await api("/api/decode", "POST", { payload: bar.data.payload, code: CODE });
    assert.equal(efter.status, 200);
    assert.equal(efter.data.type, "standard");
    assert.equal(efter.data.possiblyEncrypted, true);
    assert.match(efter.data.hint, new RegExp(bar.data.keyId));
    assert.match(efter.data.hint, /revoked/);
  });

provi("the fetch-free form never loses its header", async () => {
  const f = await encode({ encrypt: { suite: "F", code: CODE, marker: false } });
  assert.equal(f.status, 200);
  assert.match(f.data.payload, /^HZ1:FB[A-Z2-9]{6}:/);
  assert.equal(f.data.marker, null);
});

provi("ordinary text that merely looks like a bare code stays ordinary text",
  async () => {
    // Never an error: text is text. The first of these answered 400 until
    // this test was written -- every character is in the Base45 alphabet, the
    // triplets are not valid, and the exception escaped.
    for (const text of ["HELLO WORLD", "ABC234 THIS IS JUST A SHOUTED SENTENCE OK",
                        "ORDER 66 CONFIRMED FOR TUESDAY AT NOON EXACTLY"]) {
      const r = await api("/api/decode", "POST", { payload: text });
      assert.equal(r.status, 200, text);
      assert.equal(r.data.type, "standard", text);
      assert.equal(r.data.text, text);
    }
  });

provi("an unknown suite names the three that exist", async () => {
  const r = await encode({ encrypt: { suite: "X", code: CODE } });
  assert.equal(r.status, 400);
  assert.match(r.data.error, /one-time pad/);
});
