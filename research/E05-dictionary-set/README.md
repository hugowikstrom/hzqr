# E05 — how many dictionaries does a JSON standard library need, and which?

**Status:** complete, with one confound stated and unresolved.
**Date:** 2026-11-27.

## The proposal under test

> "vi kanske kan … sätta upp to 100 bästa ordlistor för json med möjlighet att
> skapa egna där till men finns inte som standard. Resterna blir direkt en
> packad utan ordlista."

So: replace the 1000 type-named profiles with ~100 dictionaries chosen to cover
the space of JSON documents, keep private profiles as an addition rather than a
standard, and let everything else fall back to plain packed with no dictionary.
Three measurable questions follow.

1. **Is 100 the right number?** Where does the gain curve saturate?
2. **What is lost against the 1000 that exist today?**
3. **How often is the no-dictionary fallback actually taken?**

## Method

```
corpus  3602 documents    examples 51 · testdata 28 · catalog/documents 1000 · FHIR R4 2523
hold out 299              stratified by source, deterministic striding, never seen below
train on 3303
```

1. **Features** per document: the set of its key names plus its 15 most frequent
   word tokens. Distance is Jaccard on that set — cheap, and it needs no
   compression to compute.
2. **Candidate clusters**: 150 centres by farthest-first traversal (Gonzalez
   k-center), every training document assigned to its nearest centre.
3. **Candidate dictionaries**: one per cluster, members concatenated round-robin
   by ascending size so the 32 kB cap is filled with a spread of document sizes
   rather than the first two large ones. Mean 28.0 kB, 4.30 MB for all 150.
4. **The matrix**: every held-out document compressed with `brotli -q 11`
   against **every** candidate dictionary, against **all 1000** existing
   catalogue dictionaries, and with no dictionary — 299 × 1151 ≈ 344,000
   measurements.
5. **The K-curve** by greedy facility location over that matrix. A document's
   payload under a dictionary set S is `min(no-dict, min over S)`, because an
   encoder measures its options and picks the best — which is what hzQR's
   analyse step already does. One matrix therefore answers every K without
   retraining anything.

Greedy is within (1 − 1/e) of optimal for this objective, so the curve is a
**lower bound** on what better selection would reach. No RNG anywhere; the split
and the seeding are deterministic.

## Results

Baseline, no dictionary at all: **median 725 B** on a median 2841 B source.

| K | median payload | vs no dict | documents better off with no dict | storage |
|---:|---:|---:|---:|---:|
| 1 | 595 B | 17.9 % | 73 | 0.03 MB |
| 2 | 489 B | 32.6 % | 61 | 0.06 MB |
| 5 | 452 B | 37.7 % | 1 | 0.16 MB |
| 10 | 434 B | 40.1 % | 1 | 0.31 MB |
| 16 | 403 B | 44.4 % | 1 | 0.50 MB |
| 23 | 374 B | 49.0 % | 1 | 0.72 MB |
| **32** | **346 B** | **52.3 %** | 1 | 1.00 MB |
| 50 | 333 B | 54.1 % | 1 | 1.56 MB |
| 64 | 330 B | 54.5 % | 1 | 2.00 MB |
| 71 | 330 B | 54.5 % | **0** | 2.22 MB |

### 1. 100 is more than enough — the curve saturates at about 50

| fraction of the achievable gain | reached at | storage |
|---:|---:|---:|
| 50 % | K=2 | 0.06 MB |
| 75 % | K=11 | 0.34 MB |
| 90 % | K=23 | 0.72 MB |
| 95 % | K=31 | 0.97 MB |
| 99 % | K=49 | 1.53 MB |
| 100 % | K=52 | 1.62 MB |

Greedy stopped at **71**: only 71 of the 150 candidates ever improve any
document, and the last 19 of those improve nothing measurable. **32 dictionaries
buy 96 % of everything available; 50 buy 99 %.**

That is a stronger result than the proposal asked for. A cap of 100 leaves
roughly a factor of two of headroom for document kinds this corpus does not
contain — which is the right place to spend it, and it is also exactly what the
three-character header in E06 can address.

### 2. Against the existing 1000 — and the confound

| | median payload | vs no dict | storage |
|---|---:|---:|---:|
| no dictionary | 725 B | — | 0 |
| **all 1000 existing** catalogue dictionaries, oracle selection | 662 B | 8.7 % | 8.26 MB |
| **71 clustered** dictionaries | **330 B** | **54.5 %** | **2.22 MB** |

The clustered set is smaller on **286 of 299** documents, at a quarter of the
storage. But most of that gap is **not** a fair fight: 210 of the 299 held-out
documents are FHIR, which the existing catalogue was never trained on, and on
those it delivers exactly nothing — 735 B with the catalogue against 735 B with
no dictionary at all.

The fair comparison is the catalogue's own turf: the **83 held-out
`catalog/documents`**, whose types the catalogue was built for.

| | median payload |
|---|---:|
| no dictionary | 725 B |
| 1000 type-named dictionaries, oracle | 590 B |
| **71 clustered dictionaries** | **486 B** |

Smaller on **70 of 83**. So clustering by what documents actually contain beats
naming them by type **even on the types the names were chosen for**.

**The confound, stated plainly:** the clustered dictionaries average **28.0 kB**
and the catalogue's average **9.1 kB** — 3.1× larger. This experiment does not
separate "clustered by content" from "simply bigger". Both are plausibly worth
real amounts, and the honest version of the claim is *a 71 × 28 kB clustered set
beats a 1000 × 9 kB type-named set at a quarter of the total storage*, not
*clustering beats naming*. Separating them needs the catalogue retrained at
32 kB, which is E07.

### 3. Per source group, K=71

