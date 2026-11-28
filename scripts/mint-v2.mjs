// Mint the v2 catalogue from the v1 one, without retraining anything.
//
//     node scripts/mint-v2.mjs            write catalog/v2/
//     node scripts/mint-v2.mjs --verify   check every v2 profile against its v1 twin
//
// WHY THIS IS A RE-WRAP AND NOT A REBUILD
// The dictionaries are the expensive part and they are already correct. What
// changes in v2 is what a profile id MEANS -- a combination of (dictionary?,
// transform?, codec?) rather than a dictionary's directory name -- and how a
// dictionary is addressed. So the bytes are copied, and only the naming and
// the records are new.
//
// WHY CONTENT-ADDRESSED DICTIONARIES
// Identity becomes content, so versioning ceases to exist: there are only
// distinct dictionaries, nothing is ever rewritten, and the shared-dictionary
// hazard cannot arise -- extending one profile's dictionary cannot fork or
// rewrite it for the others, because a changed dictionary is a different
// address. The `.{V}` version suffix leaves the wire entirely.
//
// WHY ONLY 51 OF THE 81
// 30 profiles declare `json-shape-v1`, whose int/float tag cannot be
// implemented identically in JavaScript: Python's json.loads("1.0") is a float
// and JSON.parse("1.0") is 1, with no float-ness left to detect. Their
// dictionaries were trained on bytes no JS implementation can reproduce, so
// re-minting them would ship a dictionary that silently stops compressing.
// They wait for a retrain against json-shape-v2, which carries number source
// text. The one markup-split-v1 profile is byte-level and ports cleanly.
//
// WHY catalog/profiles/ IS NEVER TOUCHED
// Deployed clients build the URL catalog/profiles/<id>/dict-v1.bin from the id
// itself (python/hzqr.py, cpp/hzqr.cpp, android/Catalog.kt). Renaming or
// moving that tree breaks every printed code that needs an on-demand fetch,
// unrecoverably. v2 is a new tree beside it.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const V1 = path.join(ROOT, "catalog", "profiles");
const V2 = path.join(ROOT, "catalog", "v2");

// Section A's id space. 0 and 1 are the degenerate packed profiles, 2-255 are
// reserved, and permanent ids start at 256 -- so id = 256 + slot preserves the
// measured greedy selection order and leaves a stable gap for each deferred
// profile.
const PERMANENT_MIN = 256;
const PORTABLE = new Set(["none", "markup-split-v1"]);

const idText = (id) => String(id).padStart(8, "0");
const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

// d000-web-openapi -> web-openapi. The slot prefix is an artefact of the
// greedy selection order, not part of what the profile is for.
const familyOf = (type) => type.replace(/^d\d+-/, "");

function readV1Index() {
  return JSON.parse(fs.readFileSync(path.join(V1, "index.json"), "utf8"));
}

function dictPathV1(p) {
  return path.join(V1, p.id, `dict-v${p.dictVersion || 1}.bin`);
}

