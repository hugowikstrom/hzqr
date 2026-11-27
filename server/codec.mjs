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

import zlib from "node:zlib";
import { spawn } from "node:child_process";

export const CODECS = ["B", "Z"];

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

export async function compress(buf, codec = "B", dictPath = null) {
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
