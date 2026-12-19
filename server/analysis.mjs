// Deep statistical intake: measure the data, measure every type/profile/codec
// option for real (no estimates — the payload is built and qrencode is asked),
// and rank them.

import { compress, PACKED_CODECS, CODEC_NAMES, AURGUS_MAX, haveCodec, payloadToBinary } from "./codec.mjs";
import { base45Encode } from "./base45.mjs";
import { listProfiles, readProfile, transform, LINK_BASE } from "./profiles.mjs";
import { shortlist } from "./catalog.mjs";

// ------------------------------------------------------------- data metrics
export function measureData(obj, originalText) {
  const nycklar = new Map(); // name → number of occurrences
  const strangfalt = new Map(); // key → Set of values + count
  let antalStr = 0, antalTal = 0, antalBool = 0, antalNull = 0;
  let strangMassa = "";

  (function ga(v, nyckel) {
    if (v === null) { antalNull++; return; }
    if (Array.isArray(v)) { for (const x of v) ga(x, nyckel); return; }
    if (typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        nycklar.set(k, (nycklar.get(k) || 0) + 1);
        ga(x, k);
      }
      return;
    }
    if (typeof v === "string") {
      antalStr++; strangMassa += v;
      let s = strangfalt.get(nyckel);
      if (!s) strangfalt.set(nyckel, s = { values: new Set(), antal: 0 });
      s.values.add(v); s.antal++;
    } else if (typeof v === "number") antalTal++;
    else if (typeof v === "boolean") antalBool++;
  })(obj, "");

  // Shannon entropy per character across the string mass.
  const frekvens = new Map();
  for (const c of strangMassa) frekvens.set(c, (frekvens.get(c) || 0) + 1);
  let H = 0;
  for (const n of frekvens.values()) {
    const p = n / strangMassa.length;
    H -= p * Math.log2(p);
  }

  // Enumerable string fields: few unique values across many occurrences.
  const enumerable = [...strangfalt.entries()]
    .filter(([, s]) => s.values.size <= 24 && s.antal >= s.values.size * 3)
    .map(([k, s]) => ({ field: k, unique: s.values.size, occurrences: s.antal }));

  const totalNyckelforekomster = [...nycklar.values()].reduce((a, b) => a + b, 0);
  const nyckelbyte = [...nycklar.entries()]
    .reduce((a, [k, n]) => a + (k.length + 3) * n, 0); // "k": per occurrence

  return {
    originalBytes: Buffer.byteLength(originalText, "utf8"),
    minifiedBytes: Buffer.byteLength(JSON.stringify(obj), "utf8"),
    uniqueKeys: nycklar.size,
    keyOccurrences: totalNyckelforekomster,
    keyShare: Math.round((nyckelbyte / Buffer.byteLength(JSON.stringify(obj))) * 100),
    values: { strings: antalStr, tal: antalTal, booleans: antalBool, nulls: antalNull },
    enumerable,
    stringEntropyBitsPerChar: strangMassa.length ? Math.round(H * 100) / 100 : null,
    stringMassChars: strangMassa.length,
  };
}

// Content that is not JSON. There are no keys to count and no schema to fit,
// so the useful questions are how big it is and how repetitive — which is
// what decides whether compressing it is worth anything.
export function measureText(text) {
  const frekvens = new Map();
  for (const c of text) frekvens.set(c, (frekvens.get(c) || 0) + 1);
  let H = 0;
  for (const n of frekvens.values()) {
    const p = n / text.length;
    H -= p * Math.log2(p);
  }
  return {
    kind: "text",
    originalBytes: Buffer.byteLength(text, "utf8"),
    minifiedBytes: null,
    chars: text.length,
    lines: text.split("\n").length,
    distinctChars: frekvens.size,
    stringEntropyBitsPerChar: text.length ? Math.round(H * 100) / 100 : null,
    stringMassChars: text.length,
  };
}

