"use strict";

const $ = (id) => document.getElementById(id);

// ------------------------------------------------------------------ flikar
function visaFlik(namn) {
  $("vy-koda").hidden = namn !== "koda";
  $("vy-avkoda").hidden = namn !== "avkoda";
  $("flik-koda").classList.toggle("aktiv", namn === "koda");
  $("flik-avkoda").classList.toggle("aktiv", namn === "avkoda");
}
$("flik-koda").addEventListener("click", () => visaFlik("koda"));
$("flik-avkoda").addEventListener("click", () => visaFlik("avkoda"));

// -------------------------------------------------------------------- koda
const fmt = (n) => n.toLocaleString("sv-SE") + " byte";
const pct = (n, mot) => Math.round((n / mot) * 100) + " % av originalet";

$("koda-knapp").addEventListener("click", async () => {
  $("koda-fel").hidden = true;
  $("resultat").hidden = true;
  const svar = await fetch("/api/encode", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      json: $("json-in").value,
      ecc: $("ecc").value,
      lage: $("lage").value,
    }),
  });
  const data = await svar.json();
  if (!svar.ok) {
    $("koda-fel").textContent = data.fel || "Något gick fel";
    $("koda-fel").hidden = false;
    return;
  }

  const s = data.storlekar;
  $("st-orig").textContent = fmt(s.original);
  $("st-min").textContent = fmt(s.minifierad);
  $("pc-min").textContent = pct(s.minifierad, s.original);
  $("st-zstd").textContent = fmt(s.zstd);
  $("pc-zstd").textContent = pct(s.zstd, s.original);
  $("st-b45").textContent = s.payloadTecken.toLocaleString("sv-SE") + " tecken";
  $("pc-b45").textContent = data.lage === "lank" ? "länkläge (base64url)" : "Base45";

  const kropp = $("passar-tabell").querySelector("tbody");
  kropp.innerHTML = "";
  for (const [ecc, version] of Object.entries(data.passar)) {
    const rad = document.createElement("tr");
    const far = version !== null;
    rad.innerHTML = `<td>${ecc}</td><td>${far ? "version " + version : "—"}</td>` +
      `<td class="${far ? "ok" : "nej"}">${far ? "✓ får plats" : "✗ för stor"}</td>`;
    kropp.appendChild(rad);
  }

  if (data.qrPng) {
    const url = "data:image/png;base64," + data.qrPng;
    $("qr-bild").src = url;
    $("qr-ladda").href = url;
    $("qr-ruta").hidden = false;
    $("qr-saknas").hidden = true;
  } else {
    $("qr-ruta").hidden = true;
    $("qr-saknas").textContent =
      "Payloaden är för stor för en enda QR-kod på vald felkorrigeringsnivå. " +
      "Prova ECC L, ren Base45, eller banta datat.";
    $("qr-saknas").hidden = false;
  }

  $("kopiera-payload").onclick = () => navigator.clipboard.writeText(data.payload);
  $("resultat").hidden = false;
});

// ------------------------------------------------------------------ avkoda
async function avkoda(payload) {
  $("avkoda-fel").hidden = true;
  $("json-ut").hidden = true;
  const svar = await fetch("/api/decode", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ payload }),
  });
  const data = await svar.json();
  if (!svar.ok) {
    $("avkoda-fel").textContent = data.fel || "Något gick fel";
    $("avkoda-fel").hidden = false;
    return;
  }
  $("json-ut").textContent = data.json;
  $("json-ut").hidden = false;
}

$("avkoda-knapp").addEventListener("click", () => avkoda($("payload-in").value));

// Länkläget: /d#<base64url> — skannern öppnar sidan, payloaden ligger i
// fragmentet och lämnar aldrig webbläsaren förrän vi POST:ar den själva.
if (location.pathname.toLowerCase() === "/d" || location.hash.length > 1) {
  visaFlik("avkoda");
  if (location.hash.length > 1) {
    const frag = location.hash.slice(1);
    $("payload-in").value = frag;
    avkoda(frag);
  }
}
