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

// A QR code in byte mode (codecs/FORMAT.md) is bytes, not text: its first
// byte is 0x80 or above, which no hZqr text payload starts with. It travels
// through this file as BIN + base64 and is sent to the server as `binary`.
const BIN = "\u0000hzqr-bin:";
let binarSedd = false;
function nyttolast(kod) {
  const b = kod.binaryData;
  if (!b || !b.length || b[0] < 0x80) return kod.data;
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return BIN + btoa(s);
}
// What a string looks like when a detector decoded such bytes as text.
const arOmkodad = (s) => !s || s.includes("\uFFFD") || s.charCodeAt(0) >= 0x80;
if ("BarcodeDetector" in window) {
  try { detektor = new BarcodeDetector({ formats: ["qr_code"] }); } catch { detektor = null; }
}

// What a read looked like, for the site's log: sizes, attempts and which
// remedy found the code. Never the code's text -- only its length and the
// five characters of header that say which kind it is.
function logga(event, falt = {}) {
  try {
    fetch("/api/log", { method: "POST", keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event, page: "scan", detector: !!detektor, ...falt }) }).catch(() => {});
  } catch { /* logging must never break a scan */ }
}
const huvud = (text) => (/^HZ1:[A-Z]/.exec(text) ?? [/^https?:/i.test(text) ? "url" : "other"])[0];
let kameraStart = 0, senastVariant = "";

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
    logga("scan-camera-error", { message: e.name || e.message });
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
  kameraStart = Date.now();
  status(t(detektor ? "scan.native" : "scan.scanning"));
  loop();
}

function stoppaKamera(avbruten = false) {
  if (avbruten && aktiv)
    logga("scan-stopped", { source: "camera", attempts: forsok, ms: Date.now() - kameraStart,
                            width: video.videoWidth, height: video.videoHeight });
  aktiv = false;
  $("stopp-knapp").hidden = true;
  $("klistra-ruta").hidden = false;
  if (stream) { for (const t of stream.getTracks()) t.stop(); stream = null; }
  video.hidden = true;
  $("sikte").hidden = true;
}

// ------------------------------------------------------ reading many frames
//
// One photo of a QR code is one opinion. A frame can be blurred by a hand
// that moved, speckled because the light was poor, or half in shadow — and
// the next frame usually fails differently. So the scanner keeps reading, and
// on each frame tries a different remedy, cycling through them until one
// produces a decode:
//
//   plain            the frame as it came, which is what usually works
//   averaged         several frames averaged, then cleaned — see below
//   contrast         histogram stretched, for a dim or washed-out frame
//   denoised         3x3 median then stretched, for a speckled frame
//   otsu             hard global threshold, for a soft or out-of-focus frame
//   adaptive         local threshold, for a code lit unevenly or in shadow
//
// Cycling rather than trying all six on every frame keeps the loop responsive:
// each pass costs about one variant, and over a second of video every remedy
// has been tried several times on several different frames.
//
// The averaged variant is the one that genuinely needs more than one photo,
// and it is measurably the strongest. Across 12 synthetic cases where NO
// single frame could be read (Gaussian noise, sigma 70 to 120), averaging
// plus a median plus a stretch read the code in all 12; averaging alone
// managed 5. So the average is always cleaned before it is handed to the
// decoder, and the history is six frames deep because six beat four.
const VARIANTER = ["plain", "averaged", "contrast", "denoised", "otsu", "adaptive"];
const HISTORIK = 6;          // frames kept for averaging
const RORELSEGRANS = 12;     // mean luma difference above which frames differ

let historik = [];
let varianten = 0;
let forsok = 0;

function nollstallLasning() { historik = []; varianten = 0; forsok = 0; }

async function loop() {
  nollstallLasning();
  while (aktiv) {
    try {
      const text = await lasEnRuta();
      if (text) {
        logga("scan-hit", { source: "camera", variant: senastVariant, attempts: forsok,
                            ms: Date.now() - kameraStart, width: video.videoWidth,
                            height: video.videoHeight, chars: text.length, prefix: huvud(text) });
        traff(text); return;
      }
    } catch { /* a frame that fails to read is not news — keep going */ }
    // Tell the user it is working rather than stuck. The count is the point:
    // scanning a difficult code is supposed to take several frames.
    if (forsok > 6 && forsok % 3 === 0)
      status(t("scan.trying", forsok, t("scan.v." + VARIANTER[varianten % VARIANTER.length])));
    await new Promise((r) => setTimeout(r, 60));
  }
}

