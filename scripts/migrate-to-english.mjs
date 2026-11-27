// One-shot migration: Swedish format vocabulary -> English.
//
// Renames the JSON keys in every stored profile and in the catalogue index,
// and renames the dictionary files from ordbok-v<N>.bin to dict-v<N>.bin.
//
// The dictionary BYTES are never touched, and neither is the order of fields
// in a schema. That is what keeps already-printed codes working: a payload is
// compressed bytes plus a profile id, and decoding it depends on the
// dictionary and on field order — not on what the schema's keys are called.
//
//     node scripts/migrate-to-english.mjs [--dry]

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TORR = process.argv.includes("--dry");

// -------------------------------------------------------------- vocabulary
const SCHEMA_NYCKEL = {
  falt: "fields", namn: "name", typ: "type", tabell: "table",
  varde: "value", monster: "pattern",
};
const SCHEMA_TYP = {
  konst: "const", int: "int", tal: "number", str: "string", bool: "bool",
  enum: "enum", datumMin: "datetimeMin", decimal2: "decimal2",
  monster: "pattern", obj: "object", lista: "array",
};
const PROFIL_NYCKEL = {
  bas: "base", typ: "type", namn: "name", beskrivning: "description",
  kodek: "codec", harJsKodek: "hasJsCodec", jsKodek: "jsCodec",
  ordbokVersion: "dictVersion", ordbocker: "dictionaries", matt: "measured",
  skapad: "created", antalProver: "sampleCount", snittPayload: "estimatedPayload",
  katalog: "catalogue",
};
const ORDBOK_NYCKEL = { fil: "file", byte: "bytes" };
const MATT_NYCKEL = {
  halletByte: "heldOutBytes", kanonByte: "canonicalBytes",
  utanOrdbokByte: "withoutDictBytes", originalByte: "originalBytes",
};
const INDEX_NYCKEL = {
  bas: "base", genererad: "generated", ordbokTakByte: "dictCapBytes",
  antal: "count", profiler: "profiles", harSignaturer: "hasSignatures",
};
const INDEXPOST_NYCKEL = {
  typ: "type", kodek: "codec", ordbokVersion: "dictVersion",
  ordbokByte: "dictBytes", harSchema: "hasSchema",
  kanonByte: "canonicalBytes", utanOrdbokByte: "withoutDictBytes",
};
const SIG_NYCKEL = { nycklar: "keys", ord: "words" };

const byt = (o, karta) =>
  Object.fromEntries(Object.entries(o).map(([k, v]) => [karta[k] ?? k, v]));

// One schema field, recursively: keys, type names and the pattern placeholder.
function migreraFalt(f) {
  const ut = byt(f, SCHEMA_NYCKEL);
  if (ut.type && SCHEMA_TYP[ut.type]) ut.type = SCHEMA_TYP[ut.type];
  if (typeof ut.pattern === "string") ut.pattern = ut.pattern.replace("{tal}", "{n}");
  if (Array.isArray(ut.fields)) ut.fields = ut.fields.map(migreraFalt);
  return ut;
}

export function migreraSchema(s) {
  if (!s) return s;
  const ut = byt(s, SCHEMA_NYCKEL);
  if (Array.isArray(ut.fields)) ut.fields = ut.fields.map(migreraFalt);
  return ut;
}

function migreraProfil(p) {
  const ut = byt(p, PROFIL_NYCKEL);
  if (ut.format === "hzqr-profil-1") ut.format = "hzqr-profile-1";
  if (ut.schema) ut.schema = migreraSchema(ut.schema);
  if (Array.isArray(ut.dictionaries))
    ut.dictionaries = ut.dictionaries.map((d) => {
      const o = byt(d, ORDBOK_NYCKEL);
      if (typeof o.file === "string") o.file = o.file.replace(/^ordbok-/, "dict-");
      return o;
    });
  if (ut.measured) ut.measured = byt(ut.measured, MATT_NYCKEL);
  return ut;
}

// ------------------------------------------------------------------- running
// Run once on 2026-11-27. The guard exists because the module exports
// migreraSchema() — without it a plain `import` migrated the data for real,
// which is exactly what happened the first time.
let filer = 0, ordbocker = 0;

function skrivJson(vag, obj) {
  if (TORR) return;
  fs.writeFileSync(vag, JSON.stringify(obj, null, 2) + "\n");
}

function dopOmOrdbocker(dir) {
  for (const f of fs.readdirSync(dir)) {
    let nytt = null;
    if (f === "ordbok.bin") nytt = "dict-v1.bin";          // v1 hette så förut
    else if (/^ordbok-v(\d+)\.bin$/.test(f)) nytt = f.replace(/^ordbok-/, "dict-");
    if (!nytt) continue;
    if (!TORR) fs.renameSync(path.join(dir, f), path.join(dir, nytt));
    ordbocker++;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
// Katalogen
const katDir = path.join(ROOT, "catalog", "profiles");
if (fs.existsSync(katDir)) {
  for (const id of fs.readdirSync(katDir)) {
    const dir = path.join(katDir, id);
    if (!fs.statSync(dir).isDirectory()) continue;
    const pv = path.join(dir, "profile.json");
    if (fs.existsSync(pv)) {
      skrivJson(pv, migreraProfil(JSON.parse(fs.readFileSync(pv, "utf8"))));
      filer++;
    }
    dopOmOrdbocker(dir);
  }
  const iv = path.join(katDir, "index.json");
  if (fs.existsSync(iv)) {
    const i = byt(JSON.parse(fs.readFileSync(iv, "utf8")), INDEX_NYCKEL);
    if (i.format === "hzqr-katalog-1") i.format = "hzqr-catalog-1";
    i.profiles = (i.profiles ?? []).map((p) => {
      const o = byt(p, INDEXPOST_NYCKEL);
      if (o.sig) o.sig = byt(o.sig, SIG_NYCKEL);
      return o;
    });
    skrivJson(iv, i);
    filer++;
  }
}

// User profiles: meta.json uses the same vocabulary
const anvDir = path.join(ROOT, "data", "profiler");
if (fs.existsSync(anvDir)) {
  for (const id of fs.readdirSync(anvDir)) {
    const dir = path.join(anvDir, id);
    if (!fs.statSync(dir).isDirectory()) continue;
    const mv = path.join(dir, "meta.json");
    if (fs.existsSync(mv)) {
      skrivJson(mv, migreraProfil(JSON.parse(fs.readFileSync(mv, "utf8"))));
      filer++;
    }
    dopOmOrdbocker(dir);
  }
}

console.log(`${TORR ? "[dry run] " : ""}${filer} JSON files, ${ordbocker} dictionaries renamed`);
}