| group | n | no dict | K=71 | existing catalogue |
|---|---:|---:|---:|---:|
| FHIR | 210 | 735 B | **231 B** (−68.6 %) | 735 B (−0.0 %) |
| catalog | 83 | 725 B | 486 B (−33.0 %) | 590 B (−18.6 %) |
| testdata | 2 | 436 B | 308 B (−29.5 %) | 408 B |
| examples | 4 | 1304 B | 1240 B (−4.9 %) | 1256 B |

FHIR is where the gain is, and it is the group the current catalogue cannot
touch. `examples/` barely moves, but n=4 — that row says nothing either way and
should not be read as a finding.

### 4. The fallback is nearly empty — and must still exist

At K=1 there are 73 documents better off with no dictionary; by K=5 there is
**one**, and at K=71 **none**. A well-chosen set leaves almost nothing for the
fallback to catch.

That is a property of this corpus, not of the world. The held-out documents are
drawn from the same four sources as the training documents, so they are novel
*documents* but not novel *kinds* of document. Genuinely unfamiliar content — a
format none of the 71 clusters resembles — is exactly what the fallback is for,
and this experiment contains no such case by construction. **Keep the fallback;
this measures how rarely it fires on familiar traffic, not how rarely it is
needed.**

### 5. At K ≤ 100, brute-force selection replaces the signature machinery

Measured: `brotli -q 11` against a 32 kB dictionary on a 3 kB document costs
**14.9 ms**.

| K | brute force, 1 thread | on 12 threads |
|---:|---:|---:|
| 32 | 0.48 s | 0.04 s |
| 100 | 1.50 s | 0.12 s |
| 1000 | 15.0 s | 1.25 s |

The README documents the current automatic selection — precomputed signatures
produce a shortlist, only the shortlist is measured — at 250–500 ms, because
measuring all 1000 is not affordable. At K=100 **measuring all of them is
affordable**: 0.12 s on twelve threads, faster than the heuristic it replaces,
and it returns the true best rather than the best of a shortlist. The signature
subsystem (`scripts/build-signatures.mjs`, the `hasSignatures` flag, the
shortlist code in `catalog.mjs`) becomes dead weight.

This is the strongest practical argument for the proposal, and it is a
consequence of the cap, not of the clustering.

## What this experiment does not show

- **The size confound above is unresolved.** It is the first thing a reviewer
  will ask about, and the answer is currently "not separated".
- **Candidate generation is k-center, which seeds outliers deliberately.** It
  maximises coverage, not utility, so some candidates were always going to be
  useless — 79 of 150 were. k-medoids on compression distance would produce
  better candidates and a better curve; this one is a lower bound.
- **Clustering features are key names and frequent words**, so documents that
  share structure but no vocabulary cluster together and documents that share
  vocabulary but no structure do not. Whether that is the right distance for
  this objective is untested — compression distance would be the principled
  choice and is ~1000× more expensive to compute.
- **70 % of the held-out set is FHIR**, because HL7's example set is large and
  free. The corpus is not a sample of "JSON behind QR codes" in any defensible
  sense, and the K-curve's saturation point depends on corpus diversity. A more
  varied corpus would saturate later — the direction of that error is known,
  the magnitude is not.
- **No schema layer anywhere in this experiment.** Every figure is plain
  minified JSON plus a dictionary. E02 showed the schema layer contributes
  nothing on FHIR today and E01 measured ~35 % waiting behind it; those gains
  would stack on top of these and are not included.
- **Oracle selection throughout.** Every figure assumes the encoder finds the
  best dictionary in the set. At K ≤ 100 that is realistic (§5); for the
  1000-dictionary row it is *generous to the existing catalogue*, which in
  production uses a shortlist.
- **Dictionary governance is not addressed.** A standard library of 100
  immutable, versioned, published dictionaries is a governance problem before it
  is a compression problem; nothing here speaks to who publishes them or how a
  printed code names one in ten years.

## Leakage audit, and the correction it forced

`08-leakage-audit.py` checks whether the library is general or memorising.
Three findings, on the harvested corpus:

- **92 byte-identical duplicates**, and one validation document with a
  byte-identical twin in training.
- Median token-set similarity between a validation document and its nearest
  training document of the same kind is 0.35 — healthy — **except** for
  weather (0.96) and bicycle-share feeds (0.95), which were exactly the two
  families reporting the largest savings.
- Two documents compressed below 2 % of source, one of them an RSS feed
  harvested twice under different URLs: 15,218 B to 24 B at similarity 1.00.

The builder now drops exact duplicates and admits a document to the held-out
set only when its similarity to every remaining training document is below
0.90. A family of mutual near-copies therefore produces no held-out documents
and is reported unevaluable.

| | before | after |
|---|--:|--:|
| library | 87 dictionaries, 2.73 MB | 77 dictionaries, 2.40 MB |
| overall median saving | 31.0 % | **24.8 %** |
| fraction of oracle reached | 91.7 % | 84.3 % |
| bicycle-share feeds | 90.7 % | **8.3 %** |
| weather forecasts | 55.8 % | **unevaluable** (30/30 rejected) |
| CSV | 11.2 % | 0.0 % |
| FHIR JSON | 74.4 % | 65.7 % |

Six points of the headline were leakage. Both numbers are kept here on purpose:
the size of the correction is the useful part.

## Reproduction

```sh
curl -sSLO https://hl7.org/fhir/R4/examples-json.zip
mkdir -p fhir && (cd fhir && unzip -oq ../examples-json.zip)
python3 research/E05-dictionary-set/build.py ./fhir /tmp/e05    # ~8 min, writes matrix.json
python3 research/E05-dictionary-set/report.py                   # the K-curve
```

Needs `brotli` on PATH. `matrix.json` holds every one of the ~344,000
measurements, so the curve can be recomputed under a different selection rule
without recompressing anything.
