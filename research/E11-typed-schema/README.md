# E11 — Encoding values by an inferred schema's logic

## Claim

Encoding each value according to what an inferred schema says it *is* —
constants omitted, enums as indices, dates as epoch minutes, UUIDs as 16 bytes
— is worth **73.3 % on its own but only about 14 % on top of a dictionary**.

This is the layer hZqr's declarative types were designed to exploit, and the
measurement is the reason the design stopped pursuing it. E12 then explains
why, by crossing the dimensions: **69 % of what the typed layer achieves is
already in the dictionary before it runs**, and the typed layer actively
damages the dictionary by replacing the enum strings and constants the
dictionary was built from.

## Method

The schema is inferred from the training samples and each value is then encoded
by its inferred class:

| class | inferred when | encoded as |
|---|---|---|
| constant | identical in every training sample | nothing |
| enum | few distinct values | an index, `ceil(log2 n)` bits |
| bool | — | 1 bit |
| int | — | zigzag varint |
| decimal2 | — | integer hundredths, varint |
| datetime | ISO-8601 | epoch minutes, varint |
| uuid | 36 characters | 16 bytes |
| string | otherwise | literal, length-prefixed |

**Two honesty requirements, both enforced in the code rather than assumed:**

1. The schema is inferred from **training samples only**, never from the
   documents it is scored on.
2. A held-out value that violates the inference — an unseen enum member, a
   constant that turns out not to be constant — falls back to a literal **and
   pays an escape byte**, so the inference's mistakes are charged rather than
   hidden. An inference that is confidently wrong therefore costs more than no
   inference at all, which is the correct incentive.

## Results

| | |
|---|--:|
| typed encoding, no dictionary | 73.3 % |
| typed encoding, on top of a dictionary | ~14 % |

E12's crossed design measures the same interaction on its own cells: the typed
layer is worth 45.7 % alone and 14.0 % on top of a dictionary, where merely
dropping the field names is worth 35.9 % alone and **18.1 % on top**. So the
elaborate encoding beats the simple one by ten points without a dictionary and
loses to it by four points with one.

The engineering conclusion inverts the intuitive one: **with a dictionary
present, build the simplest structure layer, not the cleverest.** That decision
removes an entire subsystem — a schema inference, a type registry, a
versioning story for both — from the format.

## What this does not show

- **Not a decoder.** This is a one-way proxy: it emits the typed values and
  assumes the receiver already knows the shape. That is true only if the shape
  never varies, and in FHIR it varies in every document through optional
  elements, choice types and arrays of differing length. E13 implements a codec
  that actually decodes and must transmit the shape, which costs 46 bytes of a
  211-byte payload. **Treat 73.3 % and 14 % as upper bounds, not as achievable
  figures.**
- **Not schema inference as a general claim.** E02 found that inference
  succeeds for 0 of 32 FHIR resource types when the requirement is a schema
  that validates the whole type rather than the samples in hand. What is
  inferred here is a *sample-local* schema, which is a weaker object.
- **Nothing about tails.** Figures are medians.
- **The corpus is not in the repository.** It reaches for the repository's own
  files plus a harvested FHIR tree gathered at build time, so re-running needs
  that harvest (`scripts/harvest-corpus.py`).

## Reproduction

    python3 research/E11-typed-schema/typed.py <fhir-json-dir>
