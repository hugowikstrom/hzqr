"use strict";

const $ = (id) => document.getElementById(id);
const paus = (ms) => new Promise((r) => setTimeout(r, ms));
const fmtB = (n) => n.toLocaleString("sv-SE") + " byte";

async function api(vag, kropp) {
  const svar = await fetch(vag, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(kropp),
  });
  const data = await svar.json().catch(() => ({ fel: "Oläsbart svar" }));
  if (!svar.ok) throw new Error(data.fel || `HTTP ${svar.status}`);
  return data;
}

async function visaSteg(n) {
  const el = $(`steg-${n}`);
  el.hidden = false;
  await paus(50);
  el.classList.add("synlig");
  el.scrollIntoView({ behavior: "smooth", block: "start" });
}

async function korDemo() {
  $("demo-fel").hidden = true;
  $("kor-knapp").disabled = true;
  for (let n = 1; n <= 5; n++) {
    const el = $(`steg-${n}`);
    el.hidden = true;
    el.classList.remove("synlig");
  }
  try {
    // ---------------------------------------------------- steg 1: datat
    const js = await (await fetch("/exempel-35kb.json")).text();
    $("s1-byte").textContent = fmtB(js.length);
    $("s1-utdrag").textContent =
      js.split("\n").slice(0, 22).join("\n") + "\n  … och 49 ordrar till.";
    await visaSteg(1);
    await paus(1400);

    // --------------------------------------------------- steg 2: analys
    const analys = await api("/api/analys", { json: js });
    const m = analys.matt;
    $("s2-matt").textContent =
      `${m.unikaNycklar} unika nycklar upprepas ${m.nyckelforekomster} gånger ` +
      `och är ~${m.nyckelandel} % av datat. ${m.uppraknbara.length} fält är ` +
      `uppräkningsbara (t.ex. ${m.uppraknbara[0]?.falt ?? "status"}). Det är ` +
      `den redundansen som går att trolla bort.`;
    const kropp = $("s2-tabell").querySelector("tbody");
    kropp.innerHTML = "";
    for (const a of analys.alternativ) {
      const rad = document.createElement("tr");
      rad.innerHTML =
        `<td>${a.etikett}${a.rekommenderad ? ' <span class="rek">Rekommenderad</span>' : ""}</td>` +
        `<td>${a.payloadTecken ? a.payloadTecken.toLocaleString("sv-SE") + " tecken" : "—"}</td>` +
        `<td class="${a.farPlats ? "ok" : "nej"}">${a.farPlats ? `✓ version ${a.versionL}/L` : "✗ för stor"}</td>`;
      kropp.appendChild(rad);
      if (a.rekommenderad) rad.classList.add("vald-rad");
    }
    const rek = analys.alternativ.find((x) => x.rekommenderad);
    const packadB = analys.alternativ.find((x) => x.typ === "packad" && x.kodek === "B");
    $("s2-slutsats").textContent =
      rek.typ === "profil"
        ? (packadB?.farPlats
            ? `Vanlig kompression ${packadB.farPlats ? "ryms nätt och jämnt" : "räcker inte"} — men profilen vinner stort: ` +
              `dess ordbok och schema är byggda av filer i samma format, så QR-koden ` +
              `behöver bara bära det som är unikt för just den här listan. Mindre kod, mer marginal.`
            : `Rått komprimerad är listan för stor — men profilen vinner: dess ordbok och ` +
              `schema är byggda av filer i samma format, så QR-koden behöver bara bära ` +
              `det som är unikt för just den här listan.`)
        : `Rekommendationen blev ${rek.etikett}.`;
    await visaSteg(2);
    await paus(2200);

    // -------------------------------------------------- steg 3: QR-koden
    const enc = await api("/api/encode", {
      json: js, typ: rek.typ, ecc: "L",
      kodek: rek.kodek || "B", profil: rek.profil || null,
    });
    const s = enc.storlekar;
    $("s3-berattelse").textContent =
      rek.typ === "profil"
        ? `Kodningen: minifiera, schemakoda (nycklarna försvinner), komprimera ` +
          `med brotli mot profilens ordbok, Base45-koda. Kvar av ${fmtB(s.original)}:`
        : `Kodningen: minifiera, komprimera, Base45-koda. Kvar av ${fmtB(s.original)}:`;
    const kedja = [
      ["Original", s.original],
      ["Minifierad", s.minifierad],
      ["Komprimerad", s.pressad],
    ].filter(([, v]) => v !== null);
    $("s3-kedja").innerHTML = kedja
      .map(([namn, v], i) =>
        `<span class="kedjesteg${i === kedja.length - 1 ? " kedjemal" : ""}">` +
        `<strong>${fmtB(v)}</strong><br>${namn}` +
        (i ? `<br><small>${Math.round((v / s.original) * 100)} %</small>` : "") +
        `</span>` + (i < kedja.length - 1 ? '<span class="pil">→</span>' : ""))
      .join("");
    $("s3-qr").src = "data:image/png;base64," + enc.qrPng;
    await visaSteg(3);
    await paus(2600);

    // ------------------------------------------------- steg 4: avkodning
    const dec = await api("/api/decode", { payload: enc.payload });
    const identisk =
      JSON.stringify(JSON.parse(dec.json)) === JSON.stringify(JSON.parse(js));
    $("s4-resultat").innerHTML = identisk
      ? `<span class="ok">✓ Bit för bit identisk</span> — alla ${JSON.parse(js).records.length} ` +
        `ordrar tillbaka, avkodad som <em>${dec.profilNamn ? `profilen ${dec.profilNamn}` : dec.typ}</em>.`
      : `<span class="nej">✗ Skiljer sig — det här ska inte hända.</span>`;
    $("s4-utdrag").textContent = dec.json.split("\n").slice(0, 14).join("\n") + "\n…";
    await visaSteg(4);
    await paus(1600);

    await visaSteg(5);
  } catch (e) {
    $("demo-fel").textContent = String(e.message || e);
    $("demo-fel").hidden = false;
  } finally {
    $("kor-knapp").disabled = false;
  }
}

$("kor-knapp").addEventListener("click", korDemo);
$("igen-knapp").addEventListener("click", () => {
  window.scrollTo({ top: 0, behavior: "smooth" });
  korDemo();
});
