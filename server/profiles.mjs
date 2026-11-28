// The profile and link layer: storage under ~/hzqr/data/, dictionary building
// with immutable versions, sample validation, sandboxed execution of JS
// codecs, and the abuse brakes (a token bucket per IP and a total disk quota).
// The site is deliberately wide open — the brakes are brakes, not security.

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compress, runProcess, CODECS } from "./codec.mjs";
import { schemaEncode, schemaDecode, validate, suggestSchema } from "./schema.mjs";
import { readCatalogProfile, catalogDictionaryPath, isCatalogProfile } from "./catalog.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA = path.join(ROOT, "data");
const PROFILE_DIR = path.join(DATA, "profiler");
const LINK_DIR = path.join(DATA, "lankar");
const RUNNER = path.join(ROOT, "server", "codec-runner.mjs");

export const LINK_BASE = "HTTPS://HZQR.NATTVIKEN.COM/R/";
export const SERVER_BASE = "https://hzqr.nattviken.com";
const MAX_SAMPLES_CREATE = 32;
const MAX_SAMPLES_TOTAL = 128;
const MAX_SAMPLE_BYTES = 2 * 1024 * 1024;
const MAX_LINK_BYTES = 64 * 1024;
const MAX_DICT_BYTES = 110 * 1024;      // brotlis LZ-fönster
const QUOTA_BYTES = 100 * 1024 * 1024;

for (const d of [PROFILE_DIR, LINK_DIR]) fs.mkdirSync(d, { recursive: true });

// ------------------------------------------------------------ missbruksbroms
const buckets = new Map(); // ip → {kvar, start}
const WRITES_PER_HOUR = 30;

export function mayWrite(ip) {
  const nu = Date.now();
  let h = buckets.get(ip);
  if (!h) { h = { kvar: WRITES_PER_HOUR, start: nu }; buckets.set(ip, h); }
  if (nu - h.start > 3600_000) { h.kvar = WRITES_PER_HOUR; h.start = nu; }
  if (h.kvar <= 0) return false;
  h.kvar--;
  if (buckets.size > 10_000) buckets.clear(); // minnesvakt; nollställning är ofarlig
  return true;
}

let sizeCache = { tid: 0, byte: 0 };

function directorySize(dir) {
  const nu = Date.now();
  if (nu - sizeCache.tid < 60_000) return sizeCache.byte;
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true }))
    if (e.isFile()) { try { n += fs.statSync(path.join(e.parentPath, e.name)).size; } catch {} }
  sizeCache = { tid: nu, byte: n };
  return n;
}

function requireQuota(tillkommande) {
  if (directorySize(DATA) + tillkommande > QUOTA_BYTES)
    throw new HttpError(507, "Storage quota (100 MB) is full — delete profiles or links first");
}

export class HttpError extends Error {
  // `extra` is merged into the JSON error body. One case needs it: a decode
  // that failed only for want of a password must be distinguishable from a
  // decode that failed, so the client can ask for the password instead of
  // showing an error. Matching on the message text would break on
  // translation.
  constructor(status, medd, extra = null) {
    super(medd);
    this.status = status;
    if (extra) this.extra = extra;
  }
}

const newId = (langd, alfabet) =>
  Array.from(crypto.randomBytes(langd), (b) => alfabet[b % alfabet.length]).join("");
const ID_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // utan I/L/O/0/1

// ------------------------------------------------------------------ sandbox
export function runJsCodec(kod, riktning, dataBuf, timeoutMs = 2000) {
  return new Promise((los, fall) => {
    const p = spawn(process.execPath,
      ["--permission", `--allow-fs-read=${RUNNER}`, "--max-old-space-size=128", RUNNER],
      { stdio: ["pipe", "pipe", "ignore"] });
    const ut = [];
    const timer = setTimeout(() => { p.kill("SIGKILL"); }, timeoutMs);
    p.stdout.on("data", (d) => ut.push(d));
    p.on("error", (e) => { clearTimeout(timer); fall(e); });
    p.on("close", (kod_, signal) => {
      clearTimeout(timer);
      if (signal === "SIGKILL") return fall(new Error("Codec timed out (2 s) and was killed"));
      let svar;
      try { svar = JSON.parse(Buffer.concat(ut).toString("utf8")); }
      catch { return fall(new Error(`Codec crashed (exit code ${kod_})`)); }
      if (svar.error) return fall(new Error(`Codec error: ${svar.error}`));
      los(Buffer.from(svar.okB64, "base64"));
    });
    p.stdin.on("error", () => {});
    p.stdin.end(JSON.stringify({ code: kod, direction: riktning, dataB64: dataBuf.toString("base64") }));
  });
}

