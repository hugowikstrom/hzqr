"use strict";

const $ = (id) => document.getElementById(id);

async function api(vag, metod = "GET", kropp = null) {
  const svar = await fetch(vag, {
    method: metod,
    headers: kropp ? { "Content-Type": "application/json" } : {},
    body: kropp ? JSON.stringify(kropp) : null,
  });
  const data = await svar.json().catch(() => ({ fel: t("err.unreadable") }));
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


// Alternativens rubriker byggs här, inte på servern — UI-text hör hemma i
// klienten där språkvalet bor. Servern skickar typ, kodek och profil-id.
function etikett(a) {
  const namn = t("type." + a.typ);
  if (a.typ === "packad") return `${namn} — ${a.kodek === "B" ? "brotli" : "zstd"}`;
  if (a.typ === "profil") return `${namn} ${a.etikett.replace(/^Profile /, "")}`;
  return namn;
}

// Exempelväljare: ladda ett färdigt dokument i stället för att klistra in.
// Grupperna är avsiktligt åtskilda — testdokumenten matchar katalogtyper och
// visar profilvinsten, "real" är orörda API-svar som visar hur vanlig data
// beter sig, och examples är den kurerade uppsättningen.
const GRUPPNAMN = { testdata: "exGroup.testdata", real: "exGroup.real", examples: "exGroup.examples" };

async function fyllExempel() {
  let lista;
  try { lista = await api("/api/examples"); } catch { return; }
  const v = $("exempel-val");
  const forst = v.firstElementChild;
  v.innerHTML = "";
  v.appendChild(forst);
  let grupp = null, og = null;
  for (const e of lista) {
    if (e.grupp !== grupp) {
      grupp = e.grupp;
      og = document.createElement("optgroup");
      og.label = t(GRUPPNAMN[grupp] ?? grupp);
      v.appendChild(og);
    }
    const o = document.createElement("option");
    o.value = e.namn;
    o.textContent = `${e.namn} — ${fmtB(e.byte)}`;
    og.appendChild(o);
  }
  v.onchange = async () => {
    if (!v.value) return;
    try {
      const svar = await fetch(`/api/examples/${encodeURIComponent(v.value)}`);
      $("json-in").value = JSON.stringify(await svar.json(), null, 2);
      $("analys-knapp").click();
    } catch (e) { visaFel("koda-fel", e); }
  };
}
fyllExempel();

// ----------------------------------------------------------- encode: analyze
let valt = null; // {typ, kodek?, profil?}

let senasteAnalys = null;

$("analys-knapp").addEventListener("click", async () => {
  $("koda-fel").hidden = true;
  $("analys-resultat").hidden = true;
  $("koda-val").hidden = true;
  $("resultat").hidden = true;
  valt = null;
  try { senasteAnalys = await api("/api/analys", "POST", { json: $("json-in").value }); }
  catch (e) { return visaFel("koda-fel", e); }
  ritaAnalys();
});

function ritaAnalys() {
  const r = senasteAnalys;
  if (!r) return;
  const m = r.matt;
  $("matt-rad").textContent =
    t("matt.sizes", fmtB(m.originalByte), fmtB(m.minifieradByte)) + " " +
    t("matt.keys", m.unikaNycklar, m.nyckelforekomster, m.nyckelandel) + " " +
    t("matt.values", m.varden.strangar, m.varden.tal, m.varden.boolska) +
    (m.strangEntropiBitPerTecken !== null
      ? " " + t("matt.entropy", m.strangEntropiBitPerTecken) : "") +
    (m.uppraknbara.length
      ? " " + t("matt.enums", m.uppraknbara.length, m.uppraknbara[0].falt,
                m.uppraknbara[0].unika, m.uppraknbara[0].forekomster) : "");

  const lista = $("kort-lista");
  lista.innerHTML = "";
  for (const a of r.alternativ) {
    const kort = document.createElement("div");
    kort.className = "kort" + (a.farPlats ? " ryms" : " ryms-ej");
    const matt = a.fel
      ? `<span class="nej">${a.fel}</span>`
      : `${a.payloadTecken.toLocaleString(locale())} ${t("unit.chars")} — ` +
        (a.farPlats
          ? `<span class="ok">${t("msg.fitsVersion", a.versionL, a.versionM ? `, ${a.versionM}/M` : "")}</span>`
          : `<span class="nej">${t("msg.noFit")}</span>`);
    kort.innerHTML =
      `<h3>${etikett(a)}${a.rekommenderad ? ` <span class="rek">${t("enc.recommended")}</span>` : ""}</h3>` +
      `<p class="kort-matt">${matt}</p><p class="kort-text">${t("explain." + a.typ)}</p>`;
    const knapp = document.createElement("button");
    knapp.className = "knappa";
    knapp.textContent = t("enc.select");
    knapp.disabled = !!a.fel;
    knapp.addEventListener("click", () => {
      valt = { typ: a.typ, kodek: a.kodek || "B", profil: a.profil || null };
      for (const k of lista.querySelectorAll(".kort")) k.classList.remove("vald");
      kort.classList.add("vald");
      $("lage-ruta").hidden = a.typ !== "packad";
      $("profil-ruta").hidden = a.typ !== "profil";
      if (a.typ === "profil") fyllProfilval(a.profil);
      $("koda-val").hidden = false;
      $("koda-val").scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
    kort.appendChild(knapp);
    lista.appendChild(kort);
  }
  $("analys-resultat").hidden = false;
}

// Profilval: automatiskt eller låst till ett id. Automatiskt låter servern
// mäta en kortlista ur katalogens tusen profiler och ta den minsta; låst är
// till för när man vet vilken typ datat har och vill ha förutsägbara koder
// (samma profil-id i varje tryckt kod, oavsett hur innehållet varierar).
function fyllProfilval(forvalt) {
  const v = $("profil-val");
  v.innerHTML = "";
  const auto = document.createElement("option");
  auto.value = "auto";
  auto.textContent = t("enc.profileAuto");
  v.appendChild(auto);
  for (const a of (senasteAnalys?.alternativ ?? []).filter((x) => x.typ === "profil" && !x.fel)) {
    const o = document.createElement("option");
    o.value = a.profil;
    o.textContent = `${a.profilNamn ?? a.profil} (${a.profil})` +
      (a.payloadTecken ? ` — ${a.payloadTecken} ${t("unit.chars")}` : "");
    o.selected = a.profil === forvalt;
    v.appendChild(o);
  }
  v.onchange = () => { valt.profil = v.value; };
  valt.profil = v.value;
}

// ----------------------------------------------------------- encode: build QR
const fmtB = (n) => n.toLocaleString(locale()) + " " + t("unit.bytes");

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
  $("st-payload").textContent = s.payloadTecken.toLocaleString(locale()) + " " + t("unit.chars");

  const kropp = $("passar-tabell").querySelector("tbody");
  kropp.innerHTML = "";
  for (const [ecc, version] of Object.entries(r.passar)) {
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
  $("avkoda-fel").hidden = true;
  $("json-ut").hidden = true;
  $("avkoda-typ").hidden = true;
  let r;
  try { r = await api("/api/decode", "POST", { payload }); }
  catch (e) { return visaFel("avkoda-fel", e); }
  $("avkoda-typ").textContent =
    `${t("dec.type")}: ${t("type." + r.typ) !== "type." + r.typ ? t("type." + r.typ) : r.typ}` +
    (r.kodek ? ` (${t("dec.codec")} ${r.kodek === "B" ? "brotli" : "zstd"})` : "") +
    (r.profilNamn ? ` — ${t("dec.profileWord")} ${r.profilNamn} (${r.profil})` : "") +
    (r.ordbokVersion ? `, ${t("dec.dictionary")} v${r.ordbokVersion}` : "") +
    (r.lankId ? ` — ${t("dec.record")} ${r.lankId}` : "") +
    (r.aldreFormat ? ` — ${t("dec.legacy")}` : "");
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
      `<td>${p.harJsKodek ? t("man.jsCodec") : p.harSchema ? t("man.declarative") : "—"}</td>` +
      `<td>v${p.ordbokVersion || 1}</td>`;
    const c = document.createElement("td");
    const exp = document.createElement("a");
    exp.className = "knappa";
    exp.textContent = t("man.config");
    exp.href = `/api/profiler/${p.id}/export`;
    exp.download = `profile-${p.id}.json`;
    exp.title = "Download the profile configuration (for the C++ CLI)";
    const bort = document.createElement("button");
    bort.className = "knappa farlig";
    bort.textContent = t("man.delete");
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
    pt.innerHTML = `<tr><td colspan="8" class="not">${t("man.noProfiles")}</td></tr>`;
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
    bort.textContent = t("man.delete");
    bort.addEventListener("click", async () => {
      try { await api(`/api/lankar/${l.id}`, "DELETE"); await laddaHantera(); }
      catch (e) { visaFel("p-fel", e); }
    });
    c.appendChild(bort);
    rad.appendChild(c);
    lt.appendChild(rad);
  }
  if (!lankar.length) lt.innerHTML = `<tr><td colspan="5" class="not">${t("man.noLinks")}</td></tr>`;
}

// Byt språk → rita om det som redan ritats av skript.
document.addEventListener("i18n", () => {
  if (!$("analys-resultat").hidden) ritaAnalys();
  if (!$("vy-hantera").hidden) laddaHantera().catch(() => {});
});
