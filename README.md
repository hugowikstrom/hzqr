# hZqr

*Dictionary-selected compression for QR codes — and for protocols that repeat
themselves.* The name sets **hZ** in blue and **qr** in black.
Measurements: **/results** on the live site, or
[`REPORT.md`](REPORT.md) for the short version and [`paper/`](paper/) for the
argued one.

Pack ~35 kB of JSON into a **single QR code**.

Live tool: **https://hzqr.nattviken.com** · Guided demo: **/demo** ·
Mobile scanner: **/scan** (installable PWA — camera scanning, or decode a photo)

## Two channels

**QR codes, first.** A printed symbol that carries the document itself rather
than a link to it: a prescription, a ticket, a patient summary, a machine
configuration. No network, no server, no account — the data is in the ink.

**Compressible protocols, second.** The same dictionary and header machinery
applies to any link on which devices exchange repetitive structured messages.
Over a byte-transparent connection the alphabet layer is dropped entirely, and
what remains is the compressed bytes behind a one-byte header — which also
removes the ~3 % that the QR alphabet costs.

## How

A QR code holds at most ~3 kB. hZqr gets an order of magnitude more through it by
combining schema encoding (keys and known values are never transmitted),
dictionary compression (brotli/zstd against a dictionary built from sample files)
and Base45 (RFC 9285 — the QR alphanumeric-mode encoding the EU covid certificate
used). Measured on the reference data set: 35 kB of JSON → **1.8 kB payload**,
QR version 32/L, bit-for-bit identical round-trip.

## The five payload types

| Type | QR carries | Needs | Capacity |
|---|---|---|---|
| **Standard** | the text as-is | any scanner | 4,296 alnum chars / 2,953 bytes |
| **Packed** | `HZ1:P<K>:<Base45>` — self-contained compressed data | the hZqr decoder (web or CLI) | ~2,860 bytes compressed |
| **Profile** | `HZ1:R<K><ID>[.<V>]:<Base45>` — profile id + packed data | the decoder plus the profile (server or downloaded copy) | best by far for known formats |
| **Encrypted, fetch-free** | `HZ1:F<K>[<ID>[.<V>].]<SALT>:<Base45>` — the envelope and a per-code salt | the decoder, the profile, and **the password** — never the server | identical body, +6 or +7 header |
| **Encrypted, key record** | `HZ1:E<KEYID>:<Base45>` — a key id and nothing else. The `HZ1:E` label and colon are dropped, leaving `<KEYID><Base45>`, only for a code where they cost a QR version (about 1 in 12) | the decoder, the key record, and **the password** | identical body, −1 header |
| **Link** | a short URL; the server returns the data directly | connectivity + the server | unlimited |

Encryption costs nothing in the body, which is the whole difficulty: the
cipher is length-preserving, so the Base45 body is character for character
what it would have been in the clear. Only the header differs, and the two
forms differ in opposite directions. `HZ1:F` puts the envelope back on the
wire and needs no server at all, at +6 or +7 characters. `HZ1:E` moves the
codec, profile and dictionary into a key record, so its header is one
character **shorter** than the readable profile code and the document kind is
no longer legible from the symbol — at the cost of a fetch on every read.
One FHIR bundle, all three forms: **318 readable, 317 with a key record, 325
fetch-free.**

**The password belongs to the profile, not to the code.** A reader is given
it once, and the expensive half of the key derivation is keyed on the profile
so scrypt runs once and is cached; each code then costs one HMAC rather than
another 150–400 ms on a phone.

Encryption is deliberately **not part of a profile**: a profile is public,
shared and immutable; a key record belongs to one code, is readable by anyone holding that code (except in suite S, which keeps its secret on the server), and can be deleted. A profile may
*demand* encryption and the encoder then refuses to produce a readable code
for it, but the key and the password never live in it. The key record is
served publicly because every decoder must resolve it, so **the password is
the only thing that withholds the content**, and the server never stores it.

