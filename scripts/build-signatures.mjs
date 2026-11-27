// Bygg matchningssignaturer för katalogen.
//
// Automatiskt profilval kan inte prova alla 1000 profiler — det vore 1000
// brotli-körningar per anrop. I stället får varje profil en liten signatur,
// och vid packning poängsätts alla signaturer (mikrosekunder) för att ta fram
// en kortlista som sedan mäts på riktigt.
//
// Signaturen är två mängder:
//   nycklar — alla distinkta nyckelnamn i dokumentet. Avgör om STRUKTUREN
//             passar, vilket är en förutsättning för att schemat ska gå att
//             använda alls. Väger därför tyngst.
//   ord     — de vanligaste strängtokens. Fångar språk och ämnesordförråd,
//             och skiljer menu-lunch-sv från menu-lunch-de där nycklarna är
//             identiska.
//
//     node scripts/build-signatures.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DOK = path.join(ROT, "catalog", "documents");
const UT = path.join(ROT, "catalog", "profiles", "index.json");

const MAX_ORD = 24;

export function signatur(doc) {
  const nycklar = new Set();
  const frekvens = new Map();
  (function ga(v) {
    if (Array.isArray(v)) { for (const x of v) ga(x); return; }
    if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) { nycklar.add(k); ga(x); }
      return;
    }
    if (typeof v === "string")
      for (const ord of v.toLowerCase().split(/[^\p{L}\p{N}]+/u))
        if (ord.length >= 3) frekvens.set(ord, (frekvens.get(ord) || 0) + 1);
  })(doc);
  const ord = [...frekvens.entries()].sort((a, b) => b[1] - a[1])
    .slice(0, MAX_ORD).map(([o]) => o);
  return { nycklar: [...nycklar].sort(), ord: ord.sort() };
}

// Jaccard-likhet mellan två sorterade strängmängder.
function likhet(a, b) {
  if (!a.length || !b.length) return 0;
  const sb = new Set(b);
  let snitt = 0;
  for (const x of a) if (sb.has(x)) snitt++;
  return snitt / (a.length + b.length - snitt);
}

// Nycklarna väger dubbelt: utan strukturell träff är schemat oanvändbart och
// ordboken till begränsad nytta, medan orden bara avgör språk och nyans.
export function poang(sig, kandidat) {
  return 2 * likhet(sig.nycklar, kandidat.nycklar) + likhet(sig.ord, kandidat.ord);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const idx = JSON.parse(fs.readFileSync(UT, "utf8"));
  let n = 0;
  for (const p of idx.profiler) {
    const doc = JSON.parse(fs.readFileSync(path.join(DOK, `${p.typ}.json`), "utf8"));
    p.sig = signatur(doc);
    n++;
  }
  idx.harSignaturer = true;
  fs.writeFileSync(UT, JSON.stringify(idx, null, 2));
  console.log(`${n} signaturer skrivna, index.json ${(fs.statSync(UT).size / 1048576).toFixed(1)} MB`);
}
