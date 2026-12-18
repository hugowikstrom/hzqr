// Every combination of payload type, codec, suite, password, mode and
// content -- each cell declaring what SHOULD happen before it is run.
//
// Why a matrix rather than more named tests. The named tests covered what
// someone thought of; the gaps were silent, and the gaps were real. Codec Z
// had never been exercised anywhere in this repository, encrypted or not.
// Neither had codeRequired:false, suite P without oneTime, suite K with a
// wrong password, or any profile/suite pair but one. A combination nobody
// listed simply did not exist.
//
// Here a cell is {ok: true} or {fails: "<reason>"}, and BOTH are assertions.
// "This combination is impossible" stops being an omission and becomes a
// claim the suite checks -- so when it stops being impossible, this fails and
// someone has to say so on purpose.
//
// The expectations come from the specification, deliberately not from reading
// the implementation: a rules function derived from the code would agree with
// the code about its own bugs.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { revokeKey } from "./keys.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 8600 + (process.pid % 200);
const BASE = `http://127.0.0.1:${PORT}`;
const CODE = "PROVKODABCDEF";
const WRONG = "PROVKODABCDEG";

// A catalogue profile that exists in catalog/profiles and suits FHIR.
const KATALOGPROFIL = "R5ZTD5";

// ------------------------------------------------------------------ content
const DOC = {
  resourceType: "Bundle", type: "collection",
  entry: Array.from({ length: 4 }, (_, i) => ({
    resource: {
      resourceType: "MedicationRequest", id: `rx-${i}`, status: "active",
      intent: "order", subject: { reference: "Patient/9001" },
      medicationCodeableConcept: { text: `Metoprolol ${50 + i * 25} mg` },
      dosageInstruction: [{ text: "1 tablett morgon och kväll" }],
    },
  })),
};

const CONTENT = {
  json:  JSON.stringify(DOC, null, 2),
  array: JSON.stringify(Array.from({ length: 20 },
           (_, i) => ({ id: i, namn: `rad ${i}`, vikt: i * 1.5 })), null, 2),
  // Not JSON, so the profile type must refuse it and the others must not.
  text:  "BEGIN:VCARD\nVERSION:3.0\nFN:Hugo Wikström\nTEL:+46700000000\nEND:VCARD\n",
  // Compresses to under hZqr-E1's 16-byte floor, so encryption must refuse.
  tiny:  '{"a":1}',
};

// ------------------------------------------------------------- the rule set
//
// Each rule is a claim about the format, written from what the design says
// rather than from what the code does.

function expected(c) {
  // A profile encodes a JSON document; anything else is not a profile's job.
  if (c.type === "profile" && (c.content === "text"))
    return { fails: "not JSON" };

  // Encryption needs something to encrypt. Standard IS the text, and a link
  // keeps the content on the server, which reads it either way.
  if (c.suite !== "off" && (c.type === "standard" || c.type === "link"))
    return { fails: "nothing to encrypt" };

  // There is no encrypted fragment wire form, so the combination is refused
  // rather than silently answered with a payload of the other kind.
  if (c.suite !== "off" && c.mode === "link")
    return { fails: "no encrypted fragment" };

  // Every suite here is password-only or password-plus; none of them works
  // without one.
  if (c.suite !== "off" && c.password === "none")
    return { fails: "needs a password at encode" };

  // The floor bites hardest where the dictionary fits best, and a near-empty
  // document has nothing left to encrypt.
  if (c.suite !== "off" && c.content === "tiny")
    return { fails: "under the 16-byte floor" };

  // A wrong password is rejected by the document's own redundancy, since
  // zero growth leaves no room for a tag.
  if (c.suite !== "off" && c.password === "wrong")
    return { fails: "wrong password" };

  return { ok: true };
}

// ------------------------------------------------------------------ harness
const minted = new Set();
const behallna = [];     // keys kept on purpose, printed at the end
let child;

async function api(vag, metod = "GET", kropp = null) {
  const svar = await fetch(BASE + vag, {
    method: metod,
    headers: kropp ? { "Content-Type": "application/json" } : {},
    body: kropp ? JSON.stringify(kropp) : null,
  });
  return { status: svar.status, data: await svar.json().catch(() => ({})) };
}