/** Grab the current video frame as a luma plane, downscaled for speed. */
function fangaRuta() {
  const skala = Math.min(1, 800 / video.videoWidth);
  kanvas.width = Math.round(video.videoWidth * skala);
  kanvas.height = Math.round(video.videoHeight * skala);
  ctx.drawImage(video, 0, 0, kanvas.width, kanvas.height);
  const bild = ctx.getImageData(0, 0, kanvas.width, kanvas.height);
  return { luma: hzImg.toLuma(bild), width: kanvas.width, height: kanvas.height };
}

/** Apply one remedy. Returns null when this variant has nothing to work on. */
function berakna(namn, luma, width, height) {
  switch (namn) {
    case "plain":
      return luma;
    case "averaged": {
      // Only meaningful once several frames have arrived AND the camera held
      // still — averaging a moving scene smears the code into mush.
      if (historik.length < 2) return null;
      const snitt = hzImg.averageFrames(historik);
      return hzImg.contrastStretch(hzImg.median3(snitt, width, height));
    }
    case "contrast":
      return hzImg.contrastStretch(luma);
    case "denoised":
      return hzImg.contrastStretch(hzImg.median3(luma, width, height));
    case "otsu":
      return hzImg.binarize(luma, hzImg.otsuThreshold(luma));
    case "adaptive":
      return hzImg.adaptiveThreshold(luma, width, height);
    default:
      return null;
  }
}

async function lasEnRuta() {
  if (!video.videoWidth) return null;

  // The browser's own detector is both faster and better than anything here,
  // so it always gets the untouched frame first.
  if (detektor) {
    const koder = await detektor.detect(video);
    // The native detector hands over a string. A byte-mode symbol has been
    // re-encoded by then and cannot be recovered, so such a hit is left to
    // jsQR below, which keeps the bytes.
    if (koder.length && !arOmkodad(koder[0].rawValue)) { senastVariant = "native"; return koder[0].rawValue; }
    if (koder.length) binarSedd = true;
  }

  const { luma, width, height } = fangaRuta();
  forsok++;

  // Keep a short history for averaging, but only of frames that match — a
  // frame taken while the phone moved belongs to a different picture.
  if (historik.length && hzImg.frameDistance(historik[historik.length - 1], luma) > RORELSEGRANS)
    historik = [];
  historik.push(luma);
  if (historik.length > HISTORIK) historik.shift();

  // With a native detector present, jsQR is only here to rescue the frames it
  // could not read — so skip the plain variant, which it has already seen.
  const namn = VARIANTER[varianten++ % VARIANTER.length];
  if (detektor && namn === "plain" && !binarSedd) return null;

  const bearbetad = berakna(namn, luma, width, height);
  if (!bearbetad) return null;
  const kod = jsQR(hzImg.fromLuma(bearbetad, width, height).data, width, height,
                   { inversionAttempts: "attemptBoth" });
  senastVariant = namn;
  return kod ? nyttolast(kod) : null;
}

// ------------------------------------------------------------- photo fallback
$("fil-in").addEventListener("change", async () => {
  $("skan-error").hidden = true;
  $("traff").hidden = true;        // an earlier result must not sit under a new miss
  const fil = $("fil-in").files[0];
  if (!fil) return;
  status(t("scan.reading"));
  try {
    const t0 = Date.now();
    const bitmap = await createImageBitmap(fil);
    const bild = { source: "photo", width: bitmap.width, height: bitmap.height,
                   fileBytes: fil.size, fileType: fil.type };
    // A still photo has no time pressure, so be exhaustive: every remedy at
    // every size. There is only one frame, so no averaging — the variants
    // that clean up a single image do the work instead.
    const storlekar = [1000, 1600, 700, 2200];
    const varianter = ["plain", "contrast", "denoised", "otsu", "adaptive"];
    let n = 0;
    for (const mal of storlekar) {
      const skala = Math.min(1, mal / bitmap.width);
      kanvas.width = Math.round(bitmap.width * skala);
      kanvas.height = Math.round(bitmap.height * skala);
      ctx.drawImage(bitmap, 0, 0, kanvas.width, kanvas.height);
      const luma = hzImg.toLuma(ctx.getImageData(0, 0, kanvas.width, kanvas.height));
      for (const v of varianter) {
        status(t("scan.trying", ++n, t("scan.v." + v)));
        // Yield between attempts: the median and adaptive passes are heavy
        // enough to freeze the status line on a phone otherwise.
        await new Promise((r) => setTimeout(r, 0));
        const b = berakna(v, luma, kanvas.width, kanvas.height);
        if (!b) continue;
        const kod = jsQR(hzImg.fromLuma(b, kanvas.width, kanvas.height).data,
                         kanvas.width, kanvas.height, { inversionAttempts: "attemptBoth" });
        if (kod) {
          logga("scan-hit", { ...bild, variant: `${v}@${mal}`, attempts: n, ms: Date.now() - t0,
                              chars: kod.data.length, prefix: huvud(nyttolast(kod)) });
          traff(nyttolast(kod)); return;
        }
      }
    }
    status("");
    logga("scan-miss", { ...bild, attempts: n, ms: Date.now() - t0 });
    error(new Error(t("scan.notFound")));
  } catch (e) {
    logga("scan-miss", { source: "photo", fileBytes: fil.size, fileType: fil.type,
                         message: e.name || e.message });
    status(""); error(e);
  }
  $("fil-in").value = "";
});

