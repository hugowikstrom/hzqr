// hZqr v2 payload codec: one integer, one radix conversion, one header field.
//
//     value = 1n << (24 + 8N)  |  id << 8N  |  BigInt(payload)
//              ^ sentinel          ^ 24 bits    ^ N compressed bytes
//
// A port of python/packed44.py. The two MUST agree byte for byte, which
// testdata/packed44-vectors.json asserts — a dictionary trained against one
// implementation's bytes does not match the other's, and that failure is
// silent. See packed44.test.mjs.
//
// Fixed width, not variable: the predecessor carried four candidate header
// widths of which 8, 32 and 40 are all congruent to 0 modulo 8, so a plausible
// decoder picked the wrong one and decoded silently wrong. One width leaves one
// modulo check. The sentinel sits above the id, so bit length is exactly
// 24 + 8N + 1 and the payload length needs no field.
//
// 44 symbols, not 45: QR's alphanumeric table has a space at index 36, and in
// a radix encoding the leading digit is not ours to choose. A leading or
// trailing space survives neither trimming nor copy-paste.

export const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ$%*+-./:";
const INDEX = new Map([...ALPHABET].map((c, i) => [c, i]));
const RADIX = BigInt(ALPHABET.length);

export const ID_BITS = 24n;
export const MAX_ID = (1 << 24) - 1;

export const ID_PACKED_BROTLI = 0;
export const ID_PACKED_ZSTD = 1;
export const RESERVED_MAX = 255;
export const PERMANENT_MIN = 256;
export const EXPERIMENTAL_BIT = 1 << 23;
export const PERMANENT_MAX = EXPERIMENTAL_BIT - 1;

export function classify(id) {
  if (id === ID_PACKED_BROTLI || id === ID_PACKED_ZSTD) return "packed";
  if (id <= RESERVED_MAX) return "reserved";
  if (id & EXPERIMENTAL_BIT) return "experimental";
  return "permanent";
}

export function encode(payload, profileId) {
  if (!Number.isInteger(profileId) || profileId < 0 || profileId > MAX_ID)
    throw new Error(`profile id ${profileId} does not fit in 24 bits`);
  const n = BigInt(payload.length);
  let value = (1n << (ID_BITS + 8n * n))
            | (BigInt(profileId) << (8n * n))
            | (payload.length ? BigInt("0x" + Buffer.from(payload).toString("hex")) : 0n);
  let out = "";
  while (value) {
    const r = value % RADIX;
    value /= RADIX;
    out = ALPHABET[Number(r)] + out;
  }
  return out;
}

export function decode(text) {
  let value = 0n;
  for (const ch of text) {
    const i = INDEX.get(ch);
    if (i === undefined) throw new Error(`character ${JSON.stringify(ch)} is not in the hZqr alphabet`);
    value = value * RADIX + BigInt(i);
  }
  if (value === 0n) throw new Error("empty payload");
  const bits = BigInt(value.toString(2).length - 1);        // strip the sentinel
  value &= (1n << bits) - 1n;
  if (bits < ID_BITS || (bits - ID_BITS) % 8n)
    throw new Error("not an hZqr v2 payload: length is not a whole number of bytes");
  const n = Number((bits - ID_BITS) / 8n);
  const id = Number(value >> (8n * BigInt(n)));
  if (classify(id) === "reserved") throw new Error(`profile id ${id} is reserved`);
  const body = value & ((1n << (8n * BigInt(n))) - 1n);
  const hex = body.toString(16).padStart(n * 2, "0");
  return { payload: Buffer.from(hex, "hex"), id };
}
