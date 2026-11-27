// hzQR — packa JSON i en enda QR-kod.
//
// Fyra QR-typer (väljs i UI:t efter analys, se analys.mjs):
//   standard — texten rakt av, ingen kompression, funkar i varenda skanner
//   packad   — HZ1:P<K>:<Base45>, självbärande (minifiering → kodek → Base45)
//   profil   — HZ1:R<K><ID>:<Base45>, ordbok/schema/JS-kodek publicerad på
//              servern under profil-id:t (profiler.mjs)
//   lank     — HTTPS://HZQR.NATTVIKEN.COM/R/<ID>, servern returnerar datat
//              rakt av från data/lankar/
// <K> är kodeken: B = brotli -q 11 (standard, uppmätt 5–9 % bättre), Z = zstd.
//
// Bakåtkompatibelt: naken Base45 avkodas som packad-zstd (formatet före
// typsystemet), och #<base64url>-fragment utan kodekbokstav är zstd.
//
// QR-versionen bestäms empiriskt: qrencode får säga ja eller nej och
// versionen läses ur PNG-bredden (-s 1 -m 0 ger bredd = 17 + 4·version).
// Autovalet misslyckas ibland nära kapacitetstaket (segmentuppdelningen
// kostar extra headers), så vid nej provas en gång till med version 40.

import http from "node:http";
import { spawn } from "node:child_process";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { base45Koda, base45Avkoda, serUtSomBase45 } from "./base45.mjs";
import { packa, packaUpp, KODEKAR } from "./kodek.mjs";
import { matData, matAlternativ } from "./analys.mjs";
import { kortlista, antalKatalogProfiler } from "./katalog.mjs";
import {
  FelMedStatus, fårSkriva, LANKBAS,
  listaProfiler, lasProfil, skapaProfil, taBortProfil,
  utokaProfil, exportProfil, ordbokVagForVersion,
  skapaLank, lasLank, listaLankar, taBortLank,
  transformera, transformeraTillbaka,
} from "./profiler.mjs";

const ROT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUBLIK = path.join(ROT, "public");
const PORT = Number(process.env.HZQR_PORT || 8221);
const VARD = process.env.HZQR_VARD || "0.0.0.0";
const FRAGMENTBAS = "HTTPS://HZQR.NATTVIKEN.COM/D#";
const MAX_KROPP = 3 * 1024 * 1024;
const ZSTD_MAGI = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);

// ------------------------------------------------------------------ exempel
// Tre uppsättningar: handskrivna testdokument som matchar katalogtyper, rå
// verklighet hämtad från öppna API:er, och den kurerade exempelsamlingen.
const EXEMPELKATALOGER = [
  ["testdata", path.join(ROT, "testdata", "catalogue")],
  ["real", path.join(ROT, "testdata", "wild")],
  ["examples", path.join(ROT, "examples")],
];

function listaExempel() {
  const ut = [];
  for (const [grupp, dir] of EXEMPELKATALOGER) {
    let filer = [];
    try { filer = readdirSync(dir).filter((f) => f.endsWith(".json")).sort(); } catch { continue; }
    for (const f of filer) {
      try {
        ut.push({ grupp, namn: f.replace(/\.json$/, ""),
                  byte: statSync(path.join(dir, f)).size });
      } catch {}
    }
  }
  return ut;
}

function hittaExempel(namn) {
  for (const [, dir] of EXEMPELKATALOGER) {
    const f = path.join(dir, `${namn}.json`);
    if (existsSync(f)) return f;
  }
  return null;
}

// -------------------------------------------------------------- qrencode
function korQrencode(payload, argv) {
  return new Promise((los) => {
    const p = spawn("qrencode", [...argv, "-o", "-"], { stdio: ["pipe", "pipe", "pipe"] });
    const bitar = [];
    p.stdout.on("data", (d) => bitar.push(d));
    p.on("close", (kod) => los(kod === 0 ? Buffer.concat(bitar) : null));
    p.on("error", () => los(null));
    p.stdin.on("error", () => {});
    p.stdin.end(payload);
  });
}

