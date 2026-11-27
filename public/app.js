"use strict";

const $ = (id) => document.getElementById(id);

async function api(vag, metod = "GET", kropp = null) {
  const svar = await fetch(vag, {
    method: metod,
    headers: kropp ? { "Content-Type": "application/json" } : {},
    body: kropp ? JSON.stringify(kropp) : null,
  });
  const data = await svar.json().catch(() => ({ error: t("err.unreadable") }));
  if (!svar.ok) throw new Error(data.error || `HTTP ${svar.status}`);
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

  // Bara det som faktiskt fungerar visas. Ett alternativ som inte ryms, eller
  // en profil som inte passar datat, är inte ett val — det är brus mellan de
  // val som finns. Räknas i stället upp i en rad under korten.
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
// measure a shortlist from the catalogue's thousand profiles and take the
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
  v.onchange = () => { valt.profile = v.value; };
  valt.profile = v.value;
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
    });
  } catch (e) { return visaFel("koda-error", e); }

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
  $("kopiera-payload").onclick = () => navigator.clipboard.writeText(r.payload);
  $("resultat").hidden = false;
});

// ------------------------------------------------------------------ decode
async function avkoda(payload) {
  $("avkoda-error").hidden = true;
  $("json-ut").hidden = true;
  $("avkoda-typ").hidden = true;
  let r;
  try { r = await api("/api/decode", "POST", { payload }); }
  catch (e) { return visaFel("avkoda-error", e); }
  $("avkoda-typ").textContent =
    `${t("dec.typee")}: ${t("type." + r.type) !== "type." + r.type ? t("type." + r.type) : r.type}` +
    (r.codec ? ` (${t("dec.codec")} ${r.codec === "B" ? "brotli" : "zstd"})` : "") +
    (r.profileName ? ` — ${t("dec.profileWord")} ${r.profileName} (${r.profile})` : "") +
    (r.dictVersion ? `, ${t("dec.dictionary")} v${r.dictVersion}` : "") +
    (r.linkId ? ` — ${t("dec.record")} ${r.linkId}` : "") +
    (r.legacyFormat ? ` — ${t("dec.legacy")}` : "") +
    ` — ${t(r.type === "link" ? "dec.fromServer" : "dec.selfContained")}`;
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
