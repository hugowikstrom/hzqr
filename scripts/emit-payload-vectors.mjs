// Write testdata/encrypted-payload-vectors.json: real encrypted payloads
// together with everything needed to open them again.
//
// WHY THIS EXISTS. Until now no stored artefact in this repository could
// decrypt an HZ1:E or HZ1:F string. encrypt-vectors.json covers the raw
// cipher only -- its `derivations` bind password to key and its `vectors`
// bind key to ciphertext, but no ciphertext in it is sealed under a
// derivation key, so the two halves never meet. And the HTTP tests delete
// their key records, so a payload printed in a log was already unopenable by
// the time anyone looked at it.
//
// Each vector here carries the payload string, the password, the envelope
// and, where there is one, the key material and the pad. That is the whole
// kit: the assertions in server/payload-vectors.test.mjs and
// python/test_payload_vectors.py decrypt these with NO SERVER and NO
// data/nycklar, in both languages.
//
// Run deliberately, never by the test suite:
//     node scripts/emit-payload-vectors.mjs
//
// The other three vector files are regenerated immediately before being
// asserted, which makes them agreement checks between the two trees rather
// than frozen baselines. This one is committed and left alone, so a future
// version has to prove it still reads codes this version produced.

import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 8711;
const BASE = `http://127.0.0.1:${PORT}`;
const OUT = path.join(ROOT, "testdata", "encrypted-payload-vectors.json");
const KEY_DIR = path.join(ROOT, "data", "nycklar");

const PASSWORD = "VEKTORKOD2026";
const PROFILE = "R5ZTD5";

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
const TEXT = "BEGIN:VCARD\nVERSION:3.0\nFN:Hugo Wikström\nTEL:+46700000000\nEND:VCARD\n";

async function api(vag, kropp) {
  const r = await fetch(BASE + vag, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(kropp),
  });
  const data = await r.json();
  if (!r.ok) throw new Error(`${vag}: ${JSON.stringify(data)}`);
  return data;
}

const child = spawn(process.execPath, [path.join(ROOT, "server", "index.mjs")], {
  env: { ...process.env, HZQR_PORT: String(PORT), HZQR_VARD: "127.0.0.1" },
  stdio: ["ignore", "ignore", "inherit"],
});
try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch { /* waiting */ }
    if (i > 100) throw new Error("server did not start");
    await new Promise((r) => setTimeout(r, 100));
  }

  const fall = [
    { name: "F-packed", document: DOC,
      request: { type: "packed", codec: "B" }, suite: "F" },
    { name: "F-packed-zstd", document: DOC,
      request: { type: "packed", codec: "Z" }, suite: "F" },
    { name: "F-packed-text", document: TEXT, text: true,
      request: { type: "packed", codec: "B" }, suite: "F" },
    { name: "F-profile", document: DOC,
      request: { type: "profile", profile: PROFILE }, suite: "F" },
    { name: "E-packed-L", document: DOC,
      request: { type: "packed", codec: "B" }, suite: "L" },
    { name: "E-profile-K", document: DOC,
      request: { type: "profile", profile: PROFILE }, suite: "K" },
    { name: "E-packed-P", document: DOC,
      request: { type: "packed", codec: "B" }, suite: "P" },
  ];

  const vektorer = [];
  const attRensa = [];
  for (const f of fall) {
    const json = f.text ? f.document : JSON.stringify(f.document, null, 2);
    const svar = await api("/api/encode", {
      json, ...f.request, encrypt: { suite: f.suite, code: PASSWORD },
    });

    const v = {
      name: f.name,
      suite: f.suite,
      payload: svar.payload,
      password: PASSWORD,
      // The document exactly as a decoder must hand it back.
      expected: f.text ? f.document : JSON.stringify(f.document, null, 2),
      expectedIsText: !!f.text,
    };

    if (svar.keyId) {
      // Everything the key record holds, inlined. Without this the payload
      // is unopenable the moment the record is deleted -- which is the state
      // every earlier test left its payloads in.
      const rec = JSON.parse(
        fs.readFileSync(path.join(KEY_DIR, `${svar.keyId}.json`), "utf8"));
      v.keyId = rec.id;
      v.material = rec.material;
      v.pad = rec.pad;
      v.envelope = rec.envelope;
      attRensa.push(svar.keyId);
    } else {
      // Fetch-free: the envelope is in the header, so there is nothing to
      // inline. That is the property being recorded.
      v.keyId = null;
      v.material = null;
      v.pad = null;
      v.envelope = null;
    }
    vektorer.push(v);
    process.stderr.write(`  ${f.name.padEnd(16)} ${svar.payload.length} chars\n`);
  }

  fs.writeFileSync(OUT, JSON.stringify({
    format: "hzqr-encrypted-payload-vectors-1",
    note: "Real encrypted payloads with the key material and password needed " +
          "to open them offline, with no server and no data/nycklar. " +
          "Committed and never regenerated by the test run: a future version " +
          "has to prove it still reads codes this version produced.",
    generated: new Date().toISOString().slice(0, 10),
    password: PASSWORD,
    vectors: vektorer,
  }, null, 1) + "\n");
  process.stderr.write(`\nwrote ${OUT} (${vektorer.length} vectors)\n`);

  // The records are inlined above, so the live ones are no longer needed and
  // leaving them would let the store grow with every regeneration.
  const { revokeKey } = await import(path.join(ROOT, "server", "keys.mjs"));
  for (const id of attRensa) revokeKey(id);
} finally {
  child.kill("SIGTERM");
}
