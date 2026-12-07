# E13 — A real reversible structure codec, and what being real costs

> **Baseline note, 2026-12-07.** The figures here take the document as published, whitespace included, as their input. E22 repeats the design against minified JSON, which is what the encoder actually sends: with a dictionary the shipped transform is then 5.7 % larger at the median, not smaller. Read this experiment for its method and its interaction, and E22 for the size.

## Claim

Every structure measurement before this one used a one-way proxy. Implementing
a codec that **actually decodes** puts the structure layer at **8.3 %**, not
the 18 % the proxies reported. The difference is the shape stream: 46 bytes of
a 211-byte payload, which a proxy never pays for.

This experiment also produced the transform registry that now ships
(`python/structure.py`, `server/structure.mjs`).

## Why a proxy is not enough

A proxy emits the values and assumes the receiver already knows the shape.
That holds only if the shape never varies. In FHIR it varies constantly —
optional elements, choice types, arrays of differing length — so a receiver
cannot reconstruct the document from values alone. A codec that decodes has to
transmit the shape, and the whole point of this experiment is to find out what
that costs.

## Design

Two streams, walked in lockstep by encoder and decoder:

| stream | contents |
|---|---|
| shape | `O<n> k1 k2 … kn` an object with n keys, named in sorted order · `A<n>` an array of n elements · `S` a scalar, whose value is next in the value stream |
| values | the scalars in depth-first order, tagged by type |

The bet is that the shape stream is nearly identical across documents of one
resource type, so a dictionary trained on shape streams compresses it to very
little — while the value stream carries no key names at all, which is where
E10's and E12's saving came from.

`gain-by-transform.py` then measures each transform end to end: for each
family, train one dictionary on plain training documents and one on the
transform's output from the same documents, and measure held-out documents both
ways. **Only documents the transform provably round-trips are counted**, so no
gain is claimed on data the codec could not actually carry.

## Results

| measurement | figure |
|---|--:|
| proxies (E10, E12) | ~18 % |
| **a codec that decodes** | **8.3 %** |
| the shape stream it must send | 46 B of a 211 B payload |

Round-trip: 84 of 84 held-out documents.

So the structure figure fell **35 % → 18.3 % → 8.3 %**, and at no point did the
code get worse. Each step was a measurement becoming honest: first the
dictionary entered the comparison, then the decoder did.

## What this experiment changed in the shipped code

The registry it produced is the one in use, with four transforms — `none`,
`json-shape-v2`, `markup-split-v1`, `csv-transpose-v1` — and a conformance
oracle that emits vectors for a second implementation to assert.

That oracle earned itself immediately by finding **three divergences that would
not have raised an exception**, the first of which invalidates this
experiment's own first transform:

1. **`json-shape-v1`'s int/float tag cannot be ported to JavaScript at all.**
   It emitted `i` for integers and `f` for floats, but Python's
   `json.loads("1.0")` is a float where `JSON.parse("1.0")` is `1`, with no
   float-ness left to detect. `json-shape-v2` carries number **source text**
   instead.
2. Key sort order: Python's `sorted()` is by code point, JavaScript's
   `Array.sort()` by UTF-16 code unit. They differ above the Basic Multilingual
   Plane.
3. Segment boundaries in `markup-split-v1`: a regex split emits empty segments
   where a scanning loop does not.

A dictionary trained against one implementation and matched against the other
does not fail. It quietly stops compressing, and presents as a measurement
problem.

## What this does not show

- **The 8.3 % was measured with `json-shape-v1`**, which is the transform that
  cannot be reproduced in JavaScript. **The figure needs re-measuring against
  `json-shape-v2`.** 30 of the 81 shipped catalogue profiles are in the same
  position and are not minted into the v2 catalogue for this reason.
- **Not a universal gain.** The transform is negative on value-heavy documents,
  where there is little structure to separate and the shape stream is pure
  overhead. E15 reports the per-family view.
- **Not a statement about selection.** This measures a transform against its
  absence within one family; choosing per document among published profiles is
  E12's question.
- **The corpus is not in the repository** — see E15 for the same caveat and the
  harvest scripts.

## Reproduction

    python3 research/E13-structure-codec/structure.py <fhir-json-dir>
    python3 research/E13-structure-codec/gain-by-transform.py <fhir> <fhir-xml> <web>