// --------------------------------------------------- transformsteget (gemensamt)
// Before compression: a JS codec wins over a declarative schema, otherwise
// plain minified JSON. Returns a Buffer.
export async function transform(obj, meta, jsCode) {
  if (jsCode) return runJsCodec(jsCode, "koda", Buffer.from(JSON.stringify(obj)));
  if (meta?.schema) return Buffer.from(JSON.stringify(schemaEncode(obj, meta.schema)));
  return Buffer.from(JSON.stringify(obj));
}

export async function untransform(buf, meta, jsCode) {
  if (jsCode) return JSON.parse((await runJsCodec(jsCode, "avkoda", buf)).toString("utf8"));
  if (meta?.schema) return schemaDecode(JSON.parse(buf.toString("utf8")), meta.schema);
  return JSON.parse(buf.toString("utf8"));
}

// -------------------------------------------------------------- helpers
function parseSamples(samples, minst, hogst) {
  if (!Array.isArray(samples) || samples.length < minst || samples.length > hogst)
    throw new HttpError(400, `${minst}–${hogst} sample files required`);
  return samples.map((p, i) => {
    if (typeof p !== "string" || Buffer.byteLength(p) > MAX_SAMPLE_BYTES)
      throw new HttpError(400, `Sample ${i + 1}: too large (max 2 MB)`);
    try { return JSON.parse(p); }
    catch (e) { throw new HttpError(400, `Sample ${i + 1} is not valid JSON: ${e.message}`); }
  });
}

// The round-trip requirement: every sample must survive the JS codec intact.
async function requireJsRoundTrip(tolkade, jsCodec) {
  for (let i = 0; i < tolkade.length; i++) {
    const fram = await runJsCodec(jsCodec, "koda", Buffer.from(JSON.stringify(tolkade[i])))
      .catch((e) => { throw new HttpError(400, `JS codec failed on sample ${i + 1} (encode): ${e.message}`); });
    const ater = await runJsCodec(jsCodec, "avkoda", fram)
      .catch((e) => { throw new HttpError(400, `JS codec failed on sample ${i + 1} (decode): ${e.message}`); });
    if (JSON.stringify(JSON.parse(ater.toString("utf8"))) !== JSON.stringify(tolkade[i]))
      throw new HttpError(400, `JS codec: sample ${i + 1} does not survive the round-trip`);
  }
}

// Build and write dictionary version <version> from transformed samples.
// Brotli: a raw prefix (the last 110 kB). zstd: --train, raw prefix as fallback.
async function buildDictionary(dir, kodek, transformerade, version) {
  const malFil = `dict-v${version}.bin`;
  return buildDictionaryAt(path.join(dir, malFil), kodek, transformerade);
}

async function buildDictionaryAt(mal, kodek, transformerade) {
  const dir = path.dirname(mal);
  if (kodek === "Z") {
    const tDir = path.join(dir, "ttmp");
    fs.mkdirSync(tDir, { recursive: true });
    try {
      transformerade.forEach((b, i) => fs.writeFileSync(path.join(tDir, `t${i}`), b));
      await runProcess("zstd", ["--train", ...transformerade.map((_, i) => path.join(tDir, `t${i}`)),
                                "-o", mal, "--maxdict=65536", "-q", "-f"]);
    } catch {
      let prefix = Buffer.concat(transformerade);
      if (prefix.length > MAX_DICT_BYTES) prefix = prefix.subarray(prefix.length - MAX_DICT_BYTES);
      fs.writeFileSync(mal, prefix);
    } finally {
      fs.rmSync(tDir, { recursive: true, force: true });
    }
  } else {
    let prefix = Buffer.concat(transformerade);
    if (prefix.length > MAX_DICT_BYTES) prefix = prefix.subarray(prefix.length - MAX_DICT_BYTES);
    fs.writeFileSync(mal, prefix);
  }
  return mal;
}

