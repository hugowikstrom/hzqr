# E20 — Is `json-shape-v2` as good as the v1 it has to replace?

## The finding that changes a recommendation

**Most of what E19 priced as the transform's value is not the transform. It is
the dictionary being trained on bytes the encoder does not feed it.**

E19 compared two states. There are three, and the third is the cheapest repair
available:

| | state | paired gain over A |
|---|---|--:|
| **A** | untransformed bytes against a v1-trained dictionary — **what the 30 affected profiles do today** | — |
| **B** | v1 bytes against a v1-trained dictionary — what they were built for | **+7.2 %** |
| **C** | untransformed bytes against an **untransformed** dictionary — an ordinary profile, no transform at all | **+4.2 %** |

`C` captures **58 % of the whole repair with no transform in it**: no
respecification of `json-shape`, no JavaScript port, no new conformance vectors
in four languages. Retrain the 30 dictionaries on the bytes the encoder really
sends, declare `structure: none`, mint the new ids alongside the old.

The transform's **own** marginal contribution is the remaining **+3.0 points**,
which agrees with the independently paired +2.07 % below. That is what the
`json-shape-v2` respecification actually buys, and it is the number the
retraining decision needs — not E19's +4.5 %, which bundled the mismatch
penalty into it.

(Levels differ from E19's because the dictionaries do: E19 scored against the
catalogue's shipped per-cluster dictionaries, these are trained fresh from 61 of
the 81 documents. The three states here are measured against each other under
one method, which is what licenses comparing them.)

## Claim on v2

The retrain is not a downgrade. Measured with each variant scored against a
dictionary trained for it, over 12 random 75/25 splits of the 81 example
documents:

| | median gain over untransformed | across splits |
|---|--:|--:|
| `json-shape-v1` | +2.07 % | +0.53 .. +3.05 |
| **`json-shape-v2`** | **+2.23 %** | +0.53 .. +3.29 |

v2 is the version that can actually ship — v1 cannot be reproduced in
JavaScript — and it is not behind. The split-to-split spread is an order of
magnitude wider than the gap between the two versions, so the honest reading is
**indistinguishable, with no evidence v2 is worse.** That answers the open item
E15 left: *"the 8.3 % was measured with v1's behaviour and needs re-measuring
after that retrain."* In direction, it survives the retrain.

A second measurement points the same way from the opposite side. Scored against
the **catalogue's own dictionaries**, which were trained on v1 bytes and should
therefore favour v1, over 30 profiles:

| | median of profile medians |
|---|--:|
| `json-shape-v1` | +4.47 % |
| `json-shape-v2` | +4.35 % |

v2 gives up 0.12 points while handicapped, and is *ahead* on 5 of the 30
profiles. A retrained dictionary removes the handicap.

## What this experiment does NOT say, and it is the important part

**It does not restate what the transform is worth. The figure for that is still
E15's 8.3 %, and none of the numbers above supersede it.**

Three measurements in this directory all look like "the transform's value" and
all answer different questions:

| number | the question it answers |
|---|---|
| **+4.47 %** (`measure.py`, with the catalogue's dictionaries) | *The encoder does not apply the transform these dictionaries were trained for. What does that defect cost?* — E19's question. The mismatch IS the situation, so scoring it is right. |
| **+3.58 %** (`measure.py`, no dictionary at all) | *What does the transform contribute on its own?* |
| **+2.07 %** (`paired.py`, each on its own dictionary) | *What does the transform add on top of a dictionary, fairly paired?* — E15's question, on this repository's corpus. |
| **+7.2 % / +4.2 %** (`mismatch.py`) | *Of the repair available to the 30 profiles, how much needs a transform at all?* — the three-state table above. |
| **8.3 %** (E13/E15) | the same question as `paired.py`, on a **per-family** corpus large enough to train tight dictionaries |

The last two differ by a factor of four and both are correct, because the
corpora differ. E15 trained one dictionary per payload family from a harvested
FHIR corpus; this trains one dictionary over 81 heterogeneous documents, where
61 training documents nearly fit inside the 32 kB cap and a held-out document
with no sibling in training is helped by neither dictionary. **E15's corpus is
not in this repository** — it needs the harvest scripts under `scripts/` — so
8.3 % could not be re-measured here and is not challenged by anything above.

What the splits DO license is the v1-against-v2 comparison, because those two
ran under conditions identical to each other. *A paired comparison is valid for
the thing it pairs, not for the absolute level it happens to land on.*

## Two of the four transforms have never been measured

| transform | state |
|---|---|
| `json-shape-v1` | 30 catalogue profiles, measured here and in E13/E15/E19 |
| `json-shape-v2` | no profile yet; measured here for the first time |
| `markup-split-v1` | 1 catalogue profile, **zero data** — the repository holds no XML or HTML corpus |
| `csv-transpose-v1` | **no profile uses it**, and `index.mjs` refuses non-JSON for the profile type, so it is unreachable as well as unmeasured |

E19 said `markup-split-v1` was "not separately reported". That was softer than
the truth and has been corrected there: it produced no rows because no document
in the corpus is applicable to it. Measuring either of these needs a corpus
first, and inventing one would measure the invented documents rather than the
transform.

## Method

`measure.py` compresses every example document untransformed, v1-transformed
and v2-transformed against each profile's shipped `dict-v1.bin`, and again
against no dictionary, with the same `brotli -q 11` binary the server uses.

`mismatch.py` builds two dictionaries per split — one on v1 output, one on the
documents as they are — and scores the three states against whichever
dictionary each is actually paired with. The quoted figure is paired **per
document**, then medianed per split; comparing medians of bytes instead loses
the pairing and lands a point lower (+5.41 % / +4.17 %, both stored in
`mismatch.json`).

`paired.py` builds a fresh dictionary per variant from the same training
documents — the same shortest-first capped concatenation as `build_from()` in
`scripts/build-catalog-v2.py`, so the dictionary is the kind the catalogue
really holds and not a better one invented here — then scores the held-out
quarter against the matching dictionary. 12 random splits, seed 20, because one
split over 81 documents is noise.

A document counts only if the transform round-trips under the equality its
`exact` flag declares. `json-shape` sorts keys deliberately and promises only
the document back; comparing bytes is what made E19's first run discard 28 of
29 documents and report the wrong sign.

```sh
python3 research/E20-transform-effectiveness/measure.py
python3 research/E20-transform-effectiveness/paired.py
python3 research/E20-transform-effectiveness/mismatch.py
```

## What else this does not show

- **Compressed bytes, not payloads.** No header, no Base45, no QR version. A
  few percent of the body is less than a few percent of the code.
- **Nothing about whether to retrain.** It says the retrain does not cost
  performance, and that most of the gain needs no transform. Whether the
  remaining +3 points justify respecifying `json-shape`, porting it to
  JavaScript and emitting conformance vectors in four languages is a separate
  judgement — and the codes already printed against the old ids keep working
  either way, because the rule is add, never substitute.
- **State C has not been round-tripped end to end.** It is a compression
  measurement. Minting those 30 profiles still has to pass the full pipeline
  on every held-out document before it is a repair rather than a number.
- **81 documents, one family.** Thin, and heterogeneous where E15 was
  per-family. The 12 splits bound the noise; they do not widen the corpus.
