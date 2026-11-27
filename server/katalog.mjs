// Katalogen: 1000 färdigtränade typprofiler som ligger i repot under
// catalog/profiles/, skrivskyddade och oberoende av data/profiler/ (som är
// användarnas egna). Modulen gör två saker:
//
//   1. Låter resten av servern slå upp en katalogprofil på id, så att en
//      payload som pekar på en katalogtyp faktiskt går att avkoda.
//   2. Väljer bästa profil för ett dokument vid packning. Att prova alla
//      1000 vore 1000 brotli-körningar per anrop; i stället poängsätts
//      förberäknade signaturer (se scripts/build-signatures.mjs) och bara en
//      kortlista mäts på riktigt.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { signatur, poang } from "../scripts/build-signatures.mjs";

const ROT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const KATALOG = path.join(ROT, "catalog", "profiles");

let INDEX = null;

function las() {
  if (INDEX !== null) return INDEX;
  try {
    const rå = JSON.parse(fs.readFileSync(path.join(KATALOG, "index.json"), "utf8"));
    INDEX = new Map(rå.profiler.map((p) => [p.id, p]));
  } catch {
    INDEX = new Map();   // katalogen är valfri — servern ska starta utan den
  }
  return INDEX;
}

export const harKatalog = () => las().size > 0;
export const antalKatalogProfiler = () => las().size;

export function finnsIKatalogen(id) {
  return las().has(id);
}

// Samma form som lasProfil() i profiler.mjs returnerar, så anroparen slipper
// bry sig om varifrån profilen kom.
export function lasKatalogProfil(id) {
  const post = las().get(id);
  if (!post) return null;
  const dir = path.join(KATALOG, id);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, "profile.json"), "utf8"));
  return {
    id,
    meta: { ...meta, ordbokVersion: meta.ordbokVersion || 1, katalog: true },
    ordbokVag: path.join(dir, `ordbok-v${meta.ordbokVersion || 1}.bin`),
    jsKod: null,
  };
}

export function ordbokVagKatalog(id, version) {
  const vag = path.join(KATALOG, id, `ordbok-v${version}.bin`);
  return fs.existsSync(vag) ? vag : null;
}

// Kortlista: de n bäst matchande katalogprofilerna enligt signaturpoäng.
// Returnerar [{id, typ, poang}], högst poäng först.
//
// Listan är medvetet bred. Signaturen pekar ut rätt FAMILJ nästan alltid,
// men inom en familj är poängen i praktiken oavgjord — åtta undertyper på
// fem språk delar nycklar och det mesta av ordförrådet, och då avgör
// slumpen. Bredden låter mätningen skilja dem åt i stället.
export function kortlista(objekt, n = 16) {
  const idx = las();
  if (!idx.size) return [];
  const sig = signatur(objekt);
  const rankade = [];
  for (const p of idx.values()) {
    if (!p.sig) continue;
    rankade.push({ id: p.id, typ: p.typ, poang: poang(sig, p.sig) });
  }
  rankade.sort((a, b) => b.poang - a.poang);
  const valda = rankade.filter((r) => r.poang > 0.15).slice(0, n);

  // Deklarerar dokumentet själv sin typ ska den alltid mätas, oavsett vad
  // signaturen tyckte. Ett siffertungt dokument har knappt några ord att
  // matcha på, och då är ett utskrivet `type` den starkaste ledtråd som finns.
  const deklarerad = typeof objekt?.type === "string"
    ? rankade.find((r) => r.typ === objekt.type) : null;
  if (deklarerad && !valda.some((v) => v.id === deklarerad.id)) valda.unshift(deklarerad);
  return valda;
}
