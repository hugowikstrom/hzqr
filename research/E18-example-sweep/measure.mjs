// E18 — every example document through every path, measured and verified.
//
// The question this answers is not "how small does it get", which E02 and
// E12 already measured on a curated corpus. It is narrower and more
// operational: for the 81 documents the site actually offers, WHICH PATHS
// WORK, what each costs, and does the document come back unchanged in both
// implementations. A path that measures well and round-trips wrong is worse
// than one that measures badly.
//
// Every number here comes from the real encoder and the real decoder over
// HTTP, and every round trip is checked twice -- once by the server and once
// by python/hzqr.py, because a disagreement between them does not throw. It
// decrypts to garbage and looks like a wrong password.
//
//     node research/E18-example-sweep/measure.mjs > research/E18-example-sweep/data.json
//
// Writes JSON on stdout and progress on stderr.

import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
const PORT = 8733;
const BASE = `http://127.0.0.1:${PORT}`;
const CODE = "SVEPKOD123456";

// A cap, because the point is what fits in a QR code. Anything far above the
// ceiling is recorded as "too large" without spending a minute compressing
// it, and the largest example is 309 kB.
const CROSS_CHECK_MAX = 64 * 1024;

async function api(vag, kropp) {
  const r = await fetch(BASE + vag, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(kropp),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

/** Does python/hzqr.py agree? Returns null when not applicable. */
function pythonReads(payload, code) {
  const args = [path.join(ROOT, "python", "hzqr.py"), "decode",
                "--payload", payload, "--base", BASE];
  if (code) args.push("--code", code);
  const r = spawnSync("python3", args, { encoding: "utf8", timeout: 120000 });
  if (r.status !== 0) return { ok: false, error: (r.stderr || "").trim().slice(0, 160) };
  return { ok: true, out: r.stdout };
}

const same = (a, b) => {
  try { return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b)); }
  catch { return a.trim() === b.trim(); }
};

// Real keys, generated once. RSA-2048 because that is what SITHS
// end-entity certificates are documented as; P-256 because mobile SITHS is
// documented as also supporting it, and it is the cheaper path we could not
// confirm is available for prescriptions.
const rsaPair = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const ecPair = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
const RSA = {
  pub: rsaPair.publicKey,
  sign: (b) => crypto.sign("sha256", b, {
    key: rsaPair.privateKey, padding: crypto.constants.RSA_PKCS1_PSS_PADDING }),
};
const ECDSA = {
  // ieee-p1363 rather than DER: 64 fixed bytes instead of 70-72 variable.
  // A printed code has no room for a length that wanders.
  sign: (b) => crypto.sign("sha256", b,
    { key: ecPair.privateKey, dsaEncoding: "ieee-p1363" }),
};

/** Base45 turns 2 bytes into 3 characters, with 2 characters for a trailing
 * odd byte. Counted rather than encoded, since only the length matters. */
const base45Chars = (n) => Math.floor(n / 2) * 3 + (n % 2 ? 2 : 0);

/** Ask qrencode, because an estimate near the ceiling is not an answer.
 * Returns the version, or null when it does not fit at all. */
function qrVersion(chars, ecc = "L") {
  const payload = "A".repeat(chars);   // alphanumeric, the dense mode
  const r = spawnSync("qrencode",
    ["-t", "PNG", "-l", ecc, "-s", "1", "-m", "0", "-o", "-"],
    { input: payload, maxBuffer: 1 << 24 });
  if (r.status !== 0 || !r.stdout?.length) return null;
  // width = 17 + 4 * version at -s 1 -m 0
  const width = r.stdout.readUInt32BE(16);
  return (width - 17) / 4;
}

const child = spawn(process.execPath, [path.join(ROOT, "server", "index.mjs")], {
  env: { ...process.env, HZQR_PORT: String(PORT), HZQR_VARD: "127.0.0.1" },
  stdio: ["ignore", "ignore", "inherit"],
});

