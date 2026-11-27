// Träna katalogens 1000 typprofiler.
//
// Katalogen är ett separat, skrivskyddat profilbibliotek som ligger i repot —
// inte i data/profiler/ (som är användarnas egna profiler och har diskkvot).
// Varje typ får en ordbok tränad på fem varianter, och en sjätte hållen
// variant används för att mäta ärligt.
//
// Ordbokstaket är 32 kB, inte brotlis fulla 110 kB. Det är ett mätt beslut:
// i svepet 110/32/16/8 kB låg 110 och 32 kB praktiskt taget lika (65,0 mot
// 65,5 % av obearbetad storlek) medan 16 kB kostade 2,5 procentenheter. 32 kB
// ger alltså nästan hela vinsten till en tredjedel av lagringen — och en
// mindre ordbok generaliserar dessutom bättre till data utanför träningen.
//
//     node scripts/train-catalog.mjs [--limit N]

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { packa } from "../server/kodek.mjs";
import { suggestSchema, schemaEncode, validate } from "../server/schema.mjs";

const ROT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TRAN = path.join(ROT, ".traning", "catalog");
const DOK = path.join(ROT, "catalog", "documents");
const UT = path.join(ROT, "catalog", "profiles");
// Koden ligger i ett privat repo, men katalogens artefakter är publicerade
// för sig i hzqr-catalog. Det är den adressen profilerna ska peka på: en
// tryckt kod måste gå att avkoda utan konto och utan att just den här
// servern lever.
const GITHUB_BAS = "https://raw.githubusercontent.com/hugowikstrom/hzqr-catalog/main/profiles";
const TAK = 32 * 1024;
const ALFABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

// Deterministiskt 6-teckens id ur typnamnet. Payloadformatet HZ1:R<K><ID> är
// redan ute i tryckta koder och får inte ändras — katalogtyperna måste alltså
// klämmas in i samma sex tecken. Kollisioner upptäcks och löses med suffix.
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
  // Varianterna heter NN-<storlek>.json och spänner över hela storleksspannet,
  // för en ordbok ska betjäna alla storlekar av sin typ (uppmätt: tvärs över
  // storlekar tappar man bara 1–4 procentenheter mot en storleksegen ordbok).
  const filer = fs.readdirSync(path.join(TRAN, typ)).sort();
  const prov = filer.map((f) => las(path.join(TRAN, typ, f)));
  const tran = prov.slice(0, 5);
  const hall = prov[5] ?? prov[prov.length - 1];

  // Schema föreslås ur träningsproven och måste klara rundturen på dem alla.
  let spec = null;
  try {
    // Katalogprofiler ska passa ALL data av sin typ, aldrig bara
    // träningsproven — därför inga konstanter alls här.
    const kandidat = suggestSchema(tran, { allowConst: false });
    // Validera mot alla prov OCH mot katalogdokumentet (annan seed) — ett
    // schema som inte klarar det är överanpassat och kasseras.
    const kanonProv = las(path.join(DOK, `${typ}.json`));
    if (!validate(kandidat, [...prov, kanonProv])) spec = kandidat;
  } catch { spec = null; }
  if (!spec) utanSchema++;

  const tf = (d) => Buffer.from(JSON.stringify(spec ? schemaEncode(d, spec) : d));
  let ordbok = Buffer.concat(tran.map(tf));
  if (ordbok.length > TAK) ordbok = ordbok.subarray(ordbok.length - TAK);

  // Id: hantera kollisioner genom att salta om.
  let id = idFor(typ), salt = 0;
  while (tagna.has(id)) id = idFor(typ, ++salt);
  tagna.set(id, typ);

  const dir = path.join(UT, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "ordbok-v1.bin"), ordbok);

  // Ärlig mätning: hållet prov + katalogdokumentet, samt utan ordbok.
  const ovag = path.join(dir, "ordbok-v1.bin");
  const kanon = las(path.join(DOK, `${typ}.json`));
  const medOrdbok = (await packa(tf(kanon), "B", ovag)).length;
  const utanOrdbok = (await packa(Buffer.from(JSON.stringify(kanon)), "B")).length;
  const halletByte = (await packa(tf(hall), "B", ovag)).length;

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
    matt: { halletByte, kanonByte: medOrdbok, utanOrdbokByte: utanOrdbok,
            originalByte: Buffer.byteLength(JSON.stringify(kanon)) },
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