// Estimated payload size — measured on a HELD-OUT sample.
//
// Measuring a sample against a dictionary that contains that sample verbatim
// gives meaningless numbers (measured: 14 bytes against 881 for the same
// profile), because brotli only has to point into the dictionary. So a
// temporary dictionary is built from every sample but the last, and the last
// is measured against it. That is what a user can actually expect from new
// data in the same format.
async function estimateHeldOutPayload(dir, transformerade, kodek) {
  if (transformerade.length < 2) return null;
  const tmp = path.join(dir, `.holdout-${process.pid}`);
  try {
    await buildDictionaryAt(tmp, kodek, transformerade.slice(0, -1));
    return (await compress(transformerade[transformerade.length - 1], kodek, tmp)).length;
  } catch {
    return null;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// ------------------------------------------------------------------- profiler
export function listProfiles() {
  return fs.readdirSync(PROFILE_DIR).sort().map((id) => {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(PROFILE_DIR, id, "meta.json"), "utf8"));
      return { id, name: m.name, description: m.description, codec: m.codec,
               created: m.created, sampleCount: m.sampleCount, hasSchema: !!m.schema,
               hasJsCodec: m.hasJsCodec, estimatedPayload: m.estimatedPayload,
               dictVersion: m.dictVersion || 1,
               // So the UI can turn the encryption reglage on and lock it
               // rather than letting someone print a profile's documents in
               // the clear by leaving a checkbox unticked.
               encryption: m.encryption ?? null };
    } catch { return null; }
  }).filter(Boolean);
}

export function deleteProfile(id) {
  if (!/^[A-Z2-9]{6}$/.test(id)) throw new HttpError(400, "Invalid profile id");
  const dir = path.join(PROFILE_DIR, id);
  if (!fs.existsSync(dir)) throw new HttpError(404, `Profile ${id} does not exist`);
  fs.rmSync(dir, { recursive: true });
}

/** A profile may ask for encryption without holding any key material.
 *
 * This is the whole of the profile/key coupling, and it is one-directional:
 * the profile says "documents of this kind are not to be printed in the
 * clear", and the encoder then refuses to produce a readable code for it.
 * The matrix and the password are per code and live in data/nycklar --
 * putting them here would mean either a secret in a public, shared,
 * immutable artefact, or a profile nobody else could use.
 */
function parseEncryptionDemand(raw) {
  if (raw === null || raw === undefined || raw === false) return null;
  if (typeof raw !== "object")
    throw new HttpError(400, "encryption must be an object or omitted");
  if (!raw.required) return null;
  const suite = raw.suite ?? "L";
  if (!["L", "K", "P"].includes(suite))
    throw new HttpError(400, `Unknown suite ${suite} (L, K or P)`);
  const code = raw.code === "optional" ? "optional" : "required";
  return { required: true, suite, code };
}

export async function createProfile({ name, description = "", codec = "B", samples, schema = "auto", jsCodec = null, encryption = null }) {
  const krav = parseEncryptionDemand(encryption);
  if (!name || typeof name !== "string" || name.length > 80)
    throw new HttpError(400, "name is required, max 80 characters");
  if (!CODECS.includes(codec)) throw new HttpError(400, "codec must be B (brotli) or Z (zstd)");
  const tolkade = parseSamples(samples, 2, MAX_SAMPLES_CREATE);

  // Schema: "auto" infers from the samples, null/false disables it, an object
  // is validated as given.
  let spec = null;
  if (jsCodec) {
    if (typeof jsCodec !== "string" || jsCodec.length > 64 * 1024)
      throw new HttpError(400, "JS codec: max 64 KB of source");
    await requireJsRoundTrip(tolkade, jsCodec);
  } else if (schema === "auto") {
    try { spec = suggestSchema(tolkade); }
    catch { spec = null; } // ingen deklarativ väg — kör ren JSON, ordboken gör jobbet
  } else if (schema && typeof schema === "object") {
    const error = validate(schema, tolkade);
    if (error) throw new HttpError(400, `Schema rejected: ${error}`);
    spec = schema;
  }

  const metaStub = { schema: spec };
  const transformerade = [];
  for (const t of tolkade) transformerade.push(await transform(t, metaStub, jsCodec));

  const id = newId(6, ID_ALPHABET);
  const dir = path.join(PROFILE_DIR, id);
  const provDir = path.join(dir, "samples");

  requireQuota(transformerade.reduce((s, b) => s + b.length, 0) * 2);
  fs.mkdirSync(provDir, { recursive: true });
  try {
    tolkade.forEach((t, i) =>
      fs.writeFileSync(path.join(provDir, `prov-${i + 1}.json`), JSON.stringify(t)));
    const dictPath = await buildDictionary(dir, codec, transformerade, 1);
    if (jsCodec) fs.writeFileSync(path.join(dir, "codec.mjs"), jsCodec);

    const meta = {
      name, description, codec, schema: spec,
      hasJsCodec: !!jsCodec, created: new Date().toISOString(),
      sampleCount: tolkade.length, dictVersion: 1,
      estimatedPayload: await estimateHeldOutPayload(dir, transformerade, codec),
      // Omitted entirely when nothing is demanded, so an ordinary profile's
      // meta.json looks exactly as it did before encryption existed.
      ...(krav ? { encryption: krav } : {}),
    };
    fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2));
    return { id, ...meta };
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

