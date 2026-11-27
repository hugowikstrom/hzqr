// Deklarativ schemakodning: avsändare och mottagare delar schemat (det bor i
// profilen på servern), så nycklar skickas aldrig — varje objekt blir en
// positionstupel, uppräkningsbara värden blir tabellindex, datum blir
// epokminuter och tvådecimalstal blir heltal. Det är det här steget som tog
// referensdatat från 3,1 KB till 2,7 KB komprimerat, och poängen är större ju
// pratigare JSON-formatet är.
//
// Fälttyper:
//   konst     — fast värde; skickas aldrig, återställs vid avkodning
//   int, tal  — tal rakt av (int finns för läsbarhet i schemat)
//   str       — sträng rakt av
//   bool      — 1/0
//   enum      — index i `tabell`; värde utanför tabellen skickas som sträng
//               (JSON skiljer tal från sträng, så avkodaren vet)
//   datumMin  — ISO-tidsstämpel → minuter sedan epok (sekunder antas :00)
//   decimal2  — tal med max 2 decimaler → heltal·100
//   monster   — "PREFIX{tal}SUFFIX" → bara talet skickas
//   objekt    — nästlat objekt med egna `falt`
//   lista     — array av objekt, varje post kodas med `falt`
//
// Saknat fält kodas som null och avkodas till null. Profilskapandet kräver
// identisk rundtur på alla prover, så ett schema som tappar information på
// riktig data nekas innan det sparas.

// ---------------------------------------------------------------- kodning
function kodaVarde(v, f) {
  if (v === undefined || v === null) return null;
  switch (f.typ) {
    case "konst": return undefined; // utelämnas helt
    case "int": case "tal": case "str": return v;
    case "bool": return v ? 1 : 0;
    case "enum": {
      const i = f.tabell.indexOf(v);
      return i === -1 ? String(v) : i;
    }
    case "datumMin": {
      const t = Date.parse(v);
      if (Number.isNaN(t)) throw new Error(`${f.namn}: cannot parse "${v}" as a date`);
      return Math.round(t / 60000);
    }
    case "decimal2": return Math.round(v * 100);
    case "monster": {
      // Matchar värdet mönstret skickas bara talet; annars hela strängen.
      // Samma reservutgång som enum har, och av samma skäl: ett mönster som
      // härletts ur några få prov får ALDRIG göra profilen oanvändbar för
      // äkta data som ser lite annorlunda ut. Avkodaren skiljer tal från
      // sträng och vet därmed vilket fall det är.
      const m = String(v).match(monsterRegex(f.monster));
      return m ? Number(m[1]) : String(v);
    }
    case "objekt": return kodaObjekt(v, f.falt);
    case "lista": return v.map((p) => kodaObjekt(p, f.falt));
    default: throw new Error(`Unknown field type: ${f.typ}`);
  }
}

function kodaObjekt(obj, falt) {
  if (typeof obj !== "object" || obj === null) throw new Error("Expected an object");
  // Konstantfält skickas aldrig — men då MÅSTE värdet stämma, annars skulle
  // avkodaren tyst återskapa fel värde. Vägra hellre än förvanska.
  for (const f of falt)
    if (f.typ === "konst" && JSON.stringify(obj[f.namn]) !== JSON.stringify(f.varde))
      throw new Error(`${f.namn}: value ${JSON.stringify(obj[f.namn])} differs from the schema constant ${JSON.stringify(f.varde)}`);
  return falt.filter((f) => f.typ !== "konst").map((f) => kodaVarde(obj[f.namn], f));
}

// --------------------------------------------------------------- avkodning
function avkodaVarde(v, f) {
  if (v === null) return null;
  switch (f.typ) {
    case "int": case "tal": case "str": return v;
    case "bool": return v === 1;
    case "enum": return typeof v === "number" ? f.tabell[v] : v;
    case "datumMin": {
      const d = new Date(v * 60000);
      return d.toISOString().replace(/\.\d{3}Z$/, "Z");
    }
    case "decimal2": return v / 100;
    case "monster": return typeof v === "number" ? f.monster.replace("{tal}", String(v)) : v;
    case "objekt": return avkodaObjekt(v, f.falt);
    case "lista": return v.map((p) => avkodaObjekt(p, f.falt));
    default: throw new Error(`Unknown field type: ${f.typ}`);
  }
}

function avkodaObjekt(tupel, falt) {
  const ut = {};
  let i = 0;
  for (const f of falt) {
    if (f.typ === "konst") { ut[f.namn] = f.varde; continue; }
    ut[f.namn] = avkodaVarde(tupel[i++], f);
  }
  return ut;
}

