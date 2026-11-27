// E02 — nine encoding stacks measured head to head on the same held-out FHIR
// resources. hzQR's own modules do hzQR's work (schema inference, schema
// encoding, codec, Base45), so the figures are the real pipeline and not a
// reimplementation of it. Dictionary construction is replicated from
// profiles.mjs buildDictionaryAt(), to avoid writing into data/profiler.
//
// Usage: node research/E02-stack-comparison/compare.mjs <fhir-examples-dir>
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { compress, runProcess } from "../../server/codec.mjs";
import { suggestSchema, schemaEncode, schemaDecode } from "../../server/schema.mjs";
import { base45Encode, base45Decode } from "../../server/base45.mjs";
import { cborEncode } from "./cbor.mjs";

const SRC = process.argv[2];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "e02-"));
const HOLDOUT = 2;              // documents per type never seen by any dictionary
const MIN_SAMPLES = 8;          // types with fewer are skipped

// ---------------------------------------------------------------- QR measurement
// qrencode gets to say yes or no, exactly as the server does it: -s 1 -m 0
// gives width = 17 + 4*version. Error correction level L throughout, which is
// the capacity-maximising choice every one of these stacks would make.
async function qrVersion(text, byteMode) {
  const argv = ["-l", "L", "-s", "1", "-m", "0", "-o", "-"];
  if (byteMode) argv.push("-8");
  for (const extra of [[], ["-v", "40"]]) {
    try {
      const png = await runProcess("qrencode", [...argv, ...extra], Buffer.from(text, "binary"));
      const width = png.readUInt32BE(16);           // IHDR width
      return (width - 17) / 4;
    } catch { /* try again with version 40 forced, then give up */ }
  }
  return null;                                       // does not fit in any QR code
}

// ---------------------------------------------------------------- alphabets
const hex = (b) => b.toString("hex").toUpperCase();
const b64url = (b) => b.toString("base64url");
// SMART Health Cards: each base64url character becomes two digits, c - 45.
const shcNumeric = (s) => [...s].map((c) => String(c.charCodeAt(0) - 45).padStart(2, "0")).join("");

// ---------------------------------------------------------------- dictionaries
function zlibDict(buffers) {                         // 32 kB deflate window
  let d = Buffer.concat(buffers);
  return d.length > 32 * 1024 ? d.subarray(d.length - 32 * 1024) : d;
}
function brotliPrefix(buffers) {                     // 110 kB brotli window
  let d = Buffer.concat(buffers);
  return d.length > 110 * 1024 ? d.subarray(d.length - 110 * 1024) : d;
}
async function zstdTrained(buffers, tag) {           // zstd --train, as profiles.mjs does
  const dir = path.join(TMP, `train-${tag}`);
  fs.mkdirSync(dir, { recursive: true });
  const files = buffers.map((b, i) => { const p = path.join(dir, `t${i}`); fs.writeFileSync(p, b); return p; });
  const out = path.join(TMP, `zdict-${tag}.bin`);
  try { await runProcess("zstd", ["--train", ...files, "-o", out, "--maxdict=65536", "-q", "-f"]); }
  catch { fs.writeFileSync(out, brotliPrefix(buffers)); }
  return out;
}

const dz = (buf, dict) => zlib.deflateRawSync(buf, { level: 9, dictionary: dict });
const infz = (buf, dict) => zlib.inflateRawSync(buf, { dictionary: dict });

// ---------------------------------------------------------------- corpus
const byType = new Map();
for (const f of fs.readdirSync(SRC).sort()) {
  if (!f.endsWith(".json")) continue;
  if (f.includes(".profile.") || f.includes(".canonical.") || f.includes(".schema.")) continue;
  const p = path.join(SRC, f);
  const size = fs.statSync(p).size;
  if (size < 300 || size > 60000) continue;
  let doc; try { doc = JSON.parse(fs.readFileSync(p, "utf8")); } catch { continue; }
  const rt = doc?.resourceType;
  if (!rt) continue;
  if (!byType.has(rt)) byType.set(rt, []);
  byType.get(rt).push({ name: f, doc });
}

const STACKS = [
  "raw-json", "their-hex", "their-hex-dict", "zlib-dict-b45",
  "hc1-cbor-zlib-b45", "shc-deflate-numeric",
  "hzqr-packed", "dict-only-brotli", "schema-zlib-dict", "hzqr-profile", "hzqr-profile-zstd",
];
const rows = [];

