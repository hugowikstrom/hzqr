// Minimal deterministic CBOR encoder (RFC 8949 core-deterministic subset):
// definite lengths, shortest-form head, map keys in bytewise-sorted order.
// Enough for the HC1 comparison — the EU DCC payload is a CBOR map. Floats
// are emitted as float64, which is what every FHIR decimal would need anyway.
function head(major, n, out) {
  const m = major << 5;
  if (n < 24) out.push(Buffer.from([m | n]));
  else if (n < 0x100) out.push(Buffer.from([m | 24, n]));
  else if (n < 0x10000) { const b = Buffer.alloc(3); b[0] = m | 25; b.writeUInt16BE(n, 1); out.push(b); }
  else { const b = Buffer.alloc(5); b[0] = m | 26; b.writeUInt32BE(n, 1); out.push(b); }
}
function enc(v, out) {
  if (v === null || v === undefined) return out.push(Buffer.from([0xf6]));
  if (typeof v === "boolean") return out.push(Buffer.from([v ? 0xf5 : 0xf4]));
  if (typeof v === "number") {
    if (Number.isInteger(v) && Math.abs(v) < 2 ** 32)
      return v >= 0 ? head(0, v, out) : head(1, -v - 1, out);
    const b = Buffer.alloc(9); b[0] = 0xfb; b.writeDoubleBE(v, 1); return out.push(b);
  }
  if (typeof v === "string") { const s = Buffer.from(v, "utf8"); head(3, s.length, out); return out.push(s); }
  if (Array.isArray(v)) { head(4, v.length, out); for (const x of v) enc(x, out); return; }
  const keys = Object.keys(v).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  head(5, keys.length, out);
  for (const k of keys) { const s = Buffer.from(k, "utf8"); head(3, s.length, out); out.push(s); enc(v[k], out); }
}
export function cborEncode(v) { const out = []; enc(v, out); return Buffer.concat(out); }