// Extend a profile with new samples -> a NEW dictionary version. Old versions
// are immutable and never deleted; the schema is frozen (a changed schema
// would break already-printed codes exactly as a mutated dictionary would).
export async function extendProfile(id, samples) {
  if (!/^[A-Z2-9]{6}$/.test(id)) throw new HttpError(400, "Invalid profile id");
  const dir = path.join(PROFILE_DIR, id);
  let meta;
  try { meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8")); }
  catch { throw new HttpError(404, `Profile ${id} does not exist`); }
  meta.dictVersion = meta.dictVersion || 1;

  const provDir = path.join(dir, "samples");
  const gamlaFiler = fs.readdirSync(provDir).filter((f) => f.endsWith(".json")).sort(
    (a, b) => Number(a.match(/\d+/)) - Number(b.match(/\d+/)));
  const nya = parseSamples(samples, 1, MAX_SAMPLES_TOTAL - gamlaFiler.length);

  // The frozen contract: every new sample must survive the existing schema or codec.
  const jsVag = path.join(dir, "codec.mjs");
  const jsCode = fs.existsSync(jsVag) ? fs.readFileSync(jsVag, "utf8") : null;
  if (jsCode) await requireJsRoundTrip(nya, jsCode);
  else if (meta.schema) {
    const error = validate(meta.schema, nya);
    if (error) throw new HttpError(400,
      `New samples do not fit the frozen schema (extending must not break already-printed codes): ${error}`);
  }

  const allaTolkade = [
    ...gamlaFiler.map((f) => JSON.parse(fs.readFileSync(path.join(provDir, f), "utf8"))),
    ...nya,
  ];
  const transformerade = [];
  for (const t of allaTolkade) transformerade.push(await transform(t, meta, jsCode));

  requireQuota(transformerade.reduce((s, b) => s + b.length, 0));
  nya.forEach((t, i) =>
    fs.writeFileSync(path.join(provDir, `prov-${gamlaFiler.length + i + 1}.json`), JSON.stringify(t)));

  const nyVersion = meta.dictVersion + 1;
  const dictPath = await buildDictionary(dir, meta.codec, transformerade, nyVersion);

  meta.dictVersion = nyVersion;
  meta.sampleCount = allaTolkade.length;
  meta.estimatedPayload = await estimateHeldOutPayload(dir, transformerade, meta.codec);
  fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2));
  return { id, ...meta };
}

// Ordboksversion 1 heter ordbok.bin (ursprungsformatet, befintliga profiler
// Dictionaries are named dict-v<N>.bin and are IMMUTABLE — brotli's back
// references are measured from the start of the data, so a growing dictionary
// would shift every distance and break every QR code already in print.
export function dictionaryPathForVersion(id, version) {
  const fil = `dict-v${version}.bin`;
  const vag = path.join(PROFILE_DIR, id, fil);
  if (fs.existsSync(vag)) return vag;
  const kat = catalogDictionaryPath(id, version);   // katalogprofil?
  if (kat) return kat;
  throw new HttpError(404, `Profile ${id} has no dictionary version ${version}`);
}

