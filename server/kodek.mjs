// Kodeklagret. Två kodekar, båda med och utan ordbok:
//
//   B — brotli -q 11. Standardval: slår zstd med 5–9 % på vår JSON (uppmätt
//       2026-11-27: 4057 mot 4434 byte utan ordbok, 2711 mot 2855 med).
//       Nodes inbyggda brotli saknar ordboksparameter, så ordboksfallen går
//       via /usr/bin/brotli (-D). Ordboken är ett rått LZ-prefix — i praktiken
//       ihopklistrade exempelfiler, ingen träning behövs.
//   Z — zstd -19. Kvar för bakåtkompatibilitet (naken Base45 = zstd) och som
//       snabbare alternativ. Ordbok via /usr/bin/zstd -D.

import zlib from "node:zlib";
import { spawn } from "node:child_process";

export const KODEKAR = ["B", "Z"];

const BROTLI_OPT = { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } };
const ZSTD_OPT = { params: { [zlib.constants.ZSTD_c_compressionLevel]: 19 } };
const MAX_UT = 32 * 1024 * 1024;

// Kör ett kommando med buffert in på stdin, buffert ut från stdout.
export function korProcess(cmd, argv, indata, timeoutMs = 10_000) {
  return new Promise((los, fall) => {
    const p = spawn(cmd, argv, { stdio: ["pipe", "pipe", "pipe"] });
    const ut = [], fel = [];
    const timer = setTimeout(() => p.kill("SIGKILL"), timeoutMs);
    p.stdout.on("data", (d) => ut.push(d));
    p.stderr.on("data", (d) => fel.push(d));
    p.on("error", (e) => { clearTimeout(timer); fall(e); });
    p.on("close", (kod) => {
      clearTimeout(timer);
      if (kod === 0) los(Buffer.concat(ut));
      else fall(new Error(`${cmd} exited with code ${kod}: ${Buffer.concat(fel).toString().slice(0, 200)}`));
    });
    p.stdin.on("error", () => {}); // EPIPE om processen dör tidigt — close-hanteraren tar felet
    p.stdin.end(indata);
  });
}

export async function packa(buf, kodek = "B", ordbokVag = null) {
  if (kodek === "B") {
    if (!ordbokVag) return zlib.brotliCompressSync(buf, BROTLI_OPT);
    return korProcess("brotli", ["-q", "11", "-D", ordbokVag, "-c"], buf);
  }
  if (kodek === "Z") {
    if (!ordbokVag) return zlib.zstdCompressSync(buf, ZSTD_OPT);
    return korProcess("zstd", ["-19", "-q", "-D", ordbokVag, "-c"], buf);
  }
  throw new Error(`Unknown codec: ${kodek}`);
}

export async function packaUpp(buf, kodek = "B", ordbokVag = null) {
  if (kodek === "B") {
    if (!ordbokVag) return zlib.brotliDecompressSync(buf, { maxOutputLength: MAX_UT });
    return korProcess("brotli", ["-d", "-D", ordbokVag, "-c"], buf);
  }
  if (kodek === "Z") {
    if (!ordbokVag) return zlib.zstdDecompressSync(buf, { maxOutputLength: MAX_UT });
    return korProcess("zstd", ["-d", "-q", "-D", ordbokVag, "-c"], buf);
  }
  throw new Error(`Unknown codec: ${kodek}`);
}
