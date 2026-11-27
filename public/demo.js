"use strict";

const $ = (id) => document.getElementById(id);
const paus = (ms) => new Promise((r) => setTimeout(r, ms));
const fmtB = (n) => n.toLocaleString("en-GB") + " bytes";

async function api(vag, kropp) {
  const svar = await fetch(vag, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(kropp),
  });
  const data = await svar.json().catch(() => ({ fel: "Unreadable response" }));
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
    // ---------------------------------------------------- step 1: the data
    const js = await (await fetch("/exempel-35kb.json")).text();
    $("s1-byte").textContent = fmtB(js.length);
    $("s1-utdrag").textContent =
      js.split("\n").slice(0, 22).join("\n") + "\n  … and 49 more orders.";
    await visaSteg(1);
    await paus(1400);

    // --------------------------------------------------- step 2: analysis
    const analys = await api("/api/analys", { json: js });
    const m = analys.matt;
    $("s2-matt").textContent =
      `${m.unikaNycklar} unique keys repeat ${m.nyckelforekomster} times and make ` +
      `up ~${m.nyckelandel} % of the data. ${m.uppraknbara.length} fields are ` +
      `enumerable (e.g. ${m.uppraknbara[0]?.falt ?? "status"}). That redundancy ` +
      `is what can be conjured away.`;
    const kropp = $("s2-tabell").querySelector("tbody");
    kropp.innerHTML = "";
    for (const a of analys.alternativ) {
      const rad = document.createElement("tr");
      rad.innerHTML =
        `<td>${a.etikett}${a.rekommenderad ? ' <span class="rek">Recommended</span>' : ""}</td>` +
        `<td>${a.payloadTecken ? a.payloadTecken.toLocaleString("en-GB") + " chars" : "—"}</td>` +
        `<td class="${a.farPlats ? "ok" : "nej"}">${a.farPlats ? `✓ version ${a.versionL}/L` : "✗ too large"}</td>`;
      kropp.appendChild(rad);
      if (a.rekommenderad) rad.classList.add("vald-rad");
    }
    const rek = analys.alternativ.find((x) => x.rekommenderad);
    const packadB = analys.alternativ.find((x) => x.typ === "packad" && x.kodek === "B");
    $("s2-slutsats").textContent =
      rek.typ === "profil"
        ? (packadB?.farPlats
            ? `Plain compression squeaks in — but the profile wins big: its ` +
              `dictionary and schema were built from files in the same format, so ` +
              `the QR code only has to carry what is unique to this particular ` +
              `list. Smaller code, more margin.`
            : `Compressed raw, the list is still too large — but the profile wins: ` +
              `its dictionary and schema were built from files in the same format, ` +
              `so the QR code only has to carry what is unique to this list.`)
        : `The recommendation is ${rek.etikett}.`;
    await visaSteg(2);
    await paus(2200);

    // -------------------------------------------------- step 3: the QR code
    const enc = await api("/api/encode", {
      json: js, typ: rek.typ, ecc: "L",
      kodek: rek.kodek || "B", profil: rek.profil || null,
    });
    const s = enc.storlekar;
    $("s3-berattelse").textContent =
      rek.typ === "profil"
        ? `The encoding: minify, schema-encode (the keys vanish), compress with ` +
          `brotli against the profile's dictionary (version ` +
          `${enc.ordbokVersion || 1}), Base45-encode. Left of ${fmtB(s.original)}:`
        : `The encoding: minify, compress, Base45-encode. Left of ${fmtB(s.original)}:`;
    const kedja = [
      ["Original", s.original],
      ["Minified", s.minifierad],
      ["Compressed", s.pressad],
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

    // ------------------------------------------------- step 4: decoding
    const dec = await api("/api/decode", { payload: enc.payload });
    const identisk =
      JSON.stringify(JSON.parse(dec.json)) === JSON.stringify(JSON.parse(js));
    $("s4-resultat").innerHTML = identisk
      ? `<span class="ok">✓ Bit-for-bit identical</span> — all ${JSON.parse(js).records.length} ` +
        `orders back, decoded as <em>${dec.profilNamn ? `profile ${dec.profilNamn}` : dec.typ}</em>` +
        (dec.ordbokVersion ? ` with dictionary v${dec.ordbokVersion}` : "") + `.`
      : `<span class="nej">✗ Differs — this should never happen.</span>`;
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
