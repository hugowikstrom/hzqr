"use strict";

const $ = (id) => document.getElementById(id);

async function api(vag, metod = "GET", kropp = null) {
  const svar = await fetch(vag, {
    method: metod,
    headers: kropp ? { "Content-Type": "application/json" } : {},
    body: kropp ? JSON.stringify(kropp) : null,
  });
  const data = await svar.json().catch(() => ({ error: t("err.unreadable") }));
  if (!svar.ok) {
    // Keep the whole body on the error. One case needs it: a decode that
    // failed only for want of a password answers needsCode, and the page
    // then asks for the password instead of showing a red box. Matching on
    // the message text would break the moment it is translated.
    const e = new Error(data.error || `HTTP ${svar.status}`);
    e.status = svar.status;
    e.data = data;
    throw e;
  }
  return data;
}

function visaFel(id, e) { $(id).textContent = String(e.message || e); $(id).hidden = false; }

// ------------------------------------------------------------------ tabs
function visaFlik(namn) {
  for (const v of ["koda", "avkoda", "hantera"]) {
    $(`vy-${v}`).hidden = v !== namn;
    $(`flik-${v}`).classList.toggle("aktiv", v === namn);
  }
  if (namn === "hantera") laddaHantera().catch((e) => visaFel("p-error", e));
}
for (const b of document.querySelectorAll(".flik"))
  b.addEventListener("click", () => visaFlik(b.dataset.flik));


// Option headings are built here, not on the server — UI copy belongs in the
// client where the language choice lives. The server sends type, codec and
// profile id.
function label(a) {
  const namn = t("type." + a.type);
  if (a.type === "packed") return `${namn} — ${a.codec === "B" ? "brotli" : "zstd"}`;
  if (a.type === "profile") return `${namn} ${a.label.replace(/^Profile /, "")}`;
  return namn;
}

// Example picker: load a ready-made document instead of pasting one. The
// groups are kept apart on purpose — the test documents match catalogue types
// and show what a profile buys, "real" are untouched API responses showing how
// ordinary data behaves, and examples is the curated set.
const GROUP_NAMES = { testdata: "exGroup.testdata", holdout: "exGroup.holdout",
                      real: "exGroup.real", examples: "exGroup.examples" };

async function fyllExempel() {
  let lista;
  try { lista = await api("/api/examples"); } catch { return; }
  const v = $("exempel-val");
  const forst = v.firstElementChild;
  v.innerHTML = "";
  v.appendChild(forst);
  let group = null, og = null;
  for (const e of lista) {
    if (e.group !== group) {
      group = e.group;
      og = document.createElement("optgroup");
      og.label = t(GROUP_NAMES[group] ?? group);
      v.appendChild(og);
    }
    const o = document.createElement("option");
    o.value = e.name;
    o.textContent = `${e.name} — ${fmtB(e.bytes)}`;
    og.appendChild(o);
  }
  v.onchange = async () => {
    if (!v.value) return;
    try {
      const svar = await fetch(`/api/examples/${encodeURIComponent(v.value)}`);
      $("json-in").value = JSON.stringify(await svar.json(), null, 2);
      $("analys-knapp").click();
    } catch (e) { visaFel("koda-error", e); }
  };
}
fyllExempel();

// ----------------------------------------------------------- encode: analyze
let valt = null; // {type, codec?, profile?} — the shape /api/encode wants

let senasteAnalys = null;

$("analys-knapp").addEventListener("click", async () => {
  $("koda-error").hidden = true;
  $("analys-resultat").hidden = true;
  $("koda-val").hidden = true;
  $("resultat").hidden = true;
  valt = null;
  try { senasteAnalys = await api("/api/analyze", "POST", { json: $("json-in").value }); }
  catch (e) { return visaFel("koda-error", e); }
  ritaAnalys();
});