const mintade = [];
try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch { /* waiting */ }
    if (i > 100) throw new Error("server did not start");
    await new Promise((r) => setTimeout(r, 100));
  }

  const lista = await (await fetch(`${BASE}/api/examples`)).json();
  const rader = [];

  for (const ex of lista) {
    const text = await (await fetch(
      `${BASE}/api/examples/${encodeURIComponent(ex.name)}`)).text();
    const rad = { name: ex.name, group: ex.group, bytes: ex.bytes };
    process.stderr.write(`${ex.name.padEnd(30)} ${String(ex.bytes).padStart(7)} B`);

    let obj = null;
    try { const v = JSON.parse(text); if (v && typeof v === "object") obj = v; }
    catch { /* not JSON, which is allowed and is itself a measurement */ }
    rad.json = obj !== null;
    rad.minified = obj ? Buffer.byteLength(JSON.stringify(obj)) : null;

    // -------------------------------------------------- the readable paths
    for (const [namn, kropp] of [
      ["packedB", { json: text, type: "packed", codec: "B" }],
      ["packedZ", { json: text, type: "packed", codec: "Z" }],
      ["profile", { json: text, type: "profile", profile: "auto" }],
    ]) {
      const r = await api("/api/encode", kropp);
      if (r.status !== 200) { rad[namn] = { error: r.data.error?.slice(0, 120) }; continue; }
      rad[namn] = {
        chars: r.data.sizes.payloadChars,
        compressed: r.data.sizes.compressed,
        fits: r.data.fits.L,
        fitsM: r.data.fits.M,
        profile: r.data.profile ?? null,
      };
      // Round trip, server side.
      const d = await api("/api/decode", { payload: r.data.payload });
      rad[namn].roundTrip = d.status === 200 && same(d.data.json ?? d.data.text, text);
      // And the other implementation, where the document is not enormous.
      if (ex.bytes <= CROSS_CHECK_MAX) {
        const py = pythonReads(r.data.payload, null);
        rad[namn].python = py.ok ? same(py.out, text) : false;
        if (!py.ok) rad[namn].pythonError = py.error;
      }
    }

    // --------------------------------------------------- the encrypted ones
    // Encryption is independent of which path is best, so it is measured
    // against the one that was: the comparison worth having is encrypted
    // against readable for the SAME path.
    const bas = rad.profile?.chars ? "profile" : "packedB";
    const basKropp = bas === "profile"
      ? { json: text, type: "profile", profile: rad.profile.profile }
      : { json: text, type: "packed", codec: "B" };

    for (const [namn, suite] of [["free", "F"], ["keyed", "L"]]) {
      const r = await api("/api/encode",
        { ...basKropp, encrypt: { suite, code: CODE } });
      if (r.status !== 200) { rad[namn] = { error: r.data.error?.slice(0, 120) }; continue; }
      if (r.data.keyId) mintade.push(r.data.keyId);
      rad[namn] = {
        chars: r.data.sizes.payloadChars,
        fits: r.data.fits.L,
        over: r.data.sizes.payloadChars - (rad[bas]?.chars ?? 0),
        basedOn: bas,
      };
      const d = await api("/api/decode", { payload: r.data.payload, code: CODE });
      rad[namn].roundTrip = d.status === 200 && same(d.data.json ?? d.data.text, text);
      if (ex.bytes <= CROSS_CHECK_MAX) {
        const py = pythonReads(r.data.payload, CODE);
        rad[namn].python = py.ok ? same(py.out, text) : false;
        if (!py.ok) rad[namn].pythonError = py.error;
      }
      // A wrong password must never open it.
      const fel = await api("/api/decode",
        { payload: r.data.payload, code: CODE + "X" });
      rad[namn].wrongRejected = fel.status !== 200;
    }

    // ------------------------------- what a signature would cost, measured
    // The clinical suite is NOT implemented, so nothing here is a payload
    // the system can produce. What it is: the real cryptographic operations
    // on the real compressed bytes, so the overhead is measured rather than
    // added up from key sizes. The question it answers is the only one that
    // matters for a printed prescription -- does it still fit.
    if (rad[bas]?.compressed) {
      const plain = Buffer.alloc(rad[bas].compressed);  // size is what counts
      rad.signed = {};
      for (const [namn, sig] of [["rsa", RSA], ["ecdsa", ECDSA]]) {
        // C-sig: the document in the clear, with a signature over it.
        const signatur = sig.sign(plain);
        const sigOnly = plain.length + signatur.length + 4;   // 4 = framing

        // C: a wrapped content key, nonce, tag, ciphertext, signature.
        const k = crypto.randomBytes(32);
        const wrapped = crypto.publicEncrypt(
          { key: RSA.pub, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
            oaepHash: "sha256" }, k);
        const full = plain.length + wrapped.length + 12 + 16 + signatur.length + 4;

        rad.signed[namn] = {
          signatureBytes: signatur.length,
          sigOnlyChars: base45Chars(sigOnly),
          sigOnlyFits: qrVersion(base45Chars(sigOnly)),
          fullChars: namn === "rsa" ? base45Chars(full) : null,
          fullFits: namn === "rsa" ? qrVersion(base45Chars(full)) : null,
        };
      }
    }

    rader.push(rad);
    process.stderr.write(
      `  packed ${rad.packedB?.chars ?? "—"}` +
      `  profile ${rad.profile?.chars ?? "—"}` +
      `  free ${rad.free?.chars ?? rad.free?.error?.slice(0, 20) ?? "—"}\n`);
  }

  process.stdout.write(JSON.stringify({
    generated: new Date().toISOString().slice(0, 10),
    code: CODE,
    crossCheckMaxBytes: CROSS_CHECK_MAX,
    rows: rader,
  }, null, 1) + "\n");
} finally {
  const { revokeKey } = await import(path.join(ROOT, "server", "keys.mjs"));
  for (const id of mintade) revokeKey(id);
  process.stderr.write(`\nrevoked ${mintade.length} key records\n`);
  child.kill("SIGTERM");
}
