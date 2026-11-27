// The catalogue: 1000 pre-trained type profiles that live in the repository
// under catalog/profiles/, read-only and independent of data/profiler/ (which
// holds the user's own). This module does two things:
//
//   1. Lets the rest of the server look up a catalogue profile by id, so that
//      a payload naming a catalogue type can actually be decoded.
//   2. Picks the best profile for a document at packing time. Trying all 1000
//      would mean 1000 brotli runs per request; instead precomputed signatures
//      are scored (see scripts/build-signatures.mjs) and only a shortlist is
//      measured for real.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { signature, score } from "../scripts/build-signatures.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CATALOG_DIR = path.join(ROOT, "catalog", "profiles");

let INDEX = null;

function las() {
  if (INDEX !== null) return INDEX;
  try {
    const rå = JSON.parse(fs.readFileSync(path.join(CATALOG_DIR, "index.json"), "utf8"));
    INDEX = new Map(rå.profiles.map((p) => [p.id, p]));
  } catch {
    INDEX = new Map();   // katalogen är valfri — servern ska starta utan den
  }
  return INDEX;
}

export const hasCatalog = () => las().size > 0;
export const catalogProfileCount = () => las().size;

export function isCatalogProfile(id) {
  return las().has(id);
}

// The same shape readProfile() in profiles.mjs returns, so the caller need not
// care where the profile came from.
export function readCatalogProfile(id) {
  const post = las().get(id);
  if (!post) return null;
  const dir = path.join(CATALOG_DIR, id);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, "profile.json"), "utf8"));
  return {
    id,
    meta: { ...meta, dictVersion: meta.dictVersion || 1, catalogue: true },
    dictPath: path.join(dir, `dict-v${meta.dictVersion || 1}.bin`),
    jsCode: null,
  };
}

export function catalogDictionaryPath(id, version) {
  const vag = path.join(CATALOG_DIR, id, `dict-v${version}.bin`);
  return fs.existsSync(vag) ? vag : null;
}

// Shortlist: the n best-matching catalogue profiles by signature score.
// Returns [{id, typ, score}], highest score first.
//
// The list is deliberately wide. The signature finds the right FAMILY almost
// always, but within a family the scores are effectively tied — eight subtypes
// across five languages share their keys and most of their vocabulary, and
// then chance decides. The width lets measurement separate them instead.
export function shortlist(obj, n = 16) {
  const idx = las();
  if (!idx.size) return [];
  const sig = signature(obj);
  const rankade = [];
  for (const p of idx.values()) {
    if (!p.sig) continue;
    rankade.push({ id: p.id, typ: p.type, score: score(sig, p.sig) });
  }
  rankade.sort((a, b) => b.score - a.score);
  const valda = rankade.filter((r) => r.score > 0.15).slice(0, n);

  // If the document declares its own type, that profile is always measured
  // whatever the signature thought. A number-heavy document has almost no
  // words to match on, and then a written-out `type` is the strongest hint
  // available.
  const deklarerad = typeof obj?.type === "string"
    ? rankade.find((r) => r.typ === obj.type) : null;
  if (deklarerad && !valda.some((v) => v.id === deklarerad.id)) valda.unshift(deklarerad);
  return valda;
}
