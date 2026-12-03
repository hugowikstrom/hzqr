// Malformed payloads, awkward content and Unicode passwords, over HTTP.
//
// Every defect this project has found in encryption came from a failure
// path, not a success path: a wrong password returning an empty document
// with HTTP 200, a lowercase payload reported as plain text, a GET spending
// a one-time pad, a missing profile reported as a mistyped password. So
// this file is entirely about what should go wrong and how.
//
// Run through scripts/test-hard.sh, or directly:  node scripts/test-hard.mjs

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { revokeKey } from "../server/keys.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 8755;
const BASE = `http://127.0.0.1:${PORT}`;
const CODE = "HARDKOD123456";

let fel = 0;
const minted = new Set();
const ok = (villkor, text) => {
  if (villkor) return;
  fel += 1;
  process.stderr.write(`  FAIL: ${text}\n`);
};

async function api(vag, kropp, metod = "POST") {
  const r = await fetch(BASE + vag, {
    method: metod,
    headers: kropp ? { "Content-Type": "application/json" } : {},
    body: kropp ? JSON.stringify(kropp) : null,
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

async function encode(kropp) {
  const r = await api("/api/encode", kropp);
  if (r.data.keyId) minted.add(r.data.keyId);
  return r;
}

const DOC = { resourceType: "Bundle", type: "collection",
  entry: Array.from({ length: 4 }, (_, i) => ({ resource: {
    resourceType: "MedicationRequest", id: `rx-${i}`, status: "active",
    subject: { reference: "Patient/9001" },
    medicationCodeableConcept: { text: `Metoprolol ${50 + i * 25} mg` } } })) };
const JSON_IN = JSON.stringify(DOC, null, 2);

const child = spawn(process.execPath, [path.join(ROOT, "server", "index.mjs")], {
  env: { ...process.env, HZQR_PORT: String(PORT), HZQR_VARD: "127.0.0.1" },
  stdio: ["ignore", "ignore", "inherit"],
});

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch { /* wait */ }
    if (i > 100) throw new Error("server did not start");
    await new Promise((r) => setTimeout(r, 100));
  }

  // ------------------------------------------------- malformed and truncated
  process.stderr.write("malformed payloads\n");
  const gott = await encode({ json: JSON_IN, type: "packed", codec: "B",
                              encrypt: { suite: "F", code: CODE } });
  ok(gott.status === 200, "the control payload should encode");
  const P = gott.data.payload;

  // Truncation at many points. None may return 200 and none may hang.
  let truncated200 = 0;
  for (let cut = 6; cut < P.length; cut += 7) {
    const r = await api("/api/decode", { payload: P.slice(0, cut), code: CODE });
    if (r.status === 200) truncated200 += 1;
  }
  ok(truncated200 === 0, `${truncated200} truncated payloads decoded as success`);

  const trasiga = [
    ["empty body", "HZ1:FB" + P.slice(6, 12) + ":"],
    ["five-character salt", "HZ1:FBABCDE:" + P.slice(13)],
    ["lowercase salt", "HZ1:FBabcdef:" + P.slice(13)],
    ["unknown marker", "HZ1:QB123456:" + P.slice(13)],
    ["no marker at all", "HZ1:" + P.slice(13)],
    ["key id that does not exist", "HZ1:EZZZZZZ:" + P.slice(13)],
    ["bare, key id that does not exist", "ZZZZZZ" + P.slice(13)],
    ["bare, body one character short of a triplet", "ZZZZZZ" + P.slice(13, 13 + 25)],
    ["bare, six id characters and nothing else", "ZZZZZZ"],
    ["codec that is not B or Z", "HZ1:FXABCDEF:" + P.slice(13)],
    ["whole thing lowercased", P.toLowerCase()],
    ["a bare colon", "HZ1:"],
    ["header only", "HZ1:F"],
  ];
  for (const [namn, nyttolast] of trasiga) {
    const r = await api("/api/decode", { payload: nyttolast, code: CODE });
    ok(r.status !== 200 || r.data.type === "standard",
       `${namn}: expected a refusal, got ${r.status} ${JSON.stringify(r.data).slice(0, 90)}`);
    ok(r.status !== 500, `${namn}: a 500 is a crash, not a refusal`);
  }

  // A bare code -- no "HZ1:E" -- cut short. Its key still exists, so every
  // cut that keeps the key id must be refused as a damaged encrypted code.
  // The danger specific to this form is sliding through as plain text.
  const bar = await encode({ json: JSON.stringify(DOC), type: "packed", codec: "B",
                             encrypt: { suite: "K", code: CODE, marker: false } });
  ok(bar.status === 200 && bar.data.payload.startsWith(bar.data.keyId),
     `bare encode: ${bar.status} ${JSON.stringify(bar.data).slice(0, 90)}`);
  let bareSlipped = 0, bare5xx = 0;
  for (let cut = 7; cut < bar.data.payload.length; cut += 5) {
    const r = await api("/api/decode", { payload: bar.data.payload.slice(0, cut), code: CODE });
    if (r.status === 200) bareSlipped += 1;
    if (r.status >= 500) bare5xx += 1;
  }
  ok(bareSlipped === 0, `${bareSlipped} truncated bare codes came back as success`);
  ok(bare5xx === 0, `${bare5xx} truncated bare codes crashed the server`);

  // Whitespace inside a payload is content: space is a Base45 character and
  // stripping it is how a careless decoder corrupts a perfectly good code.
  const medNyrad = P.slice(0, 20) + "\n" + P.slice(20);
  const r1 = await api("/api/decode", { payload: medNyrad, code: CODE });
  ok(r1.status === 200, "a newline inside a payload must be tolerated");

  // ------------------------------------------------------- Unicode passwords
  process.stderr.write("Unicode and whitespace in passwords\n");
  const losenord = [
    ["plain ASCII", "HARDKOD123456"],
    ["Swedish letters", "lösenÅÄÖ12345"],
    ["leading and trailing spaces", "  mellanrum  "],
    ["a combining sequence", "étape12345"],
    ["an emoji", "pass🔐word123"],
    ["a very long one", "x".repeat(400)],
  ];
  for (const [namn, kod] of losenord) {
    const e = await encode({ json: JSON_IN, type: "packed", codec: "B",
                             encrypt: { suite: "F", code: kod } });
    ok(e.status === 200, `${namn}: should encode`);
    if (e.status !== 200) continue;
    const d = await api("/api/decode", { payload: e.data.payload, code: kod });
    ok(d.status === 200 && JSON.stringify(JSON.parse(d.data.json)) === JSON.stringify(DOC),
       `${namn}: should decode back to the document`);
    const w = await api("/api/decode", { payload: e.data.payload, code: kod + "x" });
    ok(w.status !== 200, `${namn}: a different password must not open it`);
  }

  // NFKC and stripping are part of the derivation, so these must be the same
  // password. Asserted because the two implementations strip different
  // whitespace sets unless told exactly which.
  const e2 = await encode({ json: JSON_IN, type: "packed", codec: "B",
                            encrypt: { suite: "F", code: "  normal123456  " } });
  const d2 = await api("/api/decode",
    { payload: e2.data.payload, code: "normal123456" });
  ok(d2.status === 200, "a password is stripped of surrounding whitespace");

  // ------------------------------------------------------- awkward documents
  process.stderr.write("awkward documents\n");
  const dokument = [
    ["non-ASCII throughout", JSON.stringify(
      { text: "Åska i Härnösand — 15 °C, snö och ös".repeat(12) })],
    ["an astral plane character", JSON.stringify({ t: "𝄞".repeat(80) })],
    ["a top-level array", JSON.stringify(
      Array.from({ length: 40 }, (_, i) => ({ i, v: `rad ${i}` })))],
    ["deep nesting", JSON.stringify(
      Array.from({ length: 40 }).reduce((a) => ({ n: a }), { leaf: "x".repeat(60) }))],
    ["awkward numbers", JSON.stringify(
      { a: 1.0, b: 1e21, c: -0, d: 2 ** 53, e: 0.1 + 0.2, f: [1e-7, -1e-7] })],
    ["not JSON at all", "BEGIN:VCARD\nVERSION:3.0\nFN:Hugo Wikström\n" +
      "ADR:Storgatan 1;Härnösand\nEND:VCARD\n".repeat(4)],
    ["CRLF line endings", "a,b,c\r\n1,2,3\r\n".repeat(30)],
  ];
  for (const [namn, text] of dokument) {
    for (const suite of [null, "F"]) {
      const kropp = { json: text, type: "packed", codec: "B" };
      if (suite) kropp.encrypt = { suite, code: CODE };
      const e = await encode(kropp);
      ok(e.status === 200, `${namn}${suite ? " encrypted" : ""}: should encode`);
      if (e.status !== 200) continue;
      const d = await api("/api/decode",
        { payload: e.data.payload, code: suite ? CODE : null });
      ok(d.status === 200, `${namn}${suite ? " encrypted" : ""}: should decode`);
      if (d.status !== 200) continue;
      const ut = d.data.json ?? d.data.text;
      const lika = (() => {
        try { return JSON.stringify(JSON.parse(ut)) === JSON.stringify(JSON.parse(text)); }
        catch { return ut === text; }
      })();
      ok(lika, `${namn}${suite ? " encrypted" : ""}: content changed in transit`);
    }
  }

  // --------------------------------------------------------- the key routes
  process.stderr.write("key routes\n");
  const kp = await encode({ json: JSON_IN, type: "packed", codec: "B",
                            encrypt: { suite: "P", code: CODE, oneTime: true } });
  ok(kp.status === 200, "suite P should encode");
  const badId = await api(`/api/keys/ZZZZZZ`, null, "GET");
  ok(badId.status === 404, "an unknown key id is a 404");
  const badShape = await api(`/api/keys/toolong1`, null, "GET");
  ok(badShape.status === 404, "a malformed key id is not a 500");

  process.stderr.write(fel ? `\n${fel} failures\n` : "\nhard cases: all refused or carried correctly\n");
} finally {
  for (const id of minted) revokeKey(id);
  child.kill("SIGTERM");
}
process.exit(fel ? 1 : 0);