async function gorQr(payload, ecc, extraArgv) {
  const bas = ["-l", ecc, ...extraArgv];
  return (await korQrencode(payload, bas)) ?? (await korQrencode(payload, ["-v", "40", ...bas]));
}

const pngBredd = (png) => png.readUInt32BE(16);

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
      if (n > MAX_KROPP) { fall(new FelMedStatus(413, "Request too large (max 3 MB)")); req.destroy(); }
      else bitar.push(d);
    });
    req.on("end", () => los(Buffer.concat(bitar)));
    req.on("error", fall);
  });
}

async function lasJsonKropp(req) {
  const kropp = await lasKropp(req);
  try { return JSON.parse(kropp.toString("utf8")); }
  catch { throw new FelMedStatus(400, "Request body is not valid JSON"); }
}

function svaraJson(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(obj));
}

function klientIp(req) {
  const xff = req.headers["x-forwarded-for"];
  return (xff ? String(xff).split(",")[0].trim() : "") || req.socket.remoteAddress || "?";
}

function kravSkrivbroms(req) {
  if (!fårSkriva(klientIp(req)))
    throw new FelMedStatus(429, "Too many writes — max 30 per hour per IP");
}

// ------------------------------------------------------- automatiskt profilval
//
// "auto" betyder: låt servern hitta bästa profil. Signaturerna ger en
// kortlista på några få kandidater, och först DE mäts på riktigt — en
// uppskattning räcker inte, för den verkliga vinsten beror på hur ordboken
// och datat möts. Användarens egna profiler provas alltid, de är få.
//
// Returnerar {id, pressadByte} eller null om ingen profil slår ren packning.
async function valjBastaProfil(objekt) {
  const kandidater = [
    ...listaProfiler().map((p) => p.id),
    ...kortlista(objekt).map((k) => k.id),
  ];
  if (!kandidater.length) return null;

  // Referens: vad kostar det utan profil alls? En profil som inte slår det
  // är inte värd att peka ut.
  const utan = (await packa(Buffer.from(JSON.stringify(objekt)), "B")).length;

  let bast = null;
  for (const id of kandidater) {
    try {
      const { meta, ordbokVag, jsKod } = lasProfil(id);
      const buf = await transformera(objekt, meta, jsKod);
      const n = (await packa(buf, meta.codec, ordbokVag)).length;
      if (!bast || n < bast.pressadByte) bast = { id, pressadByte: n, namn: meta.name };
    } catch { /* profilen passar inte datat — nästa */ }
  }
  return bast && bast.pressadByte < utan ? bast : null;
}

// ------------------------------------------------------------- payloadbygge
async function byggPayload({ typ, objekt, text, kodek, profilId, lage }) {
  switch (typ) {
    case "standard":
      return { payload: text };
    case "packad": {
      const pressad = await packa(Buffer.from(JSON.stringify(objekt)), kodek);
      if (lage === "lank")
        return { payload: FRAGMENTBAS + kodek + pressad.toString("base64url"), zstdByte: pressad.length };
      return { payload: `HZ1:P${kodek}:${base45Koda(pressad)}`, pressadByte: pressad.length };
    }
    case "profil": {
      if (profilId === "auto") {
        const b = await valjBastaProfil(objekt);
        if (!b) throw new FelMedStatus(400,
          "No profile beats plain compression for this data — use typ \"packad\"");
        profilId = b.id;
      }
      const { id, meta, ordbokVag, jsKod } = lasProfil(profilId);
      const buf = await transformera(objekt, meta, jsKod).catch((e) => {
        throw new FelMedStatus(400, `Profile ${id} does not fit this data: ${e.message}`);
      });
      const pressad = await packa(buf, meta.codec, ordbokVag);
      // Ordboksversionen bäddas in som .{V} — men bara när V > 1, så att
      // payloads mot ouppgraderade profiler ser ut exakt som före versioneringen.
      const ver = meta.dictVersion > 1 ? `.${meta.dictVersion}` : "";
      return { payload: `HZ1:R${meta.codec}${id}${ver}:${base45Koda(pressad)}`,
               pressadByte: pressad.length, profil: id,
               ordbokVersion: meta.dictVersion };
    }
    case "lank": {
      const { id, url } = skapaLank(JSON.stringify(objekt));
      return { payload: url, lankId: id };
    }
    default:
      throw new FelMedStatus(400, `Unknown type: ${typ} (standard, packad, profil or lank)`);
  }
}

