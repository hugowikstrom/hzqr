// Profil- och länklagret: lagring under ~/hzqr/data/, ordboksbygge med
// oföränderliga versioner, provvalidering, sandlådekörning av JS-kodekar
// samt missbruksbromsarna (token-bucket per IP och total diskkvot).
// Sajten är medvetet helt öppen — bromsarna är just bromsar, inte säkerhet.
// Felsträngar på engelska (de når UI:t); kommentarer på svenska.

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { packa, korProcess, KODEKAR } from "./kodek.mjs";
import { schemaKoda, schemaAvkoda, validera, foreslaSchema } from "./schema.mjs";
import { lasKatalogProfil, ordbokVagKatalog, finnsIKatalogen } from "./katalog.mjs";

const ROT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA = path.join(ROT, "data");
const PROFILER = path.join(DATA, "profiler");
const LANKAR = path.join(DATA, "lankar");
const RUNNER = path.join(ROT, "server", "kodek-runner.mjs");

export const LANKBAS = "HTTPS://HZQR.NATTVIKEN.COM/R/";
export const BAS_URL = "https://hzqr.nattviken.com";
const MAX_PROVER_SKAPA = 32;
const MAX_PROVER_TOTALT = 128;
const MAX_PROV_BYTE = 2 * 1024 * 1024;
const MAX_LANK_BYTE = 64 * 1024;
const MAX_ORDBOK = 110 * 1024;      // brotlis LZ-fönster
const KVOT_BYTE = 100 * 1024 * 1024;

for (const d of [PROFILER, LANKAR]) fs.mkdirSync(d, { recursive: true });

// ------------------------------------------------------------ missbruksbroms
const hinkar = new Map(); // ip → {kvar, start}
const SKRIV_PER_TIMME = 30;

export function fårSkriva(ip) {
  const nu = Date.now();
  let h = hinkar.get(ip);
  if (!h) { h = { kvar: SKRIV_PER_TIMME, start: nu }; hinkar.set(ip, h); }
  if (nu - h.start > 3600_000) { h.kvar = SKRIV_PER_TIMME; h.start = nu; }
  if (h.kvar <= 0) return false;
  h.kvar--;
  if (hinkar.size > 10_000) hinkar.clear(); // minnesvakt; nollställning är ofarlig
  return true;
}

let storlekCache = { tid: 0, byte: 0 };

function katalogStorlek(dir) {
  const nu = Date.now();
  if (nu - storlekCache.tid < 60_000) return storlekCache.byte;
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true }))
    if (e.isFile()) { try { n += fs.statSync(path.join(e.parentPath, e.name)).size; } catch {} }
  storlekCache = { tid: nu, byte: n };
  return n;
}

function kravKvot(tillkommande) {
  if (katalogStorlek(DATA) + tillkommande > KVOT_BYTE)
    throw new FelMedStatus(507, "Storage quota (100 MB) is full — delete profiles or links first");
}

export class FelMedStatus extends Error {
  constructor(status, medd) { super(medd); this.status = status; }
}

const nyttId = (langd, alfabet) =>
  Array.from(crypto.randomBytes(langd), (b) => alfabet[b % alfabet.length]).join("");
const PROFIL_ALFABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // utan I/L/O/0/1

// ------------------------------------------------------------------ sandlåda
export function korJsKodek(kod, riktning, dataBuf, timeoutMs = 2000) {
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
      if (svar.fel) return fall(new Error(`Codec error: ${svar.fel}`));
      los(Buffer.from(svar.okB64, "base64"));
    });
    p.stdin.on("error", () => {});
    p.stdin.end(JSON.stringify({ kod, riktning, dataB64: dataBuf.toString("base64") }));
  });
}

