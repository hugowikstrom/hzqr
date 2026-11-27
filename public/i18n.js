"use strict";

// Minimal i18n: markup carries data-i18n keys, scripts call t("key", ...args).
// English is the source language and the fallback — a missing Swedish string
// shows the English one rather than a key, because a half-translated page is
// still usable while a page full of dotted identifiers is not.

const STRINGS = {
  en: {
    "nav.encode": "Encode", "nav.decode": "Decode", "nav.manage": "Manage",
    "tag.scanner": "scanner", "tag.demo": "demo",

    "head.tagline": "Get far more into a QR code than it should hold. Dictionaries trained per kind of content do the work — a thousand of them ship ready to use.",
    "head.new": "New here?", "head.demo": "Watch the demo",
    "head.phone": "On your phone?", "head.scanner": "Open the scanner",
    "head.how": "How it works:", "head.about": "Read the write-up",
    "head.source": "Source and decoders:",

    "enc.example": "Load an example",
    "enc.exampleNone": "— paste your own —",
    "exGroup.testdata": "Test documents (match a catalogue type)",
    "exGroup.holdout": "Holdout set (never tuned against)",
    "exGroup.real": "Real API responses",
    "exGroup.examples": "Example set",
    "enc.input": "Content to pack — JSON, or any other text",
    "enc.placeholder": 'Paste anything: JSON, a note, a URL, CSV, an iCalendar event…',
    "enc.analyze": "Analyze",
    "enc.profile": "Data profile",
    "enc.pick": "Pick a type",
    "enc.pickHelp": "Only options that actually work are shown, each measured on your own data. The leanest self-contained one is recommended.",
    "enc.hidden": "{0} further options were measured and left out: they do not fit in one QR code, or the profile does not describe this data.",
    "enc.noneFit": "Nothing fits in a single QR code at this size. Use the Link type, or send less data.",
    "enc.create": "Create the QR code",
    "enc.ecc": "Error correction",
    "enc.payload": "Payload",
    "enc.profileLock": "Profile",
    "enc.profileAuto": "Automatic — best match",
    "enc.plain": "Plain (max capacity)",
    "enc.fragment": "Link fragment — phones open the decoder",
    "enc.createBtn": "Create QR",
    "enc.pipeline": "The pipeline",
    "enc.original": "Original", "enc.minified": "Minified",
    "enc.compressed": "Compressed", "enc.payloadRow": "Payload",
    "enc.fits": "Does it fit?",
    "enc.eccCol": "ECC", "enc.versionCol": "QR version needed",
    "enc.printNote": "Version 40 is dense (177×177 modules) — fine on screens, but for print on paper aim for version ≤ 25 with ECC M.",
    "enc.theCode": "The QR code",
    "enc.download": "Download PNG", "enc.copy": "Copy payload",
    "enc.select": "Select", "enc.recommended": "Recommended",
    "enc.tooLarge": "The payload is too large for a single QR code at the chosen error correction level. Try ECC L, a profile, or the Link type.",

    "dec.input": "Payload — the text from your scanner, an HZ1 string, a link, or legacy bare Base45",
    "dec.placeholder": "Paste what the QR scanner gave you",
    "dec.unpack": "Unpack",
    "dec.type": "Type", "dec.codec": "codec", "dec.profileWord": "profile",
    "dec.dictionary": "dictionary", "dec.record": "record",
    "dec.legacy": "legacy bare Base45 format",
    // This page has no decoder of its own: the payload is POSTed to /api/decode
    // and decompressed there. The server keeps nothing — apiDecode writes no
    // file and logs no body — but it is sent, so do not say it is not. The
    // Android app and the CLIs do decode locally and may say so; this page
    // may not.
    "dec.selfContained": "self-contained — this server decoded it and stored nothing",
    "dec.fromServer": "fetched from the server, which holds this data and saw the request",
    "type.standard": "Plain text", "type.packed": "Packed",
    "type.profile": "Profile", "type.link": "Link",

    "man.profiles": "Profiles",
    "man.profilesHelp": "A profile is an encoder and decoder published on the server: a dictionary built from your sample files, an optional schema or custom JS codec, and a codec choice. The QR code carries only the profile id and the packed data.",
    "man.id": "Id", "man.name": "Name", "man.codec": "Codec",
    "man.samples": "Samples", "man.avg": "Est. payload", "man.schema": "Schema",
    "man.dictV": "Dict v", "man.config": "Config", "man.delete": "Delete",
    "man.create": "Create a profile",
    "man.schemaEnc": "Schema encoding",
    "man.auto": "Suggest automatically from samples",
    "man.off": "Off — dictionary only", "man.custom": "Custom schema (JSON below)",
    "man.sampleFiles": "Sample files (2–32 JSON files — more samples, better dictionary)",
    "man.createBtn": "Create profile",
    "man.extend": "Extend a profile",
    "man.extendHelp": "Add more sample files to an existing profile. This builds a new dictionary version — older versions are immutable and kept forever, so every already-printed QR code keeps decoding. The schema is frozen: new samples must fit it, or the extension is refused.",
    "man.newSamples": "New sample files", "man.extendBtn": "Extend",
    "man.links": "Links",
    "man.linksHelp": "Link records are created from the Encode tab (the Link type). They stay until you delete them here — a printed QR code should never die.",
    "man.created": "Created", "man.size": "Size", "man.hits": "Hits",
    "man.noProfiles": "No profiles yet.", "man.noLinks": "No links yet.",
    "man.declarative": "declarative", "man.jsCodec": "JS codec",

    "scan.tagline": "Point the camera at an hzQR code — the JSON unpacks right here. Works with profile, packed, link and plain codes.",
    "scan.start": "Start camera", "scan.orPhoto": "Or decode a photo of a code:",
    "scan.pick": "Decode a photo", "scan.again": "Scan again", "scan.copy": "Copy result",
    "scan.word": "scanner", "nav.tool": "Encoder & decoder",
    "scan.scanning": "Scanning…", "scan.native": "Scanning… (native detector)",
    "scan.decoding": "Decoding…", "scan.reading": "Reading image…",
    "scan.noCamera": "Camera unavailable ({0}). You can still decode a photo with the image picker.",
    "scan.notFound": "No QR code found, after trying every enhancement at four sizes — try a sharper photo, closer, with even light.",
    "scan.trying": "Still reading — attempt {0}, {1}…",
    "scan.v.plain": "as it came", "scan.v.averaged": "averaging frames",
    "scan.v.contrast": "boosting contrast", "scan.v.denoised": "removing noise",
    "scan.v.otsu": "hard threshold", "scan.v.adaptive": "uneven light",
    "scan.rawText": "Raw scanned text",
    "scan.stop": "Stop camera",
    "scan.paste": "Paste a payload instead",
    "scan.share": "Share",
    "scan.decodeFailed": "Decode failed: {0} — raw text below.",
    "scan.homescreen": "Add this page to your home screen to use it as an app.",

    "explain.standard": "The QR code carries the text as-is — a URL, plain text, a vCard. No compression, no server: every scanner in the world reads it directly. The ceiling is low (4,296 alphanumeric characters or 2,953 bytes), so it suits short payloads where compatibility matters most.",
    "explain.packed": "Self-contained: the content is compressed (brotli or zstd) and Base45-encoded into the QR code itself — JSON gets minified first, anything else is packed exactly as written. Decoded on this site but needs no stored profile: the payload carries everything and keeps working even if the server's data disappears. Holds ~2,860 bytes compressed.",
    "explain.profile": "The encoder and decoder are published on the server: the profile owns a dictionary built from sample files, optional schema encoding (keys and known values are never transmitted) and the codec choice. The QR code carries only the profile id and packed data — maximum capacity for known formats, but the decoder must reach the server or carry a downloaded copy.",
    "explain.link": "The data is stored on the server and the QR code holds just a short address that returns it. Unlimited size and a tiny, easily scanned code — but the reader needs connectivity, the code dies if the record is deleted, and the server necessarily holds your content and sees every scan. The other three types reveal nothing to anyone.",
    "metrics.sizes": "{0} original, {1} minified.",
    "metrics.keys": "{0} unique keys across {1} occurrences — keys are ~{2} % of the data.",
    "metrics.values": "Values: {0} strings, {1} numbers, {2} booleans.",
    "metrics.entropy": "String entropy: {0} bits/char.",
    "metrics.text": "Plain text, not JSON: {0}, {1} characters on {2} lines, {3} distinct. Profiles need a JSON shape, so this is packed as content.",
    "metrics.enums": "{0} fields are enumerable (e.g. {1}: {2} unique values across {3} occurrences).",
    "err.unreadable": "Unreadable response from the server",
    "ecc.L": "L — 7 % (largest capacity)", "ecc.M": "M — 15 % (recommended for print)",
    "ecc.Q": "Q — 25 %", "ecc.H": "H — 30 %",
    "cod.B": "Brotli (packs hardest)", "cod.Z": "zstd (faster)",
    "man.jsSummary": "Custom JS codec (advanced — replaces the schema)",
    "man.jsHelp": "Define koda(obj) returning a Uint8Array or string, and avkoda(buf) returning the object. Runs in a sandbox with no filesystem, network or modules; 2-second time limit. The round-trip is test-run against every sample before the profile is accepted.",
    "foot.pipeline": "The pipeline: minify → brotli/zstd against a dictionary trained on the kind of content you are sending → Base45 (RFC 9285, same as the EU covid certificate) → QR. A version 40/L code holds ~2.9 kB compressed. Source:",
    "unit.bytes": "bytes", "unit.chars": "chars",
    "msg.fitsVersion": "✓ fits (version {0}/L{1})", "msg.noFit": "✗ does not fit in one QR code",
    "msg.fitsShort": "✓ fits", "msg.tooLargeShort": "✗ too large",
  },

  sv: {
    "nav.encode": "Koda", "nav.decode": "Avkoda", "nav.manage": "Hantera",

    "head.tagline": "Få in långt mer i en QR-kod än den borde rymma. Ordböcker tränade per innehållstyp gör jobbet — tusen av dem följer med färdiga.",
    "head.new": "Ny här?", "head.demo": "Se demon",
    "head.phone": "På mobilen?", "head.scanner": "Öppna skannern",
    "head.how": "Hur det funkar:", "head.about": "Läs genomgången",
    "head.source": "Källkod och avkodare:",

    "enc.example": "Ladda ett exempel",
    "enc.exampleNone": "— klistra in eget —",
    "exGroup.testdata": "Testdokument (matchar en katalogtyp)",
    "exGroup.holdout": "Orörd uppsättning (aldrig trimmad mot)",
    "exGroup.real": "Riktiga API-svar",
    "exGroup.examples": "Exempelsamlingen",
    "enc.input": "Innehåll att packa — JSON, eller vilken annan text som helst",
    "enc.placeholder": 'Klistra in vad som helst: JSON, en anteckning, en länk, CSV, en kalenderpost…',
    "enc.analyze": "Analysera",
    "enc.profile": "Datamått",
    "enc.pick": "Välj typ",
    "enc.pickHelp": "Bara alternativ som faktiskt fungerar visas, vart och ett uppmätt på ditt eget data. Det snålaste självbärande rekommenderas.",
    "enc.hidden": "{0} ytterligare alternativ mättes och valdes bort: de ryms inte i en QR-kod, eller så beskriver profilen inte det här datat.",
    "enc.noneFit": "Ingenting ryms i en enda QR-kod i den här storleken. Använd typen Länk, eller skicka mindre data.",
    "enc.create": "Skapa QR-koden",
    "enc.ecc": "Felkorrigering",
    "enc.payload": "Payload",
    "enc.profileLock": "Profil",
    "enc.profileAuto": "Automatiskt — bästa träff",
    "enc.plain": "Ren (max kapacitet)",
    "enc.fragment": "Länkfragment — mobilen öppnar avkodaren",
    "enc.createBtn": "Skapa QR",
    "enc.pipeline": "Kedjan",
    "enc.original": "Original", "enc.minified": "Minifierad",
    "enc.compressed": "Komprimerad", "enc.payloadRow": "Payload",
    "enc.fits": "Får den plats?",
    "enc.eccCol": "ECC", "enc.versionCol": "Kräver QR-version",
    "enc.printNote": "Version 40 är tät (177×177 moduler) — funkar på skärm, men för tryck på papper sikta på version ≤ 25 med ECC M.",
    "enc.theCode": "QR-koden",
    "enc.download": "Ladda ner PNG", "enc.copy": "Kopiera payload",
    "enc.select": "Välj", "enc.recommended": "Rekommenderad",
    "enc.tooLarge": "Payloaden är för stor för en enda QR-kod på vald felkorrigeringsnivå. Prova ECC L, en profil eller typen Länk.",

    "dec.input": "Payload — texten från skannern, en HZ1-sträng, en länk eller gammal naken Base45",
    "dec.placeholder": "Klistra in det QR-skannern gav dig",
    "dec.unpack": "Packa upp",
    "dec.type": "Typ", "dec.codec": "kodek", "dec.profileWord": "profilen",
    "dec.dictionary": "ordbok", "dec.record": "posten",
    "dec.legacy": "äldre naket Base45-format",
    "dec.selfContained": "självbärande — den här servern avkodade det och sparade inget",
    "dec.fromServer": "hämtat från servern, som lagrar datat och såg förfrågan",
    "type.standard": "Klartext", "type.packed": "Packad",
    "type.profile": "Profil", "type.link": "Länk",

    "man.profiles": "Profiler",
    "man.profilesHelp": "En profil är en kodning och avkodning publicerad på servern: en ordbok byggd av dina exempelfiler, ett valfritt schema eller en egen JS-kodek, och ett kodekval. QR-koden bär bara profil-id:t och det packade datat.",
    "man.id": "Id", "man.name": "Namn", "man.codec": "Kodek",
    "man.samples": "Prov", "man.avg": "Uppskattad payload", "man.schema": "Schema",
    "man.dictV": "Ordbok v", "man.config": "Konfig", "man.delete": "Ta bort",
    "man.create": "Skapa profil",
    "man.schemaEnc": "Schemakodning",
    "man.auto": "Föreslå automatiskt ur proven",
    "man.off": "Av — bara ordbok", "man.custom": "Eget schema (JSON nedan)",
    "man.sampleFiles": "Exempelfiler (2–32 JSON-filer — fler prov ger bättre ordbok)",
    "man.createBtn": "Skapa profil",
    "man.extend": "Utöka en profil",
    "man.extendHelp": "Lägg till fler exempelfiler i en befintlig profil. Det bygger en ny ordboksversion — äldre versioner är oföränderliga och sparas för alltid, så varje redan tryckt QR-kod fortsätter gå att avkoda. Schemat är fruset: nya prov måste passa det, annars nekas utökningen.",
    "man.newSamples": "Nya exempelfiler", "man.extendBtn": "Utöka",
    "man.links": "Länkar",
    "man.linksHelp": "Länkposter skapas från Koda-fliken (typen Länk). De ligger kvar tills du tar bort dem här — en tryckt QR-kod ska aldrig dö.",
    "man.created": "Skapad", "man.size": "Storlek", "man.hits": "Träffar",
    "man.noProfiles": "Inga profiler ännu.", "man.noLinks": "Inga länkar ännu.",
    "man.declarative": "deklarativt", "man.jsCodec": "JS-kodek",

    "scan.tagline": "Rikta kameran mot en hzQR-kod — JSON:en packas upp direkt här. Fungerar med profil-, packade, länk- och klartextkoder.",
    "scan.start": "Starta kameran", "scan.orPhoto": "Eller avkoda ett foto av en kod:",
    "scan.pick": "Avkoda ett foto", "scan.again": "Skanna igen", "scan.copy": "Kopiera resultatet",
    "scan.word": "skanner", "nav.tool": "Kodare & avkodare",
    "scan.scanning": "Skannar…", "scan.native": "Skannar… (inbyggd avläsare)",
    "scan.decoding": "Avkodar…", "scan.reading": "Läser bilden…",
    "scan.noCamera": "Kameran är inte tillgänglig ({0}). Du kan fortfarande avkoda ett foto med bildväljaren.",
    "scan.notFound": "Ingen QR-kod hittades, efter alla förbättringar i fyra storlekar — prova ett skarpare foto, närmare och med jämnare ljus.",
    "scan.trying": "Läser fortfarande — försök {0}, {1}…",
    "scan.v.plain": "som den kom", "scan.v.averaged": "medelvärde av bilder",
    "scan.v.contrast": "höjer kontrasten", "scan.v.denoised": "tar bort brus",
    "scan.v.otsu": "hård tröskel", "scan.v.adaptive": "ojämnt ljus",
    "scan.rawText": "Rå skannad text",
    "scan.stop": "Stoppa kameran",
    "scan.paste": "Klistra in en payload i stället",
    "scan.share": "Dela",
    "scan.decodeFailed": "Avkodningen misslyckades: {0} — rå text nedan.",
    "scan.homescreen": "Lägg till sidan på hemskärmen för att använda den som en app.",

    "explain.standard": "QR-koden bär texten rakt av — en URL, text, ett vCard. Ingen kompression, ingen server: varenda skanner i världen läser den direkt. Taket är lågt (4 296 alfanumeriska tecken eller 2 953 byte), så den passar korta payloads där kompatibilitet väger tyngst.",
    "explain.packed": "Självbärande: innehållet komprimeras (brotli eller zstd) och Base45-kodas in i själva QR-koden — JSON minifieras först, allt annat packas precis som det skrevs. Avkodas på den här sajten men kräver ingen lagrad profil: payloaden bär allt och fungerar även om serverns data försvinner. Rymmer ~2 860 byte komprimerat.",
    "explain.profile": "Kodningen och avkodningen är publicerade på servern: profilen äger en ordbok byggd av exempelfiler, eventuell schemakodning (nycklar och kända värden skickas aldrig) och kodekvalet. QR-koden bär bara profil-id och packat data — maximal kapacitet för kända format, men avkodaren måste nå servern eller ha en nedladdad kopia.",
    "explain.link": "Datat lagras på servern och QR-koden bär bara en kort adress som returnerar det. Obegränsad mängd och en pytteliten, lättskannad kod — men läsaren behöver nät, koden dör om posten tas bort, och servern lagrar med nödvändighet ditt innehåll och ser varje skanning. De tre andra typerna avslöjar ingenting för någon.",
    "metrics.sizes": "{0} original, {1} minifierat.",
    "metrics.keys": "{0} unika nycklar på {1} förekomster — nycklarna är ~{2} % av datat.",
    "metrics.values": "Värden: {0} strängar, {1} tal, {2} booleska.",
    "metrics.entropy": "Strängentropi: {0} bit/tecken.",
    "metrics.text": "Vanlig text, inte JSON: {0}, {1} tecken på {2} rader, {3} olika. Profiler kräver en JSON-form, så det här packas som innehåll.",
    "metrics.enums": "{0} fält är uppräkningsbara (t.ex. {1}: {2} unika värden på {3} förekomster).",
    "err.unreadable": "Oläsbart svar från servern",
    "ecc.L": "L — 7 % (störst kapacitet)", "ecc.M": "M — 15 % (rekommenderas för tryck)",
    "ecc.Q": "Q — 25 %", "ecc.H": "H — 30 %",
    "cod.B": "Brotli (packar hårdast)", "cod.Z": "zstd (snabbare)",
    "man.jsSummary": "Egen JS-kodek (avancerat — ersätter schemat)",
    "man.jsHelp": "Definiera koda(obj) som returnerar en Uint8Array eller sträng, och avkoda(buf) som returnerar objektet. Körs i sandlåda utan filsystem, nät och moduler; 2 sekunders tidsgräns. Rundturen provkörs mot varje prov innan profilen godkänns.",
    "foot.pipeline": "Kedjan: minifiering → brotli/zstd mot en ordbok tränad på den sorts innehåll du skickar → Base45 (RFC 9285, samma som EU:s covidbevis) → QR. En version 40/L rymmer ~2,9 kB komprimerat. Källkod:",
    "unit.bytes": "byte", "unit.chars": "tecken",
    "msg.fitsVersion": "✓ ryms (version {0}/L{1})", "msg.noFit": "✗ ryms inte i en QR-kod",
    "msg.fitsShort": "✓ ryms", "msg.tooLargeShort": "✗ för stor",
  },
};