function mint() {
  const idx = readV1Index();
  fs.mkdirSync(path.join(V2, "dicts"), { recursive: true });
  fs.mkdirSync(path.join(V2, "schemas"), { recursive: true });
  fs.mkdirSync(path.join(V2, "profiles"), { recursive: true });

  const records = [];
  const deferred = [];
  const dicts = new Map();            // hash -> bytes, so a shared dictionary is written once

  for (const p of idx.profiles) {
    const transform = p.structure || "none";
    if (!PORTABLE.has(transform)) { deferred.push({ id: p.id, transform }); continue; }

    const dictBytes = fs.readFileSync(dictPathV1(p));
    const hash = sha256(dictBytes);
    if (!dicts.has(hash)) dicts.set(hash, dictBytes);

    const meta = JSON.parse(fs.readFileSync(path.join(V1, p.id, "profile.json"), "utf8"));
    const id = PERMANENT_MIN + p.slot;
    const rec = {
      format: "hzqr-profile-2",
      id,
      idText: idText(id),
      family: familyOf(p.type),
      range: "permanent",
      codec: p.codec,
      transform,
      dict: hash,
      schema: null,
      jsCodec: null,
      // The whole bundle a client must hold, which is what the cap applies to:
      // the transform contributes zero, being a registry name whose code ships
      // with the decoder.
      bundleBytes: dictBytes.length,
      measured: {
        dictBytes: p.dictBytes,
        servesKinds: p.servesKinds,
        trainingKinds: meta.trainingKinds,
      },
      provenance: {
        mintedFrom: p.id,
        slot: p.slot,
        v1Type: p.type,
        generated: idx.generated,
        note: "re-wrapped from the v1 catalogue; dictionary bytes unchanged",
      },
      supersedes: null,
      supersededBy: null,
      sig: p.sig ?? null,
      created: meta.created,
    };
    const dir = path.join(V2, "profiles", rec.idText);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "profile.json"), JSON.stringify(rec, null, 2) + "\n");
    records.push(rec);
  }

  for (const [hash, bytes] of dicts) {
    fs.writeFileSync(path.join(V2, "dicts", `${hash}.bin`), bytes);
  }

  const index = {
    format: "hzqr-catalog-2",
    generated: new Date().toISOString(),
    mintedFrom: { tree: "catalog/profiles", generated: idx.generated, count: idx.count },
    idSpace: {
      packedBrotli: 0, packedZstd: 1, reserved: [2, 255],
      permanent: [256, 4194303], encrypted: [4194304, 8388607],
      experimental: [8388608, 16777215],
    },
    count: records.length,
    dictCount: dicts.size,
    dictBytes: [...dicts.values()].reduce((a, b) => a + b.length, 0),
    deferred,
    deferredNote: "json-shape-v1 cannot be reproduced in JavaScript; awaiting a "
      + "retrain against json-shape-v2. See scripts/mint-v2.mjs.",
    profiles: records.map((r) => ({
      id: r.id, idText: r.idText, family: r.family, codec: r.codec,
      transform: r.transform, dict: r.dict, bundleBytes: r.bundleBytes, sig: r.sig,
    })),
  };
  fs.writeFileSync(path.join(V2, "index.json"), JSON.stringify(index, null, 2) + "\n");

  console.log(`minted ${records.length} profiles, ${dicts.size} distinct dictionaries, `
    + `${(index.dictBytes / 1048576).toFixed(2)} MB`);
  console.log(`deferred ${deferred.length}: ${[...new Set(deferred.map(d => d.transform))].join(", ")}`);
  return index;
}

function verify() {
  const idx = JSON.parse(fs.readFileSync(path.join(V2, "index.json"), "utf8"));
  const v1 = new Map(readV1Index().profiles.map((p) => [p.id, p]));
  let ok = 0;
  const problems = [];
  for (const entry of idx.profiles) {
    const rec = JSON.parse(fs.readFileSync(
      path.join(V2, "profiles", entry.idText, "profile.json"), "utf8"));
    const twin = v1.get(rec.provenance.mintedFrom);
    if (!twin) { problems.push(`${rec.idText}: no v1 twin ${rec.provenance.mintedFrom}`); continue; }

    const want = fs.readFileSync(dictPathV1(twin));
    const got = fs.readFileSync(path.join(V2, "dicts", `${rec.dict}.bin`));
    if (!want.equals(got)) { problems.push(`${rec.idText}: dictionary bytes differ`); continue; }
    if (sha256(got) !== rec.dict) { problems.push(`${rec.idText}: hash does not address its content`); continue; }
    if (rec.id !== PERMANENT_MIN + twin.slot) { problems.push(`${rec.idText}: id is not 256 + slot`); continue; }
    if (rec.transform !== (twin.structure || "none")) { problems.push(`${rec.idText}: transform changed`); continue; }
    if (rec.bundleBytes !== got.length) { problems.push(`${rec.idText}: bundleBytes wrong`); continue; }
    ok++;
  }
  for (const p of problems) console.error(`  FAIL ${p}`);
  console.log(`${ok}/${idx.profiles.length} v2 profiles resolve to the same bytes as their v1 twin`);
  if (problems.length) process.exit(1);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv.includes("--verify")) verify();
  else { mint(); verify(); }
}
