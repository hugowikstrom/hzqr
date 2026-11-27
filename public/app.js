"use strict";

const $ = (id) => document.getElementById(id);

async function api(vag, metod = "GET", kropp = null) {
  const svar = await fetch(vag, {
    method: metod,
    headers: kropp ? { "Content-Type": "application/json" } : {},
    body: kropp ? JSON.stringify(kropp) : null,
  });
  const data = await svar.json().catch(() => ({ fel: "Unreadable response from the server" }));
  if (!svar.ok) throw new Error(data.fel || `HTTP ${svar.status}`);
  return data;
}

function visaFel(id, e) { $(id).textContent = String(e.message || e); $(id).hidden = false; }

// ------------------------------------------------------------------ tabs
function visaFlik(namn) {
  for (const v of ["koda", "avkoda", "hantera"]) {
    $(`vy-${v}`).hidden = v !== namn;
    $(`flik-${v}`).classList.toggle("aktiv", v === namn);
  }
  if (namn === "hantera") laddaHantera().catch((e) => visaFel("p-fel", e));
}
for (const b of document.querySelectorAll(".flik"))
  b.addEventListener("click", () => visaFlik(b.dataset.flik));

// --------------------------------------------------------- type explainers
const FORKLARING = {
  standard: {
    text: "The QR code carries the text as-is — a URL, plain text, a vCard. No " +
      "compression, no server: every scanner in the world reads it directly. " +
      "The ceiling is low (4,296 alphanumeric characters or 2,953 bytes), so " +
      "it suits short payloads where compatibility matters most.",
  },
  packad: {
    text: "Self-contained: the data is minified, compressed (brotli or zstd) and " +
      "Base45-encoded into the QR code itself. Decoded on this site but needs " +
      "no stored profile — the payload carries everything and keeps working " +
      "even if the server's data disappears. Holds ~2,860 bytes compressed.",
  },
  profil: {
    text: "The encoder and decoder are published on the server: the profile owns " +
      "a dictionary built from your sample files, optional schema encoding " +
      "(keys and known values are never transmitted) and the codec choice. The " +
      "QR code carries only the profile id and packed data — maximum capacity " +
      "for known formats, but the decoder must reach the server (or carry a " +
      "downloaded copy of the profile).",
  },
  lank: {
    text: "The data is stored on the server and the QR code holds just a short " +
      "address that returns the data directly. Unlimited size and a tiny, " +
      "easily scanned code — but the reader needs connectivity, and the code " +
      "dies if the record is deleted or the server goes away.",
  },
};

// ----------------------------------------------------------- encode: analyze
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
    ? ` ${m.uppraknbara.length} fields are enumerable (e.g. ${m.uppraknbara[0].falt}: ${m.uppraknbara[0].unika} unique values across ${m.uppraknbara[0].forekomster} occurrences).`
    : "";
  $("matt-rad").textContent =
    `${fmtB(m.originalByte)} original, ${fmtB(m.minifieradByte)} minified. ` +
    `${m.unikaNycklar} unique keys across ${m.nyckelforekomster} occurrences — ` +
    `keys are ~${m.nyckelandel} % of the data. ` +
    `Values: ${m.varden.strangar} strings, ${m.varden.tal} numbers, ${m.varden.boolska} booleans.` +
    (m.strangEntropiBitPerTecken !== null
      ? ` String entropy: ${m.strangEntropiBitPerTecken} bits/char.` : "") + upp;

  const lista = $("kort-lista");
  lista.innerHTML = "";
  for (const a of r.alternativ) {
    const f = FORKLARING[a.typ];
    const kort = document.createElement("div");
    kort.className = "kort" + (a.farPlats ? " ryms" : " ryms-ej");
    const matt = a.fel
      ? `<span class="nej">${a.fel}</span>`
      : `${a.payloadTecken.toLocaleString("en-GB")} chars of payload — ` +
        (a.farPlats
          ? `<span class="ok">✓ fits (version ${a.versionL}/L${a.versionM ? `, ${a.versionM}/M` : ""})</span>`
          : `<span class="nej">✗ does not fit in one QR code</span>`);
    kort.innerHTML =
      `<h3>${a.etikett}${a.rekommenderad ? ' <span class="rek">Recommended</span>' : ""}</h3>` +
      `<p class="kort-matt">${matt}</p><p class="kort-text">${f.text}</p>`;
    const knapp = document.createElement("button");
    knapp.className = "knappa";
    knapp.textContent = "Select";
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

// ----------------------------------------------------------- encode: build QR
const fmtB = (n) => n.toLocaleString("en-GB") + " bytes";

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
  $("st-payload").textContent = s.payloadTecken.toLocaleString("en-GB") + " chars";

  const kropp = $("passar-tabell").querySelector("tbody");
  kropp.innerHTML = "";
  for (const [ecc, version] of Object.entries(r.passar)) {
    const rad = document.createElement("tr");
    const far = version !== null;
    rad.innerHTML = `<td>${ecc}</td><td>${far ? "version " + version : "—"}</td>` +
      `<td class="${far ? "ok" : "nej"}">${far ? "✓ fits" : "✗ too large"}</td>`;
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
      "The payload is too large for a single QR code at the chosen error " +
      "correction level. Try ECC L, a profile, or the Link type.";
    $("qr-saknas").hidden = false;
  }
  $("kopiera-payload").onclick = () => navigator.clipboard.writeText(r.payload);
  $("resultat").hidden = false;
});