// ------------------------------------------------------------ payloadtolkning
async function tolkaPayload(ratt) {
  // Radbrytningar bort men ALDRIG mellanslag — blanksteg är giltigt Base45.
  const s = String(ratt).replace(/[\r\n\t]+/g, "");
  if (!s) throw new FelMedStatus(400, "Empty payload");

  // HZ1-headern: P<K>: eller R<K><ID>:
  if (s.startsWith("HZ1:")) {
    const rest = s.slice(4);
    let m;
    if ((m = rest.match(/^P([BZ]):(.+)$/s))) {
      const buf = await packaUpp(base45Avkoda(m[2]), m[1]);
      return { typ: "packad", kodek: m[1], json: JSON.parse(buf.toString("utf8")) };
    }
    if ((m = rest.match(/^R([BZ])([A-Z2-9]{6})(?:\.(\d+))?:(.+)$/s))) {
      const { meta, jsKod } = lasProfil(m[2]);
      // Utan .{V} är payloaden från version 1 — ordböcker är oföränderliga,
      // så en gammal kod avkodas alltid med exakt den ordbok den packades mot.
      const ver = m[3] ? Number(m[3]) : 1;
      const ordbokVag = ordbokVagForVersion(m[2], ver);
      const buf = await packaUpp(base45Avkoda(m[4]), m[1], ordbokVag);
      return { typ: "profil", profil: m[2], profilNamn: meta.name, ordbokVersion: ver,
               json: await transformeraTillbaka(buf, meta, jsKod) };
    }
    throw new FelMedStatus(400, "HZ1 payload with unknown type marker");
  }

  // Länk till /R/<ID> — slå upp lokalt.
  let m = s.match(/^HTTPS?:\/\/[^\/]+\/R\/([A-Z2-9]{8})\/?$/i);
  if (m) return { typ: "lank", lankId: m[1].toUpperCase(), json: lasLank(m[1]) };

  // Fragment: #<K><base64url> (nytt) eller #<base64url> (gammalt = zstd).
  // Utan uttryckligt # är gemener bara en LEDTRÅD — klartext som råkar se
  // base64url-aktig ut ska falla igenom till standard, inte ge fel.
  const brunn = s.indexOf("#");
  if (brunn !== -1 || /[a-z_]/.test(s)) {
    const frag = brunn !== -1 ? s.slice(brunn + 1) : s;
    try {
      const hel = Buffer.from(frag, "base64url");
      if (hel.length >= 4 && hel.subarray(0, 4).equals(ZSTD_MAGI))
        return { typ: "packad", kodek: "Z",
                 json: JSON.parse((await packaUpp(hel, "Z")).toString("utf8")) };
      if (KODEKAR.includes(frag[0])) {
        const buf = Buffer.from(frag.slice(1), "base64url");
        return { typ: "packad", kodek: frag[0],
                 json: JSON.parse((await packaUpp(buf, frag[0])).toString("utf8")) };
      }
      throw new Error("okänt fragmentformat");
    } catch (e) {
      if (brunn !== -1) throw new FelMedStatus(400, `Could not decode the fragment: ${e.message}`);
      // ingen # → troligen vanlig text, fall igenom
    }
  }

  // Naken Base45 = formatet före typsystemet (zstd). Brotli som andrahand.
  if (serUtSomBase45(s)) {
    const buf = base45Avkoda(s);
    for (const k of ["Z", "B"]) {
      try { return { typ: "packad", kodek: k, aldreFormat: true,
                     json: JSON.parse((await packaUpp(buf, k)).toString("utf8")) }; }
      catch {}
    }
  }

  // Ingenting bet — behandla som standardtext.
  return { typ: "standard", text: ratt };
}

// ------------------------------------------------------------------- API
async function apiAnalys(req, res) {
  const { json } = await lasJsonKropp(req);
  if (typeof json !== "string" || !json.trim())
    throw new FelMedStatus(400, "The json field is missing or empty");
  let objekt;
  try { objekt = JSON.parse(json); }
  catch (e) { throw new FelMedStatus(400, `Your input is not valid JSON: ${e.message}`); }

  const [matt, alternativ] = [matData(objekt, json), await matAlternativ(objekt, json, provaEcc)];
  svaraJson(res, 200, { matt, alternativ });
}

