// hzQR — packa JSON i en enda QR-kod.
//
// Kedjan: JSON → minifiering → zstd (Nodes inbyggda, nivå 19) → Base45
// (RFC 9285) → QR i alfanumeriskt läge. Samma pipeline som EU:s covidbevis
// (CBOR+zlib+Base45) fast med zstd, som packar märkbart hårdare.
//
// Två payloadlägen:
//   ren    — bara Base45. Maximal kapacitet (~2 860 byte i en version 40/L).
//            Skanna → kopiera texten → klistra in på /d.
//   lank   — HTTPS://HZQR.NATTVIKEN.COM/D#<base64url>. Mobilen öppnar
//            avkodaren direkt, men base64url tvingar QR:ens byteläge och
//            taket sjunker till ~2 160 byte payload.
//
// QR-versionen bestäms inte ur någon tabell utan empiriskt: qrencode får
// själv säga ja eller nej, och versionen läses ur PNG-bredden (-s 1 -m 0
// ger bredd = 17 + 4·version). qrencodes automatiska versionsval misslyckas
// ibland nära taket (segmentuppdelningen kostar extra headers), så vid nej
// provas en gång till med version 40 tvingad.

import http from "node:http";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUBLIK = path.join(ROT, "public");
const PORT = Number(process.env.HZQR_PORT || 8221);
const VARD = process.env.HZQR_VARD || "0.0.0.0";
const LANKBAS = "HTTPS://HZQR.NATTVIKEN.COM/D#";
const MAX_KROPP = 2 * 1024 * 1024;

// ---------------------------------------------------------------- Base45
const B45 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
const B45REV = new Map([...B45].map((c, i) => [c, i]));

function base45Koda(buf) {
  const ut = [];
  for (let i = 0; i + 1 < buf.length; i += 2) {
    const v = buf[i] * 256 + buf[i + 1];
    ut.push(B45[v % 45], B45[Math.floor(v / 45) % 45], B45[Math.floor(v / 2025)]);
  }
  if (buf.length % 2) {
    const v = buf[buf.length - 1];
    ut.push(B45[v % 45], B45[Math.floor(v / 45)]);
  }
  return ut.join("");
}

function base45Avkoda(s) {
  if (s.length % 3 === 1) throw new Error("Base45: ogiltig längd (jämnt 3 eller 3k+2 krävs)");
  const ut = [];
  for (let i = 0; i + 3 <= s.length; i += 3) {
    const [a, b, c] = [B45REV.get(s[i]), B45REV.get(s[i + 1]), B45REV.get(s[i + 2])];
    if (a === undefined || b === undefined || c === undefined)
      throw new Error(`Base45: otillåtet tecken nära position ${i}`);
    const v = a + b * 45 + c * 2025;
    if (v > 0xffff) throw new Error(`Base45: ogiltig triplett vid position ${i}`);
    ut.push(v >> 8, v & 255);
  }
  if (s.length % 3 === 2) {
    const [a, b] = [B45REV.get(s[s.length - 2]), B45REV.get(s[s.length - 1])];
    if (a === undefined || b === undefined) throw new Error("Base45: otillåtet tecken i svansen");
    const v = a + b * 45;
    if (v > 0xff) throw new Error("Base45: ogiltig svans");
    ut.push(v);
  }
  return Buffer.from(ut);
}

// ------------------------------------------------------------------ zstd
const ZPARAM = { params: { [zlib.constants.ZSTD_c_compressionLevel]: 19 } };
const packa = (buf) => zlib.zstdCompressSync(buf, ZPARAM);
const packaUpp = (buf) => zlib.zstdDecompressSync(buf, { maxOutputLength: 32 * 1024 * 1024 });

// -------------------------------------------------------------- qrencode
function korQrencode(payload, argv) {
  return new Promise((los) => {
    const p = spawn("qrencode", [...argv, "-o", "-"], { stdio: ["pipe", "pipe", "pipe"] });
    const bitar = [];
    p.stdout.on("data", (d) => bitar.push(d));
    p.on("close", (kod) => los(kod === 0 ? Buffer.concat(bitar) : null));
    p.on("error", () => los(null));
    p.stdin.end(payload);
  });
}

// Prova automatiskt versionsval först; tvinga version 40 som reserv.
async function gorQr(payload, ecc, extraArgv) {
  const bas = ["-l", ecc, ...extraArgv];
  return (await korQrencode(payload, bas)) ?? (await korQrencode(payload, ["-v", "40", ...bas]));
}

const pngBredd = (png) => png.readUInt32BE(16);

// Vilken version krävs vid given felkorrigering? null = får inte plats.
async function provaEcc(payload, ecc) {
  const png = await gorQr(payload, ecc, ["-s", "1", "-m", "0"]);
  return png ? (pngBredd(png) - 17) / 4 : null;
}

// ----------------------------------------------------------------- hjälp
function lasKropp(req) {
  return new Promise((los, fall) => {
    const bitar = [];
    let n = 0;
    req.on("data", (d) => {
      n += d.length;
      if (n > MAX_KROPP) { fall(new Error("För stor förfrågan (max 2 MB)")); req.destroy(); }
      else bitar.push(d);
    });
    req.on("end", () => los(Buffer.concat(bitar)));
    req.on("error", fall);
  });
}

