"use strict";

// Minimal i18n: markup carries data-i18n keys, scripts call t("key", ...args).
// English is the source language and the fallback — a missing Swedish string
// shows the English one rather than a key, because a half-translated page is
// still usable while a page full of dotted identifiers is not.

const STRINGS = {
  en: {
    "nav.encode": "Encode", "nav.decode": "Decode", "nav.manage": "Manage",
    "tag.scanner": "scanner", "tag.demo": "demo",

    "head.tagline": "Get far more into a QR code than it should hold. Dictionaries trained per kind of content do the work — 81 measured ones ship ready to use — and encrypting a code with a password costs not one byte.",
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
    // ------------------------------------------------------------ encryption
    // The wording is load-bearing. The password is the only secret the server
    // never holds, so the copy must not let anyone believe that ticking a box
    // alone makes a printed code unreadable: the key endpoint is public,
    // because every decoder has to resolve it.
    "crypt.summary": "Encryption and a scramble password (optional)",
    "crypt.help": "Encryption costs nothing: the cipher is length-preserving, so the payload is exactly as long encrypted as it is in the clear. It is not part of the profile — a profile is public and shared, a password is yours and belongs to this one code.",
    "crypt.suite": "Encryption",
    "crypt.off": "Off — anyone with a decoder can read the code",
    "crypt.suiteF": "Password only — no server at all",
    "crypt.suiteL": "Password only — a key record on the server",
    "crypt.suiteK": "Password + server key — revocable",
    "crypt.suiteP": "Password + one-time matrix — strongest",
    "crypt.code": "Password",
    "crypt.codePlaceholder": "13 characters, issued rather than invented",
    "crypt.generate": "Generate",
    "crypt.oneTime": "Readable once, then destroyed",
    "crypt.unlock": "Unlock",
    "crypt.explainF": "Nothing is stored anywhere. The profile and codec travel in the code itself, so a reader needs the paper and the password and nothing else — offline, with this server gone, for as long as the paper lasts. Six or seven characters longer than a readable code, and the document kind becomes visible again. The password belongs to the profile: a reader is given it once and never asks again.",
    "crypt.explainL": "The password is the whole secret. The server stores no key material at all, so a stolen server database reveals nothing. Works offline for as long as the paper lasts. Nobody can revoke the code and nobody can recover a forgotten password.",
    "crypt.explainK": "The password plus a 32-byte key kept on the server. Deleting the key puts every code under it permanently out of service — that is what this suite buys over the first one.",
    "crypt.explainP": "The password plus a one-time matrix as long as this exact payload. Unbreakable by any amount of computing power for anyone who never gets the matrix. Tick the box and the matrix is destroyed on the first read, so the code can be read exactly once.",
    "crypt.needCode": "Set a password. Without one the key endpoint hands every reader everything they need, and encryption becomes obfuscation — the password is the only secret this server never sees.",
    "crypt.noteCode": "Write the password down before printing. There is no recovery: a lost password is a lost document, and that is a consequence of the code growing by zero bytes rather than an oversight.",
    "crypt.resultHead": "The key for this code",
    "crypt.receipt": "Key {0}, suite {1}. The QR code carries only this id — the profile, the codec and the dictionary all moved into the key record, so nothing on the paper says what kind of document it is.",
    "crypt.receiptOneTime": "The matrix is destroyed on the first successful read. A wrong password spends nothing.",
    "crypt.markerSmaller": "The HZ1:E label was left out: with it the code needs QR version {0}, without it version {1}. Readers recognise the code by its key.",
    "crypt.markerOnlyWay": "The HZ1:E label was left out: with it the code does not fit in a QR code at this error-correction level.",
    "crypt.markerRequested": "The HZ1:E label was left out, as requested.",
    "dec.possiblyEncrypted": "if this is an encrypted hZqr code, its key {0} is not on this server: never issued here, or revoked",
    "crypt.revoke": "Revoke this key",
    "crypt.revoked": "Key revoked. The printed code can no longer be decoded by anyone, including with the right password.",
    "crypt.forced": "This profile requires encryption — it was created so that its documents are never printed in the clear.",
    "crypt.askCode": "This code is encrypted under key {0}. It needs its password; the server cannot supply one.",
    "crypt.decKey": "key",
    // A fetch-free code has no key record and never touched the server, so
    // the two strings above would both be false for it.
    "crypt.askCodeFree": "This code is encrypted and needs its password. There is no key record and no server to ask — the password is the only thing that opens it.",
    "crypt.decNoteFree": "encrypted, fetch-free — no key record and no server was involved, and the password came from you and was never stored",
    "crypt.remembered": "Unlocked with the password this reader already holds for that profile.",
    "crypt.forget": "Forget the stored passwords",
    "crypt.forgot": "Stored passwords cleared from this browser.",
    "scan.wrongCode": "Wrong password, or the symbol was read imperfectly. Nothing in the code says which — telling them apart would need an authentication tag, and a tag would have made the code longer. Try the password again, then try the scan again.",
    // Accuracy matters here as much as on dec.selfContained: decoding an
    // encrypted code DID involve the server, which resolved the key record
    // and counted the delivery. Saying "self-contained" would be false.
    "crypt.decNote": "encrypted — the server resolved the key record, and the password came from you and was never stored",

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
    "type.encrypted": "Encrypted",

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

    "head.tagline": "Få in långt mer i en QR-kod än den borde rymma. Ordböcker tränade per innehållstyp gör jobbet — 81 uppmätta följer med färdiga — och att kryptera en kod med lösenord kostar inte en byte.",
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
    // ------------------------------------------------------------ kryptering
    "crypt.summary": "Kryptering och scramble-lösenord (valfritt)",
    "crypt.help": "Kryptering kostar ingenting: kryptot är längdbevarande, så payloaden är exakt lika lång krypterad som i klartext. Det ligger inte i profilen — en profil är publik och delad, ett lösenord är ditt och hör till just den här koden.",
    "crypt.suite": "Kryptering",
    "crypt.off": "Av — vem som helst med avkodare läser koden",
    "crypt.suiteF": "Bara lösenord — ingen server alls",
    "crypt.suiteL": "Bara lösenord — en nyckelpost på servern",
    "crypt.suiteK": "Lösenord + servernyckel — kan återkallas",
    "crypt.suiteP": "Lösenord + engångsmatris — starkast",
    "crypt.code": "Lösenord",
    "crypt.codePlaceholder": "13 tecken, tilldelat snarare än påhittat",
    "crypt.generate": "Skapa",
    "crypt.oneTime": "Läsbar en gång, sedan förstörd",
    "crypt.unlock": "Lås upp",
    "crypt.explainF": "Ingenting lagras någonstans. Profil och kodek följer med i koden, så läsaren behöver papperet och lösenordet och inget annat — offline, med den här servern borta, så länge papperet finns. Sex eller sju tecken längre än en läsbar kod, och dokumenttypen syns igen. Lösenordet hör till profilen: läsaren får det en gång och frågar aldrig mer.",
    "crypt.explainL": "Lösenordet är hela hemligheten. Servern lagrar inget nyckelmaterial alls, så en stulen serverdatabas avslöjar ingenting. Fungerar offline så länge papperet finns. Ingen kan återkalla koden och ingen kan återskapa ett glömt lösenord.",
    "crypt.explainK": "Lösenordet plus en 32-bytesnyckel som ligger på servern. Att radera nyckeln tar varje kod under den ur bruk för gott — det är vad den här sviten ger utöver den första.",
    "crypt.explainP": "Lösenordet plus en engångsmatris lika lång som precis den här payloaden. Obrytbar med hur mycket räknekraft som helst för den som aldrig får matrisen. Kryssa i rutan och matrisen förstörs vid första läsningen, så koden kan läsas exakt en gång.",
    "crypt.needCode": "Sätt ett lösenord. Utan det lämnar nyckel-endpointen ut allt varje läsare behöver, och krypteringen blir obfuskering — lösenordet är den enda hemlighet servern aldrig ser.",
    "crypt.noteCode": "Skriv ner lösenordet innan du skriver ut. Det finns ingen återställning: ett förlorat lösenord är ett förlorat dokument, och det följer av att koden växer med noll byte — inte av ett förbiseende.",
    "crypt.resultHead": "Nyckeln till den här koden",
    "crypt.receipt": "Nyckel {0}, svit {1}. QR-koden bär bara det här id:t — profilen, kodeken och ordlistan flyttade in i nyckelposten, så ingenting på papperet säger vad för slags dokument det är.",
    "crypt.receiptOneTime": "Matrisen förstörs vid första lyckade läsningen. Ett felaktigt lösenord förbrukar ingenting.",
    "crypt.markerSmaller": "Etiketten HZ1:E utelämnades: med den kräver koden QR-version {0}, utan den version {1}. Läsare känner igen koden på dess nyckel.",
    "crypt.markerOnlyWay": "Etiketten HZ1:E utelämnades: med den ryms koden inte i en QR-kod på den här felkorrigeringsnivån.",
    "crypt.markerRequested": "Etiketten HZ1:E utelämnades, som begärt.",
    "dec.possiblyEncrypted": "om detta är en krypterad hZqr-kod finns dess nyckel {0} inte på den här servern: aldrig utfärdad här, eller återkallad",
    "crypt.revoke": "Återkalla nyckeln",
    "crypt.revoked": "Nyckeln är återkallad. Den utskrivna koden kan inte längre avkodas av någon, inte ens med rätt lösenord.",
    "crypt.forced": "Den här profilen kräver kryptering — den skapades för att dess dokument aldrig ska tryckas i klartext.",
    "crypt.askCode": "Den här koden är krypterad under nyckel {0}. Den behöver sitt lösenord; servern kan inte ge något.",
    "crypt.decKey": "nyckel",
    "crypt.askCodeFree": "Den här koden är krypterad och behöver sitt lösenord. Det finns ingen nyckelpost och ingen server att fråga — lösenordet är det enda som öppnar den.",
    "crypt.decNoteFree": "krypterad, fetch-fri — ingen nyckelpost och ingen server var inblandad, och lösenordet kom från dig och lagrades aldrig",
    "crypt.remembered": "Upplåst med lösenordet den här läsaren redan har för den profilen.",
    "crypt.forget": "Glöm sparade lösenord",
    "crypt.forgot": "Sparade lösenord borttagna ur den här webbläsaren.",
    "scan.wrongCode": "Fel lösenord, eller symbolen lästes inte helt rätt. Ingenting i koden säger vilket — att skilja dem åt skulle kräva en autentiseringstagg, och en tagg hade gjort koden längre. Prova lösenordet igen, sedan skanningen igen.",
    "crypt.decNote": "krypterad — servern slog upp nyckelposten, och lösenordet kom från dig och lagrades aldrig",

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
    "type.encrypted": "Krypterad",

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