function ritaAnalys() {
  const r = senasteAnalys;
  if (!r) return;
  const m = r.metrics;
  // Content that is not JSON has no keys and no schema, so it gets its own
  // line — and no profile cards, which the server has already left out.
  $("metrics-rad").textContent = m.kind === "text"
    ? t("metrics.text", fmtB(m.originalBytes), m.chars.toLocaleString(locale()),
        m.lines.toLocaleString(locale()), m.distinctChars) +
      (m.stringEntropyBitsPerChar !== null
        ? " " + t("metrics.entropy", m.stringEntropyBitsPerChar) : "")
    : t("metrics.sizes", fmtB(m.originalBytes), fmtB(m.minifiedBytes)) + " " +
      t("metrics.keys", m.uniqueKeys, m.keyOccurrences, m.keyShare) + " " +
      t("metrics.values", m.values.strings, m.values.tal, m.values.booleans) +
      (m.stringEntropyBitsPerChar !== null
        ? " " + t("metrics.entropy", m.stringEntropyBitsPerChar) : "") +
      (m.enumerable.length
        ? " " + t("metrics.enums", m.enumerable.length, m.enumerable[0].field,
                  m.enumerable[0].unique, m.enumerable[0].occurrences) : "");

  // Only what actually works is shown. An option that does not fit, or a
  // profile that does not suit the data, is not a choice — it is noise among
  // the choices that exist. Those are listed in one line below the cards.
  const lista = $("kort-lista");
  lista.innerHTML = "";
  const fungerar = r.options.filter((a) => a.fits && !a.error);
  const bortvalda = r.options.length - fungerar.length;
  for (const a of fungerar) {
    const kort = document.createElement("div");
    kort.className = "kort" + (a.fits ? " ryms" : " ryms-ej");
    const metrics = a.error
      ? `<span class="nej">${a.error}</span>`
      : `${a.payloadChars.toLocaleString(locale())} ${t("unit.chars")} — ` +
        (a.fits
          ? `<span class="ok">${t("msg.fitsVersion", a.versionL, a.versionM ? `, ${a.versionM}/M` : "")}</span>`
          : `<span class="nej">${t("msg.noFit")}</span>`);
    kort.innerHTML =
      `<h3>${label(a)}${a.recommended ? ` <span class="rek">${t("enc.recommended")}</span>` : ""}</h3>` +
      `<p class="kort-metrics">${metrics}</p><p class="kort-text">${t("explain." + a.type)}</p>`;
    const knapp = document.createElement("button");
    knapp.className = "knappa";
    knapp.textContent = t("enc.select");
    knapp.disabled = !!a.error;
    knapp.addEventListener("click", () => {
      valt = { type: a.type, codec: a.codec || "B", profile: a.profile || null };
      for (const k of lista.querySelectorAll(".kort")) k.classList.remove("vald");
      kort.classList.add("vald");
      $("lage-ruta").hidden = a.type !== "packed";
      $("profil-ruta").hidden = a.type !== "profile";
      if (a.type === "profile") fyllProfilval(a.profile);
      // Only a profile can demand encryption, so leaving the profile type
      // releases the lock as well as applying it.
      tillampaProfilKrav(a.type === "profile" ? valt.profile : null);
      $("koda-val").hidden = false;
      $("koda-val").scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    kort.appendChild(knapp);
    lista.appendChild(kort);
  }
  if (!fungerar.length) {
    const p = document.createElement("p");
    p.className = "fel";
    p.textContent = t("enc.noneFit");
    lista.appendChild(p);
  }
  $("bortvalda").textContent = bortvalda ? t("enc.hidden", bortvalda) : "";
  $("analys-resultat").hidden = false;
}

// Profile choice: automatic, or locked to an id. Automatic lets the server
// measure a shortlist from the catalogue's 81 profiles and take the
// smallest; locked is for when you know what type the data is and want
// predictable codes — the same profile id in every printed code, however the
// content varies.
function fyllProfilval(forvalt) {
  const v = $("profil-val");
  v.innerHTML = "";
  const auto = document.createElement("option");
  auto.value = "auto";
  auto.textContent = t("enc.profileAuto");
  v.appendChild(auto);
  for (const a of (senasteAnalys?.options ?? []).filter((x) => x.type === "profile" && !x.error)) {
    const o = document.createElement("option");
    o.value = a.profile;
    o.textContent = `${a.profileName ?? a.profile} (${a.profile})` +
      (a.payloadChars ? ` — ${a.payloadChars} ${t("unit.chars")}` : "");
    o.selected = a.profile === forvalt;
    v.appendChild(o);
  }
  v.onchange = () => { valt.profile = v.value; tillampaProfilKrav(v.value); };
  valt.profile = v.value;
}

// -------------------------------------------------------------- encryption
//
// A reglage, a password field and nothing else on the wire. The panel is
// deliberately separate from the profile controls above it, because the two
// are separate things: a profile is published and shared, a password is yours
// and belongs to this one code. The only coupling is one-directional -- a
// profile may DEMAND encryption, and then the reglage is set and locked.

// 13 characters from a 31-symbol alphabet = 64 bits, generated in the browser
// so the password never passes through the server before it is used. The
// attack analysis put the floor at 50 bits and the recommendation at 64: at 50
// a thousand GPUs need two years, at 64 a hundred thousand need three
// centuries. The alphabet drops I, L, O, 0 and 1, so a password read off
// paper cannot be mistyped into a different valid one.
const KOD_ALFABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
function nyKod() {
  const b = new Uint8Array(13 * 2);
  crypto.getRandomValues(b);
  let ut = "";
  // Rejection sampling, not modulo: 256 % 31 != 0, so modulo would make the
  // first eight symbols likelier and quietly cost entropy.
  for (const x of b) {
    if (x >= 248) continue;
    ut += KOD_ALFABET[x % 31];
    if (ut.length === 13) break;
  }
  return ut.length === 13 ? ut : nyKod();
}

// The password belongs to the PROFILE, not to the code. A pharmacy is given
// the password for `prescriptions` once and then scans all day without
// typing anything, so the reader holds one password per profile. Kept in
// localStorage, next to hzqr-lang, and never sent anywhere except as the
// `code` field of a decode the user asked for.
//
// This is also why the expensive half of the derivation is keyed on the
// profile: scrypt runs once per profile, not once per scan.
const KODLAGER = "hzqr-koder";

function sparadeKoder() {
  try { return JSON.parse(localStorage.getItem(KODLAGER) || "{}"); }
  catch { return {}; }
}
const kodFor = (profil) => sparadeKoder()[profil || "-"] || null;
function sparaKod(profil, kod) {
  try {
    const alla = sparadeKoder();
    alla[profil || "-"] = kod;
    localStorage.setItem(KODLAGER, JSON.stringify(alla));
  } catch { /* a private window simply does not remember */ }
}

let profilKrav = {};   // profile id -> meta.encryption, for the lock below

async function laddaProfilKrav() {
  try {
    for (const p of await api("/api/profiles"))
      if (p.encryption) profilKrav[p.id] = p.encryption;
  } catch { /* the panel still works; nothing is forced */ }
}
laddaProfilKrav();

function kryptoAv() { return $("krypto-suite").value === "off"; }

function ritaKrypto() {
  const suite = $("krypto-suite").value;
  const av = suite === "off";
  $("krypto-kod-rad").hidden = av;
  $("krypto-engangs-ruta").hidden = suite !== "P";
  // A password mode with an empty field gets a generated password at once.
  // Sixty-four random bits are better than anything typed, and the field
  // stays editable for whoever has been issued one already.
  if (!av && !$("krypto-kod").value.trim()) $("krypto-kod").value = nyKod();
  const f = $("krypto-varning");
  f.hidden = av;
  if (!av) f.textContent = t("crypt.explain" + suite);
  const n = $("krypto-kodnot");
  n.hidden = av;
  if (!av) {
    const kod = $("krypto-kod").value.trim();
    n.textContent = t(kod ? "crypt.noteCode" : "crypt.needCode");
    n.className = kod ? "not" : "fel";
  }
}

let senasteSuite = "off";
$("krypto-suite").addEventListener("change", () => {
  // "Readable once" is why anyone picks the one-time mode, so it starts ticked.
  if ($("krypto-suite").value === "P" && senasteSuite !== "P")
    $("krypto-engangs").checked = true;
  senasteSuite = $("krypto-suite").value;
  ritaKrypto();
});
$("krypto-kod").addEventListener("input", () => {
  const n = $("krypto-kodnot");
  const kod = $("krypto-kod").value.trim();
  n.textContent = t(kod ? "crypt.noteCode" : "crypt.needCode");
  n.className = kod ? "not" : "fel";
});
$("krypto-generera").addEventListener("click", () => {
  $("krypto-kod").value = nyKod();
  ritaKrypto();
});
$("krypto-kopiera").addEventListener("click", () =>
  navigator.clipboard.writeText($("krypto-kod").value.trim()));
document.addEventListener("i18n", ritaKrypto);

/** A profile that requires encryption sets the reglage and takes it away.
 *
 * Otherwise the profile's whole reason for existing could be defeated by
 * leaving a checkbox unticked, which is the kind of default that produces a
 * prescription printed in the clear. The server refuses it too; this is so
 * the refusal is never reached by accident.
 */
function tillampaProfilKrav(profilId) {
  const krav = profilKrav[profilId];
  const sel = $("krypto-suite");
  const ruta = $("krypto-tvang");
  if (!krav) {
    sel.disabled = false;
    ruta.hidden = true;
    return;
  }
  sel.value = krav.suite ?? "L";
  sel.disabled = true;
  ruta.textContent = t("crypt.forced");
  ruta.hidden = false;
  ritaKrypto();
}

/** What /api/encode wants, or null. */
function kryptoVal() {
  if (kryptoAv()) return null;
  // Remember it for the reader, so decoding this profile later does not ask.
  const k = $("krypto-kod").value.trim();
  if (k) sparaKod(valt?.type === "profile" ? valt.profile : null, k);
  return {
    suite: $("krypto-suite").value,
    code: $("krypto-kod").value.trim() || null,
    oneTime: $("krypto-engangs").checked,
  };
}

// ----------------------------------------------------------- encode: build QR
const fmtB = (n) => n.toLocaleString(locale()) + " " + t("unit.bytes");

$("koda-knapp").addEventListener("click", async () => {
  if (!valt) return;
  $("koda-error").hidden = true;
  $("resultat").hidden = true;
  let r;
  try {
    r = await api("/api/encode", "POST", {
      json: $("json-in").value, type: valt.type, ecc: $("ecc").value,
      codec: valt.codec, profile: valt.profile,
      mode: valt.type === "packed" ? $("lage").value : "plain",
      encrypt: kryptoVal(),
    });
  } catch (e) {
    // Two refusals are not errors but missing input: open the panel on the
    // field that is missing rather than showing a red box the user has to
    // interpret.
    if (e.data?.needsEncryption || e.data?.needsCode) {
      if (e.data.needsEncryption) {
        $("krypto-suite").value = e.data.suite ?? "L";
        tillampaProfilKrav(valt.profile);
      }
      ritaKrypto();
      $("krypto-kod").focus();
    }
    return visaFel("koda-error", e);
  }

  const s = r.sizes;
  $("st-orig").textContent = fmtB(s.original);
  $("rad-min").hidden = s.minified === null;
  if (s.minified !== null) $("st-min").textContent = fmtB(s.minified);
  $("rad-compressed").hidden = s.compressed === null;
  if (s.compressed !== null) $("st-compressed").textContent = fmtB(s.compressed);
  $("st-payload").textContent = s.payloadChars.toLocaleString(locale()) + " " + t("unit.chars");

  const kropp = $("fits-tabell").querySelector("tbody");
  kropp.innerHTML = "";
  for (const [ecc, version] of Object.entries(r.fits)) {
    const rad = document.createElement("tr");
    const far = version !== null;
    rad.innerHTML = `<td>${ecc}</td><td>${far ? "version " + version : "—"}</td>` +
      `<td class="${far ? "ok" : "nej"}">${t(far ? "msg.fitsShort" : "msg.tooLargeShort")}</td>`;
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
    $("qr-saknas").textContent = t("enc.tooLarge");
    $("qr-saknas").hidden = false;
  }
  // The receipt. The password is shown once more, from the field and not from
  // the server (which never returns it): the moment the code exists is the
  // moment to write the password down, and there is no second chance.
  const anvandKod = kryptoAv() ? "" : $("krypto-kod").value.trim();
  $("krypto-kvitto-kod").textContent = anvandKod;
  $("krypto-kvitto-kodrad").hidden = !anvandKod;
  $("krypto-kvitto-kopiera").onclick = () => navigator.clipboard.writeText(anvandKod);
  if (r.suite === "F" && !r.keyId) {
    // Suite F: no key record, so nothing to revoke and no id to show.
    $("krypto-kvitto").textContent = t("crypt.receiptFree");
    $("krypto-kvitto-varning").textContent = t("crypt.noteCode");
    $("krypto-aterkalla").hidden = true;
    $("krypto-aterkallat").hidden = true;
    $("krypto-resultat").hidden = false;
  } else if (r.keyId) {
    $("krypto-aterkalla").hidden = false;
    $("krypto-kvitto").textContent = t("crypt.receipt", r.keyId, r.suite);
    $("krypto-kvitto-varning").textContent =
      t("crypt.noteCode") + (r.oneTime ? " " + t("crypt.receiptOneTime") : "") +
      // The label is kept unless it costs a QR version; say which happened.
      (r.markerDropped === "smaller-version"
         ? " " + t("crypt.markerSmaller", r.markerVersions.marked, r.markerVersions.bare)
       : r.markerDropped === "only-way-to-fit" ? " " + t("crypt.markerOnlyWay")
       : r.markerDropped === "requested" ? " " + t("crypt.markerRequested")
       : "");
    $("krypto-aterkallat").hidden = true;
    $("krypto-aterkalla").disabled = false;
    $("krypto-aterkalla").onclick = async () => {
      try {
        await api(`/api/keys/${r.keyId}`, "DELETE");
        $("krypto-aterkallat").textContent = t("crypt.revoked");
        $("krypto-aterkallat").hidden = false;
        $("krypto-aterkalla").disabled = true;
      } catch (e) { visaFel("koda-error", e); }
    };
    $("krypto-resultat").hidden = false;
  } else {
    $("krypto-resultat").hidden = true;
  }
  $("kopiera-payload").onclick = () => navigator.clipboard.writeText(r.payload);
  $("resultat").hidden = false;
});

// ------------------------------------------------------------------ decode
async function avkoda(payload, code = null, sparad = false) {
  $("avkoda-error").hidden = true;
  $("json-ut").hidden = true;
  $("avkoda-typ").hidden = true;
  let r;
  try { r = await api("/api/decode", "POST", { payload, code }); }
  catch (e) {
    // needsCode is the server saying "this is encrypted and I cannot help".
    // Before asking, try the password this reader already holds for that
    // profile -- which is the normal case, because a password is issued per
    // profile and entered once.
    if (e.data?.needsCode && !sparad) {
      const sparadKod = kodFor(e.data.profile);
      if (sparadKod) return avkoda(payload, sparadKod, true);
    }
    if (e.data?.needsCode) {
      $("avkoda-kod-text").textContent = e.data.keyId
        ? t("crypt.askCode", e.data.keyId)
        : t("crypt.askCodeFree");
      $("avkoda-kod-ruta").hidden = false;
      $("avkoda-kod-knapp").onclick = () => {
        const kod = $("avkoda-kod").value.trim() || null;
        if (kod) sparaKod(e.data.profile, kod);
        avkoda(payload, kod, true);
      };
      $("avkoda-kod").focus();
      return;
    }
    if (e.data?.wrongCodeOrCorrupt) {
      $("avkoda-kod-ruta").hidden = false;
      $("avkoda-kod-knapp").onclick = () =>
        avkoda(payload, $("avkoda-kod").value.trim() || null);
      return visaFel("avkoda-error", t("scan.wrongCode"));
    }
    if (e.data?.keyMissing) {
      $("avkoda-kod-ruta").hidden = true;
      return visaFel("avkoda-error", t("crypt.noKey", e.data.keyId));
    }
    return visaFel("avkoda-error", e);
  }
  $("avkoda-kod-ruta").hidden = true;
  if (sparad && code) {
    $("avkoda-sparad").textContent = t("crypt.remembered");
    $("avkoda-sparad").hidden = false;
  } else {
    $("avkoda-sparad").hidden = true;
  }
  $("avkoda-typ").textContent =
    `${t("dec.type")}: ${t("type." + r.type) !== "type." + r.type ? t("type." + r.type) : r.type}` +
    (r.codec ? ` (${t("dec.codec")} ${r.codec === "B" ? "brotli" : "zstd"})` : "") +
    (r.profileName ? ` — ${t("dec.profileWord")} ${r.profileName} (${r.profile})` : "") +
    (r.dictVersion ? `, ${t("dec.dictionary")} v${r.dictVersion}` : "") +
    (r.linkId ? ` — ${t("dec.record")} ${r.linkId}` : "") +
    (r.keyId ? ` — ${t("crypt.decKey")} ${r.keyId} (${r.suite})` : "") +
    (r.legacyFormat ? ` — ${t("dec.legacy")}` : "") +
    (r.possiblyEncrypted ? ` — ${t("dec.possiblyEncrypted", r.possibleKeyId)}` : "") +
    ` — ${t(r.type === "link" ? "dec.fromServer"
            : r.type !== "encrypted" ? "dec.selfContained"
            : r.suite === "F" ? "crypt.decNoteFree" : "crypt.decNote")}`;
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
  $("p-error").hidden = true;
  $("p-ok").hidden = true;
  const schemaVal = $("p-schema").value;
  let schema = "auto";
  if (schemaVal === "av") schema = null;
  if (schemaVal === "egen") {
    try { schema = JSON.parse($("p-schemajson").value); }
    catch (e) { return visaFel("p-error", new Error(`The schema is not valid JSON: ${e.message}`)); }
  }
  try {
    const r = await api("/api/profiles", "POST", {
      name: $("p-namn").value, codec: $("p-kodek").value,
      samples: provFiler, schema,
      jsCodec: $("p-jskodek").value.trim() || null,
    });
    $("p-ok").textContent = `Profile ${r.name} created with id ${r.id} — ` +
      `average payload ${fmtB(r.estimatedPayload)} on its own samples` +
      (r.schema ? ", schema suggested and validated" : "") +
      (r.hasJsCodec ? ", JS codec test-run" : "") + ".";
    $("p-ok").hidden = false;
    await laddaHantera();
  } catch (e) { visaFel("p-error", e); }
});

$("u-utoka").addEventListener("click", async () => {
  $("p-error").hidden = true;
  $("p-ok").hidden = true;
  const id = $("u-profil").value;
  if (!id) return visaFel("p-error", new Error("No profile selected"));
  if (!utokaFiler.length) return visaFel("p-error", new Error("Pick at least one new sample file"));
  try {
    const r = await api(`/api/profiles/${id}/extend`, "POST", { samples: utokaFiler });
    $("p-ok").textContent = `Profile ${r.name} extended to dictionary version ` +
      `${r.dictVersion} (${r.sampleCount} samples total, average payload ` +
      `${fmtB(r.estimatedPayload)}). Older versions are kept — printed codes keep working.`;
    $("p-ok").hidden = false;
    $("u-filer").value = "";
    utokaFiler = [];
    $("u-filinfo").textContent = "";
    await laddaHantera();
  } catch (e) { visaFel("p-error", e); }
});

async function laddaHantera() {
  const [profiler, lankar] = await Promise.all([api("/api/profiles"), api("/api/links")]);

  const pt = $("profil-tabell").querySelector("tbody");
  pt.innerHTML = "";
  const val = $("u-profil");
  val.innerHTML = "";
  for (const p of profiler) {
    const rad = document.createElement("tr");
    rad.innerHTML =
      `<td><code>${p.id}</code></td><td>${p.name}</td>` +
      `<td>${p.codec === "B" ? "brotli" : "zstd"}</td><td>${p.sampleCount}</td>` +
      `<td>${p.estimatedPayload ? fmtB(p.estimatedPayload) : "—"}</td>` +
      `<td>${p.hasJsCodec ? t("man.jsCodec") : p.hasSchema ? t("man.declarative") : "—"}</td>` +
      `<td>v${p.dictVersion || 1}</td>`;
    const c = document.createElement("td");
    const exp = document.createElement("a");
    exp.className = "knappa";
    exp.textContent = t("man.config");
    exp.href = `/api/profiles/${p.id}/export`;
    exp.download = `profile-${p.id}.json`;
    exp.title = "Download the profile configuration (for the C++ CLI)";
    const bort = document.createElement("button");
    bort.className = "knappa farlig";
    bort.textContent = t("man.delete");
    bort.addEventListener("click", async () => {
      try { await api(`/api/profiles/${p.id}`, "DELETE"); await laddaHantera(); }
      catch (e) { visaFel("p-error", e); }
    });
    c.append(exp, " ", bort);
    rad.appendChild(c);
    pt.appendChild(rad);

    const o = document.createElement("option");
    o.value = p.id;
    o.textContent = `${p.name} (${p.id}, v${p.dictVersion || 1})`;
    val.appendChild(o);
  }
  if (!profiler.length) {
    pt.innerHTML = `<tr><td colspan="8" class="not">${t("man.noProfiles")}</td></tr>`;
    val.innerHTML = '<option value="">— none —</option>';
  }

  const lt = $("lank-tabell").querySelector("tbody");
  lt.innerHTML = "";
  for (const l of lankar) {
    const rad = document.createElement("tr");
    rad.innerHTML =
      `<td><a href="/r/${l.id}" target="_blank"><code>${l.id}</code></a></td>` +
      `<td>${(l.created || "").slice(0, 16).replace("T", " ")}</td>` +
      `<td>${fmtB(l.bytes)}</td><td>${l.hits}</td>`;
    const c = document.createElement("td");
    const bort = document.createElement("button");
    bort.className = "knappa farlig";
    bort.textContent = t("man.delete");
    bort.addEventListener("click", async () => {
      try { await api(`/api/links/${l.id}`, "DELETE"); await laddaHantera(); }
      catch (e) { visaFel("p-error", e); }
    });
    c.appendChild(bort);
    rad.appendChild(c);
    lt.appendChild(rad);
  }
  if (!lankar.length) lt.innerHTML = `<tr><td colspan="5" class="not">${t("man.noLinks")}</td></tr>`;
}

// Language changed -> redraw whatever the scripts have already rendered.
document.addEventListener("i18n", () => {
  if (!$("analys-resultat").hidden) ritaAnalys();
  if (!$("vy-hantera").hidden) laddaHantera().catch(() => {});
});