function svaraJson(res, status, obj) {
  const kropp = JSON.stringify(obj);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(kropp);
}

// ------------------------------------------------------------------- API
async function apiKoda(req, res) {
  const kropp = await lasKropp(req);
  let inkommande;
  try { inkommande = JSON.parse(kropp.toString("utf8")); }
  catch { return svaraJson(res, 400, { fel: "Kroppen är inte giltig JSON" }); }

  const { json, ecc = "L", lage = "ren" } = inkommande;
  if (typeof json !== "string" || !json.trim())
    return svaraJson(res, 400, { fel: "Fältet json saknas eller är tomt" });
  if (!["L", "M", "Q", "H"].includes(ecc))
    return svaraJson(res, 400, { fel: "ecc måste vara L, M, Q eller H" });

  let tolkad;
  try { tolkad = JSON.parse(json); }
  catch (e) { return svaraJson(res, 400, { fel: `Din indata är inte giltig JSON: ${e.message}` }); }

  const original = Buffer.byteLength(json, "utf8");
  const minifierad = Buffer.from(JSON.stringify(tolkad), "utf8");
  const pressad = packa(minifierad);

  let payload;
  if (lage === "lank") {
    payload = LANKBAS + pressad.toString("base64url");
  } else {
    payload = base45Koda(pressad);
  }

  // Version per felkorrigeringsnivå — körs parallellt, qrencode är billig.
  const niver = ["L", "M", "Q", "H"];
  const versioner = await Promise.all(niver.map((n) => provaEcc(payload, n)));
  const passar = Object.fromEntries(niver.map((n, i) => [n, versioner[i]]));

  let png = null;
  if (passar[ecc] !== null) {
    png = await gorQr(payload, ecc, ["-s", "4", "-m", "4"]);
  }

  svaraJson(res, 200, {
    lage,
    storlekar: {
      original,
      minifierad: minifierad.length,
      zstd: pressad.length,
      payloadTecken: payload.length,
    },
    passar,
    qrPng: png ? png.toString("base64") : null,
    payload,
  });
}

async function apiAvkoda(req, res) {
  const kropp = await lasKropp(req);
  let inkommande;
  try { inkommande = JSON.parse(kropp.toString("utf8")); }
  catch { return svaraJson(res, 400, { fel: "Kroppen är inte giltig JSON" }); }

  // Trimma radbrytningar men ALDRIG mellanslag: blanksteg är ett giltigt
  // Base45-tecken och kan stå sist i en payload.
  let s = String(inkommande.payload ?? "").replace(/[\r\n\t]+/g, "");
  if (!s) return svaraJson(res, 400, { fel: "Fältet payload saknas" });

  // Länkläge: allt fram till # är adress, resten är base64url.
  const brunn = s.indexOf("#");
  let pressad;
  try {
    // Gemener och _ finns aldrig i Base45 men nästan alltid i base64url;
    // bindestreck finns i BÅDA alfabeten och får inte avgöra.
    if (brunn !== -1 || /[a-z_]/.test(s)) {
      const frag = brunn !== -1 ? s.slice(brunn + 1) : s;
      pressad = Buffer.from(frag, "base64url");
      if (!pressad.length) throw new Error("tom base64url-payload");
    } else {
      pressad = base45Avkoda(s);
    }
    const minifierad = packaUpp(pressad);
    const tolkad = JSON.parse(minifierad.toString("utf8"));
    svaraJson(res, 200, { json: JSON.stringify(tolkad, null, 2) });
  } catch (e) {
    svaraJson(res, 400, { fel: `Kunde inte avkoda: ${e.message}` });
  }
}

// ---------------------------------------------------------------- server
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
               ".css": "text/css; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml" };

const server = http.createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy",
    "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'");
  try {
    const url = new URL(req.url, "http://x");
    if (req.method === "POST" && url.pathname === "/api/encode") return await apiKoda(req, res);
    if (req.method === "POST" && url.pathname === "/api/decode") return await apiAvkoda(req, res);
    if (req.method === "GET" && url.pathname === "/api/halsa")
      return svaraJson(res, 200, { status: "ok" });

    if (req.method === "GET" || req.method === "HEAD") {
      let fil = url.pathname;
      if (fil === "/" || fil.toLowerCase() === "/d") fil = "/index.html";
      if (!/^\/[a-z0-9._-]+$/i.test(fil)) { res.writeHead(404); return res.end("finns inte"); }
      try {
        const data = readFileSync(path.join(PUBLIK, fil));
        res.writeHead(200, { "Content-Type": MIME[path.extname(fil)] ?? "application/octet-stream" });
        return res.end(req.method === "HEAD" ? undefined : data);
      } catch {
        res.writeHead(404); return res.end("finns inte");
      }
    }
    res.writeHead(405); res.end();
  } catch (e) {
    svaraJson(res, 500, { fel: e.message });
  }
});

server.listen(PORT, VARD, () => console.log(`hzqr lyssnar på ${VARD}:${PORT}`));