for (const [rt, docs] of [...byType].sort((a, b) => b[1].length - a[1].length)) {
  if (docs.length < MIN_SAMPLES) continue;
  const train = docs.slice(0, docs.length - HOLDOUT);
  const held = docs.slice(docs.length - HOLDOUT);

  // --- hzQR's profile: schema inferred from the TRAINING samples only
  let spec = null;
  try { spec = suggestSchema(train.map((d) => d.doc)); } catch { spec = null; }
  const tx = (doc) => Buffer.from(JSON.stringify(spec ? schemaEncode(doc, spec) : doc));
  const trainTx = train.map((d) => tx(d.doc));
  const brDictPath = path.join(TMP, `br-${rt}.bin`);
  fs.writeFileSync(brDictPath, brotliPrefix(trainTx));
  const zsDictPath = await zstdTrained(trainTx, rt);

  // --- their stack and HC1: no schema layer, dictionary over plain minified JSON
  const trainMin = train.map((d) => Buffer.from(JSON.stringify(d.doc)));
  const zdict = zlibDict(trainMin);
  const zdictHex = zlibDict(trainMin.map((b) => Buffer.from(hex(b))));
  const zdictTx = zlibDict(trainTx);                       // 32 kB over transformed samples
  const plainBrDictPath = path.join(TMP, `brplain-${rt}.bin`);
  fs.writeFileSync(plainBrDictPath, brotliPrefix(trainMin)); // dictionary without the schema layer

  for (const { name, doc } of held) {
    const raw = Buffer.from(JSON.stringify(doc, null, 2));   // as published
    const min = Buffer.from(JSON.stringify(doc));            // minified
    const out = { rt, name, rawBytes: raw.length };

    const cand = {};
    cand["raw-json"] = { text: min.toString("binary"), byteMode: true, bytes: min.length };

    // their thesis, literally: hex first, then zlib, then hex out
    {
      const h = Buffer.from(hex(min));
      const c = dz(h, Buffer.alloc(0));
      cand["their-hex"] = { text: hex(c), byteMode: false, bytes: c.length };
      const cd = dz(h, zdictHex);
      cand["their-hex-dict"] = { text: hex(cd), byteMode: false, bytes: cd.length };
      if (!infz(cd, zdictHex).equals(h)) throw new Error("their-hex-dict round-trip failed");
    }
    // the same plan with a sane alphabet — isolates what hex costs
    {
      const c = dz(min, zdict);
      cand["zlib-dict-b45"] = { text: base45Encode(c), byteMode: false, bytes: c.length };
      if (!infz(c, zdict).equals(min)) throw new Error("zlib-dict round-trip failed");
    }
    // EU digital covid certificate shape: CBOR -> zlib -> Base45
    {
      const c = zlib.deflateSync(cborEncode(doc), { level: 9 });
      cand["hc1-cbor-zlib-b45"] = { text: base45Encode(c), byteMode: false, bytes: c.length };
    }
    // SMART Health Cards shape: raw deflate -> base64url -> numeric mode
    {
      const c = zlib.deflateRawSync(min, { level: 9 });
      const s = shcNumeric(b64url(c));
      cand["shc-deflate-numeric"] = { text: s, byteMode: false, bytes: c.length };
    }
    // decomposition: which layer is doing the work?
    // (a) dictionary, no schema, hzQR's codec
    {
      const c = await compress(min, "B", plainBrDictPath);
      cand["dict-only-brotli"] = { text: base45Encode(c), byteMode: false, bytes: c.length };
    }
    // (b) schema, but their codec and window
    {
      const t = tx(doc);
      const c = dz(t, zdictTx);
      cand["schema-zlib-dict"] = { text: base45Encode(c), byteMode: false, bytes: c.length };
      if (!infz(c, zdictTx).equals(t)) throw new Error("schema-zlib round-trip failed");
    }
    // hzQR
    {
      const c = await compress(min, "B", null);
      cand["hzqr-packed"] = { text: `HZ1:PB:${base45Encode(c)}`, byteMode: false, bytes: c.length };
    }
    {
      const t = tx(doc);
      const c = await compress(t, "B", brDictPath);
      cand["hzqr-profile"] = { text: `HZ1:RBAAAAAA:${base45Encode(c)}`, byteMode: false, bytes: c.length };
      // round-trip the real way: decompress, un-transform, compare to the input
      const back = await runProcess("brotli", ["-d", "-D", brDictPath, "-c"], c);
      const rt2 = spec ? schemaDecode(JSON.parse(back.toString("utf8")), spec) : JSON.parse(back.toString("utf8"));
      if (JSON.stringify(rt2) !== JSON.stringify(doc)) out.profileLossy = true;
    }
    {
      const t = tx(doc);
      const c = await compress(t, "Z", zsDictPath);
      cand["hzqr-profile-zstd"] = { text: `HZ1:RZAAAAAA:${base45Encode(c)}`, byteMode: false, bytes: c.length };
    }

    for (const k of STACKS) {
      const v = await qrVersion(cand[k].text, cand[k].byteMode);
      out[k] = { bytes: cand[k].bytes, chars: cand[k].text.length, qr: v };
    }
    rows.push(out);
    process.stderr.write(".");
  }
}
process.stderr.write("\n");
fs.writeFileSync("research/E02-stack-comparison/results.json", JSON.stringify(rows, null, 1));

// ---------------------------------------------------------------- report
const med = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
console.log(`${rows.length} held-out documents, ${new Set(rows.map(r => r.rt)).size} resource types`);
console.log(`median source size ${med(rows.map(r => r.rawBytes))} B (pretty-printed as published)\n`);
const base = med(rows.map((r) => r["hzqr-profile"].bytes));
console.log("stack                    median payload   median QR chars   median QR ver   fits in one QR   vs hzqr-profile");
for (const k of STACKS) {
  const b = med(rows.map((r) => r[k].bytes));
  const c = med(rows.map((r) => r[k].chars));
  const vs = rows.map((r) => r[k].qr).filter((v) => v !== null);
  const v = vs.length ? med(vs) : null;
  console.log(
    `${k.padEnd(24)}${String(b).padStart(10)} B ${String(c).padStart(17)} ` +
    `${(v === null ? "—" : v).toString().padStart(15)} ${`${vs.length}/${rows.length}`.padStart(16)} ` +
    `${(b / base).toFixed(2).padStart(16)}x`);
}
const lossy = rows.filter((r) => r.profileLossy);
console.log(`\nschema-encoding round-trip failures: ${lossy.length}/${rows.length}` +
  (lossy.length ? ` — ${[...new Set(lossy.map(r => r.rt))].join(", ")}` : ""));
fs.rmSync(TMP, { recursive: true, force: true });