// ------------------------------------------------------- measuring options
// tryEcc is passed in from index.mjs, which owns the qrencode logic.
//
// obj is null when the content is not JSON. Then the profile options are
// skipped — a profile needs a schema and a shape — but standard, packed and
// link all work on arbitrary bytes, so they are still measured and ranked.
export async function measureOptions(obj, originalText, tryEcc) {
  if (obj === null) return measureTextOptions(originalText, tryEcc);
  const minified = Buffer.from(JSON.stringify(obj));
  const options = [];

  async function lagg(type, label, payload, extra = {}) {
    const [vL, vM] = await Promise.all([tryEcc(payload, "L"), tryEcc(payload, "M")]);
    options.push({ type, label, payloadChars: payload.length,
                      versionL: vL, versionM: vM, fits: vL !== null, ...extra });
  }

  await lagg("standard", "Standard (text as-is)", JSON.stringify(obj));

  for (const k of PACKED_CODECS) {
    if (!haveCodec(k) || (k === "A" && (minified.length < 1 || minified.length > AURGUS_MAX))) continue;
    const compressed = await compress(minified, k);
    const payload = `HZ1:P${k}:${base45Encode(compressed)}`;
    // The same code as a byte-mode symbol: one marker byte and no Base45.
    const frame = payloadToBinary(payload);
    const [bL, bM] = await Promise.all([tryEcc(frame, "L"), tryEcc(frame, "M")]);
    await lagg("packed", `Packed — ${CODEC_NAMES[k]}`, payload,
               { codec: k, zstdByte: compressed.length,
                 binaryBytes: frame.length, binaryVersionL: bL, binaryVersionM: bM });
  }

  // Every one of the user's own profiles is tried (there are few). Of the
  // catalogue's profiles, only those the signature points at — measuring all
  // of them would be one brotli run per profile, per analysis.
  const kandidater = [
    ...listProfiles().map((p) => ({ id: p.id, name: p.name, own: true })),
    ...shortlist(obj, 4).map((k) => ({ id: k.id, name: k.typ, own: false })),
  ];
  for (const p of kandidater) {
    try {
      const { meta, dictPath, jsCode } = readProfile(p.id);
      const buf = await transform(obj, meta, jsCode);
      const compressed = await compress(buf, meta.codec, dictPath);
      const ver = meta.dictVersion > 1 ? `.${meta.dictVersion}` : "";
      await lagg("profile", `Profile ${p.name} (${p.id})`,
                 `HZ1:R${meta.codec}${p.id}${ver}:${base45Encode(compressed)}`,
                 { profile: p.id, profileName: p.name, catalogue: !p.own,
                   codec: meta.codec, dictVersion: meta.dictVersion });
    } catch {
      // A candidate that does not fit the data is dropped silently — it came
      // from a signature guess, not from a choice the user made.
      if (p.own)
        options.push({ type: "profile", label: `Profile ${p.name} (${p.id})`,
                          profile: p.id, profileName: p.name,
                          error: "Does not fit this data", fits: false });
    }
  }

  await lagg("link", "Link (data served by the server)", LINK_BASE + "XXXXXXXX");

  // Rank: the smallest payload that fits wins; the link only wins when no
  // self-contained option fits, since it depends on the network and server.
  rank(options);
  return options;
}

// The same ranking for both paths: the smallest self-contained payload that
// fits wins, and the link only wins when nothing self-contained fits — it
// depends on the network and on this server staying alive.
function rank(options) {
  const sjalvbarande = options.filter((a) => a.fits && a.type !== "link");
  const recommended = sjalvbarande.length
    ? sjalvbarande.reduce((b, a) => (a.payloadChars < b.payloadChars ? a : b))
    : options.find((a) => a.type === "link");
  if (recommended) recommended.recommended = true;
}

async function measureTextOptions(text, tryEcc) {
  const raw = Buffer.from(text, "utf8");
  const options = [];

  async function lagg(type, label, payload, extra = {}) {
    const [vL, vM] = await Promise.all([tryEcc(payload, "L"), tryEcc(payload, "M")]);
    options.push({ type, label, payloadChars: payload.length,
                   versionL: vL, versionM: vM, fits: vL !== null, ...extra });
  }

  // Standard means the text itself, unchanged — for short content that is
  // usually both the smallest option and the one any scanner can read.
  await lagg("standard", "Standard (text as-is)", text);

  for (const k of PACKED_CODECS) {
    if (!haveCodec(k) || (k === "A" && (raw.length < 1 || raw.length > AURGUS_MAX))) continue;
    const compressed = await compress(raw, k);
    const payload = `HZ1:P${k}:${base45Encode(compressed)}`;
    // The same code as a byte-mode symbol: one marker byte and no Base45.
    const frame = payloadToBinary(payload);
    const [bL, bM] = await Promise.all([tryEcc(frame, "L"), tryEcc(frame, "M")]);
    await lagg("packed", `Packed — ${CODEC_NAMES[k]}`, payload,
               { codec: k, zstdByte: compressed.length,
                 binaryBytes: frame.length, binaryVersionL: bL, binaryVersionM: bM });
  }

  await lagg("link", "Link (data served by the server)", LINK_BASE + "XXXXXXXX");

  rank(options);
  return options;
}
