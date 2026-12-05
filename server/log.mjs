// The site's own log: one JSON object per line, one file per day.
//
// WHAT IS WRITTEN: every request (time, method, path, status, duration,
// sizes), what an encode or decode did (type, profile, suite, sizes, and the
// error text when it failed), and what the scanner page reports about a read
// (image size, attempts, which remedy found the code -- or that none did).
//
// WHAT IS NEVER WRITTEN: the content of a code, a payload, a password, a
// cookie, or an address. A visitor is a short keyed hash of the address, so
// requests from one visitor can be told from another's without the log saying
// who anyone is. The key lives beside the log and never leaves the machine.
//
// OFF UNLESS IT HAS SOMEWHERE TO WRITE. The directory is HZQR_LOG_DIR, or
// data/logg under NODE_ENV=production (which the service sets). A test server
// has neither, so tests leave no trace in the live log.

import { createHmac, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DIR = process.env.HZQR_LOG_DIR ||
  (process.env.NODE_ENV === "production" ? path.join(ROOT, "data", "logg") : "");

export const logEnabled = () => !!DIR;
export const logDir = () => DIR;

// Ninety days is long enough to compare one month with the next and short
// enough that the log does not become an archive nobody decided to keep.
const KEEP_DAYS = 90;
function prune() {
  try {
    const grans = new Date(Date.now() - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
    for (const f of fs.readdirSync(DIR))
      if (/^\d{4}-\d\d-\d\d\.jsonl$/.test(f) && f.slice(0, 10) < grans)
        fs.unlinkSync(path.join(DIR, f));
  } catch { /* nothing to prune */ }
}
let prunedOn = "";

let salt = null;
function getSalt() {
  if (salt) return salt;
  const fil = path.join(DIR, ".salt");
  try { salt = fs.readFileSync(fil); }
  catch {
    fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
    salt = randomBytes(32);
    fs.writeFileSync(fil, salt, { mode: 0o600 });
  }
  return salt;
}

/** A visitor, as twelve hex characters that say nothing about the address. */
export function visitorId(ip) {
  if (!DIR) return null;
  return createHmac("sha256", getSalt()).update(String(ip)).digest("hex").slice(0, 12);
}

/** Browser and system, in a word each. The full string is not kept. */
export function shortAgent(ua) {
  const s = String(ua || "");
  if (!s) return null;
  const os = /iPhone|iPad/.test(s) ? "iOS" : /Android/.test(s) ? "Android"
    : /Mac OS X/.test(s) ? "macOS" : /Windows/.test(s) ? "Windows"
    : /Linux/.test(s) ? "Linux" : "other";
  const br = /Edg\//.test(s) ? "Edge" : /Firefox\//.test(s) ? "Firefox"
    : /Chrome\//.test(s) ? "Chrome" : /Safari\//.test(s) ? "Safari"
    : /curl|python|node/i.test(s) ? "script" : "other";
  return `${br}/${os}`;
}

/** Append one line. A log that cannot be written must never break a request. */
export function logLine(obj) {
  if (!DIR) return;
  try {
    const nu = new Date();
    getSalt();
    const dag = nu.toISOString().slice(0, 10);
    if (dag !== prunedOn) { prunedOn = dag; prune(); }
    fs.appendFileSync(path.join(DIR, nu.toISOString().slice(0, 10) + ".jsonl"),
      JSON.stringify({ ts: nu.toISOString(), ...obj }) + "\n", { mode: 0o600 });
  } catch { /* disk full or read-only: the request still gets its answer */ }
}

// What the browser may report. Anything not named here is dropped, and what
// is kept is cut short, so the endpoint cannot be used to store arbitrary text.
const CLIENT_EVENTS = new Set(["scan-hit", "scan-miss", "scan-camera-error",
                               "scan-stopped", "js-error"]);
const CLIENT_FIELDS = ["source", "detector", "variant", "attempts", "ms", "width",
                       "height", "fileBytes", "fileType", "chars", "prefix",
                       "message", "where", "page"];

export function cleanClientEvent(body) {
  if (!body || typeof body !== "object" || !CLIENT_EVENTS.has(body.event)) return null;
  const ut = { event: body.event };
  for (const f of CLIENT_FIELDS) {
    const v = body[f];
    if (typeof v === "number" && Number.isFinite(v)) ut[f] = Math.round(v);
    else if (typeof v === "boolean") ut[f] = v;
    else if (typeof v === "string" && v) ut[f] = v.slice(0, f === "message" ? 200 : 40);
  }
  return ut;
}