async function apiKoda(req, res) {
  const { json, typ = "packad", ecc = "L", kodek = "B", profil = null, lage = "ren" }
    = await lasJsonKropp(req);
  if (typeof json !== "string" || !json.trim())
    throw new FelMedStatus(400, "The json field is missing or empty");
  if (!["L", "M", "Q", "H"].includes(ecc))
    throw new FelMedStatus(400, "ecc must be L, M, Q or H");
  if (!KODEKAR.includes(kodek))
    throw new FelMedStatus(400, "kodek must be B (brotli) or Z (zstd)");
  if (profil !== null && profil !== "auto" && !/^[A-Z2-9]{6}$/.test(profil))
    throw new FelMedStatus(400, 'profil must be a 6-character id or "auto"');

  let objekt = null;
  if (typ !== "standard") {
    try { objekt = JSON.parse(json); }
    catch (e) { throw new FelMedStatus(400, `Your input is not valid JSON: ${e.message}`); }
  }
  if (typ === "lank") kravSkrivbroms(req);

  const bygge = await byggPayload({ typ, objekt, text: json, kodek, profilId: profil, lage });
  const payload = bygge.payload;

  const niver = ["L", "M", "Q", "H"];
  const versioner = await Promise.all(niver.map((n) => provaEcc(payload, n)));
  const passar = Object.fromEntries(niver.map((n, i) => [n, versioner[i]]));

  let png = null;
  if (passar[ecc] !== null) png = await gorQr(payload, ecc, ["-s", "4", "-m", "4"]);

  svaraJson(res, 200, {
    typ,
    storlekar: {
      original: Buffer.byteLength(json, "utf8"),
      minifierad: objekt ? Buffer.byteLength(JSON.stringify(objekt), "utf8") : null,
      pressad: bygge.pressadByte ?? bygge.zstdByte ?? null,
      payloadTecken: payload.length,
    },
    passar,
    qrPng: png ? png.toString("base64") : null,
    payload,
    lankId: bygge.lankId ?? null,
  });
}

async function apiAvkoda(req, res) {
  const { payload } = await lasJsonKropp(req);
  if (typeof payload !== "string" || !payload)
    throw new FelMedStatus(400, "The payload field is missing");
  let svar;
  try { svar = await tolkaPayload(payload); }
  catch (e) {
    if (e instanceof FelMedStatus) throw e;
    throw new FelMedStatus(400, `Could not decode: ${e.message}`);
  }
  if (svar.json !== undefined) svar.json = JSON.stringify(svar.json, null, 2);
  svaraJson(res, 200, svar);
}

// ---------------------------------------------------------------- routing
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
               ".css": "text/css; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml",
               ".webmanifest": "application/manifest+json", ".json": "application/json; charset=utf-8" };

