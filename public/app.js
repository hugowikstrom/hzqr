"use strict";

const $ = (id) => document.getElementById(id);

async function api(vag, metod = "GET", kropp = null) {
  const svar = await fetch(vag, {
    method: metod,
    headers: kropp ? { "Content-Type": "application/json" } : {},
    body: kropp ? JSON.stringify(kropp) : null,
  });
  const data = await svar.json().catch(() => ({ fel: "Oläsbart svar från servern" }));
  if (!svar.ok) throw new Error(data.fel || `HTTP ${svar.status}`);
  return data;
}

function visaFel(id, e) { $(id).textContent = String(e.message || e); $(id).hidden = false; }

// ------------------------------------------------------------------ flikar
function visaFlik(namn) {
  for (const v of ["koda", "avkoda", "hantera"]) {
    $(`vy-${v}`).hidden = v !== namn;
    $(`flik-${v}`).classList.toggle("aktiv", v === namn);
  }
  if (namn === "hantera") laddaHantera().catch((e) => visaFel("p-fel", e));
}
for (const b of document.querySelectorAll(".flik"))
  b.addEventListener("click", () => visaFlik(b.dataset.flik));

// --------------------------------------------------------- typförklaringar
const FORKLARING = {
  standard: {
    rubrik: "Standard",
    text: "QR-koden innehåller texten rakt av — URL, text, vCard. Ingen " +
      "kompression, inget serverberoende: varenda skanner i världen läser den " +
      "direkt. Taket är lågt (4 296 alfanumeriska tecken eller 2 953 byte), " +
      "så den passar korta payloads där kompatibilitet väger tyngst.",
  },
  packad: {
    rubrik: "Packad",
    text: "Självbärande: datat minifieras, komprimeras (brotli eller zstd) och " +
      "Base45-kodas in i själva QR-koden. Avkodas på den här sajten men kräver " +
      "ingen lagrad profil — payloaden bär allt och fungerar även om serverns " +
      "data försvinner. Rymmer ~2 860 byte komprimerat.",
  },
  profil: {
    rubrik: "Profil",
    text: "Kodningen och avkodningen är publicerad på servern: profilen äger en " +
      "ordbok byggd av dina exempelfiler, eventuell schemakodning (nycklar och " +
      "kända värden skickas aldrig) och kodekvalet. QR-koden bär bara profil-id " +
      "och hoppackat data — maximal kapacitet för kända format, men avkodaren " +
      "måste nå servern.",
  },
  lank: {
    rubrik: "Länk",
    text: "Datat lagras på servern och QR-koden innehåller bara en kort adress " +
      "som returnerar datat rakt av. Obegränsad datamängd och en pytteliten, " +
      "lättskannad kod — men mottagaren behöver nätuppkoppling och koden dör om " +
      "posten tas bort eller servern försvinner.",
  },
};

// ----------------------------------------------------------- koda: analys
let valt = null; // {typ, kodek?, profil?}

