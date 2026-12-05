// The site's log, over real HTTP: every request leaves a line, an encode and
// a decode say what they did, the scanner's reports are cut down to the
// fields the server names -- and neither a payload nor a password is ever in
// the file. The log, the keys and the access requests go to a scratch
// directory, so this can run beside a live instance.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createInvite, readInvite, revokeGrant } from "./invite.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 9200 + (process.pid % 60);
const BASE = `http://127.0.0.1:${PORT}`;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "hzqr-log-"));
const LOGG = path.join(DIR, "logg");
const PASSWORD = "a-password-nobody-should-log";
const SECRET_TEXT = "the-content-nobody-should-log";
let child, invite, cookie;

const post = (vag, body) => fetch(BASE + vag, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const fileText = () => fs.readdirSync(LOGG).filter((f) => f.endsWith(".jsonl"))
  .map((f) => fs.readFileSync(path.join(LOGG, f), "utf8")).join("");
const lines = () => fileText().split("\n").filter(Boolean).map((r) => JSON.parse(r));
// The line is written when the answer has gone out, which can be a moment
// after the client has it.
async function lineWhere(f) {
  for (let i = 0; i < 40; i += 1) {
    const hit = fs.existsSync(LOGG) && lines().find(f);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

before(async () => {
  child = spawn(process.execPath, [path.join(ROOT, "server", "index.mjs")], {
    env: { ...process.env, HZQR_PORT: String(PORT), HZQR_VARD: "127.0.0.1",
           HZQR_INVITE_ONLY: "0", HZQR_LOG_DIR: LOGG,
           HZQR_KEY_DIR: path.join(DIR, "keys"), HZQR_ACCESS_DIR: path.join(DIR, "access") },
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i += 1) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  invite = createInvite({ uses: 1, note: "log.test.mjs admin", admin: true });
  const r = await fetch(`${BASE}/i/${invite.token}`, { method: "POST", redirect: "manual" });
  cookie = r.headers.get("set-cookie").split(";")[0];
});

after(() => {
  if (invite) {
    for (const g of readInvite(invite.token)?.redeemed ?? []) revokeGrant(g.id);
    fs.rmSync(path.join(ROOT, "data", "inbjudan", `${invite.token}.json`), { force: true });
  }
  child?.kill("SIGTERM");
  fs.rmSync(DIR, { recursive: true, force: true });
});

test("an encode and its decodes are logged with what they did", async () => {
  const enc = await (await post("/api/encode", {
    json: JSON.stringify({ note: SECRET_TEXT }), encrypt: { suite: "S", code: PASSWORD } })).json();
  assert.equal(enc.suite, "S");
  const e = await lineWhere((r) => r.op === "encode");
  assert.equal(e.status, 200);
  assert.equal(e.suite, "S");
  assert.equal(e.chars, enc.payload.length);
  assert.ok(e.who && /^[0-9a-f]{12}$/.test(e.who));

  assert.equal((await post("/api/decode", { payload: enc.payload })).status, 401);
  const ask = await lineWhere((r) => r.op === "decode" && r.status === 401);
  assert.deepEqual(ask.flags, ["needsCode"]);

  assert.equal((await post("/api/decode", { payload: enc.payload, code: "wrong" })).status, 403);
  assert.ok(await lineWhere((r) => r.op === "decode" && r.status === 403 && r.flags?.includes("wrongCode")));

  assert.equal((await post("/api/decode", { payload: enc.payload, code: PASSWORD })).status, 200);
  const ok = await lineWhere((r) => r.op === "decode" && r.status === 200);
  assert.equal(ok.type, "encrypted");
  assert.equal(ok.withPassword, true);
});

test("a code that cannot be decoded leaves the reason", async () => {
  assert.equal((await post("/api/decode", { payload: "HZ1:PB:broken code" })).status, 400);
  const r = await lineWhere((x) => x.op === "decode" && x.status === 400);
  assert.match(r.error, /Could not decode/);
  assert.equal(r.chars, 18);
});

test("the scanner's report keeps the named fields and drops the rest", async () => {
  const svar = await post("/api/log", { event: "scan-miss", source: "photo", width: 4000,
    height: 3000, fileBytes: 2_500_000, fileType: "image/jpeg", attempts: 20,
    text: SECRET_TEXT, message: "x".repeat(500) });
  assert.equal(svar.status, 204);
  const r = await lineWhere((x) => x.kind === "client" && x.event === "scan-miss");
  assert.equal(r.width, 4000);
  assert.equal(r.fileType, "image/jpeg");
  assert.equal(r.text, undefined);
  assert.equal(r.message.length, 200);
});

test("an event the server does not know, or one too large, is refused", async () => {
  assert.equal((await post("/api/log", { event: "anything-else" })).status, 400);
  assert.equal((await post("/api/log", { event: "scan-miss", message: "x".repeat(3000) })).status, 400);
});

test("neither the password nor the content is anywhere in the file", () => {
  const allt = fileText();
  assert.ok(allt.length > 0);
  assert.equal(allt.includes(PASSWORD), false);
  assert.equal(allt.includes(SECRET_TEXT), false);
  assert.equal(/127\.0\.0\.1|::1/.test(allt), false);
});

test("everyone inside may read the log, and only an admin sees key ids", async () => {
  const svar = await fetch(`${BASE}/api/log`);
  assert.equal(svar.status, 200);
  const d = await svar.json();
  assert.equal(d.enabled, true);
  assert.equal(d.days.length, 1);
  assert.ok(d.lines.some((r) => r.op === "encode"));
  assert.equal(d.lines.some((r) => r.path === "/api/log" && r.method === "GET"), false);
  const ask = (rows) => rows.find((r) => r.status === 401 && r.flags?.includes("needsCode"));
  assert.match(ask(d.lines).error, /key ······/);
  const full = await (await fetch(`${BASE}/api/log`, { headers: { Cookie: cookie } })).json();
  assert.match(ask(full.lines).error, /key [A-Z2-9]{6}\b/);
  const sida = await fetch(`${BASE}/log`);
  assert.equal(sida.status, 200);
  assert.match(await sida.text(), /\/log\.js/);
});

test("an invite link's token is not written", () => {
  assert.equal(fileText().includes(invite.token), false);
  assert.ok(lines().some((r) => r.path === "/i/…"));
});

test("a server with nowhere to write logs nothing", async () => {
  const { logEnabled } = await import("./log.mjs");
  assert.equal(logEnabled(), false);     // this process has neither variable set
});
