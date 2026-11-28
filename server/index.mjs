// hzQR — packa JSON i en enda QR-kod.
//
// Four QR types (picked in the UI after analysis, see analysis.mjs):
//   standard — the text as-is, no compression, works in every scanner
//   packed   — HZ1:P<K>:<Base45>, self-contained (minify -> codec -> Base45)
//   profile  — HZ1:R<K><ID>:<Base45>, dictionary/schema/JS codec published on
//              servern under profil-id:t (profiler.mjs)
//   lank     — HTTPS://HZQR.NATTVIKEN.COM/R/<ID>, servern returnerar datat
//              directly from data/lankar/
// <K> is the codec: B = brotli -q 11 (default, measured 5–9 % better), Z = zstd.
//
// Backward compatible: bare Base45 decodes as packed-zstd (the format that
// predates the type system), and #<base64url> fragments without a codec
// letter are zstd.
//
// The QR version is determined empirically: qrencode gets to say yes or no,
// and the version is read from the PNG width (-s 1 -m 0 gives width =
// 17 + 4*version). Its automatic choice sometimes fails near the capacity
// ceiling (segment splitting costs extra headers), so on a no we try once
// more with version 40 forced.

import http from "node:http";
import { spawn } from "node:child_process";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { base45Encode, base45Decode, looksLikeBase45 } from "./base45.mjs";
import { compress, decompress, CODECS } from "./codec.mjs";
import { measureData, measureText, measureOptions } from "./analysis.mjs";
import { createInvite, redeemInvite, readInvite, hasAccess, grantCookie, inviteOnly,
         alwaysOpen, listInvites } from "./invite.mjs";
import { shortlist, catalogProfileCount, v2DictPath, v2Bundle, v2Shortlist,
         readV2Profile, v2ProfileCount, listV2Profiles } from "./catalog.mjs";
import {
  HttpError, mayWrite, LINK_BASE,
  listProfiles, readProfile, createProfile, deleteProfile,
  extendProfile, exportProfile, dictionaryPathForVersion,
  createLink, readLink, listLinks, deleteLink,
  transform, untransform, SERVER_BASE } from "./profiles.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUBLIC_DIR = path.join(ROOT, "public");