// --------------------------------------------------- transformsteget (gemensamt)
// Före kompression: JS-kodek vinner över deklarativt schema, annars ren
// minifierad JSON. Returnerar Buffer.
export async function transformera(objekt, meta, jsKod) {
  if (jsKod) return korJsKodek(jsKod, "koda", Buffer.from(JSON.stringify(objekt)));
  if (meta?.schema) return Buffer.from(JSON.stringify(schemaKoda(objekt, meta.schema)));
  return Buffer.from(JSON.stringify(objekt));
}

export async function transformeraTillbaka(buf, meta, jsKod) {
  if (jsKod) return JSON.parse((await korJsKodek(jsKod, "avkoda", buf)).toString("utf8"));
  if (meta?.schema) return schemaAvkoda(JSON.parse(buf.toString("utf8")), meta.schema);
  return JSON.parse(buf.toString("utf8"));
}

// -------------------------------------------------------------- hjälpare
function tolkaProver(prover, minst, hogst) {
  if (!Array.isArray(prover) || prover.length < minst || prover.length > hogst)
    throw new FelMedStatus(400, `${minst}–${hogst} sample files required`);
  return prover.map((p, i) => {
    if (typeof p !== "string" || Buffer.byteLength(p) > MAX_PROV_BYTE)
      throw new FelMedStatus(400, `Sample ${i + 1}: too large (max 2 MB)`);
    try { return JSON.parse(p); }
    catch (e) { throw new FelMedStatus(400, `Sample ${i + 1} is not valid JSON: ${e.message}`); }
  });
}

// Rundturskravet: varje prov måste överleva JS-kodeken oförändrat.
async function kravJsRundtur(tolkade, jsKodek) {
  for (let i = 0; i < tolkade.length; i++) {
    const fram = await korJsKodek(jsKodek, "koda", Buffer.from(JSON.stringify(tolkade[i])))
      .catch((e) => { throw new FelMedStatus(400, `JS codec failed on sample ${i + 1} (encode): ${e.message}`); });
    const ater = await korJsKodek(jsKodek, "avkoda", fram)
      .catch((e) => { throw new FelMedStatus(400, `JS codec failed on sample ${i + 1} (decode): ${e.message}`); });
    if (JSON.stringify(JSON.parse(ater.toString("utf8"))) !== JSON.stringify(tolkade[i]))
      throw new FelMedStatus(400, `JS codec: sample ${i + 1} does not survive the round-trip`);
  }
}

// Bygg och skriv ordboksversion <version> ur transformerade prover.
// Brotli: rått prefix (senaste 110 KB). zstd: --train, rått prefix som reserv.
async function byggOrdbok(dir, kodek, transformerade, version) {
  const malFil = version <= 1 ? "ordbok.bin" : `ordbok-v${version}.bin`;
  return byggOrdbokTill(path.join(dir, malFil), kodek, transformerade);
}

async function byggOrdbokTill(mal, kodek, transformerade) {
  const dir = path.dirname(mal);
  if (kodek === "Z") {
    const tDir = path.join(dir, "ttmp");
    fs.mkdirSync(tDir, { recursive: true });
    try {
      transformerade.forEach((b, i) => fs.writeFileSync(path.join(tDir, `t${i}`), b));
      await korProcess("zstd", ["--train", ...transformerade.map((_, i) => path.join(tDir, `t${i}`)),
                                "-o", mal, "--maxdict=65536", "-q", "-f"]);
    } catch {
      let prefix = Buffer.concat(transformerade);
      if (prefix.length > MAX_ORDBOK) prefix = prefix.subarray(prefix.length - MAX_ORDBOK);
      fs.writeFileSync(mal, prefix);
    } finally {
      fs.rmSync(tDir, { recursive: true, force: true });
    }
  } else {
    let prefix = Buffer.concat(transformerade);
    if (prefix.length > MAX_ORDBOK) prefix = prefix.subarray(prefix.length - MAX_ORDBOK);
    fs.writeFileSync(mal, prefix);
  }
  return mal;
}

