# E22 — the whole matrix in one unit: codec × structure × dictionary

**Status:** complete. **Date:** 2026-12-05.
84 held-out documents across 28 FHIR resource types, three per type, never
seen by any dictionary or schema. The same corpus and split as E12, from HL7's
published FHIR R4 example pack (`examples-json.zip`). Unit: bytes.

## Why

E12 measured this in two halves that could not be laid side by side: the
structure layers in QR characters with Brotli only, and the codecs in bytes
with two structures only. Neither kept the size of the documents themselves,
so nothing could be stated against the original, and the schema-typed layer
was never run with zlib or Zstandard.

E12's cells are reproduced exactly where the two overlap (739 / 240 / 604 /
224 for Brotli, and every zlib and Zstandard cell), so the corpus and method
are the same and the new cells can be read beside the old.

## Design

| dimension | levels |
|---|---|
| codec | none · brotli -q11 · zlib -9 · zstd -19 · zstd -19 with a bare frame |
| structure | as-file · minified · `json-shape-v1` · keys-dropped · typed by inferred schema |
| dictionary | none · one trained on the same arrangement, 32 kB |

- **as-file** is the document as published, whitespace included. This is what
  E10, E12 and E13 called "plain".
- **minified** is the same JSON without insignificant whitespace. It is what
  the encoder actually feeds the codec when no transform applies.
- **`json-shape-v1`** is the shipped transform, which a decoder reverses.
- **keys-dropped** sends the values alone and **cannot be decoded**. It is a
  bound, kept because E12 reported it.
- **typed** infers a schema from the training documents. Its fixed-width part
  is counted as uncompressed bytes.

## Median bytes

Original: median 3,328 B, mean 8,118 B.

| codec | dictionary | as-file | minified | `json-shape-v1` | keys-dropped | typed |
|---|---|--:|--:|--:|--:|--:|
| none | no | 3,328 | 2,078 | 2,037 | 1,443 | 1,075 |
| brotli -q11 | no | 739 | 616 | 604 | 473 | 400 |
| **brotli -q11** | **yes** | 240 | **212** | 224 | 191 | 198 |
| zlib -9 | no | 867 | 746 | 734 | 582 | 508 |
| zlib -9 | yes | 242 | 221 | 228 | 196 | 202 |
| zstd -19 | no | 884 | 772 | 759 | 610 | 530 |
| zstd -19 | yes | 256 | 228 | 236 | 214 | 226 |
| zstd -19, bare frame | no | 880 | 768 | 755 | 606 | 526 |
| zstd -19, bare frame | yes | 252 | 224 | 232 | 210 | 222 |

Medians, each cell on its own, so a row does not describe one document.

## Mean saving against the original, per document

| codec | dictionary | as-file | minified | `json-shape-v1` | keys-dropped | typed |
|---|---|--:|--:|--:|--:|--:|
| none | no | 0.0 % | 34.6 % | 36.2 % | 53.7 % | 63.6 % |
| brotli -q11 | no | 75.3 % | 78.6 % | 79.2 % | 84.4 % | 87.4 % |
| **brotli -q11** | **yes** | 90.8 % | **91.7 %** | 91.3 % | 92.5 % | 92.3 % |
| zlib -9 | no | 70.7 % | 74.1 % | 74.8 % | 80.9 % | 84.7 % |
| zlib -9 | yes | 90.5 % | 91.7 % | 91.3 % | 92.6 % | 92.4 % |
| zstd -19 | no | 69.9 % | 73.1 % | 73.9 % | 80.2 % | 84.1 % |
| zstd -19 | yes | 89.9 % | 90.8 % | 90.4 % | 91.7 % | 91.4 % |
| zstd -19, bare frame | no | 70.1 % | 73.3 % | 74.1 % | 80.4 % | 84.3 % |
| zstd -19, bare frame | yes | 90.1 % | 91.0 % | 90.6 % | 91.9 % | 91.6 % |

## What it shows

**A third of every document is whitespace.** Minifying alone removes 34.6 %.
The earlier experiments used the published file as their baseline, so every
structure layer they measured was credited with removing whitespace as well.

**With a dictionary, minified JSON beats the shipped transform.** Brotli with
a dictionary gives 212 B on minified JSON and 224 B on `json-shape-v1`.
Document by document, minified is smaller in 66 of 84, equal in 2 and larger
in 16; over all 84 it is 3.0 % smaller in total (49,677 B against 51,226 B).
zlib and Zstandard agree: 67 of 84 and 63 of 84. Without a dictionary the
order reverses and the transform wins, by 1.2 % to 1.9 % in total.

This is E12's interaction again, one step further along. The shape stream
moves the field names out of the places the dictionary learned to find them.
What E12 and E13 reported as the structure layer's gain on top of a dictionary
(240 → 224, 6.7 %) is smaller than what minifying alone gives (240 → 212,
11.7 %).

**A schema still beats both, but it is not a free lunch.** Typed with a
dictionary is 198 B, and smaller than minified in 66 of 84 documents (7.7 % in
total). That needs a schema per document type at both ends. The undecodable
keys-dropped bound is 191 B, so there are at most 21 B between minified JSON
and anything a structure layer could reach here.

**The dictionary is still the large step, and the codec the small one.** On
minified JSON a dictionary takes Brotli from 616 B to 212 B (65.6 %). Between
codecs, with a dictionary: zlib is 9 B behind Brotli at the median and
Zstandard 16 B.

**The median flatters zlib.** At the median zlib is 4 % behind Brotli
(221 against 212). In total bytes it is 13.6 % behind (56,449 against 49,677),
because it loses most on the larger documents; it is smaller than Brotli in 32
of 84. Zstandard is 12.3 % behind in total and smaller in 5 of 84.

**Zstandard's container is 4 bytes of its deficit, not most of it.** Dropping
the checksum and the dictionary id saves exactly 4 B in every document. The
magic number and frame header remain and cannot be removed with the reference
tool.

## What this does not show

- **One corpus, one way of building dictionaries.** These are per-type
  dictionaries built by concatenating training documents. The catalogue's
  shipped dictionaries are trained differently and chosen per profile, and E20
  found the transform ahead by about 2 % on the 81 catalogue examples. The
  sign of the minified-against-transform comparison is therefore not settled
  for the product; the size of it, a few per cent either way, is.
- **FHIR JSON only.** Nothing here speaks for XML, CSV or text.
- **Three held-out documents per type.** 84 in all; the per-document counts
  above are the evidence, not a significance test.
- **The typed layer is a model, not a codec.** Its fixed part is counted in
  bits and rounded up; nothing decodes it.
- **Not in QR characters.** Base45 or base 44 applies the same factor to every
  cell, so the order does not change, but versions were not read back.

## Reproduce

    curl -LO https://hl7.org/fhir/R4/examples-json.zip && unzip -q examples-json.zip -d fhir
    python3 research/E22-full-matrix/matrix.py fhir /tmp/e22-work

`results.json` holds every cell for every document.
