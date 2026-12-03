// The invite link, end to end over real HTTP with the gate switched on.
//
// The claim under test is the one the feature is sold on: ONE link lets in
// FIVE different clients and not a sixth. "Different clients" means separate
// cookie jars, which is all a client is to this server.
//
// Mints one invite in data/inbjudan and removes it, and the grants it made,
// at the end.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createInvite, readInvite, revokeGrant } from "./invite.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 8700 + (process.pid % 200);
const BASE = `http://127.0.0.1:${PORT}`;
let child, invite;

before(async () => {
  child = spawn(process.execPath, [path.join(ROOT, "server", "index.mjs")], {
    env: { ...process.env, HZQR_PORT: String(PORT), HZQR_VARD: "127.0.0.1",
           HZQR_INVITE_ONLY: "1" },
    stdio: "ignore",
  });
  for (let i = 0; i < 100; i += 1) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) break; } catch { /* not up */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  invite = createInvite({ note: "invite.test.mjs" });
});

after(() => {
  const inv = invite && readInvite(invite.token);
  for (const g of inv?.redeemed ?? []) revokeGrant(g.id);
  if (invite) fs.rmSync(path.join(ROOT, "data", "inbjudan", `${invite.token}.json`),
                        { force: true });
  child?.kill("SIGTERM");
});

/** One client: accept the invite, return its cookie (or null if refused). */
async function accept() {
  const r = await fetch(`${BASE}/i/${invite.token}`, { method: "POST", redirect: "manual" });
  if (r.status !== 303) return { status: r.status, cookie: null };
  return { status: 303, cookie: r.headers.get("set-cookie").split(";")[0] };
}
const get = (vag, cookie) =>
  fetch(BASE + vag, { headers: cookie ? { Cookie: cookie } : {} });

test("without an invite the gated site answers 403, and says why", async () => {
  const r = await get("/");
  assert.equal(r.status, 403);
  assert.match(await r.text(), /invitation/i);
  assert.equal((await get("/api/health")).status, 200, "monitoring stays open");
});

test("looking at the link spends nothing, however often", async () => {
  assert.equal(invite.uses, 5, "five is the default");
  for (let i = 0; i < 8; i += 1) {
    assert.equal((await get(`/i/${invite.token}`)).status, 200);
    await fetch(`${BASE}/i/${invite.token}`, { method: "HEAD" });
  }
  assert.equal(readInvite(invite.token).redeemed.length, 0,
    "a link preview must not be able to empty the invite");
});

test("one link lets in five different clients, and not a sixth", async () => {
  const clients = [];
  for (let i = 0; i < 5; i += 1) {
    const c = await accept();
    assert.equal(c.status, 303, `client ${i + 1} was refused`);
    clients.push(c.cookie);
  }
  assert.equal(new Set(clients).size, 5, "each client gets its own grant");
  for (const [i, cookie] of clients.entries()) {
    assert.equal((await get("/", cookie)).status, 200, `client ${i + 1} cannot get in`);
    assert.equal((await get("/scan", cookie)).status, 200);
  }

  const sixth = await accept();
  assert.equal(sixth.status, 410);
  assert.equal(sixth.cookie, null);
  assert.equal((await get(`/i/${invite.token}`)).status, 410, "the page says it is used up");
  assert.equal((await get("/")).status, 403, "and the sixth client is still outside");
});

test("a grant cannot be forged, and can be taken back one client at a time",
  async () => {
    const inv = readInvite(invite.token);
    const id = inv.redeemed[0].id;
    assert.equal((await get("/", `hzqr_access=${id}.${"A".repeat(43)}`)).status, 403);
    assert.equal((await get("/", "hzqr_access=nonsense")).status, 403);

    // Revoking the first client's grant leaves the other four untouched. The
    // cookie itself is not known here -- only its id -- so the check is that
    // the id is gone and the rest remain.
    assert.equal(revokeGrant(id), true);
    const left = inv.redeemed.slice(1).filter((g) =>
      fs.existsSync(path.join(ROOT, "data", "atkomst", `${g.id}.json`)));
    assert.equal(left.length, 4);
  });
