// The codec layer. Two codecs, each with and without a dictionary:
//
//   B — brotli -q 11. The default: beats zstd by 5–9 % on our JSON (measured
//       2026-11-27: 4057 against 4434 bytes without a dictionary, 2711
//       against 2855 with). Node's built-in brotli has no dictionary
//       parameter, so the dictionary cases shell out to /usr/bin/brotli (-D).
//       The dictionary is a raw LZ prefix — in practice the sample files
//       concatenated, no training step needed.
//   Z — zstd -19. Kept for backward compatibility (bare Base45 means zstd)
//       and as the faster option. Dictionary via /usr/bin/zstd -D.
//
// And two context-mixing codecs, carried in source under codecs/ and run as
// programs exactly as brotli-with-a-dictionary is:
//
//   D — DaVinci, model set 2, raw mode at level 1. A dictionary does not
//       offer match sources here, it PRIMES the model, and is worth three
//       times what it is worth to brotli (research/E24).
//   A — Aurgus, model set 1. Its prior is compiled in, so it takes no
//       dictionary and is valid only in the packed forms; 1 to 8192 bytes.
//
// Both letters pin a model set: a stream is readable only by the exact model
// that wrote it, and a printed code has to decode forever. A new model set
// gets a new letter. codecs/FORMAT.md is the contract.

import zlib from "node:zlib";
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { base45Encode, base45Decode } from "./base45.mjs";

// What a PROFILE may name. The catalogue is published and printed against,
// so this list does not grow just because the packed forms learn a letter.
export const CODECS = ["B", "Z"];
// What a payload header may name with a dictionary, and without one.
export const DICT_CODECS = ["B", "Z", "D"];
export const PACKED_CODECS = ["B", "Z", "D", "A"];
export const CODEC_NAMES = { B: "brotli", Z: "zstd", D: "DaVinci", A: "Aurgus" };
export const AURGUS_MAX = 8192;
const MODEL_SET = { D: "2", A: "1" };

const CODEC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "codecs");
const PROGRAM = {
  D: () => process.env.HZQR_DAVINCI || path.join(CODEC_DIR, "davinci", "davinci"),
  A: () => process.env.HZQR_AURGUS || path.join(CODEC_DIR, "aurgus", "aurgus"),
};
const checked = {};

/** Is this codec usable here? B and Z always; D and A when their program is
 *  built AND says it is the model set the letter means. Asked once. */
export function haveCodec(k) {
  if (k === "B" || k === "Z") return true;
  if (!PROGRAM[k]) return false;
  if (k in checked) return checked[k];
  const exe = PROGRAM[k]();
  let ok = false;
  if (existsSync(exe)) {
    const r = spawnSync(exe, ["modelset"], { encoding: "utf8", timeout: 5000 });
    ok = r.status === 0 && r.stdout.trim() === MODEL_SET[k];
  }
  return (checked[k] = ok);
}

function program(k) {
  if (!haveCodec(k))
    throw new Error(`codec ${k} (${CODEC_NAMES[k]}) is not built on this server, ` +
                    "or is another model set than the letter means: run make -C codecs");
  return PROGRAM[k]();
}

const BROTLI_OPT = { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } };
const ZSTD_OPT = { params: { [zlib.constants.ZSTD_c_compressionLevel]: 19 } };
const MAX_UT = 32 * 1024 * 1024;

// Run a command with a buffer on stdin and a buffer out of stdout.
export function runProcess(cmd, argv, input, timeoutMs = 10_000) {
  return new Promise((los, fall) => {
    const p = spawn(cmd, argv, { stdio: ["pipe", "pipe", "pipe"] });
    const out = [], err = [];
    const timer = setTimeout(() => p.kill("SIGKILL"), timeoutMs);
    p.stdout.on("data", (d) => out.push(d));
    p.stderr.on("data", (d) => err.push(d));
    p.on("error", (e) => { clearTimeout(timer); fall(e); });
    p.on("close", (kod) => {
      clearTimeout(timer);
      if (kod === 0) los(Buffer.concat(out));
      else fall(new Error(`${cmd} exited with code ${kod}: ${Buffer.concat(err).toString().slice(0, 200)}`));
    });
    p.stdin.on("error", () => {}); // EPIPE if the process dies early — the close handler reports it
    p.stdin.end(input);
  });
}

// Aurgus primes its model from a 0.5 MB prior the first time it runs (about
// twelve seconds) and maps the result from a cache file ever after, so the
// first call after a deploy gets a longer leash than the ten seconds a
// compressor normally needs.
const AURGUS_TIMEOUT = 60_000;

export async function compress(buf, codec = "B", dictPath = null) {
  if (codec === "D")
    return runProcess(program("D"), ["raw", "-1", ...(dictPath ? ["-D", dictPath] : [])], buf);
  if (codec === "A") {
    if (dictPath) throw new Error("codec A (Aurgus) takes no dictionary");
    if (buf.length < 1 || buf.length > AURGUS_MAX)
      throw new Error(`codec A (Aurgus) codes 1 to ${AURGUS_MAX} bytes and this is ${buf.length}`);
    return runProcess(program("A"), ["c"], buf, AURGUS_TIMEOUT);
  }
  if (codec === "B") {
    if (!dictPath) return zlib.brotliCompressSync(buf, BROTLI_OPT);
    return runProcess("brotli", ["-q", "11", "-D", dictPath, "-c"], buf);
  }
  if (codec === "Z") {
    if (!dictPath) return zlib.zstdCompressSync(buf, ZSTD_OPT);
    return runProcess("zstd", ["-19", "-q", "-D", dictPath, "-c"], buf);
  }
  throw new Error(`Unknown codec: ${codec}`);
}