// ------------------------------------------------------------------ decode
async function avkoda(payload) {
  $("avkoda-fel").hidden = true;
  $("json-ut").hidden = true;
  $("avkoda-typ").hidden = true;
  let r;
  try { r = await api("/api/decode", "POST", { payload }); }
  catch (e) { return visaFel("avkoda-fel", e); }
  const etiketter = { standard: "Plain text", packad: "Packed", profil: "Profile", lank: "Link" };
  $("avkoda-typ").textContent =
    `Type: ${etiketter[r.typ] || r.typ}` +
    (r.kodek ? ` (codec ${r.kodek === "B" ? "brotli" : "zstd"})` : "") +
    (r.profilNamn ? ` — profile ${r.profilNamn} (${r.profil})` : "") +
    (r.ordbokVersion ? `, dictionary v${r.ordbokVersion}` : "") +
    (r.lankId ? ` — record ${r.lankId}` : "") +
    (r.aldreFormat ? " — legacy bare Base45 format" : "");
  $("avkoda-typ").hidden = false;
  $("json-ut").textContent = r.json ?? r.text;
  $("json-ut").hidden = false;
}

$("avkoda-knapp").addEventListener("click", () => avkoda($("payload-in").value));

// Fragment mode: /d#<payload> — the payload lives in the URL fragment and never
// leaves the browser until we POST it ourselves.
if (location.pathname.toLowerCase() === "/d" || location.hash.length > 1) {
  visaFlik("avkoda");
  if (location.hash.length > 1) {
    const frag = location.hash.slice(1);
    $("payload-in").value = "#" + frag;
    avkoda("#" + frag);
  }
}

// ------------------------------------------------------------------ manage
let provFiler = [];
let utokaFiler = [];

$("p-filer").addEventListener("change", async () => {
  provFiler = await Promise.all([...$("p-filer").files].map((f) => f.text()));
  $("p-filinfo").textContent = provFiler.length
    ? `${provFiler.length} files loaded (${fmtB(provFiler.reduce((a, t) => a + t.length, 0))})`
    : "";
});

