// The catalogue, both trees. Run: node --test server/catalog.test.mjs
//
// Three things here had already failed silently once, which is why they are
// tests and not assumptions:
//   - exportProfile joined the USER tree unconditionally, so every catalogue
//     profile exported with `dictionaries: []` and a client following that
//     export got a profile it could not decode with.
//   - index.json shipped with hasSignatures: false, so shortlist() skipped
//     every profile and automatic selection could never reach the catalogue.
//   - a v2 dictionary is addressed by the sha256 of its content, so a hash
//     that does not address its content is a corrupt store with no other
//     symptom.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { shortlist, catalogProfileCount, listV2Profiles, readV2Profile,
         v2DictPath, v2Bundle, v2Shortlist, v2ProfileCount } from "./catalog.mjs";
import { exportProfile } from "./profiles.mjs";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const V1 = JSON.parse(fs.readFileSync(
  path.join(ROOT, "catalog/profiles/index.json"), "utf8"));
const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");

test("the v1 catalogue has signatures, so selection can reach it", () => {
  assert.equal(V1.hasSignatures, true);
  const without = V1.profiles.filter((p) => !p.sig);
  assert.equal(without.length, 0, `${without.length} profiles have no signature`);
});

test("shortlist finds candidates for the repository's own documents", () => {
  // Jaccard produced seven empty shortlists over 22 documents; containment
  // produced none. See research/E17-signature-scoring.
  const files = fs.readdirSync(path.join(ROOT, "examples"))
    .filter((f) => f.endsWith(".json")).slice(0, 8);
  let empty = 0;
  for (const f of files) {
    const obj = JSON.parse(fs.readFileSync(path.join(ROOT, "examples", f), "utf8"));
    if (!shortlist(obj, 16).length) empty += 1;
  }
  assert.equal(empty, 0, `${empty} of ${files.length} documents got no shortlist`);
});

test("every v2 profile resolves to the same bytes as its v1 twin", () => {
  const v1 = new Map(V1.profiles.map((p) => [p.id, p]));
  const list = listV2Profiles();
  assert.ok(list.length > 0, "no v2 profiles minted");
  for (const entry of list) {
    const prof = readV2Profile(entry.idText);
    assert.ok(prof, `${entry.idText} does not resolve`);
    const twin = v1.get(prof.meta.provenance.mintedFrom);
    assert.ok(twin, `${entry.idText} names no v1 twin`);
    const want = fs.readFileSync(path.join(
      ROOT, "catalog/profiles", twin.id, `dict-v${twin.dictVersion || 1}.bin`));
    const got = fs.readFileSync(prof.dictPath);
    assert.ok(want.equals(got), `${entry.idText} dictionary bytes differ`);
    assert.equal(prof.meta.transform, twin.structure || "none");
    assert.equal(prof.meta.id, 256 + twin.slot, "id must be 256 + slot");
  }
});

test("a v2 dictionary hash addresses its own content", () => {
  for (const entry of listV2Profiles()) {
    const p = v2DictPath(entry.dict);
    assert.ok(p, `${entry.dict} does not resolve`);
    assert.equal(sha256(fs.readFileSync(p)), entry.dict,
      `${entry.idText}: hash does not address its content`);
  }
});

test("only portable transforms were minted", () => {
  // json-shape-v1 tags ints and floats apart, which JavaScript cannot
  // reproduce: json.loads("1.0") is a float, JSON.parse("1.0") is 1. A
  // dictionary trained on those bytes would quietly stop compressing.
  for (const entry of listV2Profiles()) {
    assert.ok(["none", "markup-split-v1"].includes(entry.transform),
      `${entry.idText} was minted with ${entry.transform}`);
  }
});

test("bundleBytes is what a client must actually hold", () => {
  for (const entry of listV2Profiles().slice(0, 10)) {
    const b = v2Bundle(entry.idText);
    const total = b.dictionaries.reduce((a, d) => a + (d.bytes || 0), 0);
    assert.equal(b.bundleBytes, total, `${entry.idText}`);
    assert.ok(b.dictionaries.every((d) => d.present), "a bundle names a missing file");
  }
});

