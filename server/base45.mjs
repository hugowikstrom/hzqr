// Base45 (RFC 9285). The alphabet fits QR's alphanumeric mode, which costs
// 5.5 bits per character against byte mode's 8. Net gain over raw binary in
// byte mode: about 18 % more capacity.

const B45 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
const B45REV = new Map([...B45].map((c, i) => [c, i]));

export function base45Encode(buf) {
  const out = [];
  for (let i = 0; i + 1 < buf.length; i += 2) {
    const v = buf[i] * 256 + buf[i + 1];
    out.push(B45[v % 45], B45[Math.floor(v / 45) % 45], B45[Math.floor(v / 2025)]);
  }
  if (buf.length % 2) {
    const v = buf[buf.length - 1];
    out.push(B45[v % 45], B45[Math.floor(v / 45)]);
  }
  return out.join("");
}

export function base45Decode(s) {
  if (s.length % 3 === 1) throw new Error("Base45: invalid length (multiple of 3, or 3k+2, required)");
  const out = [];
  for (let i = 0; i + 3 <= s.length; i += 3) {
    const [a, b, c] = [B45REV.get(s[i]), B45REV.get(s[i + 1]), B45REV.get(s[i + 2])];
    if (a === undefined || b === undefined || c === undefined)
      throw new Error(`Base45: illegal character near position ${i}`);
    const v = a + b * 45 + c * 2025;
    if (v > 0xffff) throw new Error(`Base45: invalid triplet at position ${i}`);
    out.push(v >> 8, v & 255);
  }
  if (s.length % 3 === 2) {
    const [a, b] = [B45REV.get(s[s.length - 2]), B45REV.get(s[s.length - 1])];
    if (a === undefined || b === undefined) throw new Error("Base45: illegal character in the tail");
    const v = a + b * 45;
    if (v > 0xff) throw new Error("Base45: invalid tail");
    out.push(v);
  }
  return Buffer.from(out);
}

// Does the string look like Base45? Lowercase and _ never appear in the alphabet.
export const looksLikeBase45 = (s) => [...s].every((c) => B45REV.has(c));
