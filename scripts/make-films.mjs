#!/usr/bin/env node
// Record the films on /demo from the running code.
//
//     node scripts/make-films.mjs            # all three, both languages
//     node scripts/make-films.mjs lock sv    # one film, one language
//
// Nothing here is staged: a private server instance is started on its own
// port, headless Chrome opens the real pages, and the script clicks the real
// buttons. What the film shows is what the site does. The only additions are
// a caption bar and a dot that marks where a click lands, both injected into
// the page for the recording.
//
// No dependencies beyond what the project already needs to run: Node's own
// WebSocket speaks the DevTools protocol, and ffmpeg joins the frames.
//
// The server shares data/ with the real one, so every key record the films
// mint is deleted again at the end.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 8297, CDP = 9337, FPS = 10;
const BAS = `http://127.0.0.1:${PORT}`;
const KEY_DIR = path.join(ROOT, "data", "nycklar");
const paus = (ms) => new Promise((r) => setTimeout(r, ms));

const CHROME = ["google-chrome", "chromium", "chromium-browser"]
  .find((c) => spawnSync("which", [c]).status === 0);
if (!CHROME) { console.error("needs Chrome or Chromium"); process.exit(1); }

// ------------------------------------------------------------ the captions
const TEXT = {
  en: {
    "pack.1": "35 kB of JSON. A QR code holds 3 kB at best.",
    "pack.2": "Analyze: every way to pack it is measured on this data.",
    "pack.3": "Only the options that fit are shown. Pick the recommended one.",
    "pack.4": "Create the code.",
    "pack.5": "All 35 kB are in this one QR code.",
    "pack.6": "Now the other way: paste the text a scanner reads from the code.",
    "pack.7": "The whole list is back, identical byte for byte.",
    "lock.1": "A prescription. It should not be readable by whoever finds the paper.",
    "lock.2": "Pick a type as usual.",
    "lock.3": "Protect the code with a password. This kind can be revoked later.",
    "lock.4": "A password is generated. Write it down: it cannot be recovered.",
    "lock.5": "The code is no larger than an unprotected one.",
    "lock.6": "Reading it on another device: the code asks for its password.",
    "lock.7": "A wrong password opens nothing.",
    "lock.fel": "WRONGPASSWORD",
    "lock.8": "The right password opens it.",
    "lock.9": "Revoke the key, and the printed code is dead for everyone.",
    "lock.10": "Even the right password no longer works.",
    "scan.1": "The scanner page on a phone.",
    "scan.2": "Point the camera at a code, or pick a photo of one.",
    "scan.3": "A lunch menu, unpacked from one QR code.",
    "scan.4": "A locked code asks for its password on the phone.",
    "scan.5": "With the password, the prescription is readable.",
  },
  sv: {
    "pack.1": "35 kB JSON. En QR-kod rymmer som mest 3 kB.",
    "pack.2": "Analysera: varje sätt att packa mäts på just de här uppgifterna.",
    "pack.3": "Bara de alternativ som får plats visas. Välj det rekommenderade.",
    "pack.4": "Skapa koden.",
    "pack.5": "Alla 35 kB ligger i den här enda QR-koden.",
    "pack.6": "Nu åt andra hållet: klistra in texten som en skanner läser ur koden.",
    "pack.7": "Hela listan är tillbaka, identisk byte för byte.",
    "lock.1": "Ett recept. Den som hittar papperet ska inte kunna läsa det.",
    "lock.2": "Välj typ som vanligt.",
    "lock.3": "Skydda koden med lösenord. Den här sorten kan spärras i efterhand.",
    "lock.4": "Ett lösenord skapas. Skriv ner det: det går inte att ta fram igen.",
    "lock.5": "Koden är inte större än en oskyddad.",
    "lock.6": "Läsning på en annan enhet: koden frågar efter lösenordet.",
    "lock.7": "Fel lösenord öppnar ingenting.",
    "lock.fel": "FELLOSENORD23",
    "lock.8": "Rätt lösenord öppnar den.",
    "lock.9": "Spärra nyckeln, så är den utskrivna koden död för alla.",
    "lock.10": "Inte ens rätt lösenord fungerar längre.",
    "scan.1": "Skannersidan på en mobil.",
    "scan.2": "Rikta kameran mot en kod, eller välj ett foto av den.",
    "scan.3": "En lunchmeny, uppackad ur en enda QR-kod.",
    "scan.4": "En låst kod frågar efter lösenordet i mobilen.",
    "scan.5": "Med lösenordet går receptet att läsa.",
  },
};

