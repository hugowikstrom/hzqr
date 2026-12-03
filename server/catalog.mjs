// The catalogue: the pre-trained, measured profiles that live in the repository
// under catalog/profiles/, read-only and independent of data/profiler/ (which
// holds the user's own). This module does two things:
//
//   1. Lets the rest of the server look up a catalogue profile by id, so that
//      a payload naming a catalogue type can actually be decoded.
//   2. Picks the best profile for a document at packing time. Trying them all
//      would mean one brotli run per profile per request; instead precomputed signatures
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
    INDEX = new Map();   // the catalogue is optional — the server must start without it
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

// ------------------------------------------------------------- the v2 tree
// Two trees live side by side, deliberately. catalog/profiles/ is FROZEN:
// deployed clients build the URL catalog/profiles/<id>/dict-v1.bin from the id
// itself (python/hzqr.py, cpp/hzqr.cpp, android/Catalog.kt), so renaming or
// moving it breaks every printed code that needs an on-demand fetch, and
// unrecoverably. catalog/v2/ is new beside it, written by scripts/mint-v2.mjs.
//
// What changes in v2: an id denotes a COMBINATION -- (dictionary?, transform?,
// codec?) -- rather than a dictionary's directory name, and a dictionary is
// addressed by the sha256 of its content. Identity being content means
// versioning ceases to exist: there are only distinct dictionaries, nothing is
// ever rewritten, and one dictionary can be shared by many profiles without
// extending it for one forking it for the others.
//
// The two id shapes cannot be confused, which is what keeps every call site
// unambiguous during migration: v1 is [A-Z2-9]{6}, v2 is 8 decimal digits.

const V2_DIR = path.join(ROOT, "catalog", "v2");
export const V2_ID = /^[0-9]{8}$/;

let V2_INDEX = null;

function v2Index() {
  if (V2_INDEX !== null) return V2_INDEX;
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(V2_DIR, "index.json"), "utf8"));
    V2_INDEX = new Map(raw.profiles.map((p) => [p.idText, p]));
  } catch {
    V2_INDEX = new Map();     // the v2 tree is optional; the server starts without it
  }
  return V2_INDEX;
}

export const hasV2Catalog = () => v2Index().size > 0;
export const v2ProfileCount = () => v2Index().size;

/** Accepts either the numeric id or its 8-digit text form. */
export function v2IdText(id) {
  if (typeof id === "number") return String(id).padStart(8, "0");
  return V2_ID.test(id) ? id : null;
}

export function isV2Profile(id) {
  const t = v2IdText(id);
  return t ? v2Index().has(t) : false;
}

/** The sha256-addressed dictionary, or null. Content-addressed, so a hash that
 *  resolves is the dictionary -- there is nothing to check it against. */
export function v2DictPath(hash) {
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  const p = path.join(V2_DIR, "dicts", `${hash}.bin`);
  return fs.existsSync(p) ? p : null;
}

/** The same {id, meta, dictPath, jsCode} shape readProfile() returns, so a
 *  caller need not know which tree a profile came from. */
export function readV2Profile(id) {
  const t = v2IdText(id);
  if (!t || !v2Index().has(t)) return null;
  const rec = JSON.parse(fs.readFileSync(
    path.join(V2_DIR, "profiles", t, "profile.json"), "utf8"));
  return {
    id: t,
    meta: {
      ...rec,
      // The transform is what v1 called `structure`. Both names are carried so
      // the pipeline can be wired without a flag day.
      structure: rec.transform,
      catalogue: true,
      v2: true,
    },
    dictPath: rec.dict ? v2DictPath(rec.dict) : null,
    jsCode: null,
  };
}

/** Everything a client must hold to decode this profile, with hashes and byte
 *  counts so it can verify what it downloaded and skip what it already has. */
export function v2Bundle(id, base = "") {
  const prof = readV2Profile(id);
  if (!prof) return null;
  const rec = prof.meta;
  const dicts = [];
  if (rec.dict) {
    const p = v2DictPath(rec.dict);
    dicts.push({
      hash: rec.dict,
      bytes: p ? fs.statSync(p).size : null,
      url: `${base}/api/dicts/${rec.dict}`,
      present: !!p,
    });
  }
  return {
    format: "hzqr-bundle-2",
    id: rec.id,
    idText: rec.idText,
    family: rec.family,
    range: rec.range,
    codec: rec.codec,
    transform: rec.transform,
    schema: rec.schema,
    dictionaries: dicts,
    bundleBytes: rec.bundleBytes,
    provenance: rec.provenance,
    supersedes: rec.supersedes,
    supersededBy: rec.supersededBy,
  };
}

/** v2 profiles ranked for a document, by the same containment score. */
export function v2Shortlist(obj, n = 16) {
  const idx = v2Index();
  if (!idx.size) return [];
  const sig = signature(obj);
  const ranked = [];
  for (const p of idx.values()) {
    if (!p.sig) continue;
    ranked.push({ id: p.idText, family: p.family, score: score(sig, p.sig) });
  }
  ranked.sort((a, b) => b.score - a.score);
  return ranked.filter((r) => r.score > 0.15).slice(0, n);
}

/** The v2 catalogue as a list, for a client deciding what to cache. */
export function listV2Profiles() {
  return [...v2Index().values()].map((p) => ({
    id: p.id, idText: p.idText, family: p.family, codec: p.codec,
    transform: p.transform, dict: p.dict, bundleBytes: p.bundleBytes,
  })).sort((a, b) => a.id - b.id);
}
