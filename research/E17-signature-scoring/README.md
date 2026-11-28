# E17 — A shortlist should ask containment, not similarity

## Claim

Automatic profile selection was dead, and rebuilding the signatures did not
revive it. The scorer was the problem: **set similarity (Jaccard) is the wrong
measure between a document and a dictionary**, because it penalises a
dictionary for knowing more than the one document in hand. Containment — how
much of the *document's* vocabulary the dictionary covers — raises recall@16
from **45 % to 86 %** and removes every empty shortlist.

## Why it broke

`catalog/profiles/index.json` shipped with `hasSignatures: false`, so
`shortlist()` skipped every profile and `profile: "auto"` could never reach the
catalogue. The original `scripts/build-signatures.mjs` could not simply be
re-run: it read `catalog/documents/<type>.json`, one synthetic document per
type, and `type` is now a slot name from the harvested corpus
(`d000-web-openapi`). That corpus is not in the repository.

A brotli raw dictionary **is** the concatenated training bytes
(`catalog_lib.build_dict`), so the signature is now read off the dictionary
itself. That is a better source than one hoped-for representative document —
but it changes the size of the sets being compared, from one document's keys to
roughly fifty documents' keys, and Jaccard is defined on that ratio:

    jaccard(a, b) = |a ∩ b| / (|a| + |b| − |a ∩ b|)

With `|b| ≫ |a|` the denominator is dominated by the dictionary's breadth, so
**set size decides the ranking rather than the match**. Containment asks the
question a shortlist actually asks:

    containment(doc, profile) = |doc ∩ profile| / |doc|

A dictionary that knows every key in the document scores 1.0 however much else
it knows.

## Method

Ground truth is measured, not judged. For each document, brotli `-q 11` is run
with **every one of the 81 catalogue dictionaries** and the smallest output
wins; that dictionary is the right answer. A shortlist of 16 is then built from
the precomputed signatures under each scorer, with the existing `> 0.15`
threshold, and we ask whether the right answer is in it.

Keys are weighted double under both scorers, unchanged, so the comparison
isolates the measure.

## Corpus

22 JSON documents of 300 B – 40 kB from `examples/`, `testdata/` and
`catalog/documents/` — the repository's own, so the experiment reproduces
without a network. 1 782 brotli runs.

## Results

| scorer | recall@16 | empty shortlists |
|---|---|---|
| Jaccard | 10/22 (45 %) | 7 |
| **containment** | **19/22 (86 %)** | **0** |

Seven of the 22 documents produced *no shortlist at all* under Jaccard, which
is the failure that looked like "signatures do not work".

## What this does not show

- **Not that the best dictionary is reached.** Recall@16 says the right
  dictionary is on the list the server then measures for real. Three documents
  in 22 still miss, and for those the server falls back to packing without a
  dictionary or to a worse profile.
- **Not a tuned threshold.** 0.15 was inherited and left alone so the two
  scorers are compared on equal terms. It is now certainly the wrong number for
  containment, and is unmeasured.
- **Nothing about non-JSON families.** `shortlist()` takes a parsed JSON
  object, so 24 of the 81 profiles — plain text, markdown, CSV, XML — have no
  keys to match and cannot be selected this way at all. That is a separate gap.
- **Small corpus.** 22 documents. The gap is wide enough to be unambiguous,
  the exact percentages are not.

## Reproduction

    node scripts/build-signatures.mjs          # signatures from the dictionaries
    python3 research/E17-signature-scoring/measure.py
