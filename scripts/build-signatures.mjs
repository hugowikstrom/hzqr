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

// Jaccard similarity between two sorted string sets. Kept because it is the
// right measure between two comparable sets; it is NOT the right measure here.
export function similarity(a, b) {
  if (!a.length || !b.length) return 0;
  const sb = new Set(b);
  let snitt = 0;
  for (const x of a) if (sb.has(x)) snitt++;
  return snitt / (a.length + b.length - snitt);
}

// CONTAINMENT, not similarity: how much of the DOCUMENT's set this profile
// covers. The question a shortlist asks is "does this dictionary know my
// document's keys", not "are these two sets alike" -- and since the signature
// is now read off a dictionary holding dozens of documents, Jaccard punishes a
// profile for knowing more than the one document in hand. Set size alone then
// decides, which is why selection looked dead even with signatures present.
//
// Measured (research/E17-signature-scoring) over 22 documents against all 81
// dictionaries, with the truly best dictionary established by running brotli
// with each one: recall@16 is 86% for containment against 45% for Jaccard,
// and containment produced no empty shortlist where Jaccard produced seven.
function containment(doc, profil) {
  if (!doc.length) return 0;
  const sp = new Set(profil);
  let inne = 0;
  for (const x of doc) if (sp.has(x)) inne++;
  return inne / doc.length;
}

// Keys count double: without a structural match the schema is unusable and
// the dictionary of limited help, while the words only settle language and nuance.
export function score(sig, kandidat) {
  return 2 * containment(sig.keys, kandidat.keys)
       + containment(sig.words, kandidat.words);
}

// --------------------------------------------- signatures from a dictionary
// WHY NOT FROM THE DOCUMENTS ANY MORE
// The original main read catalog/documents/<type>.json, one synthetic document
// per type. That stopped working when `type` became a slot name from the
// harvested corpus (d000-web-openapi), and the harvested corpus itself is not
// in the repository -- it was fhir/, web/ and system XML gathered at build
// time. So the documents a profile was trained on are gone.
//
// The dictionary is a better source anyway, and it is right here. A brotli raw
// dictionary IS the concatenated training bytes (catalog_lib.build_dict), so
// the signature can be read off what the dictionary actually knows rather than
// off one document someone hoped was representative.
//
// It is an approximation in one way worth stating: the bytes are the TRANSFORM
// OUTPUT for a profile whose structure is not `none`, and they are truncated
// at the dictionary cap, possibly mid-document. Key names survive both --
// json-shape emits them as \x1f-separated tokens -- so `keys` is sound; `words`
// is noisier than a parse would give.

const KEY_IN_JSON = /"([^"\\\n]{1,64})"\s*:/g;
const SHAPE_TOKEN = /[\x1f\n]([A-Za-z_$][\w$.:-]{1,63})(?=[\x1f\n])/g;
const XML_TAG = /<([A-Za-z][\w:.-]{0,63})/g;
const WORD = /[\p{L}\p{N}]{3,}/gu;

/** The same {keys, words} shape signature() returns, read off a dictionary. */
export function signatureFromDictionary(bytes, structure = "none") {
  const text = bytes.toString("utf8");
  const keys = new Set();
  const pattern = structure === "none" ? KEY_IN_JSON
    : structure.startsWith("json-shape") ? SHAPE_TOKEN
    : structure.startsWith("markup") ? XML_TAG
    : KEY_IN_JSON;
  for (const m of text.matchAll(pattern)) keys.add(m[1]);
  // A csv-transpose or plain-text dictionary has no keys at all, and that is
  // the correct answer: a JSON document should not match it structurally.
  if (!keys.size && structure === "none") {
    for (const m of text.matchAll(KEY_IN_JSON)) keys.add(m[1]);
  }

  const lowerKeys = new Set([...keys].map((k) => k.toLowerCase()));
  const freq = new Map();
  for (const m of text.matchAll(WORD)) {
    const w = m[0].toLowerCase();
    // signature() takes words from string VALUES only, so a key name must not
    // also arrive as a word -- otherwise the profile's word set carries
    // structure the document's never will, and the Jaccard drops for a
    // document that in fact matches.
    if (lowerKeys.has(w)) continue;
    freq.set(w, (freq.get(w) || 0) + 1);
  }
  const words = [...freq.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, MAX_ORD).map(([w]) => w);
  return { keys: [...keys].sort(), words: words.sort() };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const PROF = path.join(ROOT, "catalog", "profiles");
  const idx = JSON.parse(fs.readFileSync(UT, "utf8"));
  let n = 0, utanNycklar = 0;
  for (const p of idx.profiles) {
    const dict = path.join(PROF, p.id, `dict-v${p.dictVersion || 1}.bin`);
    if (!fs.existsSync(dict)) { console.warn(`  no dictionary for ${p.id}`); continue; }
    p.sig = signatureFromDictionary(fs.readFileSync(dict), p.structure || "none");
    if (!p.sig.keys.length) utanNycklar++;
    n++;
  }
  idx.hasSignatures = true;
  idx.signatureSource = "dictionary bytes (scripts/build-signatures.mjs)";
  fs.writeFileSync(UT, JSON.stringify(idx, null, 2));
  console.log(`${n} signatures from dictionaries, ${utanNycklar} with no keys `
    + `(non-JSON families), index.json ${(fs.statSync(UT).size / 1048576).toFixed(2)} MB`);
}
