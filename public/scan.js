"use strict";

// Mobile scanner: camera (or a picked photo) -> QR text -> POST /api/decode.
// Uses the native BarcodeDetector when the browser has one (Chrome on
// Android), with the vendored jsQR as the fallback (iOS Safari and others).

const $ = (id) => document.getElementById(id);
const video = $("video");
const kanvas = document.createElement("canvas");
const ctx = kanvas.getContext("2d", { willReadFrequently: true });

let stream = null;
let aktiv = false;
let detektor = null;
if ("BarcodeDetector" in window) {
  try { detektor = new BarcodeDetector({ formats: ["qr_code"] }); } catch { detektor = null; }
}

function status(text) {
  $("skan-status").textContent = text || "";
  $("skan-status").hidden = !text;
}
function error(e) {
  $("skan-error").textContent = String(e.message || e);
  $("skan-error").hidden = false;
}

// ------------------------------------------------------------------ camera
async function startaKamera() {
  $("skan-error").hidden = true;
  $("traff").hidden = true;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 } },
      audio: false,
    });
  } catch (e) {
    return error(new Error(t("scan.noCamera", e.name || e.message)));
  }
  video.srcObject = stream;
  video.hidden = false;
  $("sikte").hidden = false;
  $("start-ruta").hidden = true;
  $("stopp-knapp").hidden = false;
  $("klistra-ruta").hidden = true;
  await video.play();
  aktiv = true;
  status(t(detektor ? "scan.native" : "scan.scanning"));
  loop();
}

function stoppaKamera() {
  aktiv = false;
  $("stopp-knapp").hidden = true;
  $("klistra-ruta").hidden = false;
  if (stream) { for (const t of stream.getTracks()) t.stop(); stream = null; }
  video.hidden = true;
  $("sikte").hidden = true;
}

async function loop() {
  while (aktiv) {
    try {
      const text = await lasEnRuta();
      if (text) { traff(text); return; }
    } catch { /* en misslyckad ruta är ingen nyhet — fortsätt */ }
    await new Promise((r) => setTimeout(r, 120));
  }
}

async function lasEnRuta() {
  if (!video.videoWidth) return null;
  if (detektor) {
    const koder = await detektor.detect(video);
    return koder.length ? koder[0].rawValue : null;
  }
  // jsQR wants ImageData; downscale big frames to keep the scan loop snappy.
  const skala = Math.min(1, 800 / video.videoWidth);
  kanvas.width = Math.round(video.videoWidth * skala);
  kanvas.height = Math.round(video.videoHeight * skala);
  ctx.drawImage(video, 0, 0, kanvas.width, kanvas.height);
  const bild = ctx.getImageData(0, 0, kanvas.width, kanvas.height);
  const kod = jsQR(bild.data, bild.width, bild.height, { inversionAttempts: "dontInvert" });
  return kod ? kod.data : null;
}

// ------------------------------------------------------------- photo fallback
$("fil-in").addEventListener("change", async () => {
  $("skan-error").hidden = true;
  const fil = $("fil-in").files[0];
  if (!fil) return;
  status(t("scan.reading"));
  try {
    const bitmap = await createImageBitmap(fil);
    // Try a few sizes — tiny or huge photos both trip up the detector.
    for (const mal of [1000, 1600, 600]) {
      const skala = Math.min(1, mal / bitmap.width);
      kanvas.width = Math.round(bitmap.width * skala);
      kanvas.height = Math.round(bitmap.height * skala);
      ctx.drawImage(bitmap, 0, 0, kanvas.width, kanvas.height);
      const bild = ctx.getImageData(0, 0, kanvas.width, kanvas.height);
      const kod = jsQR(bild.data, bild.width, bild.height);
      if (kod) { traff(kod.data); return; }
    }
    status("");
    error(new Error(t("scan.notFound")));
  } catch (e) { status(""); error(e); }
  $("fil-in").value = "";
});

// ------------------------------------------------------------------ result
async function traff(text) {
  stoppaKamera();
  $("start-ruta").hidden = false;
  $("skan-error").hidden = true;
  if (navigator.vibrate) navigator.vibrate(80);
  status(t("scan.decoding"));
  let r;
  try {
    const svar = await fetch("/api/decode", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ payload: text }),
    });
    r = await svar.json();
    if (!svar.ok) throw new Error(r.error || `HTTP ${svar.status}`);
  } catch (e) {
    status("");
    error(new Error(t("scan.decodeFailed", e.message)));
    $("traff-typ").textContent = t("scan.rawText");
    $("traff-json").textContent = text;
    $("traff").hidden = false;
    return;
  }
  status("");
  $("traff-typ").textContent =
    `✓ ${t("type." + r.type) !== "type." + r.type ? t("type." + r.type) : r.type}` +
    (r.kodek ? ` (${r.kodek === "B" ? "brotli" : "zstd"})` : "") +
    (r.profileName ? ` — ${t("dec.profileWord")} ${r.profileName} (${r.profil})` : "") +
    (r.dictVersion ? `, ${t("dec.dictionary")} v${r.dictVersion}` : "") +
    (r.legacyFormat ? ` — ${t("dec.legacy")}` : "") +
    ` — ${t(r.type === "link" ? "dec.fromServer" : "dec.localOnly")}`;
  $("traff-json").textContent = r.json ?? r.text;
  $("traff").hidden = false;
  $("traff").scrollIntoView({ behavior: "smooth", block: "start" });
}

$("kopiera-knapp").addEventListener("click", () =>
  navigator.clipboard.writeText($("traff-json").textContent));
$("igen-knapp").addEventListener("click", () => {
  $("traff").hidden = true;
  $("start-ruta").hidden = true;
  startaKamera();
});
$("start-knapp").addEventListener("click", startaKamera);
$("stopp-knapp").addEventListener("click", () => {
  stoppaKamera();
  $("start-ruta").hidden = false;
  status("");
});

// Pasting is an equal way in, not an emergency exit: often you already have
// the text from another scanner and just want it unpacked.
$("klistra-knapp").addEventListener("click", () => {
  const v = $("payload-in").value.trim();
  if (v) traff(v);
});

// Share only appears where the browser supports it — on mobile it is the
// natural way onward into another app.
if (navigator.share) {
  $("dela-knapp").hidden = false;
  $("dela-knapp").addEventListener("click", () =>
    navigator.share({ title: "hzQR", text: $("traff-json").textContent }).catch(() => {}));
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { stoppaKamera(); $("start-ruta").hidden = false; }
});
