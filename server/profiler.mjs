// Profil- och länklagret: lagring under ~/hzqr/data/, ordboksbygge,
// provvalidering, sandlådekörning av JS-kodekar samt missbruksbromsarna
// (token-bucket per IP och total diskkvot). Sajten är medvetet helt öppen —
// bromsarna är just bromsar, inte säkerhet.

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { packa, packaUpp, korProcess, KODEKAR } from "./kodek.mjs";
import { schemaKoda, schemaAvkoda, validera, foreslaSchema } from "./schema.mjs";

const ROT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA = path.join(ROT, "data");
const PROFILER = path.join(DATA, "profiler");
const LANKAR = path.join(DATA, "lankar");
const RUNNER = path.join(ROT, "server", "kodek-runner.mjs");

export const LANKBAS = "HTTPS://HZQR.NATTVIKEN.COM/R/";
const MAX_PROVER = 32;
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

function katalogStorlek(dir) {
  let n = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true }))
    if (e.isFile()) { try { n += fs.statSync(path.join(e.parentPath, e.name)).size; } catch {} }
  return n;
}

function kravKvot(tillkommande) {
  if (katalogStorlek(DATA) + tillkommande > KVOT_BYTE)
    throw new FelMedStatus(507, "Lagringskvoten (100 MB) är full — ta bort profiler eller länkar först");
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
      if (signal === "SIGKILL") return fall(new Error("Kodeken tog för lång tid (2 s) och dödades"));
      let svar;
      try { svar = JSON.parse(Buffer.concat(ut).toString("utf8")); }
      catch { return fall(new Error(`Kodeken kraschade (avslutskod ${kod_})`)); }
      if (svar.fel) return fall(new Error(`Kodekfel: ${svar.fel}`));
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

// ------------------------------------------------------------------- profiler
export function listaProfiler() {
  return fs.readdirSync(PROFILER).sort().map((id) => {
    try {
      const m = JSON.parse(fs.readFileSync(path.join(PROFILER, id, "meta.json"), "utf8"));
      return { id, namn: m.namn, beskrivning: m.beskrivning, kodek: m.kodek,
               skapad: m.skapad, antalProver: m.antalProver, harSchema: !!m.schema,
               harJsKodek: m.harJsKodek, snittPayload: m.snittPayload };
    } catch { return null; }
  }).filter(Boolean);
}

export function lasProfil(id) {
  if (!/^[A-Z2-9]{6}$/.test(id)) throw new FelMedStatus(400, `Ogiltigt profil-id: ${id}`);
  const dir = path.join(PROFILER, id);
  let meta;
  try { meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8")); }
  catch { throw new FelMedStatus(404, `Profilen ${id} finns inte`); }
  const ordbokVag = fs.existsSync(path.join(dir, "ordbok.bin")) ? path.join(dir, "ordbok.bin") : null;
  const jsVag = path.join(dir, "kodek.mjs");
  const jsKod = fs.existsSync(jsVag) ? fs.readFileSync(jsVag, "utf8") : null;
  return { id, meta, ordbokVag, jsKod };
}

export function taBortProfil(id) {
  if (!/^[A-Z2-9]{6}$/.test(id)) throw new FelMedStatus(400, "Ogiltigt profil-id");
  const dir = path.join(PROFILER, id);
  if (!fs.existsSync(dir)) throw new FelMedStatus(404, `Profilen ${id} finns inte`);
  fs.rmSync(dir, { recursive: true });
}

export async function skapaProfil({ namn, beskrivning = "", kodek = "B", prover, schema = "auto", jsKodek = null }) {
  if (!namn || typeof namn !== "string" || namn.length > 80)
    throw new FelMedStatus(400, "namn krävs (max 80 tecken)");
  if (!KODEKAR.includes(kodek)) throw new FelMedStatus(400, "kodek måste vara B eller Z");
  if (!Array.isArray(prover) || prover.length < 2 || prover.length > MAX_PROVER)
    throw new FelMedStatus(400, `2–${MAX_PROVER} prover krävs (ju fler desto bättre ordbok)`);

  const tolkade = prover.map((p, i) => {
    if (typeof p !== "string" || Buffer.byteLength(p) > MAX_PROV_BYTE)
      throw new FelMedStatus(400, `Prov ${i + 1}: för stort (max 2 MB)`);
    try { return JSON.parse(p); }
    catch (e) { throw new FelMedStatus(400, `Prov ${i + 1} är inte giltig JSON: ${e.message}`); }
  });

  // Schema: "auto" föreslår ur proverna, null/false stänger av, objekt valideras.
  let spec = null;
  if (jsKodek) {
    if (typeof jsKodek !== "string" || jsKodek.length > 64 * 1024)
      throw new FelMedStatus(400, "JS-kodek: max 64 KB källkod");
    for (let i = 0; i < tolkade.length; i++) {
      const fram = await korJsKodek(jsKodek, "koda", Buffer.from(JSON.stringify(tolkade[i])))
        .catch((e) => { throw new FelMedStatus(400, `JS-kodek föll på prov ${i + 1} (koda): ${e.message}`); });
      const ater = await korJsKodek(jsKodek, "avkoda", fram)
        .catch((e) => { throw new FelMedStatus(400, `JS-kodek föll på prov ${i + 1} (avkoda): ${e.message}`); });
      if (JSON.stringify(JSON.parse(ater.toString("utf8"))) !== JSON.stringify(tolkade[i]))
        throw new FelMedStatus(400, `JS-kodek: prov ${i + 1} överlever inte rundturen`);
    }
  } else if (schema === "auto") {
    try { spec = foreslaSchema(tolkade); }
    catch { spec = null; } // ingen deklarativ väg — kör ren JSON, ordboken gör jobbet
  } else if (schema && typeof schema === "object") {
    const fel = validera(schema, tolkade);
    if (fel) throw new FelMedStatus(400, `Schemat underkänt: ${fel}`);
    spec = schema;
  }

  const metaStub = { schema: spec };
  const transformerade = [];
  for (const t of tolkade) transformerade.push(await transformera(t, metaStub, jsKodek));

  // Ordbok: brotli vill ha ett rått prefix (ihopklistrade prover, senaste
  // 110 KB); zstd vill helst tränas, med rått prefix som reservutgång.
  let ordbok = Buffer.concat(transformerade);
  if (ordbok.length > MAX_ORDBOK) ordbok = ordbok.subarray(ordbok.length - MAX_ORDBOK);

  const id = nyttId(6, PROFIL_ALFABET);
  const dir = path.join(PROFILER, id);
  const provDir = path.join(dir, "prover");

  kravKvot(ordbok.length + transformerade.reduce((s, b) => s + b.length, 0));
  fs.mkdirSync(provDir, { recursive: true });
  try {
    tolkade.forEach((t, i) =>
      fs.writeFileSync(path.join(provDir, `prov-${i + 1}.json`), JSON.stringify(t)));

    if (kodek === "Z") {
      // zstd --train kräver filer på disk; transformerade prover som underlag.
      const tDir = path.join(dir, "ttmp");
      fs.mkdirSync(tDir);
      transformerade.forEach((b, i) => fs.writeFileSync(path.join(tDir, `t${i}`), b));
      try {
        await korProcess("zstd", ["--train", ...transformerade.map((_, i) => path.join(tDir, `t${i}`)),
                                  "-o", path.join(dir, "ordbok.bin"), "--maxdict=65536", "-q"]);
      } catch {
        fs.writeFileSync(path.join(dir, "ordbok.bin"), ordbok); // rått prefix duger åt zstd med
      }
      fs.rmSync(tDir, { recursive: true });
    } else {
      fs.writeFileSync(path.join(dir, "ordbok.bin"), ordbok);
    }

    if (jsKodek) fs.writeFileSync(path.join(dir, "kodek.mjs"), jsKodek);

    // Mät vad profilen ger på sina egna prover.
    const ordbokVag = path.join(dir, "ordbok.bin");
    let summa = 0;
    for (const b of transformerade) summa += (await packa(b, kodek, ordbokVag)).length;

    const meta = {
      namn, beskrivning, kodek, schema: spec, harJsKodek: !!jsKodek,
      skapad: new Date().toISOString(), antalProver: tolkade.length,
      snittPayload: Math.round(summa / transformerade.length),
    };
    fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify(meta, null, 2));
    return { id, ...meta };
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

// --------------------------------------------------------------------- länkar
export function skapaLank(jsonText) {
  if (typeof jsonText !== "string" || Buffer.byteLength(jsonText) > MAX_LANK_BYTE)
    throw new FelMedStatus(400, "Länkdata: max 64 KB");
  let data;
  try { data = JSON.parse(jsonText); }
  catch (e) { throw new FelMedStatus(400, `Inte giltig JSON: ${e.message}`); }
  kravKvot(Buffer.byteLength(jsonText));
  const id = nyttId(8, PROFIL_ALFABET);
  fs.writeFileSync(path.join(LANKAR, `${id}.json`),
    JSON.stringify({ data, skapad: new Date().toISOString(), traffar: 0 }));
  return { id, url: LANKBAS + id };
}

export function lasLank(id) {
  const ren = String(id).toUpperCase();
  if (!/^[A-Z2-9]{8}$/.test(ren)) throw new FelMedStatus(404, "Ogiltigt länk-id");
  const vag = path.join(LANKAR, `${ren}.json`);
  let post;
  try { post = JSON.parse(fs.readFileSync(vag, "utf8")); }
  catch { throw new FelMedStatus(404, `Länken ${ren} finns inte`); }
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
  if (!/^[A-Z2-9]{8}$/.test(ren)) throw new FelMedStatus(400, "Ogiltigt länk-id");
  const vag = path.join(LANKAR, `${ren}.json`);
  if (!fs.existsSync(vag)) throw new FelMedStatus(404, `Länken ${ren} finns inte`);
  fs.rmSync(vag);
}