// Uppskattad payloadstorlek — mätt på ett HÅLLET prov.
//
// Att mäta ett prov mot en ordbok som innehåller provet ordagrant ger
// meningslösa siffror (uppmätt: 14 byte mot 881 för samma profil), eftersom
// brotli bara behöver peka in i ordboken. Därför byggs en tillfällig ordbok
// av alla prov utom det sista, och det sista mäts mot den. Det är vad en
// användare faktiskt kan vänta sig av ny data i samma format.
async function uppskattadPayload(dir, transformerade, kodek) {
  if (transformerade.length < 2) return null;
  const tmp = path.join(dir, `.holdout-${process.pid}`);
  try {
    await byggOrdbokTill(tmp, kodek, transformerade.slice(0, -1));
    return (await packa(transformerade[transformerade.length - 1], kodek, tmp)).length;
  } catch {
    return null;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// ------------------------------------------------------------------- profiler
export function listaProfiler() {
  return fs.readdirSync(PROFILER).sort().map((id) => {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(PROFILER, id, "meta.json"), "utf8"));
      return { id, namn: m.namn, beskrivning: m.beskrivning, kodek: m.kodek,
               skapad: m.skapad, antalProver: m.antalProver, harSchema: !!m.schema,
               harJsKodek: m.harJsKodek, snittPayload: m.snittPayload,
               ordbokVersion: m.ordbokVersion || 1 };
    } catch { return null; }
  }).filter(Boolean);
}

export function taBortProfil(id) {
  if (!/^[A-Z2-9]{6}$/.test(id)) throw new FelMedStatus(400, "Invalid profile id");
  const dir = path.join(PROFILER, id);
  if (!fs.existsSync(dir)) throw new FelMedStatus(404, `Profile ${id} does not exist`);
  fs.rmSync(dir, { recursive: true });
}

export async function skapaProfil({ namn, beskrivning = "", kodek = "B", prover, schema = "auto", jsKodek = null }) {
  if (!namn || typeof namn !== "string" || namn.length > 80)
    throw new FelMedStatus(400, "namn (name) is required, max 80 characters");
  if (!KODEKAR.includes(kodek)) throw new FelMedStatus(400, "kodek must be B (brotli) or Z (zstd)");
  const tolkade = tolkaProver(prover, 2, MAX_PROVER_SKAPA);

  // Schema: "auto" föreslår ur proverna, null/false stänger av, objekt valideras.
  let spec = null;
  if (jsKodek) {
    if (typeof jsKodek !== "string" || jsKodek.length > 64 * 1024)
      throw new FelMedStatus(400, "JS codec: max 64 KB of source");
    await kravJsRundtur(tolkade, jsKodek);
  } else if (schema === "auto") {
    try { spec = foreslaSchema(tolkade); }
    catch { spec = null; } // ingen deklarativ väg — kör ren JSON, ordboken gör jobbet
  } else if (schema && typeof schema === "object") {
    const fel = validera(schema, tolkade);
    if (fel) throw new FelMedStatus(400, `Schema rejected: ${fel}`);
    spec = schema;
  }

  const metaStub = { schema: spec };
  const transformerade = [];
  for (const t of tolkade) transformerade.push(await transformera(t, metaStub, jsKodek));

  const id = nyttId(6, PROFIL_ALFABET);
  const dir = path.join(PROFILER, id);
  const provDir = path.join(dir, "prover");

  kravKvot(transformerade.reduce((s, b) => s + b.length, 0) * 2);
  fs.mkdirSync(provDir, { recursive: true });
  try {
    tolkade.forEach((t, i) =>
      fs.writeFileSync(path.join(provDir, `prov-${i + 1}.json`), JSON.stringify(t)));
    const ordbokVag = await byggOrdbok(dir, kodek, transformerade, 1);
    if (jsKodek) fs.writeFileSync(path.join(dir, "kodek.mjs"), jsKodek);

    const meta = {
      namn, beskrivning, kodek, schema: spec, harJsKodek: !!jsKodek,
      skapad: new Date().toISOString(), antalProver: tolkade.length,
      ordbokVersion: 1,
      snittPayload: await uppskattadPayload(dir, transformerade, kodek),
    };
    fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2));
    return { id, ...meta };
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