const SPRAK = ["en", "sv"];
const NAMN = { en: "English", sv: "Svenska" };

function valtSprak() {
  const sparat = localStorage.getItem("hzqr-lang");
  if (sparat && SPRAK.includes(sparat)) return sparat;
  return (navigator.language || "en").startsWith("sv") ? "sv" : "en";
}

let AKTIV = valtSprak();

// t("key", a, b) replaces {0} and {1}. Falls back to English, then the key.
function t(nyckel, ...args) {
  const s = STRINGS[AKTIV]?.[nyckel] ?? STRINGS.en[nyckel] ?? nyckel;
  return args.length ? s.replace(/\{(\d+)\}/g, (_, i) => args[i] ?? "") : s;
}

function sprakKod() { return AKTIV; }

// Locale for number formatting follows the chosen language.
function locale() { return AKTIV === "sv" ? "sv-SE" : "en-GB"; }

function tillampa() {
  document.documentElement.lang = AKTIV;
  for (const el of document.querySelectorAll("[data-i18n]"))
    el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll("[data-i18n-ph]"))
    el.placeholder = t(el.dataset.i18nPh);
  for (const el of document.querySelectorAll("[data-i18n-title]"))
    el.title = t(el.dataset.i18nTitle);
  document.dispatchEvent(new CustomEvent("i18n"));
}

function byggValjare() {
  const v = document.createElement("select");
  v.className = "sprakval";
  v.setAttribute("aria-label", "Language");
  for (const k of SPRAK) {
    const o = document.createElement("option");
    o.value = k; o.textContent = NAMN[k]; o.selected = k === AKTIV;
    v.appendChild(o);
  }
  v.addEventListener("change", () => {
    AKTIV = v.value;
    localStorage.setItem("hzqr-lang", AKTIV);
    tillampa();
  });
  document.querySelector("header")?.appendChild(v);
}

document.addEventListener("DOMContentLoaded", () => { byggValjare(); tillampa(); });