const server = http.createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  // media-src/blob: krävs av skannersidan: kamerabilden går visserligen via
  // srcObject (ingen hämtning), men canvas/ImageBitmap-vägen i fotoläget
  // faller tillbaka på blob:. Ingen Permissions-Policy sätts någonstans för
  // hzqr — en sådan rubrik i Caddy hade tyst dödat getUserMedia.
  res.setHeader("Content-Security-Policy",
    "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; " +
    "style-src 'self'; script-src 'self'; connect-src 'self'");
  try {
    const url = new URL(req.url, "http://x");
    const vag = url.pathname;

    if (req.method === "POST") {
      if (vag === "/api/analys") return await apiAnalys(req, res);
      if (vag === "/api/encode") return await apiKoda(req, res);
      if (vag === "/api/decode") return await apiAvkoda(req, res);
      if (vag === "/api/profiler") {
        kravSkrivbroms(req);
        return svaraJson(res, 201, await skapaProfil(await lasJsonKropp(req)));
      }
      if (vag === "/api/lankar") {
        kravSkrivbroms(req);
        const { json } = await lasJsonKropp(req);
        return svaraJson(res, 201, skapaLank(json));
      }
      let m = vag.match(/^\/api\/profiler\/([A-Z2-9]{6})\/utoka$/);
      if (m) {
        kravSkrivbroms(req);
        const { prover } = await lasJsonKropp(req);
        return svaraJson(res, 200, await utokaProfil(m[1], prover));
      }
    }

    if (req.method === "GET") {
      if (vag === "/api/halsa") return svaraJson(res, 200, { status: "ok" });
      // Exempelfiler att prova med direkt i gränssnittet. Listan byggs ur
      // katalogerna vid varje anrop — den är liten, och då slipper man en
      // genererad manifestfil som glider isär från verkligheten.
      if (vag === "/api/examples") return svaraJson(res, 200, listaExempel());
      let me = vag.match(/^\/api\/examples\/([a-z0-9][\w.-]{0,80})$/i);
      if (me) {
        const fil = hittaExempel(me[1]);
        if (!fil) throw new FelMedStatus(404, `No example named ${me[1]}`);
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        return res.end(readFileSync(fil));
      }
      if (vag === "/api/profiler") return svaraJson(res, 200, listaProfiler());
      let m = vag.match(/^\/api\/profiler\/([A-Z2-9]{6})$/);
      if (m) {
        const { id, meta } = lasProfil(m[1]);
        return svaraJson(res, 200, { id, ...meta });
      }
      // Konfigurationsfilen en fristående avläsare laddar ner.
      m = vag.match(/^\/api\/profiler\/([A-Z2-9]{6})\/export$/);
      if (m) {
        const paket = exportProfil(m[1]);
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="profile-${m[1]}.json"`,
        });
        return res.end(JSON.stringify(paket, null, 2));
      }
      // Ordboksversionerna binärt. Versioner är oföränderliga — cacha hårt.
      m = vag.match(/^\/api\/profiler\/([A-Z2-9]{6})\/ordbok\/(\d{1,4})$/);
      if (m) {
        const data = readFileSync(ordbokVagForVersion(m[1], Number(m[2])));
        res.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": `attachment; filename="dict-v${Number(m[2])}.bin"`,
          "Cache-Control": "public, max-age=31536000, immutable",
        });
        return res.end(data);
      }
      if (vag === "/api/lankar") return svaraJson(res, 200, listaLankar());
      // Länk-typen: returnera datat rakt av.
      m = vag.match(/^\/[rR]\/([A-Za-z0-9]{8})\/?$/);
      if (m) return svaraJson(res, 200, lasLank(m[1]));
    }

    if (req.method === "DELETE") {
      let m = vag.match(/^\/api\/profiler\/([A-Z2-9]{6})$/);
      if (m) { kravSkrivbroms(req); taBortProfil(m[1]); return svaraJson(res, 200, { borttagen: m[1] }); }
      m = vag.match(/^\/api\/lankar\/([A-Za-z0-9]{8})$/);
      if (m) { kravSkrivbroms(req); taBortLank(m[1]); return svaraJson(res, 200, { borttagen: m[1].toUpperCase() }); }
    }

    if (req.method === "GET" || req.method === "HEAD") {
      let fil = vag;
      if (fil === "/" || fil.toLowerCase() === "/d") fil = "/index.html";
      if (fil.toLowerCase() === "/demo") fil = "/demo.html";
      if (fil.toLowerCase() === "/scan") fil = "/scan.html";
      if (!/^\/[a-z0-9._-]+$/i.test(fil)) { res.writeHead(404); return res.end("not found"); }
      try {
        const data = readFileSync(path.join(PUBLIK, fil));
        res.writeHead(200, { "Content-Type": MIME[path.extname(fil)] ?? "application/octet-stream" });
        return res.end(req.method === "HEAD" ? undefined : data);
      } catch {
        res.writeHead(404); return res.end("not found");
      }
    }
    res.writeHead(405); res.end();
  } catch (e) {
    const status = e instanceof FelMedStatus ? e.status : 500;
    if (status === 500) console.error(e);
    svaraJson(res, status, { fel: e.message });
  }
});

server.listen(PORT, VARD, () => console.log(`hzqr lyssnar på ${VARD}:${PORT}`));