export function readProfile(id) {
  if (!/^[A-Z2-9]{6}$/.test(id)) throw new HttpError(400, `Invalid profile id: ${id}`);
  const dir = path.join(PROFILE_DIR, id);
  let meta;
  try { meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8")); }
  catch {
    // User profiles first, then the catalogue. The id space is shared and the
    // collision risk negligible (6 characters from 31), but the order means a
    // user's own profile always wins over a catalogue profile with the same id.
    const k = readCatalogProfile(id);
    if (k) return k;
    throw new HttpError(404, `Profile ${id} does not exist`);
  }
  meta.dictVersion = meta.dictVersion || 1;
  const dictPath = fs.existsSync(path.join(dir, "dict-v1.bin"))
    ? dictionaryPathForVersion(id, meta.dictVersion) : null;
  const jsVag = path.join(dir, "codec.mjs");
  const jsCode = fs.existsSync(jsVag) ? fs.readFileSync(jsVag, "utf8") : null;
  return { id, meta, dictPath, jsCode };
}

// The export bundle: the configuration JSON a standalone decoder downloads.
export function exportProfile(id) {
  const prof = readProfile(id);
  const { meta } = prof;
  // The directory comes from the RESOLVED profile, not from the user tree.
  // This used to join PROFILE_DIR unconditionally, so every catalogue profile
  // exported with `dictionaries: []` -- a client following the export got a
  // profile it could not decode with, and nothing failed loudly.
  const dir = prof.dictPath ? path.dirname(prof.dictPath) : path.join(PROFILE_DIR, id);
  const ordbocker = [];
  for (let v = 1; v <= meta.dictVersion; v++) {
    const fil = `dict-v${v}.bin`;
    const vag = path.join(dir, fil);
    if (fs.existsSync(vag)) {
      const bytes = fs.readFileSync(vag);
      // The hash lets a client verify what it downloaded and skip what it
      // already holds -- which is what content addressing gives for free in
      // v2, offered here for the v1 tree too.
      ordbocker.push({
        version: v,
        file: fil,
        bytes: bytes.length,
        sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
        url: `${SERVER_BASE}/api/profiles/${id}/dict/${v}`,
      });
    }
  }
  const jsVag = path.join(dir, "codec.mjs");
  return {
    format: "hzqr-profile-1",
    base: SERVER_BASE,
    id,
    name: meta.name,
    description: meta.description,
    codec: meta.codec,
    schema: meta.schema ?? null,
    hasJsCodec: !!meta.hasJsCodec,
    jsCodec: fs.existsSync(jsVag) ? fs.readFileSync(jsVag, "utf8") : null,
    dictVersion: meta.dictVersion,
    dictionaries: ordbocker,
    created: meta.created,
  };
}

// ---------------------------------------------------------------------- links
// A link may hold JSON or plain text. JSON is stored parsed, under "data",
// which is also the shape every link written before text was allowed has;
// text is stored verbatim under "text". The two are kept apart on disk so a
// JSON document is still served as JSON rather than as a quoted string.
export function createLink(bodyText) {
  if (typeof bodyText !== "string" || Buffer.byteLength(bodyText) > MAX_LINK_BYTES)
    throw new HttpError(400, "Link data: max 64 KB");
  if (!bodyText.length) throw new HttpError(400, "Link data is empty");
  let post;
  try { post = { data: JSON.parse(bodyText) }; }
  catch { post = { text: bodyText }; }
  requireQuota(Buffer.byteLength(bodyText));
  const id = newId(8, ID_ALPHABET);
  fs.writeFileSync(path.join(LINK_DIR, `${id}.json`),
    JSON.stringify({ ...post, created: new Date().toISOString(), hits: 0 }));
  return { id, url: LINK_BASE + id };
}

// Returns { kind: "json" | "text", value }. The caller decides how to serve
// it, because a text link must not come back wrapped in JSON quotes.
export function readLink(id) {
  const ren = String(id).toUpperCase();
  if (!/^[A-Z2-9]{8}$/.test(ren)) throw new HttpError(404, "Invalid link id");
  const vag = path.join(LINK_DIR, `${ren}.json`);
  let post;
  try { post = JSON.parse(fs.readFileSync(vag, "utf8")); }
  catch { throw new HttpError(404, `Link ${ren} does not exist`); }
  post.hits = (post.hits || 0) + 1;
  try { fs.writeFileSync(vag, JSON.stringify(post)); } catch {}
  return typeof post.text === "string"
    ? { kind: "text", value: post.text }
    : { kind: "json", value: post.data };
}

export function listLinks() {
  return fs.readdirSync(LINK_DIR).filter((f) => f.endsWith(".json")).sort().map((f) => {
    try {
      const p = JSON.parse(fs.readFileSync(path.join(LINK_DIR, f), "utf8"));
      const text = typeof p.text === "string";
      return { id: f.slice(0, -5), created: p.created, hits: p.hits || 0,
               kind: text ? "text" : "json",
               bytes: Buffer.byteLength(text ? p.text : JSON.stringify(p.data)) };
    } catch { return null; }
  }).filter(Boolean);
}

export function deleteLink(id) {
  const ren = String(id).toUpperCase();
  if (!/^[A-Z2-9]{8}$/.test(ren)) throw new HttpError(400, "Invalid link id");
  const vag = path.join(LINK_DIR, `${ren}.json`);
  if (!fs.existsSync(vag)) throw new HttpError(404, `Link ${ren} does not exist`);
  fs.rmSync(vag);
}