$("u-filer").addEventListener("change", async () => {
  utokaFiler = await Promise.all([...$("u-filer").files].map((f) => f.text()));
  $("u-filinfo").textContent = utokaFiler.length
    ? `${utokaFiler.length} files loaded (${fmtB(utokaFiler.reduce((a, t) => a + t.length, 0))})`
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
    catch (e) { return visaFel("p-fel", new Error(`The schema is not valid JSON: ${e.message}`)); }
  }
  try {
    const r = await api("/api/profiler", "POST", {
      namn: $("p-namn").value, kodek: $("p-kodek").value,
      prover: provFiler, schema,
      jsKodek: $("p-jskodek").value.trim() || null,
    });
    $("p-ok").textContent = `Profile ${r.namn} created with id ${r.id} — ` +
      `average payload ${fmtB(r.snittPayload)} on its own samples` +
      (r.schema ? ", schema suggested and validated" : "") +
      (r.harJsKodek ? ", JS codec test-run" : "") + ".";
    $("p-ok").hidden = false;
    await laddaHantera();
  } catch (e) { visaFel("p-fel", e); }
});

$("u-utoka").addEventListener("click", async () => {
  $("p-fel").hidden = true;
  $("p-ok").hidden = true;
  const id = $("u-profil").value;
  if (!id) return visaFel("p-fel", new Error("No profile selected"));
  if (!utokaFiler.length) return visaFel("p-fel", new Error("Pick at least one new sample file"));
  try {
    const r = await api(`/api/profiler/${id}/utoka`, "POST", { prover: utokaFiler });
    $("p-ok").textContent = `Profile ${r.namn} extended to dictionary version ` +
      `${r.ordbokVersion} (${r.antalProver} samples total, average payload ` +
      `${fmtB(r.snittPayload)}). Older versions are kept — printed codes keep working.`;
    $("p-ok").hidden = false;
    $("u-filer").value = "";
    utokaFiler = [];
    $("u-filinfo").textContent = "";
    await laddaHantera();
  } catch (e) { visaFel("p-fel", e); }
});

async function laddaHantera() {
  const [profiler, lankar] = await Promise.all([api("/api/profiler"), api("/api/lankar")]);

  const pt = $("profil-tabell").querySelector("tbody");
  pt.innerHTML = "";
  const val = $("u-profil");
  val.innerHTML = "";
  for (const p of profiler) {
    const rad = document.createElement("tr");
    rad.innerHTML =
      `<td><code>${p.id}</code></td><td>${p.namn}</td>` +
      `<td>${p.kodek === "B" ? "brotli" : "zstd"}</td><td>${p.antalProver}</td>` +
      `<td>${p.snittPayload ? fmtB(p.snittPayload) : "—"}</td>` +
      `<td>${p.harJsKodek ? "JS codec" : p.harSchema ? "declarative" : "—"}</td>` +
      `<td>v${p.ordbokVersion || 1}</td>`;
    const c = document.createElement("td");
    const exp = document.createElement("a");
    exp.className = "knappa";
    exp.textContent = "Config";
    exp.href = `/api/profiler/${p.id}/export`;
    exp.download = `profile-${p.id}.json`;
    exp.title = "Download the profile configuration (for the C++ CLI)";
    const bort = document.createElement("button");
    bort.className = "knappa farlig";
    bort.textContent = "Delete";
    bort.addEventListener("click", async () => {
      try { await api(`/api/profiler/${p.id}`, "DELETE"); await laddaHantera(); }
      catch (e) { visaFel("p-fel", e); }
    });
    c.append(exp, " ", bort);
    rad.appendChild(c);
    pt.appendChild(rad);

    const o = document.createElement("option");
    o.value = p.id;
    o.textContent = `${p.namn} (${p.id}, v${p.ordbokVersion || 1})`;
    val.appendChild(o);
  }
  if (!profiler.length) {
    pt.innerHTML = '<tr><td colspan="8" class="not">No profiles yet.</td></tr>';
    val.innerHTML = '<option value="">— none —</option>';
  }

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
    bort.textContent = "Delete";
    bort.addEventListener("click", async () => {
      try { await api(`/api/lankar/${l.id}`, "DELETE"); await laddaHantera(); }
      catch (e) { visaFel("p-fel", e); }
    });
    c.appendChild(bort);
    rad.appendChild(c);
    lt.appendChild(rad);
  }
  if (!lankar.length) lt.innerHTML = '<tr><td colspan="5" class="not">No links yet.</td></tr>';
}
