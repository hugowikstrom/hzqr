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
export function createInvite({ uses = DEFAULT_USES, note = "", base = "" } = {}) {
  const n = Math.max(1, Math.min(100, Number(uses) || DEFAULT_USES));
  const t = token(16);
  fs.writeFileSync(invitePath(t), JSON.stringify({
    created: new Date().toISOString(),
    uses: n,
    redeemed: [],
    note: String(note).slice(0, 200),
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

  const id = token(16);
  const sig = crypto.createHmac("sha256", secret()).update(id).digest("base64url");
  inv.redeemed.push({ id, at: new Date().toISOString() });
  // Written before the cookie is handed out: a crash between the two must
  // lose the grant, never the count. Over-counting a use is recoverable by
  // minting another invite; under-counting is not recoverable at all.
  fs.writeFileSync(invitePath(t), JSON.stringify(inv, null, 2) + "\n");
  fs.writeFileSync(path.join(GRANT_DIR, `${id}.json`), JSON.stringify({
    invite: t, granted: new Date().toISOString(),
  }, null, 2) + "\n");
  return `${id}.${sig}`;
}

/** Does this request carry a valid, unrevoked grant? */
export function hasAccess(req) {
  const raw = req.headers?.cookie;
  if (!raw) return false;
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== COOKIE) continue;
    const value = part.slice(eq + 1).trim();
    const dot = value.indexOf(".");
    if (dot < 0) return false;
    const id = value.slice(0, dot);
    const sig = value.slice(dot + 1);
    if (!SAFE.test(id)) return false;
    const want = crypto.createHmac("sha256", secret()).update(id).digest("base64url");
    // Constant-time: a length check first, because timingSafeEqual throws on
    // a length mismatch rather than returning false.
    if (sig.length !== want.length) return false;
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return false;
    // Revocation: delete the grant file and the cookie stops working.
    return fs.existsSync(path.join(GRANT_DIR, `${id}.json`));
  }
  return false;
}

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