// Utöka en profil med nya prover → NY ordboksversion. Gamla versioner är
// oföränderliga och raderas aldrig; schemat är fruset (ändrat schema hade
// knäckt redan tryckta koder precis som en muterad ordbok).
export async function utokaProfil(id, prover) {
  if (!/^[A-Z2-9]{6}$/.test(id)) throw new FelMedStatus(400, "Invalid profile id");
  const dir = path.join(PROFILER, id);
  let meta;
  try { meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8")); }
  catch { throw new FelMedStatus(404, `Profile ${id} does not exist`); }
  meta.ordbokVersion = meta.ordbokVersion || 1;

  const provDir = path.join(dir, "prover");
  const gamlaFiler = fs.readdirSync(provDir).filter((f) => f.endsWith(".json")).sort(
    (a, b) => Number(a.match(/\d+/)) - Number(b.match(/\d+/)));
  const nya = tolkaProver(prover, 1, MAX_PROVER_TOTALT - gamlaFiler.length);

  // Frysta kontraktet: varje nytt prov måste överleva befintligt schema/kodek.
  const jsVag = path.join(dir, "kodek.mjs");
  const jsKod = fs.existsSync(jsVag) ? fs.readFileSync(jsVag, "utf8") : null;
  if (jsKod) await kravJsRundtur(nya, jsKod);
  else if (meta.schema) {
    const fel = validera(meta.schema, nya);
    if (fel) throw new FelMedStatus(400,
      `New samples do not fit the frozen schema (extending must not break already-printed codes): ${fel}`);
  }

  const allaTolkade = [
    ...gamlaFiler.map((f) => JSON.parse(fs.readFileSync(path.join(provDir, f), "utf8"))),
    ...nya,
  ];
  const transformerade = [];
  for (const t of allaTolkade) transformerade.push(await transformera(t, meta, jsKod));

  kravKvot(transformerade.reduce((s, b) => s + b.length, 0));
  nya.forEach((t, i) =>
    fs.writeFileSync(path.join(provDir, `prov-${gamlaFiler.length + i + 1}.json`), JSON.stringify(t)));

  const nyVersion = meta.ordbokVersion + 1;
  const ordbokVag = await byggOrdbok(dir, meta.kodek, transformerade, nyVersion);

  meta.ordbokVersion = nyVersion;
  meta.antalProver = allaTolkade.length;
  meta.snittPayload = await uppskattadPayload(dir, transformerade, meta.kodek);
  fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2));
  return { id, ...meta };
}

// Ordboksversion 1 heter ordbok.bin (ursprungsformatet, befintliga profiler
// orörda); version N>1 heter ordbok-v<N>.bin. Versioner är OFÖRÄNDERLIGA —
// brotlis bakåtreferenser räknas från datats start, så en växande ordbok
// hade förskjutit avstånden och knäckt varje redan tryckt QR-kod.
export function ordbokVagForVersion(id, version) {
  const fil = version <= 1 ? "ordbok.bin" : `ordbok-v${version}.bin`;
  const vag = path.join(PROFILER, id, fil);
  if (fs.existsSync(vag)) return vag;
  const kat = ordbokVagKatalog(id, version);   // katalogprofil?
  if (kat) return kat;
  throw new FelMedStatus(404, `Profile ${id} has no dictionary version ${version}`);
}

