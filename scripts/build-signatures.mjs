// Build matching signatures for the catalogue.
//
// Automatic profile selection cannot try all 1000 profiles — that would be
// 1000 brotli runs per request. Instead each profile gets a small signature,
// and at packing time every signature is scored (microseconds) to produce a
// shortlist that is then measured for real.
//
// The signature is two sets:
//   keys  — every distinct key name in the document. Decides whether the
//           STRUCTURE fits, which is a precondition for the schema being
//           usable at all, and therefore weighs most.
//   words — the most frequent string tokens. Captures language and subject
//           vocabulary, and separates menu-lunch-sv from menu-lunch-de where
//           the keys are
//             identiska.
//
//     node scripts/build-signatures.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DOK = path.join(ROOT, "catalog", "documents");
const UT = path.join(ROOT, "catalog", "profiles", "index.json");

const MAX_ORD = 24;

export function signature(doc) {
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
  return { keys: [...nycklar].sort(), words: ord.sort() };
}

// Jaccard similarity between two sorted string sets.
function similarity(a, b) {
  if (!a.length || !b.length) return 0;
  const sb = new Set(b);
  let snitt = 0;
  for (const x of a) if (sb.has(x)) snitt++;
  return snitt / (a.length + b.length - snitt);
}

// Keys count double: without a structural match the schema is unusable and
// the dictionary of limited help, while the words only settle language and nuance.
export function score(sig, kandidat) {
  return 2 * similarity(sig.keys, kandidat.keys) + similarity(sig.words, kandidat.words);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const idx = JSON.parse(fs.readFileSync(UT, "utf8"));
  let n = 0;
  for (const p of idx.profiles) {
    const doc = JSON.parse(fs.readFileSync(path.join(DOK, `${p.type}.json`), "utf8"));
    p.sig = signature(doc);
    n++;
  }
  idx.hasSignatures = true;
  fs.writeFileSync(UT, JSON.stringify(idx, null, 2));
  console.log(`${n} signaturer skrivna, index.json ${(fs.statSync(UT).size / 1048576).toFixed(1)} MB`);
}
