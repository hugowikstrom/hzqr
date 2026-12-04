// Invite links: a link that grants access to the client that opens it, a
// limited number of times.
//
// WHY THIS EXISTS AT ALL
// The site has no access control. server/profiles.mjs says so in its header:
// "deliberately wide open — the brakes are brakes, not security." An invite
// link is only meaningful if there is something to be let into, so this module
// carries both halves: the invite, and a gate.
//
// THE GATE IS OFF UNLESS ASKED FOR. It turns on only when HZQR_INVITE_ONLY is
// set in the environment, because switching a running public site to
// invite-only locks out everyone currently using it, including whoever is
// reading a printed code right now. That is not a change to make as a side
// effect of adding a feature.
//
// WHAT "THE CLIENT THAT OPENS IT" MEANS
// A cookie, not an IP address. An IP is shared by everyone behind a router and
// changes when a phone moves between networks, so binding to one would both
// over-grant and lock people out. The cookie is a random id plus an HMAC over
// it under a server secret, so it cannot be forged or guessed, and it carries
// no information about who was invited.
//
// Each redemption spends one use and mints its own id, so the five grants from
// a five-use link are distinguishable in the log and can be revoked one at a
// time.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA = path.join(ROOT, "data");
const INVITE_DIR = path.join(DATA, "inbjudan");
const GRANT_DIR = path.join(DATA, "atkomst");
const SECRET_FILE = path.join(DATA, "invite-secret");

export const COOKIE = "hzqr_access";
export const DEFAULT_USES = 5;
const GRANT_DAYS = 365;

fs.mkdirSync(INVITE_DIR, { recursive: true });
fs.mkdirSync(GRANT_DIR, { recursive: true });

/** The HMAC key for grant cookies. Created once, 0600, never logged. */
function secret() {
  try {
    return fs.readFileSync(SECRET_FILE);
  } catch {
    const s = crypto.randomBytes(32);
    fs.writeFileSync(SECRET_FILE, s, { mode: 0o600 });
    return s;
  }
}

// Not profiles.mjs's newId(): that takes `byte % 31` over a 31-character
// alphabet, which is modulo-biased. Harmless for a display id, not acceptable
// for anything someone might try to guess.
const token = (bytes = 16) => crypto.randomBytes(bytes).toString("base64url");

const invitePath = (t) => path.join(INVITE_DIR, `${t}.json`);
const SAFE = /^[A-Za-z0-9_-]{16,64}$/;

/** Mint an invite. Returns { token, url, uses }. */
export function createInvite({ uses = DEFAULT_USES, note = "", base = "", admin = false } = {}) {
  const n = Math.max(1, Math.min(100, Number(uses) || DEFAULT_USES));
  const t = token(16);
  fs.writeFileSync(invitePath(t), JSON.stringify({
    created: new Date().toISOString(),
    uses: n,
    redeemed: [],
    note: String(note).slice(0, 200),
    // An admin invite grants the admin pages as well as the site. It is the
    // only way to become admin: there is no admin password to guess.
    ...(admin ? { admin: true } : {}),
  }, null, 2) + "\n");
  return { token: t, uses: n, url: `${base}/i/${t}` };
}

export function readInvite(t) {
  if (!SAFE.test(t)) return null;
  try { return JSON.parse(fs.readFileSync(invitePath(t), "utf8")); }
  catch { return null; }
}

export function listInvites() {
  return fs.readdirSync(INVITE_DIR).filter((f) => f.endsWith(".json")).map((f) => {
    const t = f.slice(0, -5);
    const inv = readInvite(t);
    return inv && {
      token: t, created: inv.created, uses: inv.uses,
      spent: inv.redeemed.length, left: inv.uses - inv.redeemed.length,
      note: inv.note,
    };
  }).filter(Boolean).sort((a, b) => a.created < b.created ? 1 : -1);
}

/** Spend one use and mint a grant. Returns the cookie value, or null. */
export function redeemInvite(t) {
  const inv = readInvite(t);
  if (!inv) return null;
  if (inv.redeemed.length >= inv.uses) return null;

  // Written before the cookie is handed out: a crash between the two must
  // lose the grant, never the count. Over-counting a use is recoverable by
  // minting another invite; under-counting is not recoverable at all.
  const id = token(16);
  inv.redeemed.push({ id, at: new Date().toISOString() });
  fs.writeFileSync(invitePath(t), JSON.stringify(inv, null, 2) + "\n");
  return mintGrant(id, { invite: t, ...(inv.admin ? { admin: true } : {}) });
}

/** Write the grant record and return the signed cookie value for it. */
function mintGrant(id, origin) {
  const sig = crypto.createHmac("sha256", secret()).update(id).digest("base64url");
  fs.writeFileSync(path.join(GRANT_DIR, `${id}.json`), JSON.stringify({
    ...origin, granted: new Date().toISOString(),
  }, null, 2) + "\n");
  return `${id}.${sig}`;
}

// ------------------------------------------------------------ the password
//
// A second way through the gate: one shared password, for the people an
// invite link is awkward to hand to. It grants exactly what an invite grants
// -- the same cookie, one grant record per browser, revocable one at a time --
// and is not counted, because a password has no number of uses.
//
// ONLY A SCRYPT HASH IS STORED, in data/ (which git ignores), never the
// password and never in the environment: `systemctl show` and /proc print a
// unit's environment to anyone who may read them.
//
// A shared password is guessable in a way a 128-bit invite token is not, so
// wrong guesses are rationed per address. The ration lives in memory: a
// restart forgets it, which costs an attacker nothing they could not get by
// waiting, and keeps addresses off the disk.