export function lasProfil(id) {
  if (!/^[A-Z2-9]{6}$/.test(id)) throw new FelMedStatus(400, `Invalid profile id: ${id}`);
  const dir = path.join(PROFILER, id);
  let meta;
  try { meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8")); }
  catch {
    // Användarprofilerna först, katalogen sedan. Id-rymden är gemensam och
    // kollisionsrisken försumbar (6 tecken ur 31), men ordningen gör att en
    // egen profil alltid vinner över en katalogprofil med samma id.
    const k = lasKatalogProfil(id);
    if (k) return k;
    throw new FelMedStatus(404, `Profile ${id} does not exist`);
  }
  meta.ordbokVersion = meta.ordbokVersion || 1;
  const ordbokVag = fs.existsSync(path.join(dir, "ordbok.bin"))
    ? ordbokVagForVersion(id, meta.ordbokVersion) : null;
  const jsVag = path.join(dir, "kodek.mjs");
  const jsKod = fs.existsSync(jsVag) ? fs.readFileSync(jsVag, "utf8") : null;
  return { id, meta, ordbokVag, jsKod };
}

// Exportpaketet: konfigurations-JSON:en en fristående avläsare laddar ner.
export function exportProfil(id) {
  const { meta } = lasProfil(id);
  const dir = path.join(PROFILER, id);
  const ordbocker = [];
  for (let v = 1; v <= meta.ordbokVersion; v++) {
    const fil = v === 1 ? "ordbok.bin" : `ordbok-v${v}.bin`;
    const vag = path.join(dir, fil);
    if (fs.existsSync(vag))
      ordbocker.push({ version: v, fil: `ordbok-v${v}.bin`, byte: fs.statSync(vag).size });
  }
  const jsVag = path.join(dir, "kodek.mjs");
  return {
    format: "hzqr-profil-1",
    bas: BAS_URL,
    id,
    namn: meta.namn,
    beskrivning: meta.beskrivning,
    kodek: meta.kodek,
    schema: meta.schema ?? null,
    harJsKodek: !!meta.harJsKodek,
    jsKodek: fs.existsSync(jsVag) ? fs.readFileSync(jsVag, "utf8") : null,
    ordbokVersion: meta.ordbokVersion,
    ordbocker,
    skapad: meta.skapad,
  };
}

// --------------------------------------------------------------------- länkar
export function skapaLank(jsonText) {
  if (typeof jsonText !== "string" || Buffer.byteLength(jsonText) > MAX_LANK_BYTE)
    throw new FelMedStatus(400, "Link data: max 64 KB");
  let data;
  try { data = JSON.parse(jsonText); }
  catch (e) { throw new FelMedStatus(400, `Not valid JSON: ${e.message}`); }
  kravKvot(Buffer.byteLength(jsonText));
  const id = nyttId(8, PROFIL_ALFABET);
  fs.writeFileSync(path.join(LANKAR, `${id}.json`),
    JSON.stringify({ data, skapad: new Date().toISOString(), traffar: 0 }));
  return { id, url: LANKBAS + id };
}

export function lasLank(id) {
  const ren = String(id).toUpperCase();
  if (!/^[A-Z2-9]{8}$/.test(ren)) throw new FelMedStatus(404, "Invalid link id");
  const vag = path.join(LANKAR, `${ren}.json`);
  let post;
  try { post = JSON.parse(fs.readFileSync(vag, "utf8")); }
  catch { throw new FelMedStatus(404, `Link ${ren} does not exist`); }
  post.traffar = (post.traffar || 0) + 1;
  try { fs.writeFileSync(vag, JSON.stringify(post)); } catch {}
  return post.data;
}

export function listaLankar() {
  return fs.readdirSync(LANKAR).filter((f) => f.endsWith(".json")).sort().map((f) => {
    try {
      const p = JSON.parse(fs.readFileSync(path.join(LANKAR, f), "utf8"));
      return { id: f.slice(0, -5), skapad: p.skapad, traffar: p.traffar || 0,
               byte: Buffer.byteLength(JSON.stringify(p.data)) };
    } catch { return null; }
  }).filter(Boolean);
}

export function taBortLank(id) {
  const ren = String(id).toUpperCase();
  if (!/^[A-Z2-9]{8}$/.test(ren)) throw new FelMedStatus(400, "Invalid link id");
  const vag = path.join(LANKAR, `${ren}.json`);
  if (!fs.existsSync(vag)) throw new FelMedStatus(404, `Link ${ren} does not exist`);
  fs.rmSync(vag);
}