test("v2DictPath refuses anything that is not a sha256", () => {
  for (const bad of ["", "zz", "../../etc/passwd", "a".repeat(63), "A".repeat(64)]) {
    assert.equal(v2DictPath(bad), null, `accepted ${JSON.stringify(bad)}`);
  }
});

test("exportProfile carries the dictionary for a CATALOGUE id", () => {
  const id = V1.profiles[0].id;
  const e = exportProfile(id);
  assert.ok(e.dictionaries.length > 0,
    `${id} exported with no dictionaries — a client could not decode with it`);
  for (const d of e.dictionaries) {
    assert.match(d.sha256, /^[0-9a-f]{64}$/);
    assert.ok(d.bytes > 0);
  }
});

test("the two id shapes cannot be confused", () => {
  assert.equal(readV2Profile("42PPK3"), null);
  assert.ok(v2ProfileCount() > 0 && catalogProfileCount() > 0);
  const obj = { resourceType: "Patient", name: [{ family: "x" }] };
  for (const r of v2Shortlist(obj, 4)) assert.match(r.id, /^[0-9]{8}$/);
  for (const r of shortlist(obj, 4)) assert.match(r.id, /^[A-Z2-9]{6}$/);
});

// --------------------------------------- the transform that is NOT applied
//
// Recorded as an assertion rather than a comment, because it is a live
// defect that must not be "fixed" by accident.
//
// 31 of the 81 catalogue profiles declare a structure transform, and their
// dictionaries were trained on TRANSFORMED bytes. server/structure.mjs
// implements the registry — and is imported by nothing but its own test. So
// those dictionaries are matched against untransformed bytes and quietly
// compress worse than they measured. E19 prices it: a median 4.5 % per
// document, +1.1 % on the median-sized one, spread from -11 % to +99 %.
//
// E20 then split that figure, and the split matters for the repair. Most of
// it is the MISMATCH, not the transform: retraining these dictionaries on the
// bytes the encoder actually sends, with no transform declared at all, gets
// 58 % of the gain (+4.2 % of +7.2 %, paired per document). The transform's
// own contribution is the remaining ~3 points. So the cheap repair needs no
// transform code in any language, and json-shape-v2 -- which E20 measured as
// indistinguishable from v1 -- is an optional second step.
//
// Switching the transform on would be the obvious fix and would be WRONG.
// Every code already printed against one of these profiles was packed
// untransformed, and untransform() applied to bytes that were never
// transformed corrupts them. The dictionary immutability rule is the same
// rule here: add, never substitute. The repair is to mint corrected ids
// alongside, and until that happens this test states the position so that
// nobody turns it on thinking they are tidying up.
test("the catalogue's declared transforms are known to be unapplied", () => {
  const dir = path.join(ROOT, "catalog", "profiles");
  const kinds = {};
  for (const id of fs.readdirSync(dir)) {
    if (id === "index.json") continue;
    const m = JSON.parse(
      fs.readFileSync(path.join(dir, id, "profile.json"), "utf8"));
    const k = m.structure?.kind ?? "none";
    kinds[k] = (kinds[k] ?? 0) + 1;
  }
  assert.deepEqual(kinds, { none: 50, "json-shape-v1": 30, "markup-split-v1": 1 },
    "the catalogue's transform mix changed — if profiles were reminted, the " +
    "numbers here and the position above both need revisiting");

  // And the registry really is wired to nothing but its own test, which is
  // what makes the above true rather than merely likely.
  const profiles = fs.readFileSync(
    path.join(ROOT, "server", "profiles.mjs"), "utf8");
  assert.ok(!profiles.includes("structure.mjs"),
    "profiles.mjs now imports the transform registry: if transforms are " +
    "applied, every code printed against those 31 profiles has stopped " +
    "decoding. That is a deliberate, breaking change and this test should " +
    "be replaced by one asserting the new behaviour.");
});