// Read at call time, not import time: the test points it at a scratch file so
// that running the suite can never replace the password of a live instance
// sharing this data directory.
const passwordFile = () =>
  process.env.HZQR_GATE_PASSWORD_FILE || path.join(DATA, "gate-password.json");
const SCRYPT = { N: 16384, r: 8, p: 1 };
export const PASSWORD_TRIES = 5;
const PASSWORD_WINDOW_MS = 15 * 60 * 1000;
const misses = new Map();           // address -> times of recent wrong guesses

const hashPassword = (pw, salt) =>
  crypto.scryptSync(String(pw).normalize("NFC"), salt, 32, SCRYPT);

/** Set (or replace) the gate password. Existing grants are left alone. */
export function setGatePassword(pw) {
  if (typeof pw !== "string" || pw.length < 8)
    throw new Error("the gate password must be at least 8 characters");
  const salt = crypto.randomBytes(16);
  fs.writeFileSync(passwordFile(), JSON.stringify({
    set: new Date().toISOString(),
    salt: salt.toString("base64url"),
    hash: hashPassword(pw, salt).toString("base64url"),
  }, null, 2) + "\n", { mode: 0o600 });
  fs.chmodSync(passwordFile(), 0o600);   // mode is ignored when the file exists
}

export function clearGatePassword() {
  try { fs.unlinkSync(passwordFile()); return true; } catch { return false; }
}

function passwordRecord() {
  try { return JSON.parse(fs.readFileSync(passwordFile(), "utf8")); }
  catch { return null; }
}

export const hasGatePassword = () => !!passwordRecord();
export const gatePasswordSetAt = () => passwordRecord()?.set ?? null;

/** Try the password for one address.
 *  Returns { cookie } on success, { throttled: true } when the address has
 *  used up its guesses, and { cookie: null } for a wrong password. */
export function redeemPassword(pw, address, now = Date.now()) {
  const rec = passwordRecord();
  if (!rec) return { cookie: null };
  const recent = (misses.get(address) ?? []).filter((t) => now - t < PASSWORD_WINDOW_MS);
  if (recent.length >= PASSWORD_TRIES) {
    misses.set(address, recent);
    return { cookie: null, throttled: true };
  }
  const want = Buffer.from(rec.hash, "base64url");
  const got = hashPassword(pw ?? "", Buffer.from(rec.salt, "base64url"));
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) {
    recent.push(now);
    misses.set(address, recent);
    // The map must not grow without bound under a spray of addresses.
    if (misses.size > 10000) {
      for (const [a, ts] of misses)
        if (!ts.some((t) => now - t < PASSWORD_WINDOW_MS)) misses.delete(a);
    }
    return { cookie: null, left: PASSWORD_TRIES - recent.length };
  }
  misses.delete(address);
  return { cookie: mintGrant(token(16), { password: true }) };
}

/** Grants made with the password, newest first — for the admin tool. */
export function listPasswordGrants() {
  return fs.readdirSync(GRANT_DIR).filter((f) => f.endsWith(".json")).map((f) => {
    try {
      const g = JSON.parse(fs.readFileSync(path.join(GRANT_DIR, f), "utf8"));
      return g.password ? { id: f.slice(0, -5), granted: g.granted } : null;
    } catch { return null; }
  }).filter(Boolean).sort((a, b) => a.granted < b.granted ? 1 : -1);
}

/** The grant record behind this request's cookie, or null. */
function grantOf(req) {
  const raw = req.headers?.cookie;
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== COOKIE) continue;
    const value = part.slice(eq + 1).trim();
    const dot = value.indexOf(".");
    if (dot < 0) return null;
    const id = value.slice(0, dot);
    const sig = value.slice(dot + 1);
    if (!SAFE.test(id)) return null;
    const want = crypto.createHmac("sha256", secret()).update(id).digest("base64url");
    // Constant-time: a length check first, because timingSafeEqual throws on
    // a length mismatch rather than returning false.
    if (sig.length !== want.length) return null;
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
    // Revocation: delete the grant file and the cookie stops working.
    try { return JSON.parse(fs.readFileSync(path.join(GRANT_DIR, `${id}.json`), "utf8")); }
    catch { return null; }
  }
  return null;
}

/** Does this request carry a valid, unrevoked grant? */
export const hasAccess = (req) => !!grantOf(req);

/** Does it carry a grant made from an admin invite? */
export const isAdmin = (req) => grantOf(req)?.admin === true;

export function revokeGrant(id) {
  if (!SAFE.test(id)) return false;
  try { fs.unlinkSync(path.join(GRANT_DIR, `${id}.json`)); return true; }
  catch { return false; }
}

export const inviteOnly = () =>
  !!process.env.HZQR_INVITE_ONLY && process.env.HZQR_INVITE_ONLY !== "0";

export function grantCookie(value, secureHint = true) {
  const bits = [
    `${COOKIE}=${value}`, "Path=/", "HttpOnly", "SameSite=Lax",
    `Max-Age=${GRANT_DAYS * 24 * 3600}`,
  ];
  if (secureHint) bits.push("Secure");
  return bits.join("; ");
}

/** Paths that must stay reachable without a grant, or the gate cannot be
 *  passed and a printed code cannot be read. */
export function alwaysOpen(pathname) {
  if (pathname.startsWith("/i/")) return true;          // the invite itself
  if (pathname === "/api/health") return true;          // monitoring
  if (pathname === "/style.css" || pathname === "/marke.svg") return true;
  if (/^\/ikon-\d+\.png$/.test(pathname)) return true;
  return false;
}
