# E24 — DaVinci as a third codec: what a dictionary is actually worth

**Status:** complete. **Date:** 2026-12-11.
29 documents from `testdata/` against all 82 catalogue dictionaries. Unit:
bytes entering Base45, and the QR version `qrencode` lands on. Baseline
everywhere: **minified JSON**.

## Why

Every codec hZqr has ever measured — zlib, brotli, zstd — uses a dictionary
the same way: as an **LZ prefix**, a region earlier in the window that
back-references may point into. It offers match *sources* and nothing else.

[DaVinci](https://github.com/hugowikstrom/davinci) is a context-mixing codec,
which has no LZ layer to prefix. Its dictionary therefore has to work
differently: the model is run over the dictionary bytes without coding them,
so every context table, both match indices, the word model, the stride
detector and all five mixers start warm. The question this experiment asks is
not "is DaVinci smaller" — it is whether those are the same thing with
different mechanics, or whether one is worth materially more than the other
at the size a QR code imposes.

The size matters because it is the worst case for context mixing. A model
that has seen 700 bytes has learned almost nothing, and a cold CM coder is
expected to lose to brotli outright.

## Design

| dimension | levels |
|---|---|
| codec | brotli -q 11 · zstd -19 · DaVinci model set 2, raw mode |
| dictionary | none · the profile's raw dictionary (6.7–32.8 kB) |
| document set | `catalogue` (11, real content matching a type) · `holdout` (15, never used for anything) · `wild` (3, real web JSON up to 143 kB) |
| level | DaVinci 1 through 9 |
| profile | all 82, measured per document per codec |

**Dictionary selection is the incumbent's.** For each document the dictionary
used is the one **brotli** does best with, found by compressing against all 82.
That is deliberately conservative toward DaVinci, and it answers the question
hZqr would actually face: what is gained by changing only the codec letter,
leaving the catalogue and its selection machinery alone.

The bytes measured are the bytes hZqr hands the codec — the profile's
structure transform applied to minified JSON — produced by calling hZqr's own
`compress()`, so the brotli and zstd baselines are what the tool ships rather
than a separate call to a library. DaVinci is invoked in raw mode (a length
and the coded block), because the framed 24-byte header duplicates what
hZqr's own header already says and 28 bytes is 4–9 % of a QR payload.

## What it shows

**1. Cold, DaVinci loses. Warm, it wins by more than brotli gains at all.**

| set | docs | brotli | DaVinci | | brotli + dict | zstd + dict | DaVinci + dict | vs brotli |
|---|---|---|---|---|---|---|---|---|
| `catalogue` | 11 | 6 367 | 6 574 | +3.3 % | 6 069 | 6 859 | 5 321 | **−12.3 %** |
| `holdout` | 15 | 7 392 | 7 853 | +6.2 % | 6 814 | 7 457 | 5 958 | **−12.6 %** |
| `wild` | 3 | 30 358 | 26 042 | −14.2 % | 30 284 | 32 470 | 25 975 | **−14.2 %** |

On the 26 short documents the dictionary is worth **−21.8 %** to DaVinci and
**−6.4 %** to brotli: three and a half times as much. That ratio, not the
−12.5 % headline, is the result. The headline is a consequence of it, and it
reverses the moment the dictionary is taken away.

`wild` behaves differently and consistently so: at 143 kB the model warms up
on the document itself, DaVinci wins without any dictionary, and the
dictionary then adds nothing (23 728 → 23 771 B — very slightly *worse*,
because 32 kB of foreign statistics displace the document's own).

**2. 19 of 26 short documents land on a strictly smaller QR version**, which
is the only unit that changes anything physical. `product-specs-de` goes from
version 12 to 9, `telemetry-weather-sv` from 25 to 21, `checklist-safety-de`
from 15 to 13.

**3. Two documents get bigger, and not because of dictionary choice.**
`contract-nda-en` 21 → 23 and `shipping-customs-en` 10 → 11. Both have
dictionaries holding text that is nearly a duplicate of the document, which
an LZ match copies for almost nothing while a context-mixing coder pays per
bit however certain it is. Letting DaVinci choose freely among all 82
dictionaries fixes neither, and gains only 0.9 pp overall (−12.6 % → −13.5 %),
so this is the shape of the data rather than a selection failure.

**4. DaVinci wants the same dictionary brotli does**, in 11 of 15 held-out
documents. No new selection machinery is needed.

**5. The level does nothing at this size.** Levels 1–9 give byte-identical
output, because DaVinci's tables are capped by the input length and level 1
already allocates more than any QR payload can fill. Checked up to 143 kB.
This is what lets one codec letter pin a model set without also pinning a
level.

**6. The cost is the dictionary, not the payload.** About 130 ms to pack and
the same to unpack, of which the payload is roughly 5 ms; the rest is priming
on a 32 kB dictionary at ~0.24 MiB/s. Affordable per code — the scrypt step
already costs 150–400 ms on a phone — but not inside automatic profile
selection, which measures a shortlist of candidates. Score the shortlist with
brotli and pack the winner with D.

## What it does not show

- **Nothing about the browser.** Both measurements ran a native binary. The
  web and PWA decoders are JavaScript and there is no DaVinci build for them,
  so these payloads cannot be read where most codes are scanned. That, not
  the ratio, is what keeps codec D out of the catalogue.
- **Nothing about a cached primed model.** Priming is a pure function of the
  dictionary, so the warmed state could be computed once per profile and
  reused, which would remove almost all of the 130 ms. It was not built and
  not measured, so the timing above is the honest upper bound rather than the
  achievable one.
- **Nothing about encryption.** The cipher is length-preserving, so the body
  is character for character what it would be in the clear; but the codec
  letter is part of the key-derivation tweak and the combination was not
  measured end to end.
- **Nothing about dictionaries trained for DaVinci.** Every dictionary here
  was built by greedy facility location on brotli measurements. A dictionary
  selected against model priming could differ, and the −21.8 % is therefore a
  floor rather than a ceiling.
- **A small sample.** 26 short documents, one machine, one build. The
  per-document figures are in `results-per-document.json`; three of them
  disagree with the headline and are named above rather than averaged away.

## Reproducing

```sh
export HZQR_DAVINCI=/path/to/davinci   # a build whose `davinci modelset` is 2
cd research/E24-davinci-codec
python3 measure.py 6      # -> results-per-document.json  (~31 s)
python3 sweeps.py         # -> results-sweeps.json        (~25 s)
python3 qr-version.py     # -> results-qr-version.json; reads the first
```

`measure.py` takes the DaVinci levels to measure as a comma-separated
argument; the level makes no difference here, which is finding 5.
