# E16 — The dictionary cap was folklore, and it was costing 15 %

## Claim

The catalogue shipped a 32 kB dictionary cap. The number came from a comment
that read

    MAX_DICT_BYTES = 110 * 1024   # brotli's LZ window

which is wrong: brotli's window at `-q 11` is 4 MB, not 110 kB, and 32 kB was
a third of a figure that was itself mistaken. Raising the cap costs nothing but
storage and is **the largest unclaimed gain in the format** — a median 9.8 %
and a mean 18.5 % smaller payload across 17 families.

It also shows that **dictionary size is not one number**. Family knees range
from 48 kB to 2 048 kB, a factor of 43, so a single global cap is the wrong
instrument whatever value it takes.

## Method

Five scripts, each answering one question:

| script | question |
|---|---|
| `measure.py` | can the dictionary be improved with no format change — ordering, selection, assembly? |
| `bigger.py` | how far does raising the cap go before it stops paying? |
| `per-profile.py` | where does *each family's* dictionary stop paying for itself? |
| `matrix.py` | every family at every cap, measured once into `matrix.json` |
| `policy.py` | price a sizing *policy* rather than a cap |

For each family a dictionary is built from that family's training documents at
each cap and the held-out documents are compressed with it. Held-out admission
uses the existing near-duplicate rule (`catalog_lib.split_heldout`, token-set
Jaccard, NEAR = 0.90), so a family whose documents are near-copies of each
other is reported `unevaluable` rather than scored. Payload figures are medians
over held-out documents.

`matrix.json` is the measured surface, so the tables below are computed from it
and not re-measured.

## Results

Payload is the median held-out compressed size in bytes. `avail` is how much
training material that family has, which is the quantity the policy below is a
share of.

| family | avail | 32 kB | best | at | gain | knee (1 %) |
|---|---|---|---|---|---|---|
| catalog-docs | 3 976 kB | 658 | 470 | 2 048 kB | −28.5 % | 2 048 kB |
| fhir-json | 20 754 kB | 464 | 203 | 2 048 kB | **−56.2 %** | 2 048 kB |
| fhir-xml | 4 541 kB | 626 | 301 | 2 048 kB | −51.9 % | 2 048 kB |
| repo-examples | 832 kB | 1 585 | 1 519 | 2 048 kB | −4.2 % | 384 kB |
| system-xml | 5 043 kB | 659 | 430 | 2 048 kB | −34.7 % | 2 048 kB |
| web-gbfs | 2 565 kB | 1 870 | 1 767 | 512 kB | −5.5 % | 384 kB |
| web-geojson | 102 kB | 94 | 92 | 48 kB | −2.6 % | **48 kB** |
| web-ical | 723 kB | 186 | 170 | 768 kB | −8.6 % | 768 kB |
| web-json-schema | 5 357 kB | 1 670 | 1 648 | 128 kB | −1.4 % | 64 kB |
| web-markdown-doc | 2 073 kB | 2 032 | 1 832 | 2 048 kB | −9.8 % | 1 024 kB |
| web-markdown-web | 1 520 kB | 715 | 342 | 768 kB | −52.2 % | 768 kB |
| web-openapi | 5 581 kB | 3 434 | 3 088 | 1 024 kB | −10.1 % | 1 024 kB |
| web-placeholder-comment | 37 kB | 125 | 122 | 128 kB | −2.4 % | 48 kB |
| web-plain-text | 657 kB | 6 098 | 4 662 | 384 kB | −23.5 % | 256 kB |
| web-rss-atom | 949 kB | 5 788 | 5 028 | 1 024 kB | −13.1 % | 768 kB |
| web-svg | 350 kB | 351 | 342 | 192 kB | −2.4 % | 192 kB |
| web-toml-yaml | 708 kB | 387 | 361 | 2 048 kB | −6.7 % | 512 kB |

**Median gain −9.8 %, mean −18.5 %.** Reaching every family's best costs
18.86 MB of dictionaries.

### Two predictions of ours that the measurement refuted

**Dictionary ordering does not matter the way we assumed.** `measure.py` tried
descending size, typical-document-last and typical-document-first against the
shipped ascending round-robin. All three were **worse**. The assembly in
`catalog_lib.build_dict` — round-robin by ascending size, so the cap holds a
spread of document sizes rather than the first two large ones — is already the
right one, and we had no reason to think so beyond having written it.

**The families that need a big dictionary are not the structured ones.** We
predicted that structured data would keep paying and prose would flatten early.
The opposite: plain text is the best earner per kilobyte, and the driver is
**document size**, not structure. A family of 4 kB documents has more to gain
from a larger dictionary than a family of 400 B documents, whatever is inside
them.

### A policy beats a cap, and beats greedy allocation

A fixed cap spends the same on a family with 37 kB of training material as on
one with 20 MB. `policy.py` prices `clamp(5 % of available, 32 kB, 256 kB)`:

| allocation | storage | median gain |
|---|---|---|
| 32 kB flat (shipped) | 0.53 MB | — |
| **clamp(5 %, 32 kB, 256 kB)** | **1.99 MB** | **−1.9 % median, −5.0 % mean** |
| greedy marginal allocation at equal storage | 1.99 MB | smaller |
| every family at its best | 18.86 MB | −9.8 % median |

The clamp **beats greedy marginal allocation at equal storage**, which is not
what one expects. Greedy allocation is optimal when the curves are convex, and
these are not: several families are flat for three steps and then drop, so
greedy spends its budget on the families that improve soonest rather than on
the families that improve most.

## What this does not show

- **Nothing about the published format.** Every figure here is a dictionary
  size and a payload size. No header, alphabet or codec changed, and nothing
  here is shipped — `catalog_lib.DICT_CAP` is still 32 kB.
- **Nothing about the bundle.** A bigger dictionary is a bigger download for
  every client that caches the profile. The 18.86 MB column is a payload
  optimum, not a recommendation.
- **The 2 048 kB column is a boundary, not a knee.** Seven families are still
  improving at the largest cap measured, so their true knee is above it and
  their gain is a lower bound.
- **Held-out medians, not tails.** A policy chosen on the median can worsen the
  p95, and that is not measured here.
- **The corpus is not in the repository.** `standard_corpus` reaches for the
  repository's own files plus a harvested `fhir/`, `fhir-xml/` and `web/` tree
  gathered at build time. Reproducing the external families needs that harvest
  (`scripts/harvest-corpus.py`, `harvest-more.py`, `harvest-weather.py`);
  `matrix.json` is kept so the analysis reproduces without it.

## Reproduction

    python3 research/E16-dictionary-layout/matrix.py <fhir> <fhir-xml> <web>
    python3 research/E16-dictionary-layout/policy.py