// Injected into every page before its own scripts run.
const INJECT = (sprak) => `
  try { localStorage.setItem("hzqr-lang", ${JSON.stringify(sprak)}); } catch {}
  window.__clip = "";
  // "Copy" must work in a headless browser, and the film needs what was copied.
  try { navigator.clipboard.writeText = async (s) => { window.__clip = s; }; } catch {}
  document.addEventListener("DOMContentLoaded", () => {
    const st = document.createElement("style");
    st.textContent = \`
      #__cap { position: fixed; left: 0; right: 0; bottom: 0; z-index: 99999;
        background: rgba(12,20,28,.93); color: #fff; padding: 11px 18px;
        font: 600 17px/1.35 system-ui, sans-serif; text-align: center;
        min-height: 30px; transition: opacity .25s; }
      #__cap:empty { opacity: 0; }
      #__dot { position: fixed; z-index: 99998; width: 26px; height: 26px;
        margin: -13px 0 0 -13px; border-radius: 50%; pointer-events: none;
        background: rgba(255,170,0,.55); border: 2px solid #fff;
        box-shadow: 0 0 0 1px rgba(0,0,0,.4);
        transition: left .45s ease, top .45s ease, transform .15s; left: 50%; top: 50%; }
      #__dot.ned { transform: scale(.6); }
      body { padding-bottom: 90px !important; }
      @media (max-width: 500px) { #__cap { font-size: 17px; padding: 12px 14px; } }
    \`;
    document.head.appendChild(st);
    const c = document.createElement("div"); c.id = "__cap"; document.body.appendChild(c);
    const d = document.createElement("div"); d.id = "__dot"; document.body.appendChild(d);
  });
  window.__cap = (s) => { document.getElementById("__cap").textContent = s; };
  const vila = (ms) => new Promise((r) => setTimeout(r, ms));
  window.__visa = async (sel, block = "center") => {
    const el = typeof sel === "string" ? document.querySelector(sel) : sel;
    el.scrollIntoView({ behavior: "smooth", block });
    await vila(480);
    return el;
  };
  window.__peka = async (sel) => {
    const el = await window.__visa(sel);
    const r = el.getBoundingClientRect();
    const d = document.getElementById("__dot");
    d.style.left = (r.left + Math.min(r.width / 2, 120)) + "px";
    d.style.top = (r.top + r.height / 2) + "px";
    await vila(450);
    d.classList.add("ned"); await vila(160); d.classList.remove("ned");
    return el;
  };
  window.__klick = async (sel) => { (await window.__peka(sel)).click(); await vila(250); };
  window.__valj = async (sel, varde) => {
    const el = await window.__peka(sel);
    el.value = varde;
    el.dispatchEvent(new Event("change", { bubbles: true }));
    await vila(300);
  };
  window.__skriv = async (sel, text, perTecken = 40) => {
    const el = await window.__peka(sel);
    el.focus(); el.value = "";
    for (const ch of text) {
      el.value += ch;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      await vila(perTecken);
    }
  };
  window.__klistra = async (sel, text) => {
    const el = await window.__peka(sel);
    el.focus(); el.value = text;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    await vila(300);
  };
  window.__tills = async (villkor, ms = 15000) => {
    const slut = Date.now() + ms;
    while (Date.now() < slut) { if (villkor()) return true; await vila(80); }
    throw new Error("timed out waiting for: " + villkor);
  };
`;