A served key record also means a password can be guessed offline by anyone
who has photographed the code. **Suite S closes that.** The server keeps a
32-byte secret it never serves; a reader sends `scrypt(password, salt)` to
`POST /api/keys/<ID>/unlock` and derives the key from the answer. The server
allows five wrong passwords per key in fifteen minutes, so a password can be
guessed only there, 480 times a day. The code is no longer than under any
other suite. It needs the network at every read, and anyone holding the code
can lock it for fifteen minutes. Passwords the tools generate are 16
characters (79 bits), which is what the other suites rely on.

`<K>` is the codec: `B` = brotli -q 11 (default; measured 5–9 % smaller than
zstd -19 on JSON), `Z` = zstd -19. The web tool's **Analyze** step measures every
option — payload actually built, QR encoder actually asked — and recommends one.

### Choosing a profile: automatic, or locked

Pass `profile: "auto"` to `/api/encode` and the server finds the best profile
itself. Trying every catalogue profile would mean one compression each per
request, so each profile carries a precomputed signature — its key names and
its most frequent words — and only a shortlist of the best-scoring candidates
is measured for real. Typical cost: 250–500 ms.

Measured on `testdata/`, automatic selection produces payloads **0.9 % smaller
on average** than locking to the type the document actually is, and never
larger. It optimises bytes rather than names, so it will happily pick
`contract-employment-en` for an NDA when that dictionary compresses it better.

Lock instead — `profile: "<ID>"` — when you want every printed code to name the
same profile regardless of content, which is usually what you want for a
production run. The web UI offers both in the **Profile** dropdown.

If a document carries a `type` field naming a catalogue type, that profile is
always measured, however the signature scored it. Number-heavy documents have
too few words for the signature alone to tell languages apart.

## Versioned, immutable dictionaries

A brotli raw dictionary is an LZ prefix: back-reference distances are measured
from the start of the data, so growing an existing dictionary would shift every
distance and silently break all previously printed codes. hZqr therefore never
mutates a dictionary:

- Extending a profile with new samples builds a **new dictionary version**;
  every older version is kept forever.
- Payloads carry the version they were packed with (`.<V>` in the header;
  absent means version 1), so a code printed today decodes forever.
- The schema is **frozen** on extension — new samples must round-trip through
  it, or the extension is refused.

## The C++ CLI

A standalone encoder/decoder in [`cpp/`](cpp/) that works offline from a
downloaded profile configuration — and, when online, upgrades its own
dictionaries on demand.

```sh
sudo apt install libbrotli-dev libzstd-dev   # curl needed at runtime for fetch
cd cpp && make                               # -> hzqr-cli
```

```sh
# Download a profile: configuration JSON + every dictionary version
./hzqr-cli fetch -i ZZBEDU                   # -b <base-url> to use another server

# Decode a scanned payload (profile, packed, legacy bare Base45, or fragment)
./hzqr-cli decode -c profile-ZZBEDU.json -p 'HZ1:RBZZBEDU:...'

# Encode JSON to a profile payload
./hzqr-cli encode -c profile-ZZBEDU.json < data.json

# Self-contained packed payload, no profile needed
./hzqr-cli encode --packed -k B < data.json
```

If a payload names a dictionary version missing locally, `decode` fetches just
that version from the profile's base URL and continues; `--offline` turns this
off and fails with a clear message instead. Profiles that use a custom JS codec
are web-only (the CLI refuses them explicitly).

## Server API

The server (Node, zero dependencies, [`server/`](server/)) exposes the endpoints below. Request
and response bodies use English field names throughout — `type`, `codec`,
`profile`, `samples`, `sizes`, `options`, `metrics`, `fits`, `error`:

| Endpoint | Purpose |
|---|---|
| `POST /api/analyze` | measure the data and every type/profile option, with a recommendation |
| `POST /api/encode`, `POST /api/decode` | the pipeline itself |
| `GET /api/profiles` · `POST /api/profiles` | list / create profiles (samples → dictionary + auto-suggested schema) |
| `GET /api/profiles/<ID>/export` | downloadable profile configuration (what the CLI consumes) |
| `GET /api/profiles/<ID>/dict/<V>` | dictionary version `<V>` (`dict-v<V>.bin`), immutable, cacheable forever |
| `POST /api/profiles/<ID>/extend` | extend with new samples → new dictionary version |
| `POST /api/links` · `GET /r/<id>` | store data / have the QR return it directly |
| `GET /api/examples` · `GET /api/examples/<name>` | the bundled example documents, offered as a picker in the UI |
| `POST /api/log` · `GET /api/log?day=` | a scanner or script-error report from a page / one day of the log |

### The log

The server writes one JSON line per request to `data/logg/<day>.jsonl`
([`server/log.mjs`](server/log.mjs)): method, path, status, duration and
sizes, and for an encode or a decode what it did — type, profile, suite,
lengths, and the error text when it failed. The scanner page reports each read
to `POST /api/log`: image size, attempts, which enhancement found the code, or
that none did. A script error on any page is reported the same way.

The log never holds a payload, a password, a cookie or an address. A visitor
is a keyed hash of the address, so one visitor's requests can be followed
without the log saying who it is. Files older than 90 days are deleted.

Everyone the gate has let in reads it at `/log` (key ids are shown to an
admin only, because a key id is enough to revoke a key; an invite link's
token is never written at all): one day at a time, filtered by kind, by
outcome and by free text, with counts and the most common errors for whatever
the filter leaves, and a download of the lines shown. Logging is on when
`HZQR_LOG_DIR` is set or `NODE_ENV=production`; a test server has neither.

Profile schemas are declarative JSON — `{"fields": [{"name": …, "type": …}]}`
with types `const`, `int`, `number`, `string`, `bool`, `enum`, `datetimeMin`,
`decimal2`, `pattern`, `object`, `array`. Constants are verified at
encode time: a mismatch is refused, never silently rewritten. Custom JS codecs
run in a sandboxed child process (`node --permission`, isolated vm context,
memory cap, kill timer).

## Repository layout

```
server/    Node server: pipeline, profiles, analysis, sandbox
public/    web UI, guided demo, mobile scanner
cpp/       standalone C++ CLI (hzqr-cli)
python/    single-file Python implementation
examples/  50 curated example documents, measured
testdata/  independent test set: hand-written + real open data
catalog/   81 measured profiles, each with a trained dictionary
scripts/   catalogue training
```

[`examples/`](examples/) holds 50 fictional documents from 250 B to 90 kB,
chosen for structural variety, each measured against the live server.

[`testdata/`](testdata/) is the independent check: documents that share the
catalogue's *types* but none of its training data — ten written by hand plus
real API responses from SMHI, Oslo Bysykkel and Open Food Facts. Against real
content a catalogue profile saves about **25 %**, not the 44 % the catalogue's
own synthetic figures suggest. The gap is documented rather than hidden, and
two real overfitting bugs were caught this way.

[`catalog/`](catalog/) is a standard library of **81 profiles chosen by
measurement** — clustered from real documents rather than named by type — each
with a trained dictionary at the 32 kB cap. It replaced an earlier library of
1,000 type-named synthetic profiles. See
[`research/E05-dictionary-set/`](research/E05-dictionary-set/) for the
measurements and for how overfitted dictionaries are guarded against.

## Where the catalogue lives