$("analys-knapp").addEventListener("click", async () => {
  $("koda-fel").hidden = true;
  $("analys-resultat").hidden = true;
  $("koda-val").hidden = true;
  $("resultat").hidden = true;
  valt = null;
  let r;
  try { r = await api("/api/analys", "POST", { json: $("json-in").value }); }
  catch (e) { return visaFel("koda-fel", e); }

  const m = r.matt;
  const upp = m.uppraknbara.length
    ? ` ${m.uppraknbara.length} fält är uppräkningsbara (t.ex. ${m.uppraknbara[0].falt}: ${m.uppraknbara[0].unika} unika värden på ${m.uppraknbara[0].forekomster} förekomster).`
    : "";
  $("matt-rad").textContent =
    `${fmtB(m.originalByte)} original, ${fmtB(m.minifieradByte)} minifierat. ` +
    `${m.unikaNycklar} unika nycklar på ${m.nyckelforekomster} förekomster — ` +
    `nycklarna är ~${m.nyckelandel} % av datat. ` +
    `Värden: ${m.varden.strangar} strängar, ${m.varden.tal} tal, ${m.varden.boolska} boolska.` +
    (m.strangEntropiBitPerTecken !== null
      ? ` Strängmassans entropi: ${m.strangEntropiBitPerTecken} bit/tecken.` : "") + upp;

  const lista = $("kort-lista");
  lista.innerHTML = "";
  for (const a of r.alternativ) {
    const f = FORKLARING[a.typ];
    const kort = document.createElement("div");
    kort.className = "kort" + (a.farPlats ? " ryms" : " ryms-ej");
    const matt = a.fel
      ? `<span class="nej">${a.fel}</span>`
      : `${a.payloadTecken.toLocaleString("sv-SE")} tecken payload — ` +
        (a.farPlats
          ? `<span class="ok">✓ ryms (version ${a.versionL}/L${a.versionM ? `, ${a.versionM}/M` : ""})</span>`
          : `<span class="nej">✗ ryms inte i en QR-kod</span>`);
    kort.innerHTML =
      `<h3>${a.etikett}${a.rekommenderad ? ' <span class="rek">Rekommenderad</span>' : ""}</h3>` +
      `<p class="kort-matt">${matt}</p><p class="kort-text">${f.text}</p>`;
    const knapp = document.createElement("button");
    knapp.className = "knappa";
    knapp.textContent = "Välj";
    knapp.disabled = !!a.fel;
    knapp.addEventListener("click", () => {
      valt = { typ: a.typ, kodek: a.kodek || "B", profil: a.profil || null };
      for (const k of lista.querySelectorAll(".kort")) k.classList.remove("vald");
      kort.classList.add("vald");
      $("lage-ruta").hidden = a.typ !== "packad";
      $("koda-val").hidden = false;
      $("koda-val").scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    kort.appendChild(knapp);
    lista.appendChild(kort);
  }
  $("analys-resultat").hidden = false;
});

// ----------------------------------------------------------- koda: skapa QR
const fmtB = (n) => n.toLocaleString("sv-SE") + " byte";

$("koda-knapp").addEventListener("click", async () => {
  if (!valt) return;
  $("koda-fel").hidden = true;
  $("resultat").hidden = true;
  let r;
  try {
    r = await api("/api/encode", "POST", {
      json: $("json-in").value, typ: valt.typ, ecc: $("ecc").value,
      kodek: valt.kodek, profil: valt.profil,
      lage: valt.typ === "packad" ? $("lage").value : "ren",
    });
  } catch (e) { return visaFel("koda-fel", e); }

  const s = r.storlekar;
  $("st-orig").textContent = fmtB(s.original);
  $("rad-min").hidden = s.minifierad === null;
  if (s.minifierad !== null) $("st-min").textContent = fmtB(s.minifierad);
  $("rad-pressad").hidden = s.pressad === null;
  if (s.pressad !== null) $("st-pressad").textContent = fmtB(s.pressad);
  $("st-payload").textContent = s.payloadTecken.toLocaleString("sv-SE") + " tecken";

  const kropp = $("passar-tabell").querySelector("tbody");
  kropp.innerHTML = "";
  for (const [ecc, version] of Object.entries(r.passar)) {
    const rad = document.createElement("tr");
    const far = version !== null;
    rad.innerHTML = `<td>${ecc}</td><td>${far ? "version " + version : "—"}</td>` +
      `<td class="${far ? "ok" : "nej"}">${far ? "✓ får plats" : "✗ för stor"}</td>`;
    kropp.appendChild(rad);
  }

  if (r.qrPng) {
    const url = "data:image/png;base64," + r.qrPng;
    $("qr-bild").src = url;
    $("qr-ladda").href = url;
    $("qr-ruta").hidden = false;
    $("qr-saknas").hidden = true;
  } else {
    $("qr-ruta").hidden = true;
    $("qr-saknas").textContent =
      "Payloaden är för stor för en enda QR-kod på vald felkorrigeringsnivå. " +
      "Prova ECC L, en profil eller typen Länk.";
    $("qr-saknas").hidden = false;
  }
  $("kopiera-payload").onclick = () => navigator.clipboard.writeText(r.payload);
  $("resultat").hidden = false;
});

// ------------------------------------------------------------------ avkoda
async function avkoda(payload) {
  $("avkoda-fel").hidden = true;
  $("json-ut").hidden = true;
  $("avkoda-typ").hidden = true;
  let r;
  try { r = await api("/api/decode", "POST", { payload }); }
  catch (e) { return visaFel("avkoda-fel", e); }
  const etiketter = { standard: "Standardtext", packad: "Packad", profil: "Profil", lank: "Länk" };
  $("avkoda-typ").textContent =
    `Typ: ${etiketter[r.typ] || r.typ}` +
    (r.kodek ? ` (kodek ${r.kodek === "B" ? "brotli" : "zstd"})` : "") +
    (r.profilNamn ? ` — profilen ${r.profilNamn} (${r.profil})` : "") +
    (r.lankId ? ` — posten ${r.lankId}` : "") +
    (r.aldreFormat ? " — äldre naket Base45-format" : "");
  $("avkoda-typ").hidden = false;
  $("json-ut").textContent = r.json ?? r.text;
  $("json-ut").hidden = false;
}

$("avkoda-knapp").addEventListener("click", () => avkoda($("payload-in").value));

// Fragment-läget: /d#<payload> — payloaden ligger i fragmentet och lämnar
// aldrig webbläsaren förrän vi POST:ar den själva.
if (location.pathname.toLowerCase() === "/d" || location.hash.length > 1) {
  visaFlik("avkoda");
  if (location.hash.length > 1) {
    const frag = location.hash.slice(1);
    $("payload-in").value = "#" + frag;
    avkoda("#" + frag);
  }
}

// ------------------------------------------------------------------ hantera
let provFiler = [];

$("p-filer").addEventListener("change", async () => {
  provFiler = await Promise.all([...$("p-filer").files].map((f) => f.text()));
  $("p-filinfo").textContent = provFiler.length
    ? `${provFiler.length} filer inlästa (${fmtB(provFiler.reduce((a, t) => a + t.length, 0))})`
    : "";
});

$("p-schema").addEventListener("change", () => {
  $("p-schema-ruta").hidden = $("p-schema").value !== "egen";
  if ($("p-schema").value === "egen") $("p-schema-ruta").open = true;
});

$("p-skapa").addEventListener("click", async () => {
  $("p-fel").hidden = true;
  $("p-ok").hidden = true;
  const schemaVal = $("p-schema").value;
  let schema = "auto";
  if (schemaVal === "av") schema = null;
  if (schemaVal === "egen") {
    try { schema = JSON.parse($("p-schemajson").value); }
    catch (e) { return visaFel("p-fel", new Error(`Schemat är inte giltig JSON: ${e.message}`)); }
  }
  try {
    const r = await api("/api/profiler", "POST", {
      namn: $("p-namn").value, kodek: $("p-kodek").value,
      prover: provFiler, schema,
      jsKodek: $("p-jskodek").value.trim() || null,
    });
    $("p-ok").textContent = `Profilen ${r.namn} skapad med id ${r.id} — ` +
      `snittpayload ${fmtB(r.snittPayload)} på de egna proverna` +
      (r.schema ? ", schema föreslaget och validerat" : "") +
      (r.harJsKodek ? ", JS-kodek provkörd" : "") + ".";
    $("p-ok").hidden = false;
    await laddaHantera();
  } catch (e) { visaFel("p-fel", e); }
});

async function laddaHantera() {
  const [profiler, lankar] = await Promise.all([api("/api/profiler"), api("/api/lankar")]);

  const pt = $("profil-tabell").querySelector("tbody");
  pt.innerHTML = "";
  for (const p of profiler) {
    const rad = document.createElement("tr");
    rad.innerHTML =
      `<td><code>${p.id}</code></td><td>${p.namn}</td>` +
      `<td>${p.kodek === "B" ? "brotli" : "zstd"}</td><td>${p.antalProver}</td>` +
      `<td>${p.snittPayload ? fmtB(p.snittPayload) : "—"}</td>` +
      `<td>${p.harJsKodek ? "JS-kodek" : p.harSchema ? "deklarativt" : "—"}</td>`;
    const c = document.createElement("td");
    const bort = document.createElement("button");
    bort.className = "knappa farlig";
    bort.textContent = "Ta bort";
    bort.addEventListener("click", async () => {
      try { await api(`/api/profiler/${p.id}`, "DELETE"); await laddaHantera(); }
      catch (e) { visaFel("p-fel", e); }
    });
    c.appendChild(bort);
    rad.appendChild(c);
    pt.appendChild(rad);
  }
  if (!profiler.length) pt.innerHTML = '<tr><td colspan="7" class="not">Inga profiler ännu.</td></tr>';

  const lt = $("lank-tabell").querySelector("tbody");
  lt.innerHTML = "";
  for (const l of lankar) {
    const rad = document.createElement("tr");
    rad.innerHTML =
      `<td><a href="/r/${l.id}" target="_blank"><code>${l.id}</code></a></td>` +
      `<td>${(l.skapad || "").slice(0, 16).replace("T", " ")}</td>` +
      `<td>${fmtB(l.byte)}</td><td>${l.traffar}</td>`;
    const c = document.createElement("td");
    const bort = document.createElement("button");
    bort.className = "knappa farlig";
    bort.textContent = "Ta bort";
    bort.addEventListener("click", async () => {
      try { await api(`/api/lankar/${l.id}`, "DELETE"); await laddaHantera(); }
      catch (e) { visaFel("p-fel", e); }
    });
    c.appendChild(bort);
    rad.appendChild(c);
    lt.appendChild(rad);
  }
  if (!lankar.length) lt.innerHTML = '<tr><td colspan="5" class="not">Inga länkar ännu.</td></tr>';
}
