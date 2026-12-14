// hzQR — pack a document into a single QR code.
//
// Four QR types (picked in the UI after analysis, see analysis.mjs), and two
// encrypted forms that wrap a packed or profile payload:
//   standard — the text as-is, no compression, works in every scanner
//   packed   — HZ1:P<K>:<Base45>, self-contained (minify -> codec -> Base45)
//   profile  — HZ1:R<K><ID>:<Base45>, dictionary/schema/JS codec published on
//              the server under the profile id (profiles.mjs)
//   link     — HTTPS://HZQR.NATTVIKEN.COM/R/<ID>, the server returns the data
//              directly from data/lankar/
//   encrypted, key record — HZ1:E<KEYID>:<Base45>, put through hZqr-E1
//              (encrypt.mjs) under a key record (keys.mjs). The key id
//              replaces the codec letter AND the profile id, so the body is
//              the same length and the header is one character shorter than
//              the profile header it stands in for (five longer than the
//              packed header, which carries no id).
//              When those six characters of label are what stands between
//              the code and a smaller QR version, they are dropped and the
//              code is the bare <KEYID><Base45>, recognised by the key
//              existing. Otherwise the label stays, so a reader that has
//              never met this server knows what it is holding.
//   encrypted, fetch-free — HZ1:F<K><SALT>: or HZ1:F<K><ID>[.<V>].<SALT>:,
//              the same cipher keyed from the password alone. The envelope
//              stays on the wire, so nothing is stored on any server and the
//              code decodes offline; the header is 6 or 7 characters longer
//              than the code it replaces and the body is unchanged.
//              Encryption is NOT a profile setting: a profile may declare that
//              it wants it (meta.encryption), but the key and the password are
//              per code.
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
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { base45Encode, base45Decode, looksLikeBase45 } from "./base45.mjs";
import { compress, decompress, CODECS, PACKED_CODECS, CODEC_NAMES, haveCodec,
         payloadToBinary, payloadFromBinary, sealedStream, openStream } from "./codec.mjs";
import { measureData, measureText, measureOptions } from "./analysis.mjs";
import { createInvite, redeemInvite, readInvite, hasAccess, grantCookie, inviteOnly,
         alwaysOpen, listInvites, hasGatePassword, redeemPassword, isAdmin } from "./invite.mjs";
import { AccessError, REPO, createRequest, listRequests, setStatus, deleteRequest,
         addCollaborator, canAdd } from "./access.mjs";
import { shortlist, catalogProfileCount, v2DictPath, v2Bundle, v2Shortlist,
         readV2Profile, v2ProfileCount, listV2Profiles } from "./catalog.mjs";
import { seal, open as unseal, deriveKey, deriveProfileKey, deriveCodeKey,
         assistInput, assistKey,
         buildTweak, MIN_BYTES, MAX_BYTES } from "./encrypt.mjs";
import { logEnabled, logDir, logLine, visitorId, shortAgent, cleanClientEvent } from "./log.mjs";
import { createKeyRecord, readKeyRecord, keyRecordExists, recordDelivery, publicKeyView,
         assistUnlock,
         revokeKey, SUITES, KEY_ID, newCode, newSalt } from "./keys.mjs";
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
//
// The site's policy forbids inline styles, so this one block is admitted by
// its hash and nothing else is: no style attributes, only the classes below.
const GATE_CSS = `
 :root { color-scheme: light dark }
 body { margin:0; min-height:100vh; display:grid; place-items:center;
        font:16px/1.6 system-ui,sans-serif; padding:24px; box-sizing:border-box }
 main { max-width:34rem }
 h1 { font-size:1.4rem; margin:0 0 .6em }
 .hz { color:#1668c1; font-weight:700 }
 p { margin:0 0 1em; color:#444 }
 @media (prefers-color-scheme: dark) { p { color:#bbb } body { background:#111; color:#eee } }
 code { background:#8882; padding:.1em .35em; border-radius:3px }
 button { font:inherit; padding:.6em 1.2em; border:0; border-radius:6px;
          background:#1668c1; color:#fff; cursor:pointer }
 input { font:inherit; padding:.55em .7em; border:1px solid #8886; border-radius:6px;
         width:14em; max-width:100%; box-sizing:border-box; margin-right:.4em }
 .wrong { color:#b3261e }
 @media (prefers-color-scheme: dark) { .wrong { color:#ff8a80 } }
`;
const GATE_CSS_HASH = crypto.createHash("sha256").update(GATE_CSS).digest("base64");
const gatePage = (title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} — hZqr</title>
<style>${GATE_CSS}</style></head><body><main>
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
<button type="submit">Accept the invitation</button>
</form>`);

// The one gate page that picks a language: it is the page a stranger meets,
// and the password form on it has to be readable to whoever was told the
// password. `note` is one of "", "wrong", "throttled".
const GATE_TEXT = {
  en: {
    title: "invitation needed",
    lead: `<p>This instance is open by invitation. An invite link grants access to the
browser it is opened in, and keeps it for a year.</p>
<p>If someone sent you a link of the form <code>/i/…</code>, open that link
rather than this page.</p>`,
    or: "Or enter the password you were given:",
    label: "Password", button: "Enter",
    wrong: "That password is not right.",
    throttled: "Too many wrong attempts. Wait fifteen minutes and try again.",
  },
  sv: {
    title: "inbjudan krävs",
    lead: `<p>Den här sajten är öppen för inbjudna. En inbjudningslänk släpper in den
webbläsare som öppnar den, och gäller i ett år.</p>
<p>Har du fått en länk som ser ut som <code>/i/…</code>, öppna den i stället
för den här sidan.</p>`,
    or: "Eller skriv lösenordet du har fått:",
    label: "Lösenord", button: "Gå in",
    wrong: "Lösenordet stämmer inte.",
    throttled: "För många felaktiga försök. Vänta en kvart och försök igen.",
  },
};
const gateLanguage = (req) =>
  /^\s*sv\b/i.test(String(req.headers["accept-language"] || "")) ? "sv" : "en";

const inviteNeededPage = (req, note = "") => {
  const x = GATE_TEXT[gateLanguage(req)];
  const form = hasGatePassword() ? `
<form method="POST" action="/i/password">
<p>${x.or}</p>
${note ? `<p role="alert" class="wrong">${x[note]}</p>` : ""}
<p><input type="password" name="password" aria-label="${x.label}" placeholder="${x.label}"
 autocomplete="current-password" required autofocus>
