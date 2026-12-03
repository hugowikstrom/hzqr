// Train the earlier, type-named catalogue: the 1,000 synthetic profiles that
// the 81 measured ones (scripts/build-catalog-v2.py) have since replaced.
//
// The catalogue is a separate, read-only profile library kept in the
// repository — not in data/profiler/, which holds the user's own profiles and
// has a disk quota. Each type gets a dictionary trained on five variants, and
// a sixth held-out variant is used to measure honestly.
//
// The dictionary cap is 32 kB, not brotli's full 110 kB. That is a measured
// decision: sweeping 110/32/16/8 kB, 110 and 32 kB came out practically equal
// (65.0 against 65.5 % of raw size) while 16 kB cost 2.5 percentage points.
// So 32 kB gives nearly the whole gain at a third of the storage — and a
// smaller dictionary generalises better to data outside the training set.
//
//     node scripts/train-catalog.mjs [--limit N]

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { compress } from "../server/codec.mjs";
import { suggestSchema, schemaEncode, validate } from "../server/schema.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TRAN = path.join(ROOT, ".traning", "catalog");
const DOK = path.join(ROOT, "catalog", "documents");
const UT = path.join(ROOT, "catalog", "profiles");
// The code lives in a private repository, but the catalogue's artifacts are
// published separately as hzqr-catalog. That is the address the profiles must
// name: a printed code has to be decodable without an account and without this
// server surviving.
const GITHUB_BAS = "https://raw.githubusercontent.com/hugowikstrom/hzqr-catalog/main/profiles";
const TAK = 32 * 1024;
const ALFABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

// A deterministic 6-character id from the type name. The payload format
// HZ1:R<K><ID> is already out in printed codes and cannot change, so catalogue
// types have to fit the same six characters. Collisions are detected and
// resolved by re-salting.
function idFor(namn, salt = 0) {
  const h = crypto.createHash("sha256").update(salt ? `${namn}#${salt}` : namn).digest();
  return Array.from({ length: 6 }, (_, i) => ALFABET[h[i] % ALFABET.length]).join("");
}

const las = (p) => JSON.parse(fs.readFileSync(p, "utf8"));

const gransArg = process.argv.indexOf("--limit");
const grans = gransArg !== -1 ? Number(process.argv[gransArg + 1]) : Infinity;

const typer = fs.readdirSync(TRAN).sort().slice(0, grans);
fs.mkdirSync(UT, { recursive: true });

const tagna = new Map();   // id -> typnamn
const index = [];
let utanSchema = 0, totalOrdbok = 0, n = 0;

for (const typ of typer) {
  // Variants are named NN-<size>.json and span the whole size range, because
  // one dictionary should serve every size of its type (measured: across
  // sizes you lose only 1–4 percentage points against a size-specific one).
  const filer = fs.readdirSync(path.join(TRAN, typ)).sort();
  const prov = filer.map((f) => las(path.join(TRAN, typ, f)));
  const tran = prov.slice(0, 5);
  const hall = prov[5] ?? prov[prov.length - 1];

  // The schema is inferred from the training samples and must round-trip on all of them.
  let spec = null;
  try {
    // A catalogue profile must fit ALL data of its type, never just the
    // training samples — hence no inferred constants at all here.
    const kandidat = suggestSchema(tran, { allowConst: false });
    // Validate against every sample AND against the catalogue document (a
    // different seed) — a schema that fails that is overfitted and discarded.
    const kanonProv = las(path.join(DOK, `${typ}.json`));
    if (!validate(kandidat, [...prov, kanonProv])) spec = kandidat;
  } catch { spec = null; }
  if (!spec) utanSchema++;

  const tf = (d) => Buffer.from(JSON.stringify(spec ? schemaEncode(d, spec) : d));
  let ordbok = Buffer.concat(tran.map(tf));
  if (ordbok.length > TAK) ordbok = ordbok.subarray(ordbok.length - TAK);

  // Id: resolve collisions by re-salting.
  let id = idFor(typ), salt = 0;
  while (tagna.has(id)) id = idFor(typ, ++salt);
  tagna.set(id, typ);

  const dir = path.join(UT, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "ordbok-v1.bin"), ordbok);

  // Honest measurement: the held-out sample and the catalogue document, plus
  // the same document with no dictionary at all.
  const ovag = path.join(dir, "ordbok-v1.bin");
  const kanon = las(path.join(DOK, `${typ}.json`));
  const medOrdbok = (await compress(tf(kanon), "B", ovag)).length;
  const utanOrdbok = (await compress(Buffer.from(JSON.stringify(kanon)), "B")).length;
  const halletByte = (await compress(tf(hall), "B", ovag)).length;

  const profil = {
    format: "hzqr-profil-1",
    bas: GITHUB_BAS,
    id, typ,
    namn: typ,
    beskrivning: `Catalogue type ${typ}`,
    kodek: "B",
    schema: spec,
    harJsKodek: false,
    jsKodek: null,
    ordbokVersion: 1,
    ordbocker: [{ version: 1, fil: "ordbok-v1.bin", byte: ordbok.length }],
    metrics: { halletByte, kanonByte: medOrdbok, utanOrdbokByte: utanOrdbok,
            originalBytes: Buffer.byteLength(JSON.stringify(kanon)) },
    skapad: "2026-11-27",
  };
  fs.writeFileSync(path.join(dir, "profile.json"), JSON.stringify(profil, null, 2));

  index.push({ id, typ, kodek: "B", ordbokVersion: 1, ordbokByte: ordbok.length,
               harSchema: !!spec, kanonByte: medOrdbok, utanOrdbokByte: utanOrdbok });
  totalOrdbok += ordbok.length;
  if (++n % 100 === 0) process.stderr.write(`  ${n}/${typer.length}\n`);
}

fs.writeFileSync(path.join(UT, "index.json"), JSON.stringify({
  format: "hzqr-katalog-1",
  bas: GITHUB_BAS,
  genererad: "2026-11-27",
  ordbokTakByte: TAK,
  antal: index.length,
  profiler: index,
}, null, 2));

const sumMed = index.reduce((a, p) => a + p.kanonByte, 0);
const sumUtan = index.reduce((a, p) => a + p.utanOrdbokByte, 0);
console.log(`${index.length} typer tränade`);
console.log(`ordböcker totalt ${(totalOrdbok / 1048576).toFixed(1)} MB (tak ${TAK / 1024} kB/st)`);
console.log(`utan schema: ${utanSchema}`);
console.log(`payload med ordbok ${sumMed} vs utan ${sumUtan} = ${(sumMed / sumUtan * 100).toFixed(1)} %`);
