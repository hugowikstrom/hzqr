# E01 — Does hex conversion as a first step save bytes?

**Status:** complete, with one stated limitation (corpus provenance).
**Date:** 2026-11-27 · **Hypothesis under test:** supplied by J-P Nilsson (ResinTox).

## The claim being tested

> "Min tes är att köra hex-konvertering som steg ett. Det sparar många byte och
> är lätt att koda av även manuellt, om det skulle behövas."

The claim has two readings, and they are not the same claim. Both are tested.

- **H1 (literal):** serialise the document to hex, then compress. Expected
  saving against compressing the document directly.
- **H2 (table):** map recurring tokens — in practice JSON field names — to short
  hex codes via a lookup table, then compress. "Hex" here is how the codes are
  written, not a transform of the data.

A third question follows from both, and is where the QR actually pays:

- **H3 (alphabet):** hex as the *transport* alphabet for the finished payload,
  compared with Base45 (RFC 9285) and QR byte mode.

## Method

Three codecs at maximum setting: `brotli -q 11`, `zlib -9` (raw deflate,
`-15` window), `zstd -22`. No dictionaries in this experiment — dictionaries are
E02; mixing them would confound the question. Hex is uppercase, which is what QR
alphanumeric mode admits.

H2's key table is built **per document**, most frequent key first, so it is the
most favourable construction available: a global table would be larger and a
rarer key would get a longer code. The comparison "keys not sent at all" is a
proxy for schema encoding — values only, in a canonical key order, separated by
`\x1f`. It is a *proxy*: it does not decode, it only bounds what schema encoding
can reach. The real encoder's figure will land near it, not above it.

Every figure below is a **median across documents**, with the range and the
count of documents where hex was worse, because a mean over a mixed-size corpus
is dominated by the big files.

### Corpora

| | n | median size | provenance |
|---|---:|---:|---|
| **A** hzQR corpus | 81 | 3.2 kB | `examples/` + `testdata/` — synthetic and real (SMHI, Oslo Bysykkel, Open Food Facts) |
| **B** FHIR R4 | 2479 | 3.9 kB | HL7's official `examples-json.zip`, instance examples only |

Corpus B excludes `*.profile.json`, `*.canonical.json`, `*.schema.json`, anything
outside 300 B – 60 kB, and anything without a `resourceType`. B is dominated by
terminology artifacts (ValueSet 668, CodeSystem 490, StructureDefinition 399),
which are **not** what a QR would carry, so B is also reported split into a
clinical-ish stratum and a terminology stratum.

## Results

### H1 — hex first, then compress: refuted

Positive numbers mean hex made the payload **larger**.

| corpus | codec | median | range | worse in |
|---|---|---:|---|---:|
| A | brotli -q11 | **+20.4 %** | +5.6 % .. +52.0 % | 81/81 |
| A | zlib -9 | +18.8 % | +11.0 % .. +27.8 % | 81/81 |
| A | zstd -22 | +13.5 % | +6.3 % .. +33.7 % | 81/81 |
| B | brotli -q11 | **+34.6 %** | +10.0 % .. +56.1 % | 2479/2479 |
| B | zlib -9 | +19.7 % | +12.8 % .. +89.8 % | 2479/2479 |

2560 of 2560 documents got larger. There is no stratum, size class, codec or
corpus in which H1 holds.

Why, mechanically: hex doubles the symbol count while halving the information
per symbol, so the entropy is in principle conserved — but the LZ layer is not
symbol-agnostic. Every match length and every back-reference distance doubles,
moving both into longer codes, and brotli's context modelling is built around
byte-aligned structure that hex destroys. The smaller the document, the worse it
gets, because there is less match-length saving to offset the fixed costs:
`app-config.json` (319 B) lost 40 %, `sensor-archive.json` (90 kB) lost 9 %.

### H2 — a hex code table: holds, but leaves half the gain unclaimed

Negative numbers mean smaller.

| corpus | stratum | n | hex code table | keys not sent at all |
|---|---|---:|---:|---:|
| A | all | 81 | −11.2 % | **−19.9 %** |
| B | clinical-ish | 315 | −20.5 % | **−35.6 %** |
| B | terminology | 1773 | −17.8 % | **−34.9 %** |
| B | all | 2479 | −18.4 % | **−35.0 %** |