export async function decompress(buf, codec = "B", dictPath = null) {
  // A raw DaVinci stream has no magic and no checksum, so the length in it
  // is whatever was scanned: the limit is stated, not trusted.
  if (codec === "D")
    return runProcess(program("D"),
      ["unraw", "-1", "-n", String(1 << 20), ...(dictPath ? ["-D", dictPath] : [])], buf);
  if (codec === "A") {
    if (dictPath) throw new Error("codec A (Aurgus) takes no dictionary");
    return runProcess(program("A"), ["d"], buf, AURGUS_TIMEOUT);
  }
  if (codec === "B") {
    if (!dictPath) return zlib.brotliDecompressSync(buf, { maxOutputLength: MAX_UT });
    return runProcess("brotli", ["-d", "-D", dictPath, "-c"], buf);
  }
  if (codec === "Z") {
    if (!dictPath) return zlib.zstdDecompressSync(buf, { maxOutputLength: MAX_UT });
    return runProcess("zstd", ["-d", "-q", "-D", dictPath, "-c"], buf);
  }
  throw new Error(`Unknown codec: ${codec}`);
}

// ------------------------------------------------ the check under encryption
// hZqr-E1 has no tag; a wrong password is rejected because garbage fails to
// decompress. That holds for brotli and zstd. It does not hold for a context
// mixer, which turns any bits into likely-looking text: a wrong password came
// back as a plausible document 18 times in 180 with Aurgus. So under
// encryption, and only there, a stream from A or D is followed by two bytes:
// CRC-16/CCITT-FALSE of the bytes the codec was given, high byte first.
const CM_CODECS = "AD";

export function crc16(buf) {
  let c = 0xffff;
  for (const b of buf) {
    c ^= b << 8;
    for (let i = 0; i < 8; i += 1) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
  }
  return c;
}

/** What goes into the cipher: the stream, plus the check for A and D. */
export function sealedStream(stream, raw, codec) {
  if (!CM_CODECS.includes(codec)) return stream;
  const c = crc16(raw);
  return Buffer.concat([stream, Buffer.from([c >> 8, c & 255])]);
}

/** Decompress what came out of the cipher; throws on a failed check. */
export async function openStream(plain, codec, dictPath = null) {
  if (!CM_CODECS.includes(codec)) return decompress(plain, codec, dictPath);
  if (plain.length < 3) throw new Error("too short");
  const raw = await decompress(plain.subarray(0, plain.length - 2), codec, dictPath);
  if (crc16(raw) !== ((plain[plain.length - 2] << 8) | plain[plain.length - 1]))
    throw new Error("the check after the stream does not match");
  return raw;
}

// ---------------------------------------------------------- the binary frame
// A QR code in byte mode carries the codec's bytes as they are: one marker
// byte, no Base45. It is an exact re-packaging of a text payload, so every
// other rule stays on the text form. Only the packed forms have one.
const BIN_P = { A: 0xa1, B: 0xb1, Z: 0xc1, D: 0xd2 };
const BIN_F = { A: 0xfa, B: 0xfb, Z: 0xfc, D: 0xfd };
const rev = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]));
const BIN_P_REV = rev(BIN_P), BIN_F_REV = rev(BIN_F);

/** The binary frame of a text payload, or null when its form has none. */
export function payloadToBinary(payload) {
  let m;
  if ((m = payload.match(/^HZ1:P([BZDA]):(.+)$/s)))
    return Buffer.concat([Buffer.from([BIN_P[m[1]]]), base45Decode(m[2])]);
  if ((m = payload.match(/^HZ1:F([BZDA])([A-Z2-9]{6}):(.+)$/s)))
    return Buffer.concat([Buffer.from([BIN_F[m[1]]]), Buffer.from(m[2], "ascii"), base45Decode(m[3])]);
  return null;
}

/** The text payload a binary frame stands for. Throws on anything else. */
export function payloadFromBinary(buf) {
  if (!buf.length) throw new Error("empty payload");
  let k = BIN_P_REV[buf[0]];
  if (k) {
    if (buf.length < 2) throw new Error("binary frame with no body");
    return `HZ1:P${k}:${base45Encode(buf.subarray(1))}`;
  }
  k = BIN_F_REV[buf[0]];
  if (k) {
    const salt = buf.subarray(1, 7).toString("latin1");
    if (buf.length < 8 || !/^[A-HJKMNP-Z2-9]{6}$/.test(salt))
      throw new Error("binary frame with a damaged salt");
    return `HZ1:F${k}${salt}:${base45Encode(buf.subarray(7))}`;
  }
  throw new Error(`unknown binary frame marker 0x${buf[0].toString(16).toUpperCase()}`);
}
