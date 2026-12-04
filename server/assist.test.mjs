// Suite S: the server holds the lock.
//
// What is asserted here is the property, not the plumbing: the key record
// gives nothing away, a guess cannot be tested without the server, the
// server counts, and the count survives a restart and cannot be walked
// around through /api/decode.
//
// Its key records live in a directory of their own (HZQR_KEY_DIR), so the
// live store is never touched.

import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "hzqr-assist-"));
process.env.HZQR_KEY_DIR = DIR;

const { assistInput, assistAnswer, assistKey, seal, open, buildTweak } =
  await import("./encrypt.mjs");
const keys = await import("./keys.mjs");

const PORT = 9100 + (process.pid % 200);
const BASE = `http://127.0.0.1:${PORT}`;
const PW = "korrekt häst batteri";
const DOC = { patient: "Test Testsson", dos: "10 mg", antal: 30,
              anvisning: "1 tablett morgon och kväll i två veckor" };

let child;
async function api(vag, method = "GET", body) {
  const r = await fetch(BASE + vag, {
    method, headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await r.json(); } catch { /* no body */ }
  return { status: r.status, data };
}
const encode = (extra = {}) => api("/api/encode", "POST",
  { json: JSON.stringify(DOC), type: "packed", codec: "B",
    encrypt: { suite: "S", code: PW, marker: true, ...extra } });
const xFor = (record, pw) =>
  assistInput(pw, Buffer.from(record.salt, "hex")).toString("hex");

before(async () => {
  child = spawn(process.execPath, [path.join(ROOT, "server", "index.mjs")], {
    env: { ...process.env, HZQR_PORT: String(PORT), HZQR_VARD: "127.0.0.1",
           HZQR_INVITE_ONLY: "0", HZQR_KEY_DIR: DIR },
    stdio: ["ignore", "ignore", "pipe"] });
  let fel = "";
  child.stderr.on("data", (d) => { fel += d; });
  for (let i = 0; i < 100; i += 1) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server did not start on ${PORT}: ${fel}`);
});
after(() => { child?.kill("SIGTERM"); fs.rmSync(DIR, { recursive: true, force: true }); });

test("the code is no longer than the same code under suite K", async () => {
  const s = await encode();
  const k = await encode({ suite: "K" });
  assert.equal(s.status, 200);
  assert.equal(s.data.suite, "S");
  assert.equal(s.data.payload.length, k.data.payload.length);
});

test("the key record gives away neither the secret nor the verifier", async () => {
  const { data } = await encode();
  for (const method of ["GET", "POST"]) {
    const r = await api(`/api/keys/${data.keyId}`, method);
    assert.equal(r.status, 200);
    assert.equal(r.data.assist, true);
    assert.equal(r.data.material, null);
    assert.match(r.data.salt, /^[0-9a-f]{32}$/);
    const text = JSON.stringify(r.data);
    const stored = JSON.parse(fs.readFileSync(path.join(DIR, `${data.keyId}.json`), "utf8"));
    assert.ok(!text.includes(stored.material), "the secret went out");
    assert.ok(!text.includes(stored.verifier), "the verifier went out");
    assert.equal(r.data.verifier, undefined);
  }
});

test("a remote reader: fetch the record, ask once, decrypt locally", async () => {
  const { data } = await encode();
  const rec = (await api(`/api/keys/${data.keyId}`)).data;
  const un = await api(`/api/keys/${data.keyId}/unlock`, "POST", { x: xFor(rec, PW) });
  assert.equal(un.status, 200);
  const key = assistKey(Buffer.from(un.data.y, "hex"));
  const env = rec.envelope;
  const tweak = buildTweak("S", rec.id, env.codec, env.profile ?? "",
                           env.dictVersion ? `dict-v${env.dictVersion}` : "", null);
  const { base45Decode } = await import("./base45.mjs");
  const { decompress } = await import("./codec.mjs");
  const body = data.payload.replace(/^HZ1:E[A-Z2-9]{6}:/, "");
  const plain = await decompress(open(key, tweak, base45Decode(body)), env.codec);
  assert.deepEqual(JSON.parse(plain.toString("utf8")), DOC);
});

test("the server's own decoder opens it, and names a wrong password", async () => {
  const { data } = await encode();
  const ok = await api("/api/decode", "POST", { payload: data.payload, code: PW });
  assert.equal(ok.status, 200);
  assert.deepEqual(JSON.parse(ok.data.json), DOC);
  const fel = await api("/api/decode", "POST", { payload: data.payload, code: "fel" });
  assert.equal(fel.status, 403);
  assert.equal(fel.data.wrongCode, true);
  assert.equal(fel.data.triesLeft, keys.ASSIST_TRIES - 1);
  const utan = await api("/api/decode", "POST", { payload: data.payload });
  assert.equal(utan.status, 401);
  assert.equal(utan.data.needsCode, true);
});

test("five wrong passwords lock the key, for the right password too, on both paths", async () => {
  const { data } = await encode();
  const rec = (await api(`/api/keys/${data.keyId}`)).data;
  // Three through /unlock and two through /api/decode: ONE counter.
  for (let i = 0; i < 3; i += 1) {
    const r = await api(`/api/keys/${data.keyId}/unlock`, "POST", { x: xFor(rec, `fel ${i}`) });
    assert.equal(r.status, 403);
    assert.equal(r.data.triesLeft, keys.ASSIST_TRIES - 1 - i);
  }
  for (let i = 0; i < 2; i += 1) {
    const r = await api("/api/decode", "POST", { payload: data.payload, code: `fel d${i}` });
    assert.equal(r.status, 403);
  }
  const locked = await api(`/api/keys/${data.keyId}/unlock`, "POST", { x: xFor(rec, PW) });
  assert.equal(locked.status, 429);
  assert.equal(locked.data.assistLocked, true);
  assert.ok(locked.data.retryAfter > 0 && locked.data.retryAfter <= 900);
  assert.equal(locked.data.y, undefined);
  const viaDecode = await api("/api/decode", "POST", { payload: data.payload, code: PW });
  assert.equal(viaDecode.status, 429);
});

test("the count is on disk, expires with the window, and a right answer is not a try", () => {
  const rec = keys.createKeyRecord({ suite: "S", code: PW, envelope: { codec: "B" } });
  const x = (pw) => assistInput(pw, Buffer.from(rec.salt, "hex"));
  const t0 = 1_800_000_000_000;
  for (let i = 0; i < 10; i += 1) keys.assistUnlock(rec.id, x(PW), t0 + i);
  for (let i = 0; i < keys.ASSIST_TRIES; i += 1)
    assert.throws(() => keys.assistUnlock(rec.id, x(`fel ${i}`), t0 + 100 + i),
                  (e) => e.status === 403);
  // Read back from the file, as a restarted server would.
  const stored = JSON.parse(fs.readFileSync(path.join(DIR, `${rec.id}.json`), "utf8"));
  assert.equal(stored.failures.length, keys.ASSIST_TRIES);
  assert.equal(stored.assistY, undefined, "the key's precursor was written to disk");
  assert.throws(() => keys.assistUnlock(rec.id, x(PW), t0 + 200), (e) => e.status === 429);
  const later = t0 + 100 + keys.ASSIST_WINDOW_MS + 1;
  const y = keys.assistUnlock(rec.id, x(PW), later);
  assert.deepEqual(y, assistAnswer(Buffer.from(stored.material, "hex"), rec.id, x(PW)));
  assert.deepEqual(y, rec.assistY);
});

test("suite S cannot be made without a password, and malformed guesses are refused uncounted", async () => {
  const r = await api("/api/encode", "POST",
    { json: JSON.stringify(DOC), type: "packed", codec: "B",
      encrypt: { suite: "S", codeRequired: false } });
  assert.equal(r.status, 400);
  const { data } = await encode();
  for (const x of ["", "zz", "ab".repeat(31), 7])
    assert.equal((await api(`/api/keys/${data.keyId}/unlock`, "POST", { x })).status, 400);
  const rec = (await api(`/api/keys/${data.keyId}`)).data;
  assert.equal((await api(`/api/keys/${data.keyId}/unlock`, "POST", { x: xFor(rec, PW) })).status, 200);
  // A key of another suite has nothing to unlock.
  const k = await encode({ suite: "K" });
  assert.equal((await api(`/api/keys/${k.data.keyId}/unlock`, "POST", { x: "00".repeat(32) })).status, 400);
});

test("revoking ends it: no record, no unlock, no decode", async () => {
  const { data } = await encode();
  const rec = (await api(`/api/keys/${data.keyId}`)).data;
  assert.equal((await api(`/api/keys/${data.keyId}`, "DELETE")).status, 200);
  assert.equal((await api(`/api/keys/${data.keyId}/unlock`, "POST", { x: xFor(rec, PW) })).status, 404);
  const d = await api("/api/decode", "POST", { payload: data.payload, code: PW });
  assert.equal(d.status, 404);
});