So the instinct is sound — the table is worth 18 % on FHIR — but it captures
only about **56 %** of what the same table makes available. The saving comes from
the table, not from hex: once a table of field names exists, the field names do
not need to be transmitted in any encoding at all.

### H3 — hex as the transport alphabet: the expensive choice

QR alphanumeric mode costs 11 bits per 2 characters (5.5 bits/char). Per byte of
finished payload:

| alphabet | chars/byte | QR bits/byte | vs Base45 | hand-decodable |
|---|---:|---:|---:|---|
| QR byte mode | 1.00 | 8.00 | −3 % | no |
| **Base45** (RFC 9285) | 1.50 | **8.25** | — | no |
| Crockford Base32 | 1.60 | 8.80 | +6.7 % | yes |
| **hex** (Base16) | 2.00 | **11.00** | **+33.3 %** | yes |

Hex needs a third more of the QR's capacity than Base45 for the same bytes,
which is a quarter less data in a given symbol. Verified on corpus A's
169,699 compressed bytes: 1,400,020 bits as Base45 against 1,866,689 as hex.

This is the finding that matters most, because the QR symbol is the binding
constraint in this whole design — not the compressor.

## Interpretation

H1 should be dropped. H2 should be taken further than hex. H3 has a middle
option the original claim did not consider.

The stated goal behind hex — **manual decodability** — is a real engineering
requirement and should not be dismissed with a density argument. It just has a
price, and the price is now measured: 33 % of QR capacity. **Crockford Base32**
buys nearly the same property for 6.7 %: it is a subset of the QR alphanumeric
charset, case-insensitive, and deliberately excludes `I`, `L`, `O` and `U` so
that hand transcription cannot confuse them — which hex, with its `0`/`O` and
`1`/`I` adjacency in print, does not protect against. If a human may ever have to
read the payload aloud or type it, Base32 is both denser *and* safer than hex.

### What this experiment does not show

- **Nothing about dictionaries.** H1 was tested without them. A pre-trained
  dictionary could in principle interact with hex differently; it is implausible
  (the dictionary would have to be hex too, doubling it against the same 32 kB
  zlib window) but it is not tested here. → E02.
- **Nothing about FEvIR's own resources.** Corpus B is HL7's published example
  set, which is synthetic, and skewed toward terminology. The CoSPIRIT payloads
  are ResearchStudy / Group / CQL artifacts and are not represented. → needs the
  raw JSON from FEvIR.
- **The H2 upper bound is a proxy**, not a working encoder. It bounds schema
  encoding; it does not demonstrate it.
- **Single run, no variance reported.** All three codecs are deterministic at
  these settings, so repetition would be exact; the spread reported is across
  documents, not across runs.

### Hypothesis generated for E03

Corpus B contains `urn:uuid:` in 210 files and `"system": "http://…"` in 1598 of
2658 — 60 %. FHIR carries a great deal of *binary and enumerable data written as
text*: UUIDs (36 chars for 16 bytes), terminology system URIs, ISO timestamps,
base64 attachments. Converting **those specific fields** to their native binary
form before compression is the defensible version of the hex intuition, and the
one place where "convert to a denser representation first" should win. It is
untested. E03 should test it per field class, not globally.

## Reproduction

```sh
python3 research/E01-hex-first/01-hex-first.py            # corpus A, H1 + H3
python3 research/E01-hex-first/02-tokenisation.py         # corpus A, H2
curl -sSLO https://hl7.org/fhir/R4/examples-json.zip && mkdir -p fhir && (cd fhir && unzip -oq ../examples-json.zip)
python3 research/E01-hex-first/03-fhir.py       ./fhir    # corpus B, H1 + H2
python3 research/E01-hex-first/04-clinical-subset.py ./fhir   # corpus B, stratified
```

Requires `brotli` on PATH and Python 3.14 (`compression.zstd`). Scripts 01–02
read `examples/` and `testdata/` relative to the repository root. Corpus B is not
vendored — it is 20 MB compressed, 200 MB unpacked, and HL7 is its canonical
source.