const monsterRegex = (m) =>
  new RegExp("^" + m.split("{tal}").map((d) => d.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("(\\d+)") + "$");

export function schemaKoda(doc, spec) { return kodaObjekt(doc, spec.falt); }
export function schemaAvkoda(tupel, spec) { return avkodaObjekt(tupel, spec.falt); }

// Validera ett schema mot prover: rundturen måste vara identisk.
export function validera(spec, prover) {
  for (let i = 0; i < prover.length; i++) {
    let tillbaka;
    try { tillbaka = schemaAvkoda(JSON.parse(JSON.stringify(schemaKoda(prover[i], spec))), spec); }
    catch (e) { return `Sample ${i + 1}: ${e.message}`; }
    const skillnad = forstaSkillnad(prover[i], tillbaka, "");
    if (skillnad) return `Sample ${i + 1} does not survive the round-trip: ${skillnad}`;
  }
  return null;
}

function forstaSkillnad(a, b, vag) {
  if (a === b) return null;
  if (typeof a !== typeof b || a === null || b === null)
    return `${vag || "root"}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return `${vag}: different array length`;
    for (let i = 0; i < a.length; i++) {
      const s = forstaSkillnad(a[i], b[i], `${vag}[${i}]`);
      if (s) return s;
    }
    return null;
  }
  if (typeof a === "object") {
    const na = Object.keys(a), nb = Object.keys(b);
    if (na.length !== nb.length || na.some((k) => !nb.includes(k)))
      return `${vag || "root"}: different key sets (${na.join(",")}) ≠ (${nb.join(",")})`;
    for (const k of na) {
      const s = forstaSkillnad(a[k], b[k], vag ? `${vag}.${k}` : k);
      if (s) return s;
    }
    return null;
  }
  return `${vag}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`;
}

// ---------------------------------------------------- automatiskt förslag
// Gissa ett schema ur proverna: samma värde överallt → konst; få unika
// strängvärden med många förekomster → enum; ISO-datum → datumMin;
// max 2 decimaler → decimal2; "PREFIX123SUFFIX" med stabil ram → monster.
// Förslaget valideras alltid med rundtur innan det används.

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

function samlaVarden(prover, hamta) {
  const varden = [];
  for (const p of prover) hamta(p, varden);
  return varden;
}

function gissaFalt(namn, varden, tillatKonst = true) {
  const satta = varden.filter((v) => v !== null && v !== undefined);
  if (!satta.length) return { namn, typ: "str" };

  const unika = [...new Set(satta.map((v) => JSON.stringify(v)))];
  // konst sparar plats men LÅSER värdet: data som avviker vägras vid kodning.
  // Tröskeln är därför högt satt, och booleaner undantas helt — att fem prov
  // i rad råkar vara true betyder ingenting (det inträffar var sextonde gång,
  // och över tusen katalogtyper inträffar det hela tiden).
  if (tillatKonst && unika.length === 1 && varden.length >= 8 &&
      satta.length === varden.length && typeof satta[0] !== "boolean")
    return { namn, typ: "konst", varde: satta[0] };

  if (satta.every((v) => typeof v === "boolean")) return { namn, typ: "bool" };

  if (satta.every((v) => typeof v === "number")) {
    if (satta.every(Number.isInteger)) return { namn, typ: "int" };
    if (satta.every((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6))
      return { namn, typ: "decimal2" };
    return { namn, typ: "tal" };
  }

  if (satta.every((v) => typeof v === "string")) {
    if (satta.every((v) => ISO.test(v) && Date.parse(v) % 60000 === 0))
      return { namn, typ: "datumMin" };
    if (unika.length <= 24 && satta.length >= unika.length * 3)
      return { namn, typ: "enum", tabell: [...new Set(satta)].sort() };
    // Mönster: samma icke-siffriga ram runt exakt en siffergrupp?
    const delar = satta.map((v) => v.match(/^(\D*)(\d+)(\D*)$/));
    if (delar.every(Boolean)) {
      const [pre, suf] = [delar[0][1], delar[0][3]];
      if ((pre || suf) && delar.every((d) => d[1] === pre && d[3] === suf) &&
          delar.every((d) => String(Number(d[2])) === d[2]))
        return { namn, typ: "monster", monster: `${pre}{tal}${suf}` };
    }
    return { namn, typ: "str" };
  }

  const ettProv = satta[0];
  if (Array.isArray(ettProv) && satta.every(Array.isArray) &&
      satta.flat().every((p) => typeof p === "object" && p !== null && !Array.isArray(p)))
    return { namn, typ: "lista", falt: gissaFaltlista(satta.flat(), tillatKonst) };

  if (typeof ettProv === "object" && !Array.isArray(ettProv) &&
      satta.every((v) => typeof v === "object" && !Array.isArray(v)))
    return { namn, typ: "objekt", falt: gissaFaltlista(satta, tillatKonst) };

  return null; // blandade typer — ingen deklarativ väg
}

function gissaFaltlista(objekt, tillatKonst = true) {
  const nycklar = [...new Set(objekt.flatMap(Object.keys))];
  const falt = [];
  for (const n of nycklar) {
    const f = gissaFalt(n, objekt.map((o) => o[n]), tillatKonst);
    if (!f) throw new Error(`Field "${n}" has mixed types — cannot suggest a schema`);
    falt.push(f);
  }
  return falt;
}

export function foreslaSchema(prover, { tillatKonst = true } = {}) {
  const spec = { falt: gissaFaltlista(prover, tillatKonst) };
  // konst på toppnivå kräver fler prover än 1 för att vara trovärdigt
  if (prover.length < 2)
    for (const f of spec.falt) if (f.typ === "konst") { f.typ = typeof f.varde === "number" ? "tal" : "str"; delete f.varde; }
  const fel = validera(spec, prover);
  if (fel) throw new Error(`Suggested schema failed validation: ${fel}`);
  return spec;
}