<button type="submit">${x.button}</button></p>
</form>` : "";
  return gatePage(x.title, x.lead + form);
};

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
    // A Buffer is a binary frame: -8 puts it in byte mode exactly as given.
    const bin = Buffer.isBuffer(payload) ? ["-8"] : [];
    const p = spawn("qrencode", [...bin, ...argv, "-o", "-"], { stdio: ["pipe", "pipe", "pipe"] });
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
async function pickBestProfile(obj, tillaterKryptering = false) {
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
      // A profile that demands encryption cannot serve an unencrypted
      // request, and picking one here produced a 400 naming a profile the
      // caller never chose.
      if (meta.encryption?.required && !tillaterKryptering) continue;
      // A JS codec runs in a sandbox on THIS server and nowhere else, so a
      // code packed against one can never be read by the CLI, the phone or
      // anybody else's decoder. Choosing it automatically turns a printed
      // code into a code only this machine can read, which is not a trade
      // anyone asked for. Naming such a profile explicitly still works.
      if (meta.hasJsCodec) continue;
      const buf = await transform(obj, meta, jsCode);
      const n = (await compress(buf, meta.codec, dictPath)).length;
      if (!best || n < best.compressedBytes) best = { id, compressedBytes: n, name: meta.name };
    } catch { /* the profile does not fit this document — try the next */ }
  }
  return best && best.compressedBytes < withoutProfile ? best : null;
}

// ------------------------------------------------------- encryption glue
//
// Encryption wraps a payload that is otherwise finished. It is deliberately
// NOT a property of the profile: a profile is public, shared and immutable,
// while a key is per code, secret and revocable. A profile may *ask* for
// encryption through meta.encryption, and that is as far as the coupling goes.

/** Bind the whole envelope into the cipher, at zero cost.
 *
 * The tweak is never transmitted -- both ends read it off the key record --
 * so relabelling an encrypted payload as a different profile, codec or
 * dictionary yields garbage rather than a plausible document. The dictionary
 * VERSION occupies the tweak's transform slot because generation 1
 * dictionaries are versioned rather than content-addressed; v2 will put a
 * hash in the same place. What matters is that it is bound, not where.
 */
function tweakFor(suite, keyId, env) {
  return buildTweak(suite, keyId, env.codec, env.profile ?? "",
                    env.dictVersion ? `dict-v${env.dictVersion}` : "", null);
}

/** Put already-compressed bytes through hZqr-E1 and mint their key record.
 *
 * `compressed` is exactly the bytes the unencrypted payload would have
 * carried, so the resulting character count is the unencrypted count: the
 * cipher is length-preserving and Base45 is a fixed ratio. That equality is
 * asserted in the tests rather than claimed here.
 */
function refuseShortPayload(compressed, envelope) {
  // The other end of the same range. No QR code holds this much, so it is
  // only ever reached by encrypting a document that could not be printed
  // anyway -- but it used to be accepted, with the cipher's block counter
  // wrapping silently, so it is refused here by name.
  if (compressed.length > MAX_BYTES)
    throw new HttpError(400,
      `hZqr-E1 refuses payloads over ${MAX_BYTES} bytes, and this one is ` +
      `${compressed.length}. That is several times what the largest QR code ` +
      "can carry, so there is nothing to print; a link code is the type for " +
      "a document this size.",
      { tooLong: true, bytes: compressed.length, ceiling: MAX_BYTES });
  if (compressed.length < MIN_BYTES)
    throw new HttpError(400,
      `hZqr-E1 refuses payloads under ${MIN_BYTES} bytes, and this one is ` +
      `${compressed.length}. Padding up to the floor would need a length ` +
      "field, and a length field is growth. " +
      (envelope.profile
        // Worth saying explicitly, because it is counter-intuitive: the floor
        // bites hardest when the dictionary fits BEST. A document that is
        // nearly one of the profile's own samples compresses to almost
        // nothing, and almost nothing cannot be encrypted.
        ? `Profile ${envelope.profile} compressed this document to almost ` +
          "nothing, which is the dictionary working as intended -- there is " +
          "too little left to encrypt. Pack it without the profile to encrypt it."
        : "A payload that short is a near-empty document."),
      { tooShort: true, bytes: compressed.length, floor: MIN_BYTES });
}

async function sealPayload(compressed, envelope, encrypt) {
  if (encrypt.suite === "F")
    return await sealFree(compressed, envelope, encrypt.code);
  refuseShortPayload(compressed, envelope);
  const record = createKeyRecord({
    suite: encrypt.suite, code: encrypt.code, codeRequired: encrypt.codeRequired,
    oneTime: encrypt.oneTime, envelope, payloadBytes: compressed.length,
    note: encrypt.note ?? "",
  });
  let cipher;
  try {
    const key = record.suite === "S"
      ? assistKey(record.assistY)
      : deriveKey(Buffer.from(record.material, "hex"), record.id,
                  encrypt.code || null);
    const pad = record.pad ? Buffer.from(record.pad, "hex") : null;
    cipher = seal(key, tweakFor(record.suite, record.id, envelope),
                  compressed, pad);
  } catch (e) {
    // The record has to exist before sealing, because for suite P the pad is
    // part of it. So if sealing then throws, unwind it -- otherwise every
    // failed encode leaves a key in the store that names a code which was
    // never produced.
    revokeKey(record.id);
    throw e;
  }
  return {
    // Two spellings of the same code. The labelled one says what it is, so
    // any reader -- including one written by someone else -- knows what to do
    // with it. The bare one is the six-character key id and then the body:
    // six characters shorter, and recognisable only by asking whether the key
    // exists. apiEncode picks between them (see chooseMarker); the cipher,
    // the key and the body are identical either way.
    payload: `HZ1:E${record.id}:${base45Encode(cipher)}`,
    barePayload: record.id + base45Encode(cipher),
    markerMode: encrypt.marker,
    compressedBytes: compressed.length,
    keyId: record.id, suite: record.suite, codeRequired: record.codeRequired,
    oneTime: record.oneTime, profile: envelope.profile ?? null,
  };
}

/** The fetch-free suite: everything the reader needs is on the paper.
 *
 * `HZ1:F<K><SALT>:`            no profile
 * `HZ1:F<K><ID>[.<V>].<SALT>:` a profile
 *
 * The envelope is back on the wire, which is the whole trade: six or seven
 * characters of header against never needing the server again. The BODY is
 * unchanged in length -- the cipher is still length-preserving -- and the
 * profile id being visible means a bystander can once more tell a
 * prescription from a train ticket. That is the price, and it is stated in
 * the documents rather than left to be discovered.
 */
function freeHeader(codec, env, salt) {
  if (!env.profile) return `F${codec}${salt}`;
  const v = env.dictVersion > 1 ? `.${env.dictVersion}` : "";
  return `F${codec}${env.profile}${v}.${salt}`;
}

const freeTweak = (salt, env) =>
  buildTweak("F", salt, env.codec, env.profile ?? "",
             env.dictVersion ? `dict-v${env.dictVersion}` : "", null);

async function sealFree(compressed, envelope, code) {
  refuseShortPayload(compressed, envelope);
  if (!code) throw new HttpError(400,
    "The fetch-free suite has no secret but the password, so it cannot be " +
    "used without one.", { needsCode: true });
  const salt = newSalt();
  // Expensive once per profile, cheap per code -- see deriveProfileKey.
  const profileKey = deriveProfileKey(code, envelope.profile ?? "",
                                      envelope.dictVersion ?? 0);
  const key = deriveCodeKey(profileKey, salt);
  const cipher = seal(key, freeTweak(salt, envelope), compressed, null);
  return {
    payload: `HZ1:${freeHeader(envelope.codec, envelope, salt)}:` +
             base45Encode(cipher),
    compressedBytes: compressed.length,
    keyId: null, suite: "F", codeRequired: true, oneTime: false,
    salt, profile: envelope.profile ?? null,
  };
}

/** A profile may demand encryption. Resolve what it demands against what the
 * request asked for, with the profile winning -- otherwise a profile created
 * precisely so that its documents are never printed in the clear could be
 * used to print one in the clear by leaving a checkbox unticked. */
function demandedEncryption(id, meta, encrypt) {
  const krav = meta.encryption ?? null;
  if (!krav?.required) return encrypt;
  if (!encrypt)
    throw new HttpError(400,
      `Profile ${id} requires encryption: it was created with ` +
      "meta.encryption.required, so it cannot produce a readable code.",
      { needsEncryption: true, suite: krav.suite ?? "L",
        codeRequired: krav.code !== "optional" });
  return {
    ...encrypt,
    suite: krav.suite ?? encrypt.suite,
    codeRequired: krav.code === "optional" ? encrypt.codeRequired : true,
  };
}

// ------------------------------------------------------------- payloadbygge
async function buildPayload({ type, obj, text, codec, profilId, mode, encrypt = null }) {
  switch (type) {
    case "standard":
      if (encrypt) throw new HttpError(400,
        "The standard type IS the text, with no compressed payload to " +
        "encrypt. Use packed or profile.");
      return { payload: text };
    case "packed": {
      // JSON is minified first, which is free and usually saves a fifth.
      // Anything else is compressed exactly as it was typed, because for
      // plain content every byte is content — whitespace included.
      const source = obj !== null ? JSON.stringify(obj) : text;
      const compressed = await compress(Buffer.from(source, "utf8"), codec);
      if (encrypt) {
        // There is no encrypted fragment wire form -- parsePayload's fragment
        // branch understands only zstd magic or a leading codec letter -- so
        // the combination is refused rather than silently answered with a
        // payload of the other kind, which is what used to happen because
        // this branch returned before the mode check below.
        if (mode === "link") throw new HttpError(400,
          "A link fragment carries the payload in a URL, and there is no " +
          "encrypted fragment form. Use the plain payload with encryption, " +
          "or the fragment without it.");
        return await sealPayload(sealedStream(compressed, Buffer.from(source, "utf8"), codec),
                                 { profile: null, codec }, encrypt);
      }
      if (mode === "link")
        return { payload: FRAGMENT_BASE + codec + compressed.toString("base64url"), packedBytes: compressed.length };
      return { payload: `HZ1:P${codec}:${base45Encode(compressed)}`, compressedBytes: compressed.length };
    }
    case "profile": {
      if (profilId === "auto") {
        const b = await pickBestProfile(obj, !!encrypt);
        if (!b) throw new HttpError(400,
          "No profile beats plain compression for this data — use typ \"packad\"");
        profilId = b.id;
      }
      const { id, meta, dictPath, jsCode } = readProfile(profilId);
      const buf = await transform(obj, meta, jsCode).catch((e) => {
        throw new HttpError(400, `Profile ${id} does not fit this data: ${e.message}`);
      });
      const compressed = await compress(buf, meta.codec, dictPath);
      const krav = demandedEncryption(id, meta, encrypt);
      if (krav)
        return await sealPayload(
          sealedStream(compressed, buf, meta.codec),
          { profile: id, codec: meta.codec, dictVersion: meta.dictVersion },
          krav);
      // The dictionary version goes in as .{V} — but only when V > 1, so that
      // payloads against un-extended profiles look exactly as they did before
      // versioning existed.
      const ver = meta.dictVersion > 1 ? `.${meta.dictVersion}` : "";
      return { payload: `HZ1:R${meta.codec}${id}${ver}:${base45Encode(compressed)}`,
               compressedBytes: compressed.length, profile: id,
               dictVersion: meta.dictVersion };
    }
    case "link": {
      if (encrypt) throw new HttpError(400,
        "A link holds the content on the server, so encrypting the QR code " +
        "would protect nothing: the server reads it either way. Use packed " +
        "or profile.");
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

/** Decompress and un-transform whatever the cipher gave back.
 *
 * Shared by the encrypted branch and nothing else today, but written against
 * the envelope rather than against a payload string so that the encrypted
 * path has no second copy of the profile-decoding rules.
 */
async function decodeInner(compressed, env, { strict = false } = {}) {
  if (env.profile) {
    const { meta, jsCode } = readProfile(env.profile);
    const dictPath = dictionaryPathForVersion(env.profile, env.dictVersion || 1);
    const buf = strict ? await openStream(compressed, env.codec, dictPath)
                       : await decompress(compressed, env.codec, dictPath);
    return { profile: env.profile, profileName: meta.name,
             dictVersion: env.dictVersion || 1,
             json: await untransform(buf, meta, jsCode) };
  }
  const buf = strict ? await openStream(compressed, env.codec)
                     : await decompress(compressed, env.codec);
  if (strict) requirePlausible(buf);
  return asContent(buf);
}

/** The last line of defence for a decryption that has no tag.
 *
 * Measured, and the reason this exists: 2 of 25 wrong passwords came back
 * HTTP 200 with an EMPTY document. Brotli read the garbage as a valid
 * zero-length stream, and asContent happily reported `{text: ""}` as a
 * successful decode -- so a pharmacy would have seen an empty prescription
 * instead of "wrong password". The roughly 15 bits of redundancy that reject a
 * wrong key are about garbage that fails to decompress; decompressing to
 * NOTHING is the degenerate case that slipped through.
 *
 * Both checks are free and neither can reject a real document: encode
 * refuses empty input (apiEncode), and everything hZqr packs is text.
 */
function requirePlausible(buf) {
  if (!buf.length)
    throw new Error("decrypted to an empty document, which never encodes");
  // Valid UTF-8 survives a round trip; arbitrary bytes acquire replacement
  // characters and do not.
  if (Buffer.compare(Buffer.from(buf.toString("utf8"), "utf8"), buf) !== 0)
    throw new Error("decrypted to bytes that are not text");
}

/** HZ1:F — decrypt with nothing but the password. No server, ever.
 *
 * The envelope comes off the wire instead of out of a key record, so this
 * path makes no network call and needs no store. A decoder that has the
 * profile locally can read the code with the key server gone, the catalogue
 * gone and this repository gone.
 */
async function decryptFree(codec, profileId, dictVersion, salt, body, code) {
  const env = { profile: profileId || null, codec,
                dictVersion: profileId ? (dictVersion || 1) : 0 };
  if (!code)
    throw new HttpError(401,
      "This code is encrypted and needs its password. Nothing can supply " +
      "one -- there is no key record and no server involved.",
      { needsCode: true, keyId: null, suite: "F",
        profile: env.profile, salt });

  const profileKey = deriveProfileKey(code, env.profile ?? "",
                                      env.profile ? env.dictVersion : 0);
  const key = deriveCodeKey(profileKey, salt);
  const plain = unseal(key, freeTweak(salt, env), base45Decode(body), null);

  let out;
  try { out = await decodeInner(plain, env, { strict: true }); }
  catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400,
      "Wrong password, or the code was damaged. These are indistinguishable: " +
      "nothing in the payload says which, because an authentication tag would " +
      "have made the code longer.",
      { wrongCodeOrCorrupt: true, suite: "F", profile: env.profile });
  }
  return { type: "encrypted", suite: "F", keyId: null, salt,
           codeUsed: true, codec, ...out };
}

/** HZ1:E<KEYID>: — fetch the key record, derive, decrypt, then decode.
 *
 * Note the order of the last two steps. The one-time pad is spent only after
 * the content has actually come out, because a mistyped password must not
 * destroy the document: a failed attempt spends nothing.
 */
async function decryptPayload(keyId, body, code) {
  const record = readKeyRecord(keyId);
  if (record.codeRequired && !code)
    throw new HttpError(401,
      `This code is encrypted under key ${keyId} and needs its password.`,
      // The profile travels with the refusal so a reader can look up the
      // password it already holds for that profile instead of asking again.
      { needsCode: true, keyId, suite: record.suite,
        profile: record.envelope?.profile ?? null });
  if (record.suite === "P" && !record.pad)
    throw new HttpError(410,
      `Key ${keyId} was a one-time pad and has already been read. The pad is ` +
      "destroyed, so this code cannot be decoded again by anyone, including " +
      "the server. That is what one-time means.");

  // Suite S goes through the same counter as a remote reader's unlock. If
  // this path derived the key by itself, /api/decode would be the way around
  // the limit. A wrong password is refused here, by name -- the one suite
  // that can tell a wrong password from a damaged code.
  const key = record.suite === "S"
    ? assistKey(assistUnlock(keyId,
        assistInput(code, Buffer.from(record.salt, "hex"))))
    : deriveKey(Buffer.from(record.material, "hex"), keyId, code || null);
  const pad = record.pad ? Buffer.from(record.pad, "hex") : null;
  const plain = unseal(key, tweakFor(record.suite, keyId, record.envelope),
                       base45Decode(body), pad);

  let out;
  try { out = await decodeInner(plain, record.envelope, { strict: true }); }
  catch (e) {
    // A missing profile, a missing dictionary version or a JS codec that
    // crashed are real, nameable failures and used to be reported as "wrong
    // password", which sent people looking for a typo that was not there.
    // Only an unnameable failure -- decompression or parsing refusing the
    // bytes -- is the signature of a wrong password.
    if (e instanceof HttpError) throw e;
    // A wrong password and a damaged code fail identically here, and that is
    // a consequence of zero growth rather than an oversight: telling them
    // apart needs an authentication tag, and a tag costs bytes. What rejects
    // a wrong password is the plaintext's own redundancy -- measured at
    // about 15 bits: 0 of 40 000 random strings decompressed to a document.
    throw new HttpError(400,
      "Wrong password, or the code was damaged. These are indistinguishable: " +
      "nothing in the payload says which, because an authentication tag would " +
      "have made the code longer.",
      { wrongCodeOrCorrupt: true, keyId });
  }

  recordDelivery(keyId);
  return { type: "encrypted", suite: record.suite, keyId,
           codeUsed: !!code, codec: record.envelope.codec, ...out };
}

// ------------------------------------------------------------ payloadtolkning
async function parsePayload(ratt, { code = null } = {}) {
  // Strip line breaks but NEVER spaces — space is a valid Base45 character.
  const s = String(ratt).replace(/[\r\n\t]+/g, "");
  if (!s) throw new HttpError(400, "Empty payload");

  // A lowercase "hz1:e..." used to miss startsWith("HZ1:"), survive the
  // lenient base64url decode in the fragment branch, and come back as
  // {type: "standard"} with HTTP 200 -- an encrypted code reported as plain
  // text. The grammar is uppercase; say so instead of guessing.
  if (!s.startsWith("HZ1:") && /^hz1:/i.test(s))
    throw new HttpError(400,
      "This looks like an hZqr payload with its case changed. The grammar is " +
      "uppercase (HZ1:), and Base45 is case-sensitive, so the body cannot be " +
      "recovered by upper-casing it. Scan or copy the code again.");

  // The HZ1 header: P<K>: or R<K><ID>:
  if (s.startsWith("HZ1:")) {
    const rest = s.slice(4);
    let m;
    if ((m = rest.match(/^P([BZDA]):(.+)$/s))) {
      const buf = await decompress(base45Decode(m[2]), m[1]);
      return { type: "packed", codec: m[1], ...asContent(buf) };
    }
    if ((m = rest.match(/^E([A-Z2-9]{6}):(.+)$/s)))
      return await decryptPayload(m[1], m[2], code);
    // Two disjoint fetch-free forms: with a profile there is always a dot
    // before the salt, without one there is none, so neither can match the
    // other. Try the longer first.
    if ((m = rest.match(/^F([BZD])([A-Z2-9]{6})\.(?:([0-9]+)\.)?([A-Z2-9]{6}):(.+)$/s)))
      return await decryptFree(m[1], m[2], m[3] ? Number(m[3]) : 1, m[4], m[5], code);
    if ((m = rest.match(/^F([BZDA])([A-Z2-9]{6}):(.+)$/s)))
      return await decryptFree(m[1], null, 0, m[2], m[3], code);
    if ((m = rest.match(/^R([BZD])([A-Z2-9]{6})(?:\.(\d+))?:(.+)$/s))) {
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
      if (PACKED_CODECS.includes(frag[0])) {
        const buf = Buffer.from(frag.slice(1), "base64url");
        return { type: "packed", codec: frag[0], ...asContent(await decompress(buf, frag[0])) };
      }
      throw new Error("okänt fragmentformat");
    } catch (e) {
      if (brunn !== -1) throw new HttpError(400, `Could not decode the fragment: ${e.message}`);
      // no # → probably ordinary text, fall through
    }
  }

  // The bare encrypted form: <KEYID><Base45>, no marker at all. It is
  // recognised by the key existing, which is a local file check here. Tried
  // before the legacy bare format below because that one decodes the WHOLE
  // string as Base45, and six id characters in front of a body are not
  // guaranteed to be valid Base45 triplets.
  //
  // The existing key decides, not the body's length: a bare code cut short in
  // transit still starts with a key that exists, and must fail as a damaged
  // encrypted code rather than slide through as text.
  const bar = s.match(/^([A-Z2-9]{6})(.+)$/s);
  if (bar && looksLikeBase45(bar[2]) && keyRecordExists(bar[1]))
    return await decryptPayload(bar[1], bar[2], code);
  // Without the key there is only the shape to go on. 24 characters is
  // Base45 for the cipher's 16-byte floor.
  const kanVaraBar = bar && bar[2].length >= 24 && bar[2].length % 3 !== 1 &&
                     looksLikeBase45(bar[2]);

  // Bare Base45 = the pre-type-system format (zstd). Brotli as the fallback.
  if (looksLikeBase45(s)) {
    // The Base45 ALPHABET is not Base45: "HELLO WORLD" is all valid
    // characters and an invalid triplet. That used to escape as a 400, so a
    // QR code holding ordinary uppercase text could not be read at all.
    let buf = null;
    try { buf = base45Decode(s); } catch { /* not Base45 after all */ }
    for (const k of buf ? ["Z", "B"] : []) {
      // Bare Base45 has no header to confirm the codec, so a wrong guess can
      // still "decompress" into noise. Only accept it if the result is JSON.
      try { const v = JSON.parse((await decompress(buf, k)).toString("utf8"));
            if (v !== null && typeof v === "object")
              return { type: "packed", codec: k, legacyFormat: true, json: v }; }
      catch {}
    }
  }

  // Nothing matched — treat it as plain text. One thing is worth saying on
  // the way out: a bare encrypted code whose key has been revoked looks
  // exactly like this, because revoking deletes the record and the record
  // was the only thing that identified the code. That is what dropping the
  // marker costs, and the hint is how a reader finds out.
  if (kanVaraBar)
    return { type: "standard", text: ratt, possiblyEncrypted: true,
             possibleKeyId: bar[1],
             hint: `If this is an encrypted hZqr code, its key ${bar[1]} is ` +
                   "not on this server: it was never here, or it has been " +
                   "revoked." };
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

/** Validate the encryption half of an encode request.
 *
 * Returns null for "no encryption", which is the default: a code that nobody
 * asked to encrypt must never come back encrypted, since the password is
 * unrecoverable and an accidentally encrypted code is a lost document.
 */
function parseMarker(v) {
  if (v === undefined || v === null || v === "auto") return "auto";
  if (v === true || v === false) return v;
  throw new HttpError(400, 'encrypt.marker must be "auto", true or false');
}

/** Keep the "HZ1:E" label unless the room is actually needed.
 *
 * The label is what lets the format be implemented widely: a reader that has
 * never seen this server still knows it is holding an encrypted hZqr code and
 * where the key id sits. So it stays by default. But QR capacity moves in
 * steps, and six characters are now and then the difference between two
 * versions -- or between fitting and not. Only then is the label dropped,
 * and the response says that it was and why.
 *
 * "Needed" is measured, never estimated: both spellings are handed to
 * qrencode at the requested error-correction level.
 */
async function chooseMarker(build, ecc) {
  if (!build.barePayload) return build;
  const { barePayload, markerMode, ...rest } = build;
  if (markerMode === true)
    return { ...rest, marker: true, markerDropped: null };
  if (markerMode === false)
    return { ...rest, payload: barePayload, marker: false, markerDropped: "requested" };
  const [marked, bare] = await Promise.all(
    [rest.payload, barePayload].map((p) => tryEcc(p, ecc)));
  const drop = bare !== null && (marked === null || bare < marked);
  return {
    ...rest,
    payload: drop ? barePayload : rest.payload,
    marker: !drop,
    markerDropped: !drop ? null
      : marked === null ? "only-way-to-fit" : "smaller-version",
    markerVersions: { marked, bare },
  };
}

function parseEncryptOption(raw) {
  if (raw === null || raw === undefined || raw === false) return null;
  if (typeof raw !== "object")
    throw new HttpError(400, 'encrypt must be an object: {suite, code, oneTime}');
  const suite = raw.suite ?? "L";
  if (suite === "off" || suite === null) return null;
  if (suite !== "F" && !SUITES.includes(suite))
    throw new HttpError(400,
      `Unknown suite ${suite}. F = password only, fetch-free, nothing on the ` +
      "server at all; L = password only with a key record; K = password plus " +
      "a revocable server key; P = password plus a one-time pad; S = password " +
      "that only the server can test, a few tries at a time.");
  const code = typeof raw.code === "string" && raw.code.trim() ? raw.code : null;
  const codeRequired = raw.codeRequired !== false;
  // Refused HERE rather than two layers down in createKeyRecord, where it
  // was reached only after the 16-byte floor check -- so which error a
  // caller saw depended on how large their document was.
  if (!codeRequired && (suite === "L" || suite === "F"))
    throw new HttpError(400,
      "Suite L holds no secret but the password, so codeRequired: false " +
      "would leave the content readable by anyone who fetches the key " +
      "record. Use suite K or P if you want a code without a password.");
  if (!codeRequired && suite === "S")
    throw new HttpError(400,
      "Suite S exists to limit password guesses, so it cannot be used " +
      "without a password. Use suite K for a revocable code without one.");
  if (codeRequired && !code)
    throw new HttpError(400,
      "Encryption was asked for without a password. The password is the only " +
      "secret the server never holds, so without one the key endpoint hands " +
      "any reader everything they need. Send a password, or set " +
      "codeRequired: false and accept that.",
      { needsCode: true });
  return { suite, code, codeRequired, oneTime: !!raw.oneTime,
           // Key-record suites only. "auto" keeps the "HZ1:E<ID>:" label
           // unless dropping it buys a smaller QR code; true always keeps it;
           // false never does. The fetch-free form always carries its header,
           // because there is no record to ask.
           marker: parseMarker(raw.marker),
           note: typeof raw.note === "string" ? raw.note : "" };
}

async function apiEncode(req, res) {
  const { json, type = "packed", ecc = "L", codec = "B", profile = null,
          mode = "plain", encrypt: encryptRaw = null, binary = false }
    = await readJsonBody(req);
  if (typeof json !== "string" || !json.trim())
    throw new HttpError(400, "The json field is missing or empty");
  if (!["L", "M", "Q", "H"].includes(ecc))
    throw new HttpError(400, "ecc must be L, M, Q or H");
  if (!PACKED_CODECS.includes(codec))
    throw new HttpError(400, "codec must be B (brotli), Z (zstd), D (DaVinci) or A (Aurgus)");
  if (!haveCodec(codec))
    throw new HttpError(501, `codec ${codec} (${CODEC_NAMES[codec]}) is not built on this server`);
  if (profile !== null && profile !== "auto" && !/^[A-Z2-9]{6}$/.test(profile))
    throw new HttpError(400, 'profil must be a 6-character id or "auto"');
  // Silence here is what hid the client/server drift for months: an
  // unrecognised mode simply meant "not link", so a fragment request looked
  // like it worked and returned the other kind of payload.
  if (!["plain", "link"].includes(mode))
    throw new HttpError(400, `mode must be "plain" or "link", not "${mode}"`);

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

  Object.assign(req.logg, { op: "encode", type, ecc, codec, mode,
    originalBytes: Buffer.byteLength(json, "utf8") });
  const encrypt = parseEncryptOption(encryptRaw);
  let built;
  try {
    built = await buildPayload({ type, obj, text: json, codec,
                                 profilId: profile, mode, encrypt });
  } catch (e) {
    // Aurgus refuses what it cannot code (over 8192 bytes); that is the
    // caller's choice of codec, not a fault in the server.
    if (!(e instanceof HttpError) && /^codec A /.test(e.message)) throw new HttpError(400, e.message);
    throw e;
  }
  const build = await chooseMarker(built, ecc);
  const payload = build.payload;

  // binary: true asks for the QR code in byte mode - the codec's bytes as
  // they are, behind one marker byte, instead of Base45 text. The text
  // payload is returned either way; it is the same code in another wrapping.
  const frame = binary ? payloadToBinary(payload) : null;
  if (binary && !frame)
    throw new HttpError(400,
      "Only the packed forms have a binary frame (packed, or packed with the " +
      "fetch-free password suite). A profile, key-record or link code stays text.");
  const symbol = frame ?? payload;

  const niver = ["L", "M", "Q", "H"];
  const versioner = await Promise.all(niver.map((n) => tryEcc(symbol, n)));
  const fits = Object.fromEntries(niver.map((n, i) => [n, versioner[i]]));

  let png = null;
  if (fits[ecc] !== null) png = await makeQr(symbol, ecc, ["-s", "4", "-m", "4"]);
  Object.assign(req.logg, { chars: payload.length, qrVersion: fits[ecc],
    compressedBytes: build.compressedBytes ?? build.packedBytes ?? null,
    profile: build.profile ?? null, suite: build.suite ?? null });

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
    binary: frame ? frame.toString("base64") : null,
    binaryBytes: frame ? frame.length : null,
    linkId: build.linkId ?? null,
    // The key id is what the reader's decoder resolves; the password is never
    // echoed, because the client already has what it typed and the server has
    // no business repeating it.
    keyId: build.keyId ?? null,
    suite: build.suite ?? null,
    codeRequired: build.codeRequired ?? null,
    oneTime: build.oneTime ?? null,
    profile: build.profile ?? null,
    // Whether the code carries its "HZ1:E" label, and if not, why not.
    marker: build.marker ?? null,
    markerDropped: build.markerDropped ?? null,
    markerVersions: build.markerVersions ?? null,
  });
}

async function apiDecode(req, res) {
  const body = await readJsonBody(req);
  const { code = null } = body;
  let { payload } = body;
  // A scanner that read a byte-mode symbol sends its bytes as base64; they
  // become the text payload they stand for and everything else is unchanged.
  if (typeof body.binary === "string" && body.binary) {
    try { payload = payloadFromBinary(Buffer.from(body.binary, "base64")); }
    catch (e) { throw new HttpError(400, `Could not decode: ${e.message}`); }
  }
  if (typeof payload !== "string" || !payload)
    throw new HttpError(400, "The payload field is missing");
  if (code !== null && typeof code !== "string")
    throw new HttpError(400, "code must be a string");
  // For the log: how long the code is and which kind its header says it is.
  // Never the code itself.
  Object.assign(req.logg, { op: "decode", chars: payload.length, withPassword: !!code,
    format: (/^HZ1:([A-Z])/.exec(payload) ?? [])[1] ?? (/^https?:/i.test(payload) ? "url" : "other") });
  let svar;
  try { svar = await parsePayload(payload, { code }); }
  catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, `Could not decode: ${e.message}`);
  }
  if (svar.json !== undefined) svar.json = JSON.stringify(svar.json, null, 2);
  Object.assign(req.logg, { type: svar.type, codec: svar.codec ?? null,
    profile: svar.profile ?? null, suite: svar.suite ?? null,
    contentBytes: Buffer.byteLength(svar.json ?? svar.text ?? "", "utf8") });
  sendJson(res, 200, svar);
}

/** One day of the log for the admin page: the days there are, and that day's
 * lines, newest last. Capped, so a busy day cannot be megabytes of JSON. */
const LOG_MAX_LINES = 20_000;
const hideKeyIds = (r) => {
  if (r.path) r.path = r.path.replace(/^(\/api\/keys\/)[A-Z2-9]{6}/, "$1······");
  if (r.error) r.error = r.error.replace(/\b(key )[A-Z2-9]{6}\b/gi, "$1······");
  return r;
};
function readLog(day, admin = false) {
  const dir = logDir();
  if (!dir) return { enabled: false, days: [], day: null, lines: [], truncated: false };
  let days = [];
  try { days = readdirSync(dir).filter((f) => /^\d{4}-\d\d-\d\d\.jsonl$/.test(f))
          .map((f) => f.slice(0, 10)).sort(); } catch { /* nothing logged yet */ }
  const vald = days.includes(day) ? day : days[days.length - 1] ?? null;
  let lines = [], truncated = false;
  if (vald) {
    const rader = readFileSync(path.join(dir, vald + ".jsonl"), "utf8").split("\n").filter(Boolean);
    truncated = rader.length > LOG_MAX_LINES;
    for (const r of rader.slice(-LOG_MAX_LINES)) {
      try { const rad = JSON.parse(r); lines.push(admin ? rad : hideKeyIds(rad)); } catch { /* torn line */ }
    }
  }
  return { enabled: true, days, day: vald, lines, truncated };
}

// ---------------------------------------------------------------- routing
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
               ".css": "text/css; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml",
               ".webmanifest": "application/manifest+json", ".json": "application/json; charset=utf-8",
               // about.md is served as-is too: it is the page's source, and
               // readable without a browser.
               ".md": "text/markdown; charset=utf-8",
               ".mp4": "video/mp4", ".jpg": "image/jpeg" };

const server = http.createServer(async (req, res) => {
  // One log line per request, written when the answer has gone out. The
  // handlers add what they did to req.logg; nothing here reads a body.
  req.logg = {};
  if (logEnabled()) {
    const t0 = Date.now(), skrivet0 = req.socket.bytesWritten;
    res.on("finish", () => {
      const vagen = (req.url || "").split("?")[0];
      if (vagen === "/api/log" && req.method === "GET") return;   // reading the log is not news
      // An invite link's token is a way in for as long as it has uses left,
      // so the path is logged without it.
      logLine({ kind: req.logg.kind ?? "request", method: req.method,
        path: vagen.replace(/^\/i\/(?!password$).+/, "/i/…").slice(0, 120),
        status: res.statusCode, ms: Date.now() - t0,
        in: Number(req.headers["content-length"]) || 0,
        out: req.socket.bytesWritten - skrivet0,
        who: visitorId(clientIp(req)), agent: shortAgent(req.headers["user-agent"]),
        ...req.logg });
    });
  }
  res.setHeader("X-Content-Type-Options", "nosniff");
  // media-src/blob: is needed by the scanner page. The camera feed goes
  // through srcObject (no fetch), but the canvas/ImageBitmap path in photo
  // mode falls back to blob:. No Permissions-Policy is set anywhere for hzqr
  // — such a header in Caddy would silently kill getUserMedia.
  res.setHeader("Content-Security-Policy",
    "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; " +
    "style-src 'self' 'sha256-" + GATE_CSS_HASH + "'; script-src 'self'; connect-src 'self'");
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
        const toAdmin = readInvite(token)?.admin === true;
        const cookie = redeemInvite(token);
        if (!cookie) {
          res.writeHead(410, { "Content-Type": "text/html; charset=utf-8" });
          return res.end(inviteSpentPage());
        }
        res.writeHead(303, {
          "Set-Cookie": grantCookie(cookie, url.protocol === "https:" ||
            req.headers["x-forwarded-proto"] === "https"),
          "Location": toAdmin ? "/admin" : "/",
          "Cache-Control": "no-store",
        });
        return res.end();
      }
    }

    // The password, the other way through the gate. POST only, a form body,
    // and the same grant cookie an invite gives. A wrong guess answers 403
    // and a rationed address 429 -- both 4xx, so a proxy that counts those
    // (fail2ban does here) sees guessing as guessing.
    if (vag === "/i/password") {
      const html = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
                     "X-Robots-Tag": "noindex, nofollow" };
      if (req.method !== "POST" || !hasGatePassword()) {
        res.writeHead(303, { "Location": "/", "Cache-Control": "no-store" });
        return res.end();
      }
      const kropp = (await readBody(req)).toString("utf8").slice(0, 4096);
      const got = redeemPassword(new URLSearchParams(kropp).get("password") ?? "",
                                 clientIp(req));
      if (!got.cookie) {
        res.writeHead(got.throttled ? 429 : 403, html);
        return res.end(inviteNeededPage(req, got.throttled ? "throttled" : "wrong"));
      }
      res.writeHead(303, {
        "Set-Cookie": grantCookie(got.cookie, url.protocol === "https:" ||
          req.headers["x-forwarded-proto"] === "https"),
        "Location": "/",
        "Cache-Control": "no-store",
      });
      return res.end();
    }

    // The gate. Off unless HZQR_INVITE_ONLY is set, because turning a running
    // public site invite-only locks out everyone already using it.
    if (inviteOnly() && !alwaysOpen(vag) && !hasAccess(req)) {
      res.writeHead(403, { "Content-Type": "text/html; charset=utf-8",
                           "Cache-Control": "no-store" });
      return res.end(inviteNeededPage(req));
    }

    // Admin: the requests for repository access. Anyone who is not an admin
    // gets the same 404 a path that does not exist gets, so the pages do not
    // advertise themselves.
    if (vag === "/admin" || vag === "/admin.html" || vag === "/admin.js" ||
        vag.startsWith("/api/admin/")) {
      if (!isAdmin(req)) { res.writeHead(404); return res.end("not found"); }
      res.setHeader("Cache-Control", "no-store");
      if (vag === "/api/admin/access-requests" && req.method === "GET")
        return sendJson(res, 200, { repo: REPO, canAdd: canAdd(), requests: listRequests() });
      const am = vag.match(/^\/api\/admin\/access-requests\/([A-Za-z0-9_-]{16})$/);
      if (am && req.method === "POST") {
        // A form on another site cannot send JSON with this content type
        // without a preflight the server never answers; that, with the
        // SameSite cookie, is what keeps a foreign page from pressing "add".
        if (!/^application\/json\b/i.test(req.headers["content-type"] || ""))
          throw new HttpError(415, "Send JSON");
        const { action, want } = await readJsonBody(req);
        try {
          if (action === "add") return sendJson(res, 200, await addCollaborator(am[1], want));
          if (action === "decline") {
            const r = setStatus(am[1], "declined");
            if (!r) throw new AccessError(404, "No such request");
            return sendJson(res, 200, r);
          }
          if (action === "delete") {
            if (!deleteRequest(am[1])) throw new AccessError(404, "No such request");
            return sendJson(res, 200, { deleted: am[1] });
          }
        } catch (e) {
          if (e instanceof AccessError) throw new HttpError(e.status, e.message);
          throw e;
        }
        throw new HttpError(400, "Unknown action");
      }
      if (vag.startsWith("/api/")) { res.writeHead(404); return res.end("not found"); }
    }

    if (req.method === "POST") {
      // Ask for access to the source repository.
      if (vag === "/api/access-requests") {
        requireWriteBudget(req);
        try {
          const r = createRequest(await readJsonBody(req));
          return sendJson(res, 201, { id: r.id, github: r.github, want: r.want });
        } catch (e) {
          if (e instanceof AccessError) throw new HttpError(e.status, e.message);
          throw e;
        }
      }
      // What the scanner page saw: a read that worked, or one that did not.
      // The request line itself becomes the log entry.
      if (vag === "/api/log") {
        const kropp = await readBody(req);
        let h = null;
        if (kropp.length <= 2048) { try { h = cleanClientEvent(JSON.parse(kropp.toString("utf8"))); } catch { /* not JSON */ } }
        if (!h) throw new HttpError(400, "Not a log event");
        Object.assign(req.logg, { kind: "client", ...h });
        res.writeHead(204); return res.end();
      }
      if (vag === "/api/analyze") return await apiAnalyze(req, res);
      if (vag === "/api/encode") return await apiEncode(req, res);
      if (vag === "/api/decode") return await apiDecode(req, res);
      // Suite S: one guess. The body is x = scrypt(password, salt); the
      // answer is y, or a refusal that has already been counted.
      const las = vag.match(/^\/api\/keys\/([A-Z2-9]{6})\/unlock$/);
      if (las) {
        const { x } = await readJsonBody(req);
        if (typeof x !== "string" || !/^[0-9a-f]{64}$/i.test(x))
          throw new HttpError(400, "x must be 64 hexadecimal characters");
        const y = assistUnlock(las[1], Buffer.from(x, "hex"));
        recordDelivery(las[1], { spend: false });
        res.setHeader("Cache-Control", "no-store");
        return sendJson(res, 200, { id: las[1], y: y.toString("hex") });
      }
      // Collect a one-time pad. POST because it spends the single delivery.
      const nyckel = vag.match(/^\/api\/keys\/([A-Z2-9]{6})$/);
      if (nyckel) {
        const record = recordDelivery(nyckel[1], { spend: true });
        res.setHeader("Cache-Control", "no-store");
        return sendJson(res, 200, publicKeyView(record, { withPad: true }));
      }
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
      // The log, for everyone the gate has let in. Only an admin sees key
      // ids: a key id is all it takes to revoke a key.
      if (vag === "/api/log") {
        res.setHeader("Cache-Control", "no-store");
        return sendJson(res, 200, readLog(url.searchParams.get("day"), isAdmin(req)));
      }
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
      // The key record for an encrypted code. PUBLIC, and it has to be:
      // every decoder must resolve it or no encrypted code can ever be read.
      // So the material goes out to whoever asks, and the PASSWORD is the
      // secret -- the server never sees it and cannot supply it.
      //
      // A ONE-TIME PAD IS NOT HANDED OUT HERE. A GET spends nothing: it
      // returns the envelope with padWithheld set, and collecting the pad is
      // a POST to the same URL. Mail clients, chat apps and crawlers fetch
      // URLs by themselves, and a GET that spent the single delivery would
      // empty the code before its reader ever arrived -- exactly the bug the
      // invite links had.
      m = vag.match(/^\/api\/keys\/([A-Z2-9]{6})$/);
      if (m) {
        const record = recordDelivery(m[1], { spend: false });
        res.setHeader("Cache-Control", "no-store");
        return sendJson(res, 200, publicKeyView(record, { withPad: false }));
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
      // Revocation, which is the one thing suites K and P offer over L: once
      // the record is gone the printed code is unreadable forever, by anyone,
      // including whoever knows the password.
      m = vag.match(/^\/api\/keys\/([A-Z2-9]{6})$/);
      if (m) {
        requireWriteBudget(req);
        if (!revokeKey(m[1])) throw new HttpError(404, `No key ${m[1]}`);
        return sendJson(res, 200, { revoked: m[1] });
      }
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
      if (fil.toLowerCase() === "/access") fil = "/access.html";
      if (fil.toLowerCase() === "/log" || fil === "/admin/log") fil = "/log.html";
      if (fil.toLowerCase() === "/admin") fil = "/admin.html";
      if (!/^\/[a-z0-9._-]+$/i.test(fil)) { res.writeHead(404); return res.end("not found"); }
      try {
        const data = readFileSync(path.join(PUBLIC_DIR, fil));
        const typ = MIME[path.extname(fil)] ?? "application/octet-stream";
        // Byte ranges, for the films: Safari will not play a video from a
        // server that cannot answer a range request, and a player that seeks
        // should not have to fetch the whole file again.
        const omf = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
        if (omf && (omf[1] || omf[2])) {
          const start = omf[1] ? Number(omf[1]) : Math.max(0, data.length - Number(omf[2]));
          const slut = omf[1] && omf[2] ? Math.min(Number(omf[2]), data.length - 1) : data.length - 1;
          if (start > slut || start >= data.length) {
            res.writeHead(416, { "Content-Range": `bytes */${data.length}` });
            return res.end();
          }
          res.writeHead(206, { "Content-Type": typ, "Accept-Ranges": "bytes",
            "Content-Range": `bytes ${start}-${slut}/${data.length}`,
            "Content-Length": slut - start + 1 });
          return res.end(req.method === "HEAD" ? undefined : data.subarray(start, slut + 1));
        }
        res.writeHead(200, { "Content-Type": typ, "Accept-Ranges": "bytes",
                             "Content-Length": data.length });
        return res.end(req.method === "HEAD" ? undefined : data);
      } catch {
        res.writeHead(404); return res.end("not found");
      }
    }
    res.writeHead(405); res.end();
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    req.logg.error = String(e.message).slice(0, 300);
    const flaggor = Object.keys(e.extra ?? {}).filter((k) => e.extra[k] === true);
    if (flaggor.length) req.logg.flags = flaggor;
    sendJson(res, status, { error: e.message, ...(e.extra ?? {}) });
  }
});

server.listen(PORT, HOST, () => console.log(`hzqr lyssnar på ${HOST}:${PORT}`));
