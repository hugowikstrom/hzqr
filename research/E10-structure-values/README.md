# E10 — cracking the structure out of the values

> **Baseline note, 2026-12-07.** The figures here take the document as published, whitespace included, as their input. E22 repeats the design against minified JSON, which is what the encoder actually sends: with a dictionary the shipped transform is then 5.7 % larger at the median, not smaller. Read this experiment for its method and its interaction, and E22 for the size.

**Status:** complete. **Date:** 2026-11-27.
**This experiment corrects a figure carried wrongly through E02 and the paper.**

## The claim being tested

> "brotli gör ju ett jobb på repetitiv data … där behövs ingen ordlista på
> data.. men man borde kunna knäcka t.ex. JSON-strukturen och sedan bara ösa på
> med data."

Two questions follow. Does the dictionary's value fall as documents grow —
that is, is it really only paying for the *first* occurrence of the structure,
which Brotli would learn by itself given enough of the document? And what does
separating structure from values actually buy?

## A. Dictionary value against document size

247 held-out FHIR JSON documents, best of the 87 catalogue dictionaries.

| source size | n | no dictionary | with dictionary | dictionary saves |
|---|--:|--:|--:|--:|
| 400 – 1,000 B | 7 | 252 | 64 | **74.6 %** |
| 1,000 – 2,500 B | 31 | 526 | 262 | 50.2 % |
| 2,500 – 6,000 B | 96 | 828 | 446 | 46.1 % |
| 6,000 – 15,000 B | 89 | 1,337 | 368 | 72.5 % |
| 15,000 – 80,000 B | 24 | 3,408 | 2,928 | **14.1 %** |

The direction holds at the extremes — 74.6 % on the smallest band against
14.1 % on the largest — and that is the QR case, where payloads are small by
construction. But **the trend is not clean**: the 6–15 kB band is higher than
the two below it. FHIR resource types cluster by size, so size and type are
confounded here and this table cannot separate them. It supports the intuition;
it does not establish the mechanism.

## B. Structure and values, each with its own dictionary

The first attempt measured keys-dropped data against dictionaries trained on
plain JSON and found the combination 14.3 % **worse**, which looked like proof
that the dictionary and the structure layer are substitutes. That comparison
was invalid: strip the keys and the data no longer contains the byte sequences
the dictionary is made of, so the dictionary cannot match. It was a test of
mismatched pairing, not of the structure layer.

The fair version trains one dictionary per arrangement, per FHIR resource type,
on training documents in that same arrangement — which is what hzQR's own
pipeline does. 28 resource types with ≥ 10 documents, 2,188 documents, last
three of each type held out.

| arrangement | no dictionary | with its own dictionary | vs plain + dictionary |
|---|--:|--:|--:|
| plain | 739 B | 230 B | — |
| **keys-dropped** | 473 B | **188 B** | **−18.3 %** |
| columnar | 472 B | 189 B | −17.8 % |

Two conclusions.

**The structure layer is worth ~18 % on top of a dictionary**, not the ~35 %
reported in E01 and repeated in E02 and the paper. E01 measured 35 % *without a
dictionary* and said so in its own limitations; the error was carrying that
number forward as though it stacked. It does not: the dictionary already
encodes the field names as shared prior knowledge, so roughly half of what the
structure layer would save has already been collected by the time it runs.

**Grouping values by field buys nothing beyond not sending the keys** — 189 B
against 188 B. On FHIR each document is a single deeply nested record, so there
are no rows to transpose; the saving is entirely "do not transmit the
structure", not "reorder the values". The columnar idea should be expected to
pay on array-heavy documents — station lists, comment collections, time series
— and that case is **not tested here**.

## What this changes

E02 found hzQR's schema layer contributing nothing on FHIR and attributed it to
schema inference failing for 0 of 32 resource types. That attribution stands,
but the prize behind the fix is **18 %, not 35 %**. Generating schemas from
StructureDefinition remains the largest single unclaimed item in the system; it
is a smaller one than previously stated.

## What this experiment does not show

- **The arrangements are proxies, not codecs.** They bound what a real encoder
  could reach; they do not decode. A working implementation pays for whatever
  it needs to reconstruct ordering and absent fields, which these do not.
- **FHIR only.** Both questions were asked of one family, chosen because it is
  the family with enough per-type documents to train per-arrangement
  dictionaries honestly.
- **Size and resource type are confounded in part A**, as noted.
- **The array-heavy case for columnar is untested.**

## Reproduction

```sh
python3 research/E10-structure-values/split.py       <fhir-json-dir>   # part A
E10_STACK=1 python3 research/E10-structure-values/split.py <fhir-json-dir>  # the invalid pairing
python3 research/E10-structure-values/fair-stack.py  <fhir-json-dir>   # part B
```

The invalid pairing is kept deliberately: it is the result a reasonable
implementation produces, and the reason it is wrong is not obvious.