before(async () => {
  child = spawn(process.execPath, [path.join(ROOT, "server", "index.mjs")], {
    env: { ...process.env, HZQR_PORT: String(PORT), HZQR_VARD: "127.0.0.1" },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let fel = "";
  child.stderr.on("data", (d) => { fel += d; });
  for (let i = 0; i < 100; i += 1) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; }
    catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server did not start on ${PORT}: ${fel}`);
});

after(() => {
  // Keys from cells that behaved are revoked; keys from cells that did NOT
  // are kept, with their password, because a deleted key makes the payload
  // unopenable forever and the moment you want to open it is exactly when a
  // test failed.
  for (const id of minted) revokeKey(id);
  if (behallna.length) {
    process.stderr.write(
      `\n${behallna.length} key(s) kept for investigation — the payload cannot ` +
      `be opened again without them:\n`);
    for (const k of behallna) process.stderr.write(`  ${JSON.stringify(k)}\n`);
  }
  child?.kill("SIGTERM");
});

/** Run one cell and check it against its declared expectation. */
async function run(c) {
  const vant = expected(c);
  const kod = c.password === "none" ? null : CODE;
  const kropp = {
    json: CONTENT[c.content],
    type: c.type,
    codec: c.codec,
    mode: c.mode,
    ...(c.type === "profile" ? { profile: c.profile } : {}),
    ...(c.suite === "off" ? {} : { encrypt: { suite: c.suite, code: kod } }),
  };

  const enc = await api("/api/encode", "POST", kropp);
  if (enc.data.keyId) minted.add(enc.data.keyId);

  const etikett = `${c.type}/${c.codec}/${c.suite}/${c.password}` +
                  `/${c.mode}/${c.content}${c.profile ? "/" + c.profile : ""}`;

  // A cell expected to fail at encode must fail at encode.
  if (vant.fails && vant.fails !== "wrong password") {
    assert.equal(enc.status, 400, `${etikett}: expected to fail (${vant.fails}) ` +
      `but encoded: ${JSON.stringify(enc.data).slice(0, 200)}`);
    return;
  }
  assert.equal(enc.status, 200,
    `${etikett}: expected to encode but got ${JSON.stringify(enc.data).slice(0, 200)}`);

  const dec = await api("/api/decode", "POST", {
    payload: enc.data.payload,
    code: c.password === "wrong" ? WRONG : kod,
  });

  if (vant.fails === "wrong password") {
    if (dec.status === 200) {
      behallna.push({ cell: etikett, keyId: enc.data.keyId ?? null,
                      payload: enc.data.payload, password: CODE });
      if (enc.data.keyId) minted.delete(enc.data.keyId);
    }
    // Suite S is the one form where the server KNOWS the password was
    // wrong, and says so: 403, counted. Everywhere else it is the document's
    // own redundancy that refuses, and that is a 400.
    assert.equal(dec.status, c.suite === "S" ? 403 : 400,
      `${etikett}: a wrong password was ACCEPTED — ` +
      JSON.stringify(dec.data).slice(0, 200));
    return;
  }

  if (dec.status !== 200 && enc.data.keyId) {
    behallna.push({ cell: etikett, keyId: enc.data.keyId,
                    payload: enc.data.payload, password: CODE });
    minted.delete(enc.data.keyId);
  }
  assert.equal(dec.status, 200,
    `${etikett}: expected to decode but got ${JSON.stringify(dec.data).slice(0, 200)}`);

  // What went in must come out. A link holds the content server-side and a
  // standard payload is the text itself; both still have to round-trip.
  const ut = dec.data.json ?? dec.data.text;
  const inn = CONTENT[c.content];
  if (c.content === "text" || c.type === "standard") {
    assert.equal(ut.trim(), inn.trim(), `${etikett}: content changed`);
  } else {
    assert.deepEqual(JSON.parse(ut), JSON.parse(inn), `${etikett}: content changed`);
  }
}

/** Build the cells. Not a blind cross-product: the dimensions that interact
 * are crossed fully, the rest are varied against a fixed background, which
 * is what keeps ~100 cells instead of ~1000 at 200 ms of scrypt each. */
function cells() {
  const ut = [];
  const bas = { codec: "B", mode: "plain", content: "json", profile: KATALOGPROFIL };

  // type x suite x password -- the three that genuinely interact.
  for (const type of ["standard", "packed", "profile", "link"])
    for (const suite of ["off", "F", "L", "K", "P", "S"])
      for (const password of ["right", "wrong", "none"]) {
        // Without encryption the password dimension is meaningless.
        if (suite === "off" && password !== "right") continue;
        ut.push({ ...bas, type, suite, password });
      }

  // Codec Z, which nothing in this repository had ever exercised.
  for (const type of ["packed", "profile"])
    for (const suite of ["off", "F", "L"])
      for (const codec of ["B", "Z"])
        ut.push({ ...bas, type, suite, codec, password: "right" });

  // The two context-mixing codecs. D goes wherever B goes; A has its prior
  // built in, so it is a packed-form codec - and a profile request ignores
  // the codec field altogether, because the profile names its own.
  for (const codec of ["D", "A"])
    for (const suite of ["off", "F", "L"])
      for (const content of ["json", "text"])
        ut.push({ ...bas, type: "packed", suite, codec, content, password: "right" });
  for (const codec of ["D", "A"])
    ut.push({ ...bas, type: "packed", suite: "F", codec, password: "wrong" });

  // Content shapes, including the two that must be refused.
  for (const content of ["json", "array", "text", "tiny"])
    for (const suite of ["off", "F", "L"])
      for (const type of ["packed", "profile"])
        ut.push({ ...bas, type, suite, content, password: "right" });

  // The fragment mode, which the site silently stopped using in 46e5b16.
  for (const mode of ["plain", "link"])
    for (const suite of ["off", "F", "L"])
      ut.push({ ...bas, type: "packed", suite, mode, password: "right" });

  // Automatic profile selection against each kind of encryption.
  for (const suite of ["off", "F", "L"])
    ut.push({ ...bas, type: "profile", profile: "auto", suite, password: "right" });

  // Deduplicate: the loops above overlap on purpose, so that removing one
  // does not silently drop coverage the others were relying on.
  const sedda = new Set();
  return ut.filter((c) => {
    const n = JSON.stringify(c);
    if (sedda.has(n)) return false;
    sedda.add(n);
    return true;
  });
}

const CELLER = cells();

test(`the matrix covers ${CELLER.length} combinations`, () => {
  // A guard against the generator quietly collapsing. If this number falls,
  // coverage was lost rather than tidied.
  assert.ok(CELLER.length >= 80, `only ${CELLER.length} cells`);
  const sviter = new Set(CELLER.map((c) => c.suite));
  assert.deepEqual([...sviter].sort(), ["F", "K", "L", "P", "S", "off"]);
  assert.ok(CELLER.some((c) => c.codec === "Z"), "codec Z must be exercised");
  for (const k of ["D", "A"])
    assert.ok(CELLER.some((c) => c.codec === k), `codec ${k} must be exercised`);
  assert.ok(CELLER.some((c) => c.mode === "link"), "the fragment mode must be exercised");
});

for (const c of CELLER) {
  const namn = `${c.type} · codec ${c.codec} · suite ${c.suite} · ` +
               `${c.password} password · ${c.mode} · ${c.content}` +
               (c.type === "profile" ? ` · ${c.profile}` : "");
  const vant = expected(c);
  test(`${namn} → ${vant.ok ? "works" : vant.fails}`, () => run(c));
}

// --------------------------------------------------- the fetch-free promise

test("a fetch-free code costs 6 or 7 header characters and no body at all",
  async () => {
    for (const [extra, vantat] of [
      [{ type: "packed", codec: "B" }, 6],
      [{ type: "profile", profile: KATALOGPROFIL }, 7],
    ]) {
      const klar = await api("/api/encode", "POST", { json: CONTENT.json, ...extra });
      const fri = await api("/api/encode", "POST",
        { json: CONTENT.json, ...extra, encrypt: { suite: "F", code: CODE } });
      assert.equal(fri.status, 200, JSON.stringify(fri.data));
      assert.match(fri.data.payload, /^HZ1:F[BZ]/);

      const huvud = (s) => s.slice(0, s.indexOf(":", 4) + 1).length;
      const kropp = (s) => s.length - huvud(s);
      assert.equal(kropp(fri.data.payload), kropp(klar.data.payload),
        "the cipher is length-preserving, so the body must be identical");
      assert.equal(huvud(fri.data.payload) - huvud(klar.data.payload), vantat);
    }
  });

test("a fetch-free code names no key, so there is nothing to revoke or lose",
  async () => {
    const fri = await api("/api/encode", "POST",
      { json: CONTENT.json, type: "packed", codec: "B",
        encrypt: { suite: "F", code: CODE } });
    assert.equal(fri.data.keyId, null);
    assert.equal(fri.data.suite, "F");
    // And decoding it touches no key record: the envelope is on the wire.
    const dec = await api("/api/decode", "POST",
      { payload: fri.data.payload, code: CODE });
    assert.equal(dec.status, 200);
    assert.equal(dec.data.keyId, null);
  });

// ------------------------------------------- the defects, as standing claims

test("a wrong password never returns an empty document as success", async () => {
  // Measured before the fix: 2 of 25 wrong passwords came back HTTP 200 with
  // {text: ""}, because brotli read the garbage as a valid zero-length
  // stream and asContent reported it as a successful decode. A pharmacy
  // would have seen an empty prescription instead of "wrong password".
  let accepterade = 0;
  for (let i = 0; i < 40; i += 1) {
    const enc = await api("/api/encode", "POST",
      { json: CONTENT.json, type: "packed", codec: "B",
        encrypt: { suite: "F", code: CODE } });
    const dec = await api("/api/decode", "POST",
      { payload: enc.data.payload, code: WRONG });
    if (dec.status === 200) accepterade += 1;
  }
  assert.equal(accepterade, 0, `${accepterade} of 40 wrong passwords accepted`);
});

test("a one-time pad is not spent by fetching its key record", async () => {
  // The invite links had this exact bug: a GET that consumes a single-use
  // thing is emptied by crawlers and link previews before its reader arrives.
  const enc = await api("/api/encode", "POST", {
    json: CONTENT.json, type: "packed", codec: "B",
    encrypt: { suite: "P", code: CODE, oneTime: true },
  });
  minted.add(enc.data.keyId);

  for (let i = 0; i < 3; i += 1) {
    const hamtad = await api(`/api/keys/${enc.data.keyId}`);
    assert.equal(hamtad.status, 200);
    assert.equal(hamtad.data.pad, null, "a GET must not hand out the pad");
    assert.equal(hamtad.data.padWithheld, true);
  }
  // The decode still works, so none of those fetches spent anything -- and
  // this decode IS the one delivery, which is why collecting the pad is
  // tested on a second code below rather than on this one.
  const dec = await api("/api/decode", "POST",
    { payload: enc.data.payload, code: CODE });
  assert.equal(dec.status, 200, JSON.stringify(dec.data));
  const efter = await api("/api/decode", "POST",
    { payload: enc.data.payload, code: CODE });
  assert.equal(efter.status, 410, "the successful decode spent the pad");

  // Collecting it explicitly is a POST, and that is what spends it for a
  // decoder that is not this server.
  const andra = await api("/api/encode", "POST", {
    json: CONTENT.json, type: "packed", codec: "B",
    encrypt: { suite: "P", code: CODE, oneTime: true },
  });
  minted.add(andra.data.keyId);
  const samlad = await api(`/api/keys/${andra.data.keyId}`, "POST");
  assert.equal(samlad.status, 200);
  assert.ok(samlad.data.pad, "a POST collects the pad");
  const igen = await api(`/api/keys/${andra.data.keyId}`, "POST");
  assert.equal(igen.status, 410);
});

test("an unknown mode is refused instead of quietly meaning \"not link\"",
  async () => {
    // The site sent "lank" from 46e5b16 until this was found, so every
    // fragment request produced an ordinary packed code and looked fine.
    const r = await api("/api/encode", "POST",
      { json: CONTENT.json, type: "packed", mode: "lank" });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /mode must be/);
  });

test("a case-folded payload is an error, not plain text", async () => {
  const enc = await api("/api/encode", "POST",
    { json: CONTENT.json, type: "packed", codec: "B",
      encrypt: { suite: "F", code: CODE } });
  const dec = await api("/api/decode", "POST",
    { payload: enc.data.payload.toLowerCase(), code: CODE });
  assert.equal(dec.status, 400);
  assert.match(dec.data.error, /case/i);
});

test("suite L refuses codeRequired:false where it is asked for, not two layers down",
  async () => {
    const r = await api("/api/encode", "POST", {
      json: CONTENT.json, type: "packed", codec: "B",
      encrypt: { suite: "L", code: null, codeRequired: false },
    });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /readable by anyone/);
    // And the refusal must not depend on how large the document is.
    const liten = await api("/api/encode", "POST", {
      json: CONTENT.tiny, type: "packed", codec: "B",
      encrypt: { suite: "L", code: null, codeRequired: false },
    });
    assert.equal(liten.status, 400);
    assert.match(liten.data.error, /readable by anyone/);
  });

test("a missing profile reports itself, rather than as a wrong password",
  async () => {
    // Every failure after decryption used to be relabelled "wrong password",
    // which sent people hunting for a typo that was not there.
    const enc = await api("/api/encode", "POST", {
      json: CONTENT.json, type: "profile", profile: KATALOGPROFIL,
      encrypt: { suite: "F", code: CODE },
    });
    assert.equal(enc.status, 200);
    const trasig = enc.data.payload.replace(KATALOGPROFIL, "ZZZZZZ");
    const dec = await api("/api/decode", "POST", { payload: trasig, code: CODE });
    assert.equal(dec.status, 404);
    assert.match(dec.data.error, /ZZZZZZ/);
  });