// Two small self-contained pages. No stylesheet dependency: the gate must
// render even when /style.css is the thing being gated.
const gatePage = (title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} — hZqr</title>
<style>
 :root { color-scheme: light dark }
 body { margin:0; min-height:100vh; display:grid; place-items:center;
        font:16px/1.6 system-ui,sans-serif; padding:24px }
 main { max-width:34rem }
 h1 { font-size:1.4rem; margin:0 0 .6em }
 .hz { color:#1668c1; font-weight:700 }
 p { margin:0 0 1em; color:#444 }
 @media (prefers-color-scheme: dark) { p { color:#bbb } body { background:#111; color:#eee } }
 code { background:#8882; padding:.1em .35em; border-radius:3px }
</style></head><body><main>
<h1><span class="hz">hZ</span>qr — ${title}</h1>
${body}
</main></body></html>
`;

const invitePage = (token, left) => gatePage("you have been invited", `
<p>This link grants <strong>this browser</strong> access to hZqr and keeps it
for a year. It does not ask for an account and collects no details about you.</p>
<p>${left} of the link's uses ${left === 1 ? "remains" : "remain"}. Opening this
page spends none of them — only the button does.</p>
<form method="POST" action="/i/${token}">
<button type="submit" style="font:inherit;padding:.6em 1.2em;border:0;border-radius:6px;background:#1668c1;color:#fff;cursor:pointer">Accept the invitation</button>
</form>`);

const inviteNeededPage = () => gatePage("invitation needed", `
<p>This instance is open by invitation. An invite link grants access to the
browser it is opened in, and keeps it for a year.</p>
<p>If someone sent you a link of the form <code>/i/…</code>, open that link
rather than this page.</p>`);

const inviteSpentPage = () => gatePage("that link is used up", `
<p>That invite link has been used as many times as it was issued for, or it
never existed. Nothing is wrong with your browser.</p>
<p>Ask whoever sent it for a fresh one.</p>`);

const PORT = Number(process.env.HZQR_PORT || 8221);
const HOST = process.env.HZQR_VARD || "0.0.0.0";
const FRAGMENT_BASE = "HTTPS://HZQR.NATTVIKEN.COM/D#";
const MAX_BODY = 3 * 1024 * 1024;
const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

// ------------------------------------------------------------------ exempel
// Three sets: hand-written test documents matching catalogue types, raw
// reality fetched from open APIs, and the curated example collection.
const EXAMPLE_DIRS = [
  ["testdata", path.join(ROOT, "testdata", "catalogue")],
  ["holdout", path.join(ROOT, "testdata", "holdout")],
  ["real", path.join(ROOT, "testdata", "wild")],
  ["examples", path.join(ROOT, "examples")],
];

function listExamples() {
  const ut = [];
  for (const [group, dir] of EXAMPLE_DIRS) {
    let filer = [];
    try { filer = readdirSync(dir).filter((f) => f.endsWith(".json")).sort(); } catch { continue; }
    for (const f of filer) {
      try {
        ut.push({ group, name: f.replace(/\.json$/, ""),
                  bytes: statSync(path.join(dir, f)).size });
      } catch {}
    }
  }
  return ut;
}

function findExample(name) {
  for (const [, dir] of EXAMPLE_DIRS) {
    const f = path.join(dir, `${name}.json`);
    if (existsSync(f)) return f;
  }
  return null;
}

// -------------------------------------------------------------- qrencode
function runQrencode(payload, argv) {
  return new Promise((los) => {
    const p = spawn("qrencode", [...argv, "-o", "-"], { stdio: ["pipe", "pipe", "pipe"] });
    const bitar = [];
    p.stdout.on("data", (d) => bitar.push(d));
    p.on("close", (kod) => los(kod === 0 ? Buffer.concat(bitar) : null));
    p.on("error", () => los(null));
    p.stdin.on("error", () => {});
    p.stdin.end(payload);
  });
}

async function makeQr(payload, ecc, extraArgv) {
  const bas = ["-l", ecc, ...extraArgv];
  return (await runQrencode(payload, bas)) ?? (await runQrencode(payload, ["-v", "40", ...bas]));
}

const pngWidth = (png) => png.readUInt32BE(16);

async function tryEcc(payload, ecc) {
  const png = await makeQr(payload, ecc, ["-s", "1", "-m", "0"]);
  return png ? (pngWidth(png) - 17) / 4 : null;
}

// ---------------------------------------------------------------- helpers
function readBody(req) {
  return new Promise((los, fall) => {
    const bitar = [];
    let n = 0;
    req.on("data", (d) => {
      n += d.length;
      if (n > MAX_BODY) { fall(new HttpError(413, "Request too large (max 3 MB)")); req.destroy(); }
      else bitar.push(d);
    });
    req.on("end", () => los(Buffer.concat(bitar)));
    req.on("error", fall);
  });
}

async function readJsonBody(req) {
  const kropp = await readBody(req);
  try { return JSON.parse(kropp.toString("utf8")); }
  catch { throw new HttpError(400, "Request body is not valid JSON"); }
}

function sendJson(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

function clientIp(req) {
  const xff = req.headers["x-forwarded-for"];
  return (xff ? String(xff).split(",")[0].trim() : "") || req.socket.remoteAddress || "?";
}

function requireWriteBudget(req) {
  if (!mayWrite(clientIp(req)))
    throw new HttpError(429, "Too many writes — max 30 per hour per IP");
}

// ------------------------------------------------------- automatiskt profilval
//
// "auto" means: let the server find the best profile. Signatures produce a
// shortlist of a few candidates, and only THOSE are measured for real — an
// estimate will not do, because the actual gain depends on how the
// dictionary and the data meet. The user's own profiles are always tried;
// there are few of them.
//
// Returns {id, compressedBytes} or null when no profile beats plain packing.
async function pickBestProfile(obj) {
  const kandidater = [
    ...listProfiles().map((p) => p.id),
    ...shortlist(obj).map((k) => k.id),
  ];
  if (!kandidater.length) return null;

  // Baseline: what does it cost with no profile at all? A profile that does
  // not beat that is not worth naming.
  const withoutProfile = (await compress(Buffer.from(JSON.stringify(obj)), "B")).length;

  let best = null;
  for (const id of kandidater) {
    try {
      const { meta, dictPath, jsCode } = readProfile(id);
      const buf = await transform(obj, meta, jsCode);
      const n = (await compress(buf, meta.codec, dictPath)).length;
      if (!best || n < best.compressedBytes) best = { id, compressedBytes: n, name: meta.name };
    } catch { /* profilen fits inte datat — nästa */ }
  }
  return best && best.compressedBytes < withoutProfile ? best : null;
}

// ------------------------------------------------------------- payloadbygge
async function buildPayload({ type, obj, text, codec, profilId, mode }) {
  switch (type) {
    case "standard":
      return { payload: text };
    case "packed": {
      // JSON is minified first, which is free and usually saves a fifth.
      // Anything else is compressed exactly as it was typed, because for
      // plain content every byte is content — whitespace included.
      const source = obj !== null ? JSON.stringify(obj) : text;
      const compressed = await compress(Buffer.from(source, "utf8"), codec);
      if (mode === "link")
        return { payload: FRAGMENT_BASE + codec + compressed.toString("base64url"), packedBytes: compressed.length };
      return { payload: `HZ1:P${codec}:${base45Encode(compressed)}`, compressedBytes: compressed.length };
    }
    case "profile": {
      if (profilId === "auto") {
        const b = await pickBestProfile(obj);
        if (!b) throw new HttpError(400,
          "No profile beats plain compression for this data — use typ \"packad\"");
        profilId = b.id;
      }
      const { id, meta, dictPath, jsCode } = readProfile(profilId);
      const buf = await transform(obj, meta, jsCode).catch((e) => {
        throw new HttpError(400, `Profile ${id} does not fit this data: ${e.message}`);
      });
      const compressed = await compress(buf, meta.codec, dictPath);
      // The dictionary version goes in as .{V} — but only when V > 1, so that
      // payloads against un-extended profiles look exactly as they did before
      // versioning existed.
      const ver = meta.dictVersion > 1 ? `.${meta.dictVersion}` : "";
      return { payload: `HZ1:R${meta.codec}${id}${ver}:${base45Encode(compressed)}`,
               compressedBytes: compressed.length, profile: id,
               dictVersion: meta.dictVersion };
    }
    case "link": {
      const { id, url } = createLink(obj !== null ? JSON.stringify(obj) : text);
      return { payload: url, linkId: id };
    }
    default:
      throw new HttpError(400, `Unknown type: ${type} (standard, packed, profile or link)`);
  }
}

// A packed payload carries bytes, not necessarily a JSON document. Report it
// as whichever it turns out to be, so that content packed as plain text comes
// back as plain text instead of failing to parse.
function asContent(buf) {
  const text = buf.toString("utf8");
  try {
    const v = JSON.parse(text);
    if (v !== null && typeof v === "object") return { json: v };
  } catch { /* not JSON — it is text, which is allowed */ }
  return { text };
}

// ------------------------------------------------------------ payloadtolkning
async function parsePayload(ratt) {
  // Strip line breaks but NEVER spaces — space is a valid Base45 character.
  const s = String(ratt).replace(/[\r\n\t]+/g, "");
  if (!s) throw new HttpError(400, "Empty payload");

  // The HZ1 header: P<K>: or R<K><ID>:
  if (s.startsWith("HZ1:")) {
    const rest = s.slice(4);
    let m;
    if ((m = rest.match(/^P([BZ]):(.+)$/s))) {
      const buf = await decompress(base45Decode(m[2]), m[1]);
      return { type: "packed", codec: m[1], ...asContent(buf) };
    }
    if ((m = rest.match(/^R([BZ])([A-Z2-9]{6})(?:\.(\d+))?:(.+)$/s))) {
      const { meta, jsCode } = readProfile(m[2]);
      // Without .{V} the payload is from version 1 — dictionaries are
      // immutable, so an old code always decodes against exactly the
      // dictionary it was packed with.
      const ver = m[3] ? Number(m[3]) : 1;
      const dictPath = dictionaryPathForVersion(m[2], ver);
      const buf = await decompress(base45Decode(m[4]), m[1], dictPath);
      return { type: "profile", profile: m[2], profileName: meta.name, dictVersion: ver,
               json: await untransform(buf, meta, jsCode) };
    }
    throw new HttpError(400, "HZ1 payload with unknown type marker");
  }

  // A link to /R/<ID> — look it up locally.
  let m = s.match(/^HTTPS?:\/\/[^\/]+\/R\/([A-Z2-9]{8})\/?$/i);
  if (m) {
    const { kind, value } = readLink(m[1]);
    return { type: "link", linkId: m[1].toUpperCase(),
             ...(kind === "text" ? { text: value } : { json: value }) };
  }

  // Fragment: #<K><base64url> (new) or #<base64url> (old = zstd). Without an
  // explicit #, lowercase is only a HINT — plain text that happens to look
  // base64url-ish must fall through to standard rather than error.
  const brunn = s.indexOf("#");
  if (brunn !== -1 || /[a-z_]/.test(s)) {
    const frag = brunn !== -1 ? s.slice(brunn + 1) : s;
    try {
      const hel = Buffer.from(frag, "base64url");
      if (hel.length >= 4 && hel.subarray(0, 4).equals(ZSTD_MAGIC))
        return { type: "packed", codec: "Z", ...asContent(await decompress(hel, "Z")) };
      if (CODECS.includes(frag[0])) {
        const buf = Buffer.from(frag.slice(1), "base64url");
        return { type: "packed", codec: frag[0], ...asContent(await decompress(buf, frag[0])) };
      }
      throw new Error("okänt fragmentformat");
    } catch (e) {
      if (brunn !== -1) throw new HttpError(400, `Could not decode the fragment: ${e.message}`);
      // ingen # → troligen vanlig text, fall igenom
    }
  }

  // Bare Base45 = the pre-type-system format (zstd). Brotli as the fallback.
  if (looksLikeBase45(s)) {
    const buf = base45Decode(s);
    for (const k of ["Z", "B"]) {
      // Bare Base45 has no header to confirm the codec, so a wrong guess can
      // still "decompress" into noise. Only accept it if the result is JSON.
      try { const v = JSON.parse((await decompress(buf, k)).toString("utf8"));
            if (v !== null && typeof v === "object")
              return { type: "packed", codec: k, legacyFormat: true, json: v }; }
      catch {}
    }
  }

  // Nothing matched — treat it as plain text.
  return { type: "standard", text: ratt };
}

// ------------------------------------------------------------------- API
async function apiAnalyze(req, res) {
  const { json } = await readJsonBody(req);
  if (typeof json !== "string" || !json.trim())
    throw new HttpError(400, "The json field is missing or empty");
  // Content is content. JSON unlocks the schema layer and therefore profiles;
  // anything else is still compressible, still fits in a code, and is still
  // worth analysing. Not parsing is a fact about the input, not an error.
  let obj = null;
  try { obj = JSON.parse(json); }
  catch { obj = null; }
  if (obj === null || typeof obj !== "object") obj = null;

  const metrics = obj ? measureData(obj, json) : measureText(json);
  const options = await measureOptions(obj, json, tryEcc);
  sendJson(res, 200, { metrics, options });
}

async function apiEncode(req, res) {
  const { json, type = "packed", ecc = "L", codec = "B", profile = null, mode = "plain" }
    = await readJsonBody(req);
  if (typeof json !== "string" || !json.trim())
    throw new HttpError(400, "The json field is missing or empty");
  if (!["L", "M", "Q", "H"].includes(ecc))
    throw new HttpError(400, "ecc must be L, M, Q or H");
  if (!CODECS.includes(codec))
    throw new HttpError(400, "kodek must be B (brotli) or Z (zstd)");
  if (profile !== null && profile !== "auto" && !/^[A-Z2-9]{6}$/.test(profile))
    throw new HttpError(400, 'profil must be a 6-character id or "auto"');

  // Only the profile type genuinely needs JSON — it has a schema to satisfy.
  // Packed and link take whatever they are given.
  let obj = null;
  if (type !== "standard") {
    try { obj = JSON.parse(json); } catch { obj = null; }
    if (typeof obj !== "object" || obj === null) obj = null;
  }
  if (type === "profile" && obj === null)
    throw new HttpError(400,
      "A profile encodes a JSON document against its schema — this content is not JSON. " +
      "Use type \"packed\" instead.");
  if (type === "link") requireWriteBudget(req);

  const build = await buildPayload({ type, obj, text: json, codec, profilId: profile, mode });
  const payload = build.payload;

  const niver = ["L", "M", "Q", "H"];
  const versioner = await Promise.all(niver.map((n) => tryEcc(payload, n)));
  const fits = Object.fromEntries(niver.map((n, i) => [n, versioner[i]]));

  let png = null;
  if (fits[ecc] !== null) png = await makeQr(payload, ecc, ["-s", "4", "-m", "4"]);

  sendJson(res, 200, {
    type,
    sizes: {
      original: Buffer.byteLength(json, "utf8"),
      minified: obj ? Buffer.byteLength(JSON.stringify(obj), "utf8") : null,
      compressed: build.compressedBytes ?? build.packedBytes ?? null,
      payloadChars: payload.length,
    },
    fits,
    qrPng: png ? png.toString("base64") : null,
    payload,
    linkId: build.linkId ?? null,
  });
}

async function apiDecode(req, res) {
  const { payload } = await readJsonBody(req);
  if (typeof payload !== "string" || !payload)
    throw new HttpError(400, "The payload field is missing");
  let svar;
  try { svar = await parsePayload(payload); }
  catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, `Could not decode: ${e.message}`);
  }
  if (svar.json !== undefined) svar.json = JSON.stringify(svar.json, null, 2);
  sendJson(res, 200, svar);
}

// ---------------------------------------------------------------- routing
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
               ".css": "text/css; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml",
               ".webmanifest": "application/manifest+json", ".json": "application/json; charset=utf-8",
               // about.md is served as-is too: it is the page's source, and
               // readable without a browser.
               ".md": "text/markdown; charset=utf-8" };

const server = http.createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  // media-src/blob: is needed by the scanner page. The camera feed goes
  // through srcObject (no fetch), but the canvas/ImageBitmap path in photo
  // mode falls back to blob:. No Permissions-Policy is set anywhere for hzqr
  // — such a header in Caddy would silently kill getUserMedia.
  res.setHeader("Content-Security-Policy",
    "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; " +
    "style-src 'self'; script-src 'self'; connect-src 'self'");
  try {
    const url = new URL(req.url, "http://x");
    const vag = url.pathname;

    // The invite link. It must come before the gate below, or the gate would
    // block the only way through it.
    //
    // A USE IS SPENT ONLY ON POST, never on GET or HEAD. Mail clients and chat
    // apps fetch links to build previews -- Outlook, Slack and WhatsApp all do
    // -- so redeeming on GET means a five-use invite can be empty before the
    // person it was sent to ever clicks. Found by spending one with a single
    // HEAD request while testing. So GET shows a page with a button, and only
    // the button redeems.
    let inb;
    if ((inb = vag.match(/^\/i\/([A-Za-z0-9_-]{16,64})$/))) {
      const token = inb[1];
      if (req.method === "GET" || req.method === "HEAD") {
        const inv = readInvite(token);
        const left = inv ? inv.uses - inv.redeemed.length : 0;
        res.writeHead(left > 0 ? 200 : 410, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          // A preview fetch must not look like an acceptance to a crawler either.
          "X-Robots-Tag": "noindex, nofollow",
        });
        return res.end(left > 0 ? invitePage(token, left) : inviteSpentPage());
      }
      if (req.method === "POST") {
        const cookie = redeemInvite(token);
        if (!cookie) {
          res.writeHead(410, { "Content-Type": "text/html; charset=utf-8" });
          return res.end(inviteSpentPage());
        }
        res.writeHead(303, {
          "Set-Cookie": grantCookie(cookie, url.protocol === "https:" ||
            req.headers["x-forwarded-proto"] === "https"),
          "Location": "/",
          "Cache-Control": "no-store",
        });
        return res.end();
      }
    }

    // The gate. Off unless HZQR_INVITE_ONLY is set, because turning a running
    // public site invite-only locks out everyone already using it.
    if (inviteOnly() && !alwaysOpen(vag) && !hasAccess(req)) {
      res.writeHead(403, { "Content-Type": "text/html; charset=utf-8",
                           "Cache-Control": "no-store" });
      return res.end(inviteNeededPage());
    }

    if (req.method === "POST") {
      if (vag === "/api/analyze") return await apiAnalyze(req, res);
      if (vag === "/api/encode") return await apiEncode(req, res);
      if (vag === "/api/decode") return await apiDecode(req, res);
      if (vag === "/api/profiles") {
        requireWriteBudget(req);
        return sendJson(res, 201, await createProfile(await readJsonBody(req)));
      }
      if (vag === "/api/links") {
        requireWriteBudget(req);
        const { json } = await readJsonBody(req);
        return sendJson(res, 201, createLink(json));
      }
      let m = vag.match(/^\/api\/profiles\/([A-Z2-9]{6})\/extend$/);
      if (m) {
        requireWriteBudget(req);
        const { samples } = await readJsonBody(req);
        return sendJson(res, 200, await extendProfile(m[1], samples));
      }
    }

    if (req.method === "GET") {
      if (vag === "/api/health") return sendJson(res, 200, { status: "ok" });
      // Example files to try straight from the UI. The list is built from the
      // directories on every request — it is small, and that avoids a
      // generated manifest drifting out of step with reality.
      if (vag === "/api/examples") return sendJson(res, 200, listExamples());
      let me = vag.match(/^\/api\/examples\/([a-z0-9][\w.-]{0,80})$/i);
      if (me) {
        const fil = findExample(me[1]);
        if (!fil) throw new HttpError(404, `No example named ${me[1]}`);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        return res.end(readFileSync(fil));
      }
      if (vag === "/api/profiles") return sendJson(res, 200, listProfiles());
      let m = vag.match(/^\/api\/profiles\/([A-Z2-9]{6})$/);
      if (m) {
        const { id, meta } = readProfile(m[1]);
        return sendJson(res, 200, { id, ...meta });
      }
      // The configuration file a standalone decoder downloads.
      m = vag.match(/^\/api\/profiles\/([A-Z2-9]{6})\/export$/);
      if (m) {
        const paket = exportProfile(m[1]);
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="profile-${m[1]}.json"`,
        });
        return res.end(JSON.stringify(paket, null, 2));
      }
      // Dictionary versions, binary. Versions are immutable — cache hard.
      m = vag.match(/^\/api\/profiles\/([A-Z2-9]{6})\/dict\/(\d{1,4})$/);
      if (m) {
        const data = readFileSync(dictionaryPathForVersion(m[1], Number(m[2])));
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": `attachment; filename="dict-v${Number(m[2])}.bin"`,
          "Cache-Control": "public, max-age=31536000, immutable",
        });
        return res.end(data);
      }
      // --------------------------------------------------------- the v2 tree
      // A dictionary addressed by the sha256 of its content. Content
      // addressing means it can never change under a client: a different
      // dictionary is a different URL, so this is immutable in the strong
      // sense and not merely by convention.
      m = vag.match(/^\/api\/dicts\/([0-9a-f]{64})$/);
      if (m) {
        const vag2 = v2DictPath(m[1]);
        if (!vag2) throw new HttpError(404, `No dictionary ${m[1]}`);
        const data = readFileSync(vag2);
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": `attachment; filename="${m[1].slice(0, 16)}.bin"`,
          "Cache-Control": "public, max-age=31536000, immutable",
          "ETag": `"${m[1]}"`,
        });
        return res.end(req.method === "HEAD" ? undefined : data);
      }
      if (vag === "/api/v2/profiles") {
        return sendJson(res, 200, {
          count: v2ProfileCount(),
          profiles: listV2Profiles(),
        });
      }
      // The bundle: hashes, byte counts and fetch URLs, so a client can verify
      // what it downloaded and skip what it already holds.
      m = vag.match(/^\/api\/v2\/profiles\/([0-9]{8})$/);
      if (m) {
        const bundle = v2Bundle(m[1], SERVER_BASE);
        if (!bundle) throw new HttpError(404, `No v2 profile ${m[1]}`);
        return sendJson(res, 200, bundle);
      }
      if (vag === "/api/links") return sendJson(res, 200, listLinks());
      // The link type: return the content directly, in its own form. A text
      // link must come back as text/plain and not as a quoted JSON string —
      // a reader following the link wants what was stored, byte for byte.
      m = vag.match(/^\/[rR]\/([A-Za-z0-9]{8})\/?$/);
      if (m) {
        const { kind, value } = readLink(m[1]);
        if (kind === "json") return sendJson(res, 200, value);
        res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
        return res.end(req.method === "HEAD" ? undefined : value);
      }
    }

    if (req.method === "DELETE") {
      let m = vag.match(/^\/api\/profiles\/([A-Z2-9]{6})$/);
      if (m) { requireWriteBudget(req); deleteProfile(m[1]); return sendJson(res, 200, { deleted: m[1] }); }
      m = vag.match(/^\/api\/links\/([A-Za-z0-9]{8})$/);
      if (m) { requireWriteBudget(req); deleteLink(m[1]); return sendJson(res, 200, { deleted: m[1].toUpperCase() }); }
    }

    if (req.method === "GET" || req.method === "HEAD") {
      let fil = vag;
      if (fil === "/" || fil.toLowerCase() === "/d") fil = "/index.html";
      if (fil.toLowerCase() === "/demo") fil = "/demo.html";
      if (fil.toLowerCase() === "/scan") fil = "/scan.html";
      if (fil.toLowerCase() === "/about") fil = "/about.html";
      if (fil.toLowerCase() === "/results") fil = "/results.html";
      if (fil.toLowerCase() === "/report") fil = "/report.html";
      if (fil.toLowerCase() === "/paper") fil = "/paper.html";
      if (fil.toLowerCase() === "/invitation") fil = "/invitation.html";
      if (!/^\/[a-z0-9._-]+$/i.test(fil)) { res.writeHead(404); return res.end("not found"); }
      try {
        const data = readFileSync(path.join(PUBLIC_DIR, fil));
        res.writeHead(200, { "Content-Type": MIME[path.extname(fil)] ?? "application/octet-stream" });
        return res.end(req.method === "HEAD" ? undefined : data);
      } catch {
        res.writeHead(404); return res.end("not found");
      }
    }
    res.writeHead(405); res.end();
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    sendJson(res, status, { error: e.message });
  }
});

server.listen(PORT, HOST, () => console.log(`hzqr lyssnar på ${HOST}:${PORT}`));