// --------------------------------------------------------- DevTools plumbing
class Flik {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.vantar = new Map();
    ws.addEventListener("message", (m) => {
      const d = JSON.parse(m.data);
      const v = this.vantar.get(d.id);
      if (!v) return;
      this.vantar.delete(d.id);
      d.error ? v.nej(new Error(d.error.message)) : v.ja(d.result);
    });
  }
  skicka(method, params = {}) {
    const id = ++this.id;
    return new Promise((ja, nej) => {
      this.vantar.set(id, { ja, nej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  /** Run an async function body in the page and return its value. */
  async kor(kropp) {
    const r = await this.skicka("Runtime.evaluate", {
      expression: `(async () => { ${kropp} })()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails)
      throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  async ga(url) {
    await this.skicka("Page.navigate", { url });
    await paus(300);
    for (let i = 0; i < 100; i++) {
      const klar = await this.kor(
        `return document.readyState === "complete" && !!document.getElementById("__cap")`)
        .catch(() => false);
      if (klar) return;
      await paus(100);
    }
    throw new Error("page did not load: " + url);
  }
}

/** Take a frame on a fixed clock, whatever the page is doing. */
class Kamera {
  constructor(flik, mapp) { this.flik = flik; this.mapp = mapp; this.n = 0; this.pa = false; }
  start() {
    this.pa = true; this.t0 = Date.now();
    this.klar = (async () => {
      let senaste = null;
      while (this.pa) {
        const r = await this.flik.skicka("Page.captureScreenshot",
          { format: "jpeg", quality: 92 }).catch(() => null);
        if (r) senaste = Buffer.from(r.data, "base64");
        // A slow capture must not make the film run fast: repeat the frame
        // until the clock has caught up.
        const mal = Math.floor((Date.now() - this.t0) / (1000 / FPS));
        while (senaste && this.n <= mal)
          fs.writeFileSync(path.join(this.mapp, `f${String(this.n++).padStart(5, "0")}.jpg`), senaste);
        await paus(Math.max(5, (this.n * 1000) / FPS - (Date.now() - this.t0)));
      }
    })();
  }
  async stopp() { this.pa = false; await this.klar; }
}

// ------------------------------------------------------------- the scenarios
const filmer = {
  // ---------------------------------------------------------------- pack
  pack: { bredd: 800, hojd: 560, async kor(f, T, kamera) {
    await f.ga(BAS + "/");
    const js = await (await fetch(BAS + "/exempel-35kb.json")).text();
    kamera.start();
    await f.kor(`__cap(${T("pack.1")})`);
    await paus(550);
    await f.kor(`await __klistra("#json-in", ${JSON.stringify(js)})`);
    await paus(1350);
    await f.kor(`__cap(${T("pack.2")}); await __klick("#analys-knapp");
                 await __tills(() => !document.getElementById("analys-resultat").hidden)`);
    await f.kor(`await __visa("#metrics-rad", "start")`);
    await paus(1450);
    await f.kor(`__cap(${T("pack.3")}); await __visa("#kort-lista .kort", "center")`);
    await paus(1450);
    await f.kor(`const k = [...document.querySelectorAll("#kort-lista .kort")]
                   .find((x) => x.querySelector(".rek")) ?? document.querySelector("#kort-lista .kort");
                 await __klick(k.querySelector("button"))`);
    await paus(700);
    await f.kor(`__cap(${T("pack.4")}); await __klick("#koda-knapp");
                 await __tills(() => !document.getElementById("resultat").hidden)`);
    await f.kor(`await __visa("#resultat", "start")`);
    await paus(1600);
    await f.kor(`__cap(${T("pack.5")}); await __visa("#qr-bild", "center")`);
    this.affisch = kamera.n + 12;
    await paus(2100);
    await f.kor(`await __klick("#kopiera-payload")`);
    await f.kor(`__cap(${T("pack.6")}); await __klick("#flik-avkoda");
                 await __klistra("#payload-in", window.__clip)`);
    await paus(1100);
    await f.kor(`await __klick("#avkoda-knapp");
                 await __tills(() => !document.getElementById("json-ut").hidden)`);
    await f.kor(`__cap(${T("pack.7")}); await __visa("#avkoda-typ", "start")`);
    await paus(2200);
  } },

  // ---------------------------------------------------------------- lock
  lock: { bredd: 800, hojd: 560, async kor(f, T, kamera) {
    await f.ga(BAS + "/");
    await f.kor(`await __tills(() => document.querySelector('#exempel-val option[value="prescription-medicine-en"]'))`);
    kamera.start();
    await f.kor(`__cap(${T("lock.1")})`);
    await paus(700);
    // Choosing an example loads it and analyzes it at once.
    await f.kor(`await __valj("#exempel-val", "prescription-medicine-en");
                 await __tills(() => !document.getElementById("analys-resultat").hidden)`);
    await f.kor(`await __visa("#json-in", "center")`);
    await paus(1600);
    await f.kor(`__cap(${T("lock.2")}); await __visa("#kort-lista .kort", "center")`);
    await paus(900);
    await f.kor(`const k = [...document.querySelectorAll("#kort-lista .kort")]
                   .find((x) => x.querySelector(".rek")) ?? document.querySelector("#kort-lista .kort");
                 await __klick(k.querySelector("button"))`);
    await paus(550);
    await f.kor(`__cap(${T("lock.3")}); await __visa("#krypto-ruta", "center")`);
    await paus(950);
    await f.kor(`await __valj("#krypto-suite", "K")`);
    await paus(1350);
    await f.kor(`__cap(${T("lock.4")}); await __peka("#krypto-kod")`);
    await paus(1850);
    const kod = await f.kor(`return document.getElementById("krypto-kod").value`);
    await f.kor(`await __klick("#koda-knapp");
                 await __tills(() => !document.getElementById("resultat").hidden)`);
    await f.kor(`__cap(${T("lock.5")}); await __visa("#krypto-resultat", "start")`);
    this.affisch = kamera.n + 14;
    await paus(2200);
    await f.kor(`await __visa("#qr-bild", "center")`);
    await paus(1100);
    await f.kor(`await __klick("#kopiera-payload")`);
    // "Another device": this browser remembers the password it just set for
    // the profile and would unlock without asking. Forget it, as a second
    // device never had it.
    await f.kor(`localStorage.removeItem("hzqr-koder");
                 __cap(${T("lock.6")}); await __klick("#flik-avkoda");
                 await __klistra("#payload-in", window.__clip)`);
    await paus(550);
    await f.kor(`await __klick("#avkoda-knapp");
                 await __tills(() => !document.getElementById("avkoda-kod-ruta").hidden)`);
    await paus(1450);
    await f.kor(`__cap(${T("lock.7")}); await __skriv("#avkoda-kod", ${T("lock.fel")});
                 await __klick("#avkoda-kod-knapp");
                 await __tills(() => !document.getElementById("avkoda-error").hidden)`);
    await paus(1700);
    await f.kor(`__cap(${T("lock.8")}); await __skriv("#avkoda-kod", ${JSON.stringify(kod)});
                 await __klick("#avkoda-kod-knapp");
                 await __tills(() => !document.getElementById("json-ut").hidden)`);
    await f.kor(`await __visa("#avkoda-typ", "start")`);
    await paus(1950);
    await f.kor(`__cap(${T("lock.9")}); await __klick("#flik-koda");
                 await __klick("#krypto-aterkalla");
                 await __tills(() => !document.getElementById("krypto-aterkallat").hidden)`);
    await paus(1600);
    await f.kor(`localStorage.removeItem("hzqr-koder");
                 __cap(${T("lock.10")}); await __klick("#flik-avkoda");
                 await __klick("#avkoda-knapp");
                 await __tills(() => !document.getElementById("avkoda-error").hidden)`);
    await f.kor(`await __visa("#avkoda-error", "center")`);
    await paus(2100);
  } },

  // ---------------------------------------------------------------- scan
  scan: { bredd: 390, hojd: 780, mobil: true, async kor(f, T, kamera, tmp) {
    // Two real codes, made by the same server the page talks to.
    const exempel = async (namn) =>
      JSON.stringify(await (await fetch(`${BAS}/api/examples/${namn}`)).json());
    const koda = async (kropp) => {
      const r = await (await fetch(BAS + "/api/encode", { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(kropp) })).json();
      if (!r.qrPng) throw new Error("encode failed: " + JSON.stringify(r).slice(0, 200));
      return r;
    };
    const meny = await koda({ json: await exempel("menu-lunch-sv"), type: "profile", ecc: "M", profile: "auto" });
    const KOD = "K7WQ4MRT2HXPD";
    const recept = await koda({ json: await exempel("prescription-medicine-en"), type: "profile",
      ecc: "M", profile: "auto", encrypt: { suite: "L", code: KOD } });
    const bild = (namn, r) => {
      const p = path.join(tmp, namn); fs.writeFileSync(p, Buffer.from(r.qrPng, "base64")); return p;
    };
    const filer = [bild("meny.png", meny), bild("recept.png", recept)];
    const valjFoto = async (fil) => {
      const { root } = await f.skicka("DOM.getDocument");
      const { nodeId } = await f.skicka("DOM.querySelector", { nodeId: root.nodeId, selector: "#fil-in" });
      await f.skicka("DOM.setFileInputFiles", { nodeId, files: [fil] });
    };

    await f.ga(BAS + "/scan");
    kamera.start();
    await f.kor(`__cap(${T("scan.1")})`);
    await paus(1350);
    await f.kor(`__cap(${T("scan.2")}); await __peka(".filknapp")`);
    await paus(900);
    await valjFoto(filer[0]);
    await f.kor(`await __tills(() => !document.getElementById("traff").hidden)`);
    await f.kor(`__cap(${T("scan.3")}); await __visa("#traff-typ", "start")`);
    this.affisch = kamera.n + 12;
    await paus(2350);
    // "Scan again" starts the camera, and a headless browser has none. Open
    // the page afresh instead, which is where a phone would be anyway.
    await f.ga(BAS + "/scan");
    await f.kor(`__cap(${T("scan.4")}); await __peka(".filknapp")`);
    await valjFoto(filer[1]);
    await f.kor(`await __tills(() => !document.getElementById("kod-ruta").hidden)`);
    await f.kor(`__cap(${T("scan.4")}); await __visa("#kod-ruta", "center")`);
    await paus(1450);
    await f.kor(`await __skriv("#kod-in", ${JSON.stringify(KOD)}, 70); await __klick("#kod-knapp");
                 await __tills(() => !document.getElementById("traff").hidden)`);
    await f.kor(`__cap(${T("scan.5")}); await __visa("#traff-typ", "start")`);
    await paus(2350);
  } },
};

// ------------------------------------------------------------------- driver
async function vantaPa(url, ms = 15000) {
  const slut = Date.now() + ms;
  while (Date.now() < slut) {
    try { const r = await fetch(url); if (r.ok) return r; } catch { /* not up yet */ }
    await paus(150);
  }
  throw new Error("no answer from " + url);
}

async function spelaIn(namn, sprak, tmp) {
  const film = filmer[namn];
  const profil = fs.mkdtempSync(path.join(tmp, "chrome-"));
  const bilder = fs.mkdtempSync(path.join(tmp, `${namn}-${sprak}-`));
  const skala = film.mobil ? 2 : 1.4;
  const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${CDP}`,
    `--user-data-dir=${profil}`, "--no-first-run", "--hide-scrollbars", "--mute-audio",
    `--window-size=${film.bredd},${film.hojd}`, "about:blank"], { stdio: "ignore" });
  try {
    const lista = await (await vantaPa(`http://127.0.0.1:${CDP}/json/list`)).json();
    const ws = new WebSocket(lista.find((x) => x.type === "page").webSocketDebuggerUrl);
    await new Promise((ja, nej) => { ws.onopen = ja; ws.onerror = nej; });
    const f = new Flik(ws);
    await f.skicka("Page.enable");
    // The site's own policy forbids inline styles, and the caption bar is one.
    await f.skicka("Page.setBypassCSP", { enabled: true });
    await f.skicka("Emulation.setDeviceMetricsOverride", { width: film.bredd, height: film.hojd,
      deviceScaleFactor: skala, mobile: !!film.mobil });
    await f.skicka("Page.addScriptToEvaluateOnNewDocument", { source: INJECT(sprak) });
    const T = (k) => JSON.stringify(TEXT[sprak][k]);
    const kamera = new Kamera(f, bilder);
    await film.kor(f, T, kamera, tmp);
    await kamera.stopp();
    ws.close();

    const ut = path.join(ROOT, "public", `film-${namn}.${sprak}`);
    const b = Math.round(film.bredd * skala / 2) * 2, h = Math.round(film.hojd * skala / 2) * 2;
    const ff = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS),
      "-i", path.join(bilder, "f%05d.jpg"), "-vf", `scale=${b}:${h}:flags=lanczos,fps=${FPS}`,
      "-c:v", "libx264", "-preset", "veryslow", "-crf", "31", "-g", "100", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an", ut + ".mp4"],
      { stdio: "inherit" });
    if (ff.status !== 0) throw new Error("ffmpeg failed");
    const affisch = path.join(bilder, `f${String(Math.min(film.affisch ?? 0, kamera.n - 1)).padStart(5, "0")}.jpg`);
    spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-i", affisch, "-q:v", "5", ut + ".jpg"],
      { stdio: "inherit" });
    const kb = Math.round(fs.statSync(ut + ".mp4").size / 1024);
    console.log(`film-${namn}.${sprak}.mp4  ${(kamera.n / FPS).toFixed(1)} s  ${kb} kB`);
  } finally {
    chrome.kill();
    await paus(400);
  }
}

const [baraNamn, baraSprak] = process.argv.slice(2);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hzqr-film-"));
const nycklarFore = new Set(fs.existsSync(KEY_DIR) ? fs.readdirSync(KEY_DIR) : []);
const server = spawn(process.execPath, [path.join(ROOT, "server", "index.mjs")], {
  env: { ...process.env, HZQR_PORT: String(PORT), HZQR_VARD: "127.0.0.1", HZQR_INVITE_ONLY: "" },
  stdio: "ignore" });
let kod = 0;
try {
  await vantaPa(BAS + "/api/health");
  for (const namn of Object.keys(filmer)) {
    if (baraNamn && baraNamn !== namn) continue;
    for (const sprak of ["sv", "en"]) {
      if (baraSprak && baraSprak !== sprak) continue;
      await spelaIn(namn, sprak, tmp);
    }
  }
} catch (e) {
  console.error(e); kod = 1;
} finally {
  server.kill();
  // The films mint real key records in the shared data/ directory.
  let bort = 0;
  if (fs.existsSync(KEY_DIR))
    for (const fil of fs.readdirSync(KEY_DIR))
      if (!nycklarFore.has(fil)) { fs.rmSync(path.join(KEY_DIR, fil), { recursive: true }); bort++; }
  if (bort) console.log(`removed ${bort} key record(s) the recording created`);
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(kod);
