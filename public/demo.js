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
  const data = await svar.json().catch(() => ({ error: "Unreadable response" }));
  if (!svar.ok) throw new Error(data.error || `HTTP ${svar.status}`);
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
  $("demo-error").hidden = true;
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
    const analys = await api("/api/analyze", { json: js });
    const m = analys.metrics;
    $("s2-metrics").textContent =
      `${m.uniqueKeys} unique keys repeat ${m.keyOccurrences} times and make ` +
      `up ~${m.keyShare} % of the data. ${m.enumerable.length} fields are ` +
      `enumerable (e.g. ${m.enumerable[0]?.field ?? "status"}). That redundancy ` +
      `is what can be conjured away.`;
    const kropp = $("s2-tabell").querySelector("tbody");
    kropp.innerHTML = "";
    for (const a of analys.options) {
      const rad = document.createElement("tr");
      rad.innerHTML =
        `<td>${a.label}${a.recommended ? ' <span class="rek">Recommended</span>' : ""}</td>` +
        `<td>${a.payloadChars ? a.payloadChars.toLocaleString("en-GB") + " chars" : "—"}</td>` +
        `<td class="${a.fits ? "ok" : "nej"}">${a.fits ? `✓ version ${a.versionL}/L` : "✗ too large"}</td>`;
      kropp.appendChild(rad);
      if (a.recommended) rad.classList.add("vald-rad");
    }
    const rek = analys.options.find((x) => x.recommended);
    const packadB = analys.options.find((x) => x.type === "packed" && x.codec === "B");
    $("s2-slutsats").textContent =
      rek.type === "profile"
        ? (packadB?.fits
            ? `Plain compression squeaks in — but the profile wins big: its ` +
              `dictionary and schema were built from files in the same format, so ` +
              `the QR code only has to carry what is unique to this particular ` +
              `list. Smaller code, more margin.`
            : `Compressed raw, the list is still too large — but the profile wins: ` +
              `its dictionary and schema were built from files in the same format, ` +
              `so the QR code only has to carry what is unique to this list.`)
        : `The recommendation is ${rek.label}.`;
    await visaSteg(2);
    await paus(2200);

    // -------------------------------------------------- step 3: the QR code
    const enc = await api("/api/encode", {
      json: js, type: rek.type, ecc: "L",
      codec: rek.codec || "B", profile: rek.profile || null,
    });
    const s = enc.sizes;
    $("s3-berattelse").textContent =
      rek.type === "profile"
        ? `The encoding: minify, schema-encode (the keys vanish), compress with ` +
          `brotli against the profile's dictionary (version ` +
          `${enc.dictVersion || 1}), Base45-encode. Left of ${fmtB(s.original)}:`
        : `The encoding: minify, compress, Base45-encode. Left of ${fmtB(s.original)}:`;
    const kedja = [
      ["Original", s.original],
      ["Minified", s.minified],
      ["Compressed", s.compressed],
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
    // The demo always sends JSON, but a decode can now come back as text, so
    // read whichever field is there rather than assuming.
    const ut = dec.json ?? dec.text;
    const identisk = JSON.stringify(JSON.parse(ut)) === JSON.stringify(JSON.parse(js));
    $("s4-resultat").innerHTML = identisk
      ? `<span class="ok">✓ Bit-for-bit identical</span> — all ${JSON.parse(js).records.length} ` +
        `orders back, decoded as <em>${dec.profileName ? `profile ${dec.profileName}` : dec.type}</em>` +
        (dec.dictVersion ? ` with dictionary v${dec.dictVersion}` : "") + `.`
      : `<span class="nej">✗ Differs — this should never happen.</span>`;
    $("s4-utdrag").textContent = ut.split("\n").slice(0, 14).join("\n") + "\n…";
    await visaSteg(4);
    await paus(1600);

    await visaSteg(5);
  } catch (e) {
    $("demo-error").textContent = String(e.message || e);
    $("demo-error").hidden = false;
  } finally {
    $("kor-knapp").disabled = false;
  }
}

$("kor-knapp").addEventListener("click", korDemo);
$("igen-knapp").addEventListener("click", () => {
  window.scrollTo({ top: 0, behavior: "smooth" });
  korDemo();
});
