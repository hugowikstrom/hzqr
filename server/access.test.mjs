// Asking for access to the repository, and handling the requests as admin,
// over real HTTP. Requests go to a scratch directory and the token file is
// pointed at a path that does not exist, so this can run beside a live
// instance and can never reach GitHub.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createInvite, readInvite, revokeGrant } from "./invite.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 8920 + (process.pid % 60);
const BASE = `http://127.0.0.1:${PORT}`;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "hzqr-access-"));
let child, adminInvite, plainInvite, admin, plain;

async function accept(inv) {
  const r = await fetch(`${BASE}/i/${inv.token}`, { method: "POST", redirect: "manual" });
  return { cookie: r.headers.get("set-cookie").split(";")[0], to: r.headers.get("location") };
}
const ask = (body) => fetch(`${BASE}/api/access-requests`, {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const adminGet = (vag, cookie) =>
  fetch(BASE + vag, { headers: cookie ? { Cookie: cookie } : {} });
const act = (id, body, cookie, type = "application/json") =>
  fetch(`${BASE}/api/admin/access-requests/${id}`, {
    method: "POST", headers: { "Content-Type": type, Cookie: cookie },
    body: JSON.stringify(body) });

before(async () => {
  child = spawn(process.execPath, [path.join(ROOT, "server", "index.mjs")], {
    env: { ...process.env, HZQR_PORT: String(PORT), HZQR_VARD: "127.0.0.1",
           HZQR_INVITE_ONLY: "0", HZQR_ACCESS_DIR: DIR,
           HZQR_GITHUB_TOKEN_FILE: path.join(DIR, "no-token") },
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i += 1) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  adminInvite = createInvite({ uses: 1, note: "access.test.mjs admin", admin: true });
  plainInvite = createInvite({ uses: 1, note: "access.test.mjs" });
  admin = await accept(adminInvite);
  plain = await accept(plainInvite);
});

after(() => {
  for (const inv of [adminInvite, plainInvite]) {
    if (!inv) continue;
    for (const g of readInvite(inv.token)?.redeemed ?? []) revokeGrant(g.id);
    fs.rmSync(path.join(ROOT, "data", "inbjudan", `${inv.token}.json`), { force: true });
  }
  child?.kill("SIGTERM");
  fs.rmSync(DIR, { recursive: true, force: true });
});

test("a request is saved, a bad user name is not, and asking twice makes one row",
  async () => {
    assert.equal((await adminGet("/access")).status, 200);
    for (const github of ["", "-leading", "trailing-", "two--hyphens", "a/b", "x".repeat(40)])
      assert.equal((await ask({ github, want: "read" })).status, 400, `accepted "${github}"`);
    assert.equal((await ask({ github: "octo-cat", want: "admin" })).status, 400);

    const first = await ask({ github: "@octo-cat", want: "read", note: "hello" });
    assert.equal(first.status, 201);
    const again = await ask({ github: "Octo-Cat", want: "write", note: "changed my mind" });
    assert.equal((await again.json()).id, (await first.json()).id);
    assert.equal(fs.readdirSync(DIR).length, 1);
    const saved = JSON.parse(fs.readFileSync(path.join(DIR, fs.readdirSync(DIR)[0]), "utf8"));
    assert.deepEqual(Object.keys(saved).sort(),
      ["created", "github", "id", "note", "status", "updated", "want"],
      "nothing about the sender beyond what they typed");
    assert.equal(saved.want, "write");
  });

test("the admin pages exist only for an admin", async () => {
  assert.equal(admin.to, "/admin");
  assert.equal(plain.to, "/");
  for (const vag of ["/admin", "/admin.js", "/api/admin/access-requests"]) {
    assert.equal((await adminGet(vag)).status, 404, `${vag} without a cookie`);
    assert.equal((await adminGet(vag, plain.cookie)).status, 404, `${vag} as a guest`);
    assert.equal((await adminGet(vag, admin.cookie)).status, 200, `${vag} as admin`);
  }
});

test("an admin can decline and delete; adding needs a token the server lacks",
  async () => {
    const list = await (await adminGet("/api/admin/access-requests", admin.cookie)).json();
    assert.equal(list.canAdd, false);
    assert.equal(list.requests.length, 1);
    const id = list.requests[0].id;

    assert.equal((await act(id, { action: "decline" }, plain.cookie)).status, 404);
    assert.equal((await act(id, { action: "add" }, admin.cookie)).status, 409);
    assert.equal((await act(id, { action: "decline" }, admin.cookie, "text/plain")).status, 415,
      "a cross-site form cannot press the button");
    assert.equal((await act(id, { action: "nonsense" }, admin.cookie)).status, 400);

    const declined = await act(id, { action: "decline" }, admin.cookie);
    assert.equal((await declined.json()).status, "declined");
    assert.equal((await act(id, { action: "delete" }, admin.cookie)).status, 200);
    assert.equal((await act(id, { action: "delete" }, admin.cookie)).status, 404);
    assert.equal(fs.readdirSync(DIR).length, 0);
  });