// ------------------------------------------------------------------ result
// Nothing is remembered: every encrypted code asks for its password, so the
// scanner shows what it is there to show. See app.js for the reasoning.
try { localStorage.removeItem("hzqr-koder"); } catch { /* private window */ }

async function traff(text, code = null) {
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
      body: JSON.stringify(text.startsWith(BIN) ? { binary: text.slice(BIN.length), code }
                                                : { payload: text, code }),
    });
    r = await svar.json();
    if (!svar.ok) {
      // An encrypted code is not a failed scan. Ask for the password here --
      // on a phone, in front of the symbol -- rather than reporting an error
      // and throwing away a scan that took effort to get.
      if (r.needsCode || r.wrongCodeOrCorrupt || r.wrongCode || r.assistLocked) {
        status("");
        fragaKod(text, r);
        return;
      }
      throw new Error(r.keyMissing ? t("crypt.noKey", r.keyId)
                                   : r.error || `HTTP ${svar.status}`);
    }
  } catch (e) {
    status("");
    error(new Error(t("scan.decodeFailed", e.message)));
    $("traff-typ").textContent = t("scan.rawText");
    $("traff-json").textContent = text;
    $("traff").hidden = false;
    return;
  }
  status("");
  $("kod-ruta").hidden = true;
  $("traff-typ").textContent =
    `✓ ${t("type." + r.type) !== "type." + r.type ? t("type." + r.type) : r.type}` +
    (r.codec ? ` (${{ B: "brotli", Z: "zstd", D: "DaVinci", A: "Aurgus" }[r.codec] ?? r.codec})` : "") +
    (r.profileName ? ` — ${t("dec.profileWord")} ${r.profileName} (${r.profile})` : "") +
    (r.dictVersion ? `, ${t("dec.dictionary")} v${r.dictVersion}` : "") +
    (r.legacyFormat ? ` — ${t("dec.legacy")}` : "") +
    (r.possiblyEncrypted ? ` — ${t("dec.possiblyEncrypted", r.possibleKeyId)}` : "") +
    ` — ${t(r.type === "link" ? "dec.fromServer"
            : r.type !== "encrypted" ? "dec.selfContained"
            : r.suite === "F" ? "crypt.decNoteFree" : "crypt.decNote")}`;
  $("traff-json").textContent = r.json ?? r.text;
  $("traff").hidden = false;
  $("traff").scrollIntoView({ behavior: "smooth", block: "start" });
}

/** The password prompt, kept deliberately plain: a scanned code that needs a
 * password is common enough to deserve a field and rare enough not to deserve
 * a flow. A wrong password and a damaged symbol are indistinguishable -- there
 * is no tag to tell them apart, because a tag would have made the code
 * longer -- so the message says both. */
function fragaKod(text, svar) {
  $("kod-text").textContent =
      svar.assistLocked ? t("crypt.locked", Math.ceil(svar.retryAfter / 60))
    : svar.wrongCode ? (svar.triesLeft > 0 ? t("crypt.wrongTries", svar.triesLeft)
                                           : t("crypt.wrongLocked"))
    : !svar.needsCode ? t("scan.wrongCode")
    : svar.keyId ? t("crypt.askCode", svar.keyId)
    : t("crypt.askCodeFree");
  $("kod-ruta").hidden = false;
  $("kod-in").value = "";
  $("kod-in").focus();
  $("kod-knapp").onclick = () => {
    const kod = $("kod-in").value.trim();
    if (!kod) return;
    traff(text, kod);
  };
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
  stoppaKamera(true);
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
  if (document.hidden) { stoppaKamera(true); $("start-ruta").hidden = false; }
});
