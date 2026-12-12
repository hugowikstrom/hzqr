# E25 — Dictionaries built for DaVinci, and how general they can be

**Status:** complete. **Date:** 2026-12-12.
26 short documents from `testdata/`, dictionaries built from
`catalog/documents` only. Unit: bytes entering Base45. Baseline everywhere:
**minified JSON**. DaVinci model set 2, raw mode; brotli -q 11.

## Why

E24 put DaVinci in the codec slot with the catalogue's dictionaries unchanged,
and said so: those dictionaries were selected on brotli measurements, and
"−21.8 % is a floor rather than a ceiling". This experiment asks how far the
ceiling is, under a constraint: **the dictionary must hold general patterns,
not copies of the data.** A dictionary that wins by containing the document is
not a dictionary.

So two things are measured for every dictionary: what it saves, and how much
of the measured document it already contains.

## Design

Training pool: the 1000 generated documents in `catalog/documents` (200 types
× 5 languages, 25 families of 8 types). Measured documents: `testdata/catalogue`
(11) and `testdata/holdout` (15) — hand-written, from no generator, in no
dictionary. `catalogue` was the tuning set. `holdout` was opened once.

| dimension | levels |
|---|---|
| scope (which training documents) | own type (5 docs) · own family (40) · own language (200) · all (1000) · family and all **with the own type removed** |
| construction | whole documents (the catalogue's method) · whole, nearest last · skeleton (keys only, every value emptied) · skeleton + vocabulary · **fragments** (no document: distinct short `"key":value` members and distinct words, most frequent last) |
| type-blind variants | whole with own language last · fragments weighted by language · fragments weighted by nothing |
| cap | 8 · 32 · 128 kB |
| codec | DaVinci and brotli, **both on every dictionary** |

Giving brotli every dictionary is what separates "a better dictionary" from
"a dictionary that suits DaVinci".

Generality is measured two ways: the longest byte string the document shares
with its dictionary, and the share of the document lying inside a 24-byte run
that also occurs in the dictionary ("coverage").

## What it shows

Totals over the 15 `holdout` documents (16 053 B minified). Today's figures
are E24's: the catalogue dictionary brotli does best with.

| dictionary | how many, total size | brotli | DaVinci | DaVinci vs today's DaVinci | vs today's brotli | coverage |
|---|---|---|---|---|---|---|
| none | — | 7 392 | 7 853 | | | |
| **today's catalogue** | 81, 2.5 MB | 6 814 | 5 958 | — | −12.6 % | 0.00 |
| skeleton, family | | 6 515 | 6 565 | +10.2 % | −3.7 % | 0.08 |
| skeleton + vocabulary, family | | 6 351 | 5 966 | +0.1 % | −12.4 % | 0.08 |
| **fragments, family, 32 kB** | 25, 0.4 MB | 6 357 | 5 206 | **−12.6 %** | **−23.6 %** | 0.10 |
| **fragments, family, 128 kB cap** (36 kB used) | 25, 0.9 MB | 6 201 | 4 977 | **−16.5 %** | **−27.0 %** | 0.11 |
| fragments, family, own type never seen | 25 | 6 330 | 5 071 | −14.9 % | −25.6 % | 0.07 |
| **whole documents, family, 32 kB** | 25, 0.8 MB | 5 750 | 4 527 | **−24.0 %** | **−33.6 %** | 0.37 |
| whole, family, own language last | 125, 3.9 MB | 5 563 | 4 490 | −24.6 % | −34.1 % | 0.41 |
| whole, family, own type never seen | 25 | 5 735 | 4 508 | −24.3 % | −33.8 % | 0.37 |
| whole, nearest last, all 1000, 128 kB | 1000, 130 MB | 5 548 | 4 229 | −29.0 % | −37.9 % | 0.41 |

The tuning set agrees within two points on every row (`python3 table.py`).

**1. Yes: a quarter smaller than DaVinci is today, with fewer dictionaries.**
25 family dictionaries of whole training documents take DaVinci from 5 958 to
4 527 B, −24.0 %, and all 15 documents get smaller. Against what hZqr ships
today — brotli with the catalogue — that is −33.6 %, where E24's unchanged
dictionaries gave −12.6 %.

**2. Most of that is not about DaVinci.** Brotli on the same 25 dictionaries
goes from 6 814 to 5 750, −15.6 %. The catalogue's 81 clusters are simply
looser than 25 families for these documents, and both codecs gain from
tightening them. What is DaVinci's own is the gap between the codecs on the
*same* dictionary: −12.6 % on the catalogue's, −21.3 % on these.

**3. A dictionary with no document in it still gives DaVinci −12.6 % to
−16.5 %, and gives brotli almost nothing.** The fragments dictionary is a list:
every distinct short `"key":value` member of the family once, every distinct
word once, most frequent last. No document can be read out of it. Brotli gets
6 814 → 6 357 from it, DaVinci 5 958 → 5 206. This is the mechanical difference
E24 described, isolated: an LZ coder needs long strings to copy and a list of
fragments has none, while a context-mixing model needs to have *seen* which
byte follows which, and a list gives it that. It is the construction where the
codecs differ most, and the one that answers the constraint.

**4. The dictionaries do not hold the documents.** With the fragments
construction the longest string shared between any measured document and its
dictionary is 36 bytes, and 10 % of a document lies in a shared 24-byte run —
key sequences such as `"description":`. Whole-document dictionaries share up to
104 bytes and cover 37 %, all of it structure: the generator's sentences are
word salad and the measured documents are real prose. Today's catalogue shares
at most 27 bytes with any of the 26.

**5. Never having seen the document's type costs little.** Remove the own type
from the family and DaVinci loses nothing with whole documents (4 527 → 4 508)
and two points with fragments (4 977 → 5 071). The seven sibling types carry
what matters. This is the strongest evidence here that the dictionaries are
general rather than fitted.

**6. Structure alone is worth nothing to DaVinci.** A skeleton — the keys with
every value emptied — makes it *worse* than today (+10.2 %). Adding the
vocabulary brings it back to level. It is the values and the words, not the
key layout, that a cold model lacks.

**7. Size and order matter less than content.** 8 → 32 kB helps; 32 → 128 kB
does not for whole documents (4 490 → 4 484) because a family is only ~115 kB
and its nearest documents already fit. Putting the nearest documents last is
worth 3–4 points to DaVinci and nothing to brotli, but needs one dictionary per
type and language — 1000 of them — which is not a catalogue.

## What it does not show

- **Nothing outside the catalogue's own document types.** All 26 documents
  were written to match a catalogue type, and the dictionary was chosen by the
  document's `type` field, not by measurement. FHIR, web JSON and the non-JSON
  profiles were not touched. The 81-cluster catalogue serves those; 25 family
  dictionaries do not.
- **Not a like-for-like catalogue comparison.** Today's figure is the best of
  81 dictionaries by measurement, on bytes that may have gone through
  `json-shape-v1`; the new dictionaries are on plain minified JSON and are
  picked by name. One document, `shipping-customs-en`, is still smallest with
  brotli and its transformed catalogue dictionary (249 B against 260).
- **The type-blind fragment variants were added after `holdout` was opened.**
  The first run's variants weighted by the document's type, which means 1000
  dictionaries; the blind ones are strictly more restricted versions of a
  construction already named, and score slightly worse, but they were not
  pre-registered.
- **Real prose was not tried as priming.** The generator's vocabulary is real
  words in the right language but in no order. A dictionary of real sentences
  per language might help DaVinci's word model further. It needs a corpus that
  is not on this machine.
- **Nothing about time.** Priming costs ~130 ms per 32 kB (E24) and was not
  re-measured; the 128 kB variants would cost about four times that.
- **26 documents, one machine, one build.**

## Reproducing

```sh
export HZQR_DAVINCI=/path/to/davinci   # a build whose `davinci modelset` is 2
cd research/E25-davinci-dictionaries
python3 measure.py /tmp/e25-work       # -> results.json  (~8 min)
python3 table.py                       # both sets; or: table.py holdout
```

`E25_ONLY='<regex>'` measures only the matching `scope/construction/cap`
variants and merges them into `results.json`.
