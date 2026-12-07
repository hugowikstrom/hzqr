# E15 — What the structure transform is actually worth

> **Baseline note, 2026-12-07.** The figures here take the document as published, whitespace included, as their input. E22 repeats the design against minified JSON, which is what the encoder actually sends: with a dictionary the shipped transform is then 5.7 % larger at the median, not smaller. Read this experiment for its method and its interaction, and E22 for the size.

## Claim

The structure transform is worth **8.3 %** once the codec pays for the shape
stream it produces — not the 35 % an earlier measurement of ours suggested, and
not the 18.3 % that a fairer pairing gave. On value-heavy documents it is
negative.

All three figures are measured **with a dictionary present** except the first:
35 % compared the transform against no dictionary at all, 18.3 % (E10, and
18.1 % in E12's crossed design) is the transform on top of a dictionary using
one-way proxies, and 8.3 % (E13) is the same thing once a codec that actually
decodes pays for the shape stream.

This experiment exists because an earlier claim of ours was wrong in a way that
a comparison table concealed.

## Why it was needed

E09 compared nine encodings across formats, and three of its rows were labelled
as hZqr variants. **E09 never applies a transform.** Those three rows carry
byte-identical compressed payloads and differ only in how the header and the
alphabet are written. A summary that read the difference between them as the
transform's contribution — including, for a while, a row on the public site —
was reporting the header, not the transform.

So the transform had never been isolated at all.

## Method

For each payload family, **two dictionaries are trained from the same training
documents**: one on the documents as they are, one on their transformed form.
Held-out documents are then measured both ways, each against the dictionary
that matches it.

That pairing is the whole point. Compressing a transformed document against a
dictionary trained on untransformed bytes is not a test of the transform — it
is a test of mismatched pairing, and it had inverted an earlier conclusion of
ours in the opposite direction.

Only documents the transform **provably round-trips** are counted
(`structure.verify`), so no gain is claimed on data the codec could not
actually carry. Candidate transforms are `json-shape-v2`, `markup-split-v1` and
`csv-transpose-v1`, and the better of transformed and untransformed is taken
per family, as an encoder would.

## Results

The figure fell in two steps, and at no point did the code get worse:

| measurement | figure | what was wrong with it |
|---|---|---|
| transform against no dictionary | 35 % | compared a transform to nothing at all; the dictionary does most of that work |
| transform and dictionary, fairly paired | 18.3 % | counts the shape stream as free |
| the real codec, paying for the shape stream | **8.3 %** | — |
| without a dictionary at all | 35.9 % | the figure the dictionary makes irrelevant |

The 46-byte shape stream on a 211-byte payload is the difference between the
second and third rows: the transform splits a document into structure and
values, and the structure has to be transmitted too.

**The better a structure layer performs on its own, the less it adds on top of
a dictionary.** That is not a coincidence — both are exploiting the same
redundancy, and whichever runs first claims it. The typed-schema layer of E11
measures 69 % alone and far less in combination, for the same reason.

## What this does not show

- **Not a universal gain.** The transform is negative on value-heavy documents,
  where there is little structure to separate and the shape stream is pure
  overhead. The per-family table in the script output is the honest view; a
  single number is not.
- **Not the shipped behaviour.** 30 of the 81 catalogue profiles were trained
  on `json-shape-v1` output, and that transform cannot be reproduced in
  JavaScript: Python's `json.loads("1.0")` is a float where `JSON.parse("1.0")`
  is `1`, with no float-ness left to detect. Those profiles await a retrain
  against `json-shape-v2`, which carries number *source text* instead. **The
  8.3 % was measured with v1's behaviour and needs re-measuring after that
  retrain.** E20 has since measured v1 against v2 under one method and found
  them indistinguishable, so the respecification is not expected to move this
  figure — but E20 ran on this repository's 81 documents, not on the harvested
  per-family corpus 8.3 % came from, so the re-measurement here is still open.
- **Not a statement about the catalogue's selection.** This measures a
  transform against its absence within one family. Choosing per document among
  published profiles is a different question, measured in E12.
- **The corpus is not in the repository.** `standard_corpus` reaches for the
  repository's own files plus a harvested `fhir/`, `fhir-xml/` and `web/` tree
  gathered at build time, so re-running needs that harvest
  (`scripts/harvest-corpus.py`, `harvest-more.py`, `harvest-weather.py`).

## Reproduction

    python3 research/E15-transform-worth/measure.py <fhir-json> <fhir-xml> <web>
