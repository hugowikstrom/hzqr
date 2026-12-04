"use strict";

// Minimal i18n: markup carries data-i18n keys, scripts call t("key", ...args).
// English is the source language and the fallback — a missing Swedish string
// shows the English one rather than a key, because a half-translated page is
// still usable while a page full of dotted identifiers is not.

const STRINGS = {
  en: {
    "nav.encode": "Encode", "nav.decode": "Decode", "nav.manage": "Manage",
    "tag.scanner": "scanner", "tag.demo": "demo",

    "head.tagline": "Fit far more into one QR code. A dictionary trained on each kind of content does the work, and 81 measured ones are included. You can also lock a code with a password, and that makes it no larger.",
    "head.new": "New here?", "head.demo": "Run the demo",
    "head.or": "or", "head.films": "watch the films",
    "head.phone": "On your phone?", "head.scanner": "Open the scanner",
    "head.how": "How it works:", "head.about": "Read how it works",
    "head.source": "Source and decoders:",

    "enc.example": "Load an example",
    "enc.exampleNone": "— paste your own —",
    "exGroup.testdata": "Test documents (each matches a catalogue type)",
    "exGroup.holdout": "Holdout set (never used for tuning)",
    "exGroup.real": "Real API responses",
    "exGroup.examples": "Example set",
    "enc.input": "Content to pack: JSON or any other text",
    "enc.placeholder": 'Paste anything: JSON, a note, a URL, CSV, a calendar event…',
    "enc.analyze": "Analyze",
    "enc.profile": "About your data",
    "enc.pick": "Pick a type",
    "enc.pickHelp": "Only the options that work are shown. Each one was measured on your data. The smallest one that needs no stored data is recommended.",
    "enc.hidden": "{0} more options were measured and left out. They do not fit in one QR code, or their profile does not describe this data.",
    "enc.noneFit": "Nothing fits in one QR code at this size. Use the Link type, or send less data.",
    "enc.create": "Create the QR code",
    "enc.ecc": "Error correction",
    "enc.payload": "Payload",
    "enc.profileLock": "Profile",
    "enc.profileAuto": "Automatic: best match",
    "enc.plain": "Plain (most capacity)",
    "enc.fragment": "Link: a phone camera opens the decoder",
    "enc.createBtn": "Create QR code",
    "enc.pipeline": "Step by step",
    "enc.original": "Original", "enc.minified": "Minified",
    "enc.compressed": "Compressed", "enc.payloadRow": "Payload",
    "enc.fits": "Does it fit?",
    "enc.eccCol": "Error correction", "enc.versionCol": "QR version needed",
    "enc.printNote": "Version 40 is dense (177×177 modules). It works on a screen. For print, aim for version 25 or lower with error correction M.",
    "enc.theCode": "The QR code",
    "enc.download": "Download PNG", "enc.copy": "Copy payload",
    "enc.select": "Select", "enc.recommended": "Recommended",
    "enc.tooLarge": "The payload is too large for one QR code at this error correction level. Try level L, a profile, or the Link type.",
    // ------------------------------------------------------------ encryption
    // The wording is load-bearing. The password is the only secret the server
    // never holds, so the copy must not let anyone believe that choosing a
    // mode alone makes a printed code unreadable: the key endpoint is public,
    // because every decoder has to resolve it.
    "crypt.summary": "Protect the code with a password",
    "crypt.help": "Optional. A locked code is exactly as long as an open one, so it costs no space. The password belongs to this one code. It is not part of the profile, which is public.",
    "crypt.suite": "Protection",
    "crypt.off": "No password: anyone with a decoder can read the code",
    "crypt.suiteF": "Password, works without a server",
    "crypt.suiteL": "Password, hides what kind of document it is",
    "crypt.suiteK": "Password, can be revoked later",
    "crypt.suiteP": "Password, readable once",
    "crypt.code": "Password",
    "crypt.codePlaceholder": "13 characters",
    "crypt.generate": "New password",
    "crypt.copy": "Copy",
    "crypt.oneTime": "Destroy the key after the first read",
    "crypt.unlock": "Unlock",
    "crypt.explainF": "Nothing is stored anywhere. The reader needs the paper and the password, and nothing else. It works offline, and it keeps working if this server disappears. The code becomes six or seven characters longer, and it shows which profile it uses. The password belongs to the profile, so a reader enters it once.",
    "crypt.explainL": "The password is the whole secret. The server keeps a small record that says how to unpack the code, and no key. The code itself shows nothing about what kind of document it is. Nobody can revoke it, and nobody can recover a lost password.",
    "crypt.explainK": "The password, plus a key that is kept on the server. Delete that key and no one can read the code again, with or without the password.",
    "crypt.explainP": "The password, plus a one-time key as long as the content, kept on the server. Without that key the code cannot be broken, whatever computing power is used. With the box ticked the key is destroyed at the first read, so the code can be read exactly once.",
    "crypt.needCode": "Enter a password. Without one, anyone who has the code can fetch everything needed to read it.",
    "crypt.noteCode": "Write the password down before you print. It cannot be recovered. A lost password is a lost document.",
    "crypt.resultHead": "The password and key for this code",
    "crypt.receipt": "Key {0}, suite {1}. The QR code carries only this key id. Nothing on the paper says what kind of document it is.",
    "crypt.receiptFree": "Suite F. No key is stored anywhere. The paper and the password are all a reader needs.",
    "crypt.receiptOneTime": "The key is destroyed at the first successful read. A wrong password uses nothing up.",
    "crypt.markerSmaller": "The HZ1:E label was left out. With it the code needs QR version {0}, without it version {1}. Readers recognise the code by its key.",
    "crypt.markerOnlyWay": "The HZ1:E label was left out. With it the code does not fit in one QR code at this error correction level.",
    "crypt.markerRequested": "The HZ1:E label was left out, as requested.",
    "dec.possiblyEncrypted": "if this is an encrypted hZqr code, its key {0} is not on this server. It was never issued here, or it has been revoked",
    "crypt.revoke": "Revoke this key",
    "crypt.revoked": "The key is revoked. Nobody can decode the printed code now, not even with the right password.",
    "crypt.noKey": "The key {0} for this code is not on the server. It has been revoked, or it was never issued here. The code cannot be read.",
    "crypt.forced": "This profile requires a password. It was created so that its documents are never printed unprotected.",
    "crypt.askCode": "This code is locked under key {0}. Enter its password. The server does not have it.",
    "crypt.decKey": "key",
    // A fetch-free code has no key record and never touched the server, so
    // the two strings above would both be false for it.
    "crypt.askCodeFree": "This code is locked. Enter its password. There is no key on any server, so the password is the only thing that opens it.",
    "crypt.decNoteFree": "encrypted without a server: no key record was involved, and your password was not stored",
    "crypt.remembered": "Unlocked with the password this browser already holds for that profile.",
    "crypt.forget": "Forget the stored passwords",
    "crypt.forgot": "The stored passwords were removed from this browser.",
    "scan.wrongCode": "Wrong password, or the code was read with an error. The code cannot say which: a check value would have made it longer. Try the password again, then scan again.",
    // Accuracy matters here as much as on dec.selfContained: decoding an
    // encrypted code DID involve the server, which resolved the key record
    // and counted the delivery. Saying "self-contained" would be false.
    "crypt.decNote": "encrypted: the server looked up the key record, and your password was not stored",

    "dec.input": "Payload: the text from your scanner, an HZ1 string, a link, or older Base45 without a label",
    "dec.placeholder": "Paste what the QR scanner gave you",
    "dec.unpack": "Unpack",
    "dec.type": "Type", "dec.codec": "codec", "dec.profileWord": "profile",
    "dec.dictionary": "dictionary", "dec.record": "record",
    "dec.legacy": "older Base45 format without a label",
    // This page has no decoder of its own: the payload is POSTed to /api/decode
    // and decompressed there. The server keeps nothing — apiDecode writes no
    // file and logs no body — but it is sent, so do not say it is not. The
    // Android app and the CLIs do decode locally and may say so; this page
    // may not.
    "dec.selfContained": "self-contained: this server decoded it and stored nothing",
    "dec.fromServer": "fetched from the server, which stores this data and saw the request",
    "type.standard": "Plain text", "type.packed": "Packed",
    "type.profile": "Profile", "type.link": "Link",
    "type.encrypted": "Encrypted",

    "man.profiles": "Profiles",
    "man.profilesHelp": "A profile is published on the server and tells both ends how to pack one kind of document. It holds a dictionary built from your sample files, a codec choice, and optionally a schema or your own JS codec. The QR code carries only the profile id and the packed data.",
    "man.id": "Id", "man.name": "Name", "man.codec": "Codec",
    "man.samples": "Samples", "man.avg": "Est. payload", "man.schema": "Schema",
    "man.dictV": "Dict. version", "man.config": "Config", "man.delete": "Delete",
    "man.create": "Create a profile",
    "man.schemaEnc": "Schema encoding",
    "man.auto": "Suggest one from the samples",
    "man.off": "Off: dictionary only", "man.custom": "Custom schema (JSON below)",
    "man.sampleFiles": "Sample files (2–32 JSON files; more samples give a better dictionary)",
    "man.createBtn": "Create profile",
    "man.extend": "Extend a profile",
    "man.extendHelp": "Add more sample files to an existing profile. This builds a new dictionary version. Older versions never change and are kept, so every code already printed still decodes. The schema is fixed: new samples must fit it, or the extension is refused.",
    "man.newSamples": "New sample files", "man.extendBtn": "Extend",
    "man.links": "Links",
    "man.linksHelp": "Link records are created on the Encode tab with the Link type. They stay until you delete them here, because a printed code should keep working.",
    "man.created": "Created", "man.size": "Size", "man.hits": "Reads",
    "man.noProfiles": "No profiles yet.", "man.noLinks": "No links yet.",
    "man.declarative": "schema", "man.jsCodec": "JS codec",

    "scan.tagline": "Point the camera at an hzQR code and the content is unpacked here. Works with every code type.",
    "scan.start": "Start camera", "scan.orPhoto": "Or decode a photo of a code:",
    "scan.pick": "Decode a photo", "scan.again": "Scan again", "scan.copy": "Copy result",
    "scan.word": "scanner", "nav.tool": "Encoder and decoder",
    "scan.scanning": "Scanning…", "scan.native": "Scanning… (built-in detector)",
    "scan.decoding": "Decoding…", "scan.reading": "Reading image…",
    "scan.noCamera": "The camera is not available ({0}). You can still decode a photo.",
    "scan.notFound": "No QR code found, after every enhancement at four sizes. Try a sharper photo, closer, in even light.",
    "scan.trying": "Still reading: attempt {0}, {1}…",
    "scan.v.plain": "as it came", "scan.v.averaged": "averaging frames",
    "scan.v.contrast": "more contrast", "scan.v.denoised": "less noise",
    "scan.v.otsu": "hard threshold", "scan.v.adaptive": "uneven light",
    "scan.rawText": "The scanned text",
    "scan.stop": "Stop camera",
    "scan.paste": "Paste a payload instead",
    "scan.share": "Share",
    "scan.decodeFailed": "Could not decode: {0}. The scanned text is below.",
    "scan.homescreen": "Add this page to your home screen to use it as an app.",

    "explain.standard": "The QR code carries the text as it is: a URL, plain text, a vCard. No compression and no server. Every scanner reads it. The limit is low (4,296 alphanumeric characters or 2,953 bytes), so it suits short content where compatibility matters most.",
    "explain.packed": "Self-contained. The content is compressed (brotli or zstd) and written into the QR code as Base45. JSON is minified first; anything else is packed exactly as written. It needs no stored profile, so it keeps working even if the server's data disappears. Holds about 2,860 bytes compressed.",
    "explain.profile": "A profile on the server describes this kind of document: a dictionary built from sample files, an optional schema (keys and known values are never sent) and the codec. The QR code carries only the profile id and the packed data. This gives the most capacity for known formats, but the decoder must reach the server or hold a downloaded copy.",
    "explain.link": "The data is stored on the server, and the QR code holds only a short address to it. Any size, and a small code that scans easily. But the reader needs a connection, the code stops working if the record is deleted, and the server holds your content and sees every scan. The other three types tell the server nothing.",
    "metrics.sizes": "{0} original, {1} minified.",
    "metrics.keys": "{0} unique keys occur {1} times. Keys are about {2} % of the data.",
    "metrics.values": "Values: {0} strings, {1} numbers, {2} booleans.",
    "metrics.entropy": "String entropy: {0} bits per character.",
    "metrics.text": "Plain text, not JSON: {0}, {1} characters on {2} lines, {3} different ones. Profiles need JSON, so this is packed as text.",
    "metrics.enums": "{0} fields take few values (for example {1}: {2} unique values in {3} occurrences).",
    "err.unreadable": "Unreadable response from the server",
    "ecc.L": "L: 7 % (most capacity)", "ecc.M": "M: 15 % (recommended for print)",
    "ecc.Q": "Q: 25 %", "ecc.H": "H: 30 %",
    "cod.B": "Brotli (packs hardest)", "cod.Z": "zstd (faster)",
    "man.jsSummary": "Your own JS codec (advanced; replaces the schema)",
    "man.jsHelp": "Define koda(obj), which returns a Uint8Array or a string, and avkoda(buf), which returns the object. The code runs in a sandbox with no file system, network or modules, and a 2-second time limit. Every sample is encoded and decoded as a test before the profile is accepted.",
    "foot.pipeline": "The steps: minify → brotli or zstd with a dictionary trained on the kind of content you send → Base45 (RFC 9285, as in the EU covid certificate) → QR. A version 40 code at level L holds about 2.9 kB compressed. Source:",
    "unit.bytes": "bytes", "unit.chars": "chars",
    "msg.fitsVersion": "✓ fits (version {0}/L{1})", "msg.noFit": "✗ does not fit in one QR code",
    "msg.fitsShort": "✓ fits", "msg.tooLargeShort": "✗ too large",

    // ------------------------------------------------------------- the demo
    "demo.tagline": "35 kilobytes of JSON in, one scannable QR code out. Everything below runs live against the server. Nothing is recorded in advance.",
    "demo.run": "Run the demo", "demo.tool": "Open the tool", "demo.again": "Run again",
    "demo.h1": "The data",
    "demo.p1a": "The starting point is a JSON order list of", "demo.p1b": ". That is about ten times what a QR code can hold (3 kB at best). It looks like this:",
    "demo.more": "  … and 49 more orders.",
    "demo.h2": "The analysis",
    "demo.p2": "The server measures the data, then tries every option for real. Each payload is built, and the QR encoder is asked whether it fits:",
    "demo.colOption": "Option", "demo.colPayload": "Payload", "demo.colFits": "Fits in one QR code?",
    "demo.metrics": "{0} unique keys occur {1} times and make up about {2} % of the data. {3} fields take few values (for example {4}). That repetition is what can be removed.",
    "demo.winA": "Plain compression just fits. The profile does much better: its dictionary and schema were built from files in the same format, so the QR code only carries what is unique to this list. A smaller code with more margin.",
    "demo.winB": "Compressed as it is, the list is still too large. The profile fits: its dictionary and schema were built from files in the same format, so the QR code only carries what is unique to this list.",
    "demo.winOther": "The recommendation is {0}.",
    "demo.h3": "The QR code",
    "demo.encProfile": "The steps: minify, apply the schema (the keys disappear), compress with brotli and the profile's dictionary (version {0}), write as Base45. What is left of {1}:",
    "demo.encPlain": "The steps: minify, compress, write as Base45. What is left of {0}:",
    "demo.p3a": "Scan it with your phone: open the", "demo.p3link": "scanner",
    "demo.p3b": "and point the camera at the screen. Or let the demo do it:",
    "demo.h4": "Back to JSON",
    "demo.p4": "The text from the QR code goes to the decoder. It reads the type, fetches the profile's dictionary and schema, and unpacks:",
    "demo.same": "✓ Identical, byte for byte", "demo.sameRest": "All {0} orders are back, decoded as {1}{2}.",
    "demo.withDict": " with dictionary v{0}", "demo.asProfile": "profile {0}",
    "demo.differs": "✗ Differs. This should never happen.",
    "demo.h5": "That is the demo",
    "demo.p5": "What happened: keys and known values were never sent (the schema). The rest was compressed with brotli and a dictionary built from sample files, then written as Base45 into the QR code. The EU covid certificate uses the same idea, packed less tightly. Dictionaries are versioned and never change, so a code printed today can always be decoded. Try your own data in the tool: paste, press Analyze, pick a type.",
    "demo.foot": "Demo data: a synthetic order list with 49 orders. The profile was built from 24 other files in the same format. Source:",
    "film.head": "Three short films",
    "film.intro": "Recorded from the live site. No sound.",
    "film.pack": "35 kB into one code", "film.packText": "Paste, analyze, pick a type, get the code, and unpack it again.",
    "film.lock": "Lock a code with a password", "film.lockText": "Choose a password, create the code, then open it: first with the wrong password, then with the right one.",
    "film.scan": "Read it on a phone", "film.scanText": "The scanner page on a phone screen reads a code from a photo.",
  },

  sv: {
    "nav.encode": "Koda", "nav.decode": "Avkoda", "nav.manage": "Hantera",
    "tag.scanner": "skanner", "tag.demo": "demo",

    "head.tagline": "Få plats med mycket mer i en QR-kod. En ordbok som är tränad på varje sorts innehåll gör jobbet, och 81 uppmätta ordböcker följer med. Du kan också låsa koden med ett lösenord utan att den blir större.",
    "head.new": "Ny här?", "head.demo": "Kör demon",
    "head.or": "eller", "head.films": "se filmerna",
    "head.phone": "På mobilen?", "head.scanner": "Öppna skannern",
    "head.how": "Så fungerar det:", "head.about": "Läs hur det fungerar",
    "head.source": "Källkod och avkodare:",

    "enc.example": "Hämta ett exempel",
    "enc.exampleNone": "— klistra in eget —",
    "exGroup.testdata": "Testdokument (vart och ett passar en typ i katalogen)",
    "exGroup.holdout": "Kontrolldokument (har aldrig använts för justering)",
    "exGroup.real": "Riktiga API-svar",
    "exGroup.examples": "Exempel",
    "enc.input": "Innehåll att packa: JSON eller vilken text som helst",
    "enc.placeholder": 'Klistra in vad som helst: JSON, en anteckning, en länk, CSV, en kalenderhändelse…',
    "enc.analyze": "Analysera",
    "enc.profile": "Om dina data",
    "enc.pick": "Välj typ",
    "enc.pickHelp": "Bara de alternativ som fungerar visas. Varje alternativ är uppmätt på dina data. Det minsta som klarar sig utan lagrade data rekommenderas.",
    "enc.hidden": "{0} alternativ till mättes och valdes bort. De får inte plats i en QR-kod, eller så beskriver profilen inte de här uppgifterna.",
    "enc.noneFit": "Ingenting får plats i en QR-kod i den här storleken. Använd typen Länk eller skicka mindre.",
    "enc.create": "Skapa QR-koden",
    "enc.ecc": "Felkorrigering",
    "enc.payload": "Kodtext",
    "enc.profileLock": "Profil",
    "enc.profileAuto": "Automatiskt: den som passar bäst",
    "enc.plain": "Enbart kodtext (rymmer mest)",
    "enc.fragment": "Länk: mobilkameran öppnar avkodaren",
    "enc.createBtn": "Skapa QR-kod",
    "enc.pipeline": "Steg för steg",
    "enc.original": "Original", "enc.minified": "Utan blanktecken",
    "enc.compressed": "Komprimerat", "enc.payloadRow": "Kodtext",
    "enc.fits": "Får den plats?",
    "enc.eccCol": "Felkorrigering", "enc.versionCol": "QR-version som krävs",
    "enc.printNote": "Version 40 är tät (177×177 rutor). Den fungerar på skärm. För utskrift bör du hålla dig till version 25 eller lägre med felkorrigering M.",
    "enc.theCode": "QR-koden",
    "enc.download": "Ladda ner PNG", "enc.copy": "Kopiera kodtexten",
    "enc.select": "Välj", "enc.recommended": "Rekommenderas",
    "enc.tooLarge": "Kodtexten är för lång för en QR-kod med den här felkorrigeringen. Prova nivå L, en profil eller typen Länk.",
    // ------------------------------------------------------------ kryptering
    "crypt.summary": "Skydda koden med lösenord",
    "crypt.help": "Frivilligt. En låst kod är exakt lika lång som en öppen, så skyddet tar ingen plats. Lösenordet hör till just den här koden. Det ingår inte i profilen, som är offentlig.",
    "crypt.suite": "Skydd",
    "crypt.off": "Inget lösenord: alla som har en avkodare kan läsa koden",
    "crypt.suiteF": "Lösenord, fungerar utan server",
    "crypt.suiteL": "Lösenord, döljer vilken sorts dokument det är",
    "crypt.suiteK": "Lösenord, kan spärras i efterhand",
    "crypt.suiteP": "Lösenord, kan läsas en enda gång",
    "crypt.code": "Lösenord",
    "crypt.codePlaceholder": "13 tecken",
    "crypt.generate": "Nytt lösenord",
    "crypt.copy": "Kopiera",
    "crypt.oneTime": "Förstör nyckeln efter första läsningen",
    "crypt.unlock": "Lås upp",
    "crypt.explainF": "Ingenting sparas någonstans. Den som läser behöver papperet och lösenordet, inget annat. Det fungerar utan nät, och det fungerar även om den här servern försvinner. Koden blir sex eller sju tecken längre, och det syns vilken profil den använder. Lösenordet hör till profilen, så läsaren skriver in det en gång.",
    "crypt.explainL": "Lösenordet är hela hemligheten. Servern sparar en liten post som talar om hur koden ska packas upp, men ingen nyckel. Själva koden visar inget om vilken sorts dokument det är. Ingen kan spärra koden, och ingen kan ta fram ett borttappat lösenord.",
    "crypt.explainK": "Lösenordet, plus en nyckel som ligger på servern. Tar du bort nyckeln kan ingen läsa koden igen, varken med eller utan lösenord.",
    "crypt.explainP": "Lösenordet, plus en engångsnyckel som är lika lång som innehållet och ligger på servern. Utan den nyckeln går koden inte att knäcka, hur mycket datorkraft som än används. Med rutan ikryssad förstörs nyckeln vid första läsningen, så koden kan läsas exakt en gång.",
    "crypt.needCode": "Ange ett lösenord. Utan lösenord kan den som har koden hämta allt som behövs för att läsa den.",
    "crypt.noteCode": "Skriv ner lösenordet innan du skriver ut. Det går inte att ta fram igen. Ett borttappat lösenord är ett förlorat dokument.",
    "crypt.resultHead": "Lösenord och nyckel till den här koden",
    "crypt.receipt": "Nyckel {0}, svit {1}. QR-koden innehåller bara nyckelns id. Ingenting på papperet visar vilken sorts dokument det är.",
    "crypt.receiptFree": "Svit F. Ingen nyckel sparas någonstans. Papperet och lösenordet är allt som behövs för att läsa.",
    "crypt.receiptOneTime": "Nyckeln förstörs vid första lyckade läsningen. Ett felaktigt lösenord förbrukar ingenting.",
    "crypt.markerSmaller": "Etiketten HZ1:E togs bort. Med den kräver koden QR-version {0}, utan den version {1}. Läsaren känner igen koden på nyckeln.",
    "crypt.markerOnlyWay": "Etiketten HZ1:E togs bort. Med den får koden inte plats i en QR-kod med den här felkorrigeringen.",
    "crypt.markerRequested": "Etiketten HZ1:E togs bort, som du bad om.",
    "dec.possiblyEncrypted": "om det här är en krypterad hZqr-kod finns nyckeln {0} inte på den här servern. Den har aldrig skapats här, eller så är den spärrad",
    "crypt.revoke": "Spärra nyckeln",
    "crypt.revoked": "Nyckeln är spärrad. Ingen kan avkoda den utskrivna koden längre, inte ens med rätt lösenord.",
    "crypt.noKey": "Nyckeln {0} till den här koden finns inte på servern. Den är spärrad, eller så har den aldrig skapats här. Koden går inte att läsa.",
    "crypt.forced": "Den här profilen kräver lösenord. Den skapades för att dess dokument aldrig ska skrivas ut oskyddade.",
    "crypt.askCode": "Koden är låst med nyckel {0}. Ange lösenordet. Servern har det inte.",
    "crypt.decKey": "nyckel",
    "crypt.askCodeFree": "Koden är låst. Ange lösenordet. Det finns ingen nyckel på någon server, så lösenordet är det enda som öppnar den.",
    "crypt.decNoteFree": "krypterad utan server: ingen nyckelpost användes, och ditt lösenord sparades inte",
    "crypt.remembered": "Upplåst med lösenordet som den här webbläsaren redan har för profilen.",
    "crypt.forget": "Glöm sparade lösenord",
    "crypt.forgot": "De sparade lösenorden är borttagna ur den här webbläsaren.",
    "scan.wrongCode": "Fel lösenord, eller så lästes koden fel. Koden kan inte tala om vilket: ett kontrollvärde hade gjort den längre. Prova lösenordet igen och skanna sedan om.",
    "crypt.decNote": "krypterad: servern slog upp nyckelposten, och ditt lösenord sparades inte",

    "dec.input": "Kodtext: texten från skannern, en HZ1-sträng, en länk eller äldre Base45 utan etikett",
    "dec.placeholder": "Klistra in det som QR-skannern gav dig",
    "dec.unpack": "Packa upp",
    "dec.type": "Typ", "dec.codec": "kodek", "dec.profileWord": "profilen",
    "dec.dictionary": "ordbok", "dec.record": "posten",
    "dec.legacy": "äldre Base45-format utan etikett",
    "dec.selfContained": "fristående: den här servern avkodade den och sparade ingenting",
    "dec.fromServer": "hämtat från servern, som lagrar uppgifterna och såg förfrågan",
    "type.standard": "Vanlig text", "type.packed": "Packad",
    "type.profile": "Profil", "type.link": "Länk",
    "type.encrypted": "Krypterad",

    "man.profiles": "Profiler",
    "man.profilesHelp": "En profil ligger på servern och talar om för båda ändar hur en sorts dokument packas. Den innehåller en ordbok byggd av dina exempelfiler, ett val av kodek och, om du vill, ett schema eller en egen JS-kodek. QR-koden innehåller bara profilens id och de packade uppgifterna.",
    "man.id": "Id", "man.name": "Namn", "man.codec": "Kodek",
    "man.samples": "Exempel", "man.avg": "Beräknad kodtext", "man.schema": "Schema",
    "man.dictV": "Ordboksversion", "man.config": "Inställningar", "man.delete": "Ta bort",
    "man.create": "Skapa en profil",
    "man.schemaEnc": "Schema",
    "man.auto": "Föreslå ett utifrån exemplen",
    "man.off": "Av: bara ordbok", "man.custom": "Eget schema (JSON nedan)",
    "man.sampleFiles": "Exempelfiler (2–32 JSON-filer; fler exempel ger en bättre ordbok)",
    "man.createBtn": "Skapa profil",
    "man.extend": "Utöka en profil",
    "man.extendHelp": "Lägg till fler exempelfiler i en profil som redan finns. Då byggs en ny version av ordboken. Äldre versioner ändras aldrig och sparas, så alla koder som redan är utskrivna går fortfarande att avkoda. Schemat är låst: nya exempel måste passa det, annars avvisas utökningen.",
    "man.newSamples": "Nya exempelfiler", "man.extendBtn": "Utöka",
    "man.links": "Länkar",
    "man.linksHelp": "Länkposter skapas på fliken Koda med typen Länk. De ligger kvar tills du tar bort dem här, eftersom en utskriven kod ska fortsätta fungera.",
    "man.created": "Skapad", "man.size": "Storlek", "man.hits": "Läsningar",
    "man.noProfiles": "Inga profiler än.", "man.noLinks": "Inga länkar än.",
    "man.declarative": "schema", "man.jsCodec": "JS-kodek",

    "scan.tagline": "Rikta kameran mot en hzQR-kod, så packas innehållet upp här. Fungerar med alla kodtyper.",
    "scan.start": "Starta kameran", "scan.orPhoto": "Eller avkoda ett foto av en kod:",
    "scan.pick": "Avkoda ett foto", "scan.again": "Skanna igen", "scan.copy": "Kopiera resultatet",
    "scan.word": "skanner", "nav.tool": "Koda och avkoda",
    "scan.scanning": "Skannar…", "scan.native": "Skannar… (inbyggd avläsare)",
    "scan.decoding": "Avkodar…", "scan.reading": "Läser bilden…",
    "scan.noCamera": "Kameran går inte att använda ({0}). Du kan fortfarande avkoda ett foto.",
    "scan.notFound": "Ingen QR-kod hittades, trots alla bildförbättringar i fyra storlekar. Prova ett skarpare foto, närmare och i jämnt ljus.",
    "scan.trying": "Läser fortfarande: försök {0}, {1}…",
    "scan.v.plain": "som den är", "scan.v.averaged": "medelvärde av flera bilder",
    "scan.v.contrast": "högre kontrast", "scan.v.denoised": "mindre brus",
    "scan.v.otsu": "hård tröskel", "scan.v.adaptive": "ojämnt ljus",
    "scan.rawText": "Den skannade texten",
    "scan.stop": "Stäng av kameran",
    "scan.paste": "Klistra in en kodtext i stället",
    "scan.share": "Dela",
    "scan.decodeFailed": "Det gick inte att avkoda: {0}. Den skannade texten står nedan.",
    "scan.homescreen": "Lägg till sidan på hemskärmen, så fungerar den som en app.",

    "explain.standard": "QR-koden innehåller texten som den är: en länk, vanlig text, ett vCard. Ingen komprimering och ingen server. Alla skannrar kan läsa den. Gränsen är låg (4 296 alfanumeriska tecken eller 2 953 byte), så typen passar korta texter där det viktigaste är att alla kan läsa dem.",
    "explain.packed": "Fristående. Innehållet komprimeras (brotli eller zstd) och skrivs in i QR-koden som Base45. JSON rensas först från blanktecken; allt annat packas precis som det är skrivet. Ingen lagrad profil behövs, så koden fungerar även om serverns data försvinner. Rymmer ungefär 2 860 byte komprimerat.",
    "explain.profile": "En profil på servern beskriver den här sortens dokument: en ordbok byggd av exempelfiler, eventuellt ett schema (nycklar och kända värden skickas aldrig) och valet av kodek. QR-koden innehåller bara profilens id och de packade uppgifterna. Det ger mest plats för kända format, men avkodaren måste nå servern eller ha en nedladdad kopia.",
    "explain.link": "Uppgifterna sparas på servern, och QR-koden innehåller bara en kort adress dit. Hur mycket som helst får plats, och koden blir liten och lätt att skanna. Men läsaren behöver nät, koden slutar fungera om posten tas bort, och servern har ditt innehåll och ser varje skanning. De tre andra typerna visar ingenting för servern.",
    "metrics.sizes": "{0} i original, {1} utan blanktecken.",
    "metrics.keys": "{0} olika nycklar förekommer {1} gånger. Nycklarna är ungefär {2} % av allt.",
    "metrics.values": "Värden: {0} strängar, {1} tal, {2} sant/falskt.",
    "metrics.entropy": "Strängarnas entropi: {0} bit per tecken.",
    "metrics.text": "Vanlig text, inte JSON: {0}, {1} tecken på {2} rader, {3} olika. Profiler kräver JSON, så det här packas som text.",
    "metrics.enums": "{0} fält har få olika värden (till exempel {1}: {2} olika värden på {3} förekomster).",
    "err.unreadable": "Servern svarade med något som inte gick att läsa",
    "ecc.L": "L: 7 % (rymmer mest)", "ecc.M": "M: 15 % (rekommenderas för utskrift)",
    "ecc.Q": "Q: 25 %", "ecc.H": "H: 30 %",
    "cod.B": "Brotli (packar hårdast)", "cod.Z": "zstd (snabbare)",
    "man.jsSummary": "Egen JS-kodek (avancerat; ersätter schemat)",
    "man.jsHelp": "Skriv koda(obj), som returnerar en Uint8Array eller en sträng, och avkoda(buf), som returnerar objektet. Koden körs avskild, utan filsystem, nät och moduler, och får ta högst 2 sekunder. Varje exempel kodas och avkodas som test innan profilen godkänns.",
    "foot.pipeline": "Stegen: rensa blanktecken → brotli eller zstd med en ordbok tränad på den sorts innehåll du skickar → Base45 (RFC 9285, som i EU:s covidbevis) → QR. En kod i version 40 med nivå L rymmer ungefär 2,9 kB komprimerat. Källkod:",
    "unit.bytes": "byte", "unit.chars": "tecken",
    "msg.fitsVersion": "✓ får plats (version {0}/L{1})", "msg.noFit": "✗ får inte plats i en QR-kod",
    "msg.fitsShort": "✓ får plats", "msg.tooLargeShort": "✗ för stor",

    // ---------------------------------------------------------------- demon
    "demo.tagline": "35 kilobyte JSON in, en QR-kod som går att skanna ut. Allt nedan körs direkt mot servern. Ingenting är inspelat i förväg.",
    "demo.run": "Kör demon", "demo.tool": "Öppna verktyget", "demo.again": "Kör igen",
    "demo.h1": "Uppgifterna",
    "demo.p1a": "Vi börjar med en orderlista i JSON på", "demo.p1b": ". Det är ungefär tio gånger mer än en QR-kod rymmer (som mest 3 kB). Så här ser den ut:",
    "demo.more": "  … och 49 order till.",
    "demo.h2": "Analysen",
    "demo.p2": "Servern mäter uppgifterna och provar sedan varje alternativ på riktigt. Varje kodtext byggs, och QR-kodaren får svara på om den får plats:",
    "demo.colOption": "Alternativ", "demo.colPayload": "Kodtext", "demo.colFits": "Får plats i en QR-kod?",
    "demo.metrics": "{0} olika nycklar förekommer {1} gånger och utgör ungefär {2} % av allt. {3} fält har få olika värden (till exempel {4}). Det är den upprepningen som går att ta bort.",
    "demo.winA": "Vanlig komprimering får precis plats. Profilen klarar det mycket bättre: dess ordbok och schema är byggda av filer i samma format, så QR-koden behöver bara innehålla det som är unikt för just den här listan. Koden blir mindre och får mer marginal.",
    "demo.winB": "Komprimerad som den är blir listan fortfarande för stor. Profilen får plats: dess ordbok och schema är byggda av filer i samma format, så QR-koden behöver bara innehålla det som är unikt för just den här listan.",
    "demo.winOther": "Rekommendationen är {0}.",
    "demo.h3": "QR-koden",
    "demo.encProfile": "Stegen: rensa blanktecken, använd schemat (nycklarna försvinner), komprimera med brotli och profilens ordbok (version {0}), skriv som Base45. Kvar av {1}:",
    "demo.encPlain": "Stegen: rensa blanktecken, komprimera, skriv som Base45. Kvar av {0}:",
    "demo.p3a": "Skanna den med mobilen: öppna", "demo.p3link": "skannern",
    "demo.p3b": "och rikta kameran mot skärmen. Eller låt demon göra det:",
    "demo.h4": "Tillbaka till JSON",
    "demo.p4": "Texten från QR-koden går till avkodaren. Den läser av typen, hämtar profilens ordbok och schema och packar upp:",
    "demo.same": "✓ Identiskt, byte för byte", "demo.sameRest": "Alla {0} order är tillbaka, avkodade som {1}{2}.",
    "demo.withDict": " med ordbok v{0}", "demo.asProfile": "profilen {0}",
    "demo.differs": "✗ Skiljer sig. Det ska aldrig hända.",
    "demo.h5": "Det var demon",
    "demo.p5": "Det här hände: nycklar och kända värden skickades aldrig (schemat). Resten komprimerades med brotli och en ordbok byggd av exempelfiler, och skrevs sedan som Base45 i QR-koden. EU:s covidbevis bygger på samma idé, men packar mindre hårt. Ordböckerna har versioner och ändras aldrig, så en kod som skrivs ut i dag går alltid att avkoda. Prova med egna uppgifter i verktyget: klistra in, tryck på Analysera och välj typ.",
    "demo.foot": "Demodata: en påhittad orderlista med 49 order. Profilen är byggd av 24 andra filer i samma format. Källkod:",
    "film.head": "Tre korta filmer",
    "film.intro": "Inspelade från den riktiga sajten. Utan ljud.",
    "film.pack": "35 kB i en kod", "film.packText": "Klistra in, analysera, välj typ, få koden och packa upp den igen.",
    "film.lock": "Lås en kod med lösenord", "film.lockText": "Välj ett lösenord, skapa koden och öppna den: först med fel lösenord, sedan med rätt.",
    "film.scan": "Läs den med mobilen", "film.scanText": "Skannersidan på en mobilskärm läser en kod från ett foto.",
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
