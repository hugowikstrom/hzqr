// Djup statistisk inhämtning: mät datat, mät varje typ/profil/kodek-alternativ
// på riktigt (ingen uppskattning — payloaden byggs och qrencode tillfrågas),
// och ranka. Resultatet bär också förklaringstexterna som UI:t visar per typ.

import { packa } from "./kodek.mjs";
import { base45Koda } from "./base45.mjs";
import { listaProfiler, lasProfil, transformera, LANKBAS } from "./profiler.mjs";
import { kortlista } from "./katalog.mjs";

// ---------------------------------------------------------------- datamått
export function matData(objekt, originalText) {
  const nycklar = new Map(); // namn → antal förekomster
  const strangfalt = new Map(); // nyckel → Set av värden + antal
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
      if (!s) strangfalt.set(nyckel, s = { varden: new Set(), antal: 0 });
      s.varden.add(v); s.antal++;
    } else if (typeof v === "number") antalTal++;
    else if (typeof v === "boolean") antalBool++;
  })(objekt, "");

  // Shannon-entropi per tecken över strängmassan.
  const frekvens = new Map();
  for (const c of strangMassa) frekvens.set(c, (frekvens.get(c) || 0) + 1);
  let H = 0;
  for (const n of frekvens.values()) {
    const p = n / strangMassa.length;
    H -= p * Math.log2(p);
  }

  // Uppräkningsbara strängfält: få unika värden på många förekomster.
  const uppraknbara = [...strangfalt.entries()]
    .filter(([, s]) => s.varden.size <= 24 && s.antal >= s.varden.size * 3)
    .map(([k, s]) => ({ falt: k, unika: s.varden.size, forekomster: s.antal }));

  const totalNyckelforekomster = [...nycklar.values()].reduce((a, b) => a + b, 0);
  const nyckelbyte = [...nycklar.entries()]
    .reduce((a, [k, n]) => a + (k.length + 3) * n, 0); // "k": per förekomst

  return {
    originalByte: Buffer.byteLength(originalText, "utf8"),
    minifieradByte: Buffer.byteLength(JSON.stringify(objekt), "utf8"),
    unikaNycklar: nycklar.size,
    nyckelforekomster: totalNyckelforekomster,
    nyckelandel: Math.round((nyckelbyte / Buffer.byteLength(JSON.stringify(objekt))) * 100),
    varden: { strangar: antalStr, tal: antalTal, boolska: antalBool, nullar: antalNull },
    uppraknbara,
    strangEntropiBitPerTecken: strangMassa.length ? Math.round(H * 100) / 100 : null,
    strangMassaTecken: strangMassa.length,
  };
}

// ----------------------------------------------------------- alternativmätning
// provaEcc skickas in från index.mjs (den äger qrencode-logiken).
export async function matAlternativ(objekt, originalText, provaEcc) {
  const minifierad = Buffer.from(JSON.stringify(objekt));
  const alternativ = [];

  async function lagg(typ, etikett, payload, extra = {}) {
    const [vL, vM] = await Promise.all([provaEcc(payload, "L"), provaEcc(payload, "M")]);
    alternativ.push({ typ, etikett, payloadTecken: payload.length,
                      versionL: vL, versionM: vM, farPlats: vL !== null, ...extra });
  }

  await lagg("standard", "Standard (text as-is)", JSON.stringify(objekt));

  for (const k of ["B", "Z"]) {
    const pressad = await packa(minifierad, k);
    await lagg("packad", `Packed — ${k === "B" ? "brotli" : "zstd"}`,
               `HZ1:P${k}:${base45Koda(pressad)}`, { kodek: k, zstdByte: pressad.length });
  }

  // Användarens egna profiler provas alla (de är få). Ur katalogens 1000
  // provas bara de signaturen pekar ut — att mäta alla vore 1000 brotli-
  // körningar per analys.
  const kandidater = [
    ...listaProfiler().map((p) => ({ id: p.id, namn: p.namn, egen: true })),
    ...kortlista(objekt, 4).map((k) => ({ id: k.id, namn: k.typ, egen: false })),
  ];
  for (const p of kandidater) {
    try {
      const { meta, ordbokVag, jsKod } = lasProfil(p.id);
      const buf = await transformera(objekt, meta, jsKod);
      const pressad = await packa(buf, meta.kodek, ordbokVag);
      const ver = meta.ordbokVersion > 1 ? `.${meta.ordbokVersion}` : "";
      await lagg("profil", `Profile ${p.namn} (${p.id})`,
                 `HZ1:R${meta.kodek}${p.id}${ver}:${base45Koda(pressad)}`,
                 { profil: p.id, profilNamn: p.namn, katalog: !p.egen,
                   kodek: meta.kodek, ordbokVersion: meta.ordbokVersion });
    } catch {
      // En kandidat som inte passar datat tas bort tyst — den kom från en
      // signaturgissning, inte från ett val användaren gjort.
      if (p.egen)
        alternativ.push({ typ: "profil", etikett: `Profile ${p.namn} (${p.id})`,
                          profil: p.id, profilNamn: p.namn,
                          fel: "Does not fit this data", farPlats: false });
    }
  }

  await lagg("lank", "Link (data served by the server)", LANKBAS + "XXXXXXXX");

  // Ranka: minst payload som får plats vinner; länken vinner bara om inget
  // självbärande alternativ ryms (den är beroende av nät och server).
  const sjalvbarande = alternativ.filter((a) => a.farPlats && a.typ !== "lank");
  const rekommenderad = sjalvbarande.length
    ? sjalvbarande.reduce((b, a) => (a.payloadTecken < b.payloadTecken ? a : b))
    : alternativ.find((a) => a.typ === "lank");
  if (rekommenderad) rekommenderad.rekommenderad = true;

  return alternativ;
}