This repository is **private**. The catalogue's artefacts are not: the
dictionaries and schemas are published on their own at
[hugowikstrom/hzqr-catalog](https://github.com/hugowikstrom/hzqr-catalog) under CC0, because a printed QR
code has to stay decodable without an account and without this particular
server surviving.

**That guarantee holds for encrypted codes too, provided they are the
fetch-free kind** — `HZ1:F`, where the codec, the profile and a salt travel
in the header and the password is the reader's own. Nothing is stored
anywhere, so there is no server to outlive. That form exists precisely
because the first encrypted form did not have this property.

**It does not hold for `HZ1:E`**, whose key record lives on the issuing
server, and the exception is worth stating loudly rather than leaving to be
discovered. No decoder caches the record yet, so such a code dies with the
server; caching would reduce that to "one fetch, ever" but not remove it, and
the key cannot be rotated because for a printed code the key *is* its
readability. What `HZ1:E` buys for that dependency is revocation and a
hidden document kind. Choosing it is choosing the trade.

`catalog/profiles/` in this repository holds 81 profiles, chosen by
measurement rather than by naming, and the published bundle at
`hugowikstrom/hzqr-catalog`, which `bundle` downloads, holds the same 81. An
**earlier** 1,000-profile synthetic library — 25 families × 8 subtypes × 5
languages — was published there before; it remains in that repository's
history at `420727e` for any code printed against it.

| this repository's catalogue | |
|---|---|
| Profiles | 81, each measured against held-out documents |
| Dictionaries | 2.5 MB total — every one at the 32 kB cap |
| Whole catalogue | 2.9 MB over 163 files |
| What a decoder actually downloads | one profile, typically **under 35 kB** |

### Carry the catalogue, download the rest

A decoder is meant to **hold the whole catalogue locally**. Install it once and
every catalogue payload decodes offline, with no config file and no network:

```sh
./cpp/hzqr-cli bundle          # or: python3 python/hzqr.py bundle
./cpp/hzqr-cli decode -p 'HZ1:RBE89FHE:…'     # no -c needed
./cpp/hzqr-cli encode -i E89FHE < data.json   # lock to a profile by id
```

That is one request of about 0.6 MB for all 81 profiles, unpacked to
`$XDG_DATA_HOME/hzqr/catalog` (override with `-d`, or point `HZQR_CATALOG` at
an existing copy). Search order: `$HZQR_CATALOG`, `catalog/profiles` beside the
binary, `../catalog/profiles`, then the XDG data directory.

Only what the bundle does not hold is downloaded — a private profile, or a
dictionary version added after the bundle was built:

```sh
./cpp/hzqr-cli fetch -i <ID>                                 # public catalogue
./cpp/hzqr-cli fetch -i <ID> -b https://hzqr.nattviken.com   # this server
```

The catalogue is published both ways for exactly this reason: as
`catalog.tar.gz` for the bulk install, and as individual
`profiles/<ID>/{profile.json,dict-v1.bin}` files for fetching one at a time.
Both clients work out for themselves which kind of source `--base` points at.

## Other implementations

| Language | Path | Notes |
|---|---|---|
| JavaScript | `server/` | the server and web UI |
| C++ | `cpp/` | CLI, NDK-ready core; brotli + zstd via system libraries. Reads and writes encrypted codes too, which adds libcrypto and ICU |
| Python | `python/hzqr.py` | single file, no pip install for zstd (Python 3.14's `compression.zstd`); brotli via the `brotli` package or the `brotli` CLI |

```sh
python3 python/hzqr.py fetch --id <ID>            # from the catalogue on GitHub
python3 python/hzqr.py decode --config profile-<ID>.json --payload 'HZ1:RB...'
python3 python/hzqr.py encode --packed --codec Z < data.json   # pure stdlib
```

All three are verified interoperable in both directions: a payload produced by
any one of them decodes in the other two, byte-identically.

The web UI is available in English and Swedish; the picker is in the page
header and the choice is remembered. Adding a language means adding a block to
`public/i18n.js` — missing strings fall back to English rather than showing
keys.

## Licence

hZqr is free software: you can redistribute it and/or modify it under the
terms of the GNU General Public License as published by the Free Software
Foundation, either version 3 of the License, or (at your option) any later
version. It is distributed in the hope that it will be useful, but WITHOUT ANY
WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR
A PARTICULAR PURPOSE. The full text is in [`LICENSE`](LICENSE).

Copyright © 2026 Hugo Wikström.

Two files are other people's work and keep their own licences, both of which
allow use in a GPL-3 work: `public/jsqr.js` (jsQR, Apache License 2.0) and
`cpp/vendor/json.hpp` (JSON for Modern C++, MIT).
