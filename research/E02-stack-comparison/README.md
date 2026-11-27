# E02 — hzQR against the proposed stack, and against what is already deployed

**Status:** complete. **Date:** 2026-11-27.
**Question:** on the same held-out FHIR resources, how do the candidate
encoding stacks actually compare — in payload bytes, and in the only unit that
decides whether a thing can be printed, QR symbol version?

## Stacks measured

Eleven, all producing something a scanner could read. ECC level **L**
throughout, which is the capacity-maximising choice every one of these designs
would make.

| stack | pipeline |
|---|---|
| `raw-json` | minified JSON, QR byte mode — the do-nothing baseline |
| `their-hex` | **hex → zlib -9 → hex** — the proposal, literally |
| `their-hex-dict` | **hex → zlib -9 + pre-trained dictionary → hex** — the proposal as planned |
| `zlib-dict-b45` | minified JSON → zlib -9 + dictionary → Base45 — the same plan without hex |
| `hc1-cbor-zlib-b45` | CBOR → zlib -9 → Base45 — the EU digital covid certificate shape |
| `shc-deflate-numeric` | raw deflate → base64url → QR numeric mode — the SMART Health Cards shape |
| `hzqr-packed` | minified JSON → brotli -q11 → Base45 — hzQR with no profile |
| `dict-only-brotli` | minified JSON → brotli -q11 + dictionary → Base45 — dictionary, no schema layer |
| `schema-zlib-dict` | schema encoding → zlib -9 + dictionary → Base45 — schema, their codec |
| `hzqr-profile` | schema encoding → brotli -q11 + dictionary → Base45 — hzQR as designed |
| `hzqr-profile-zstd` | schema encoding → zstd -19 + `--train` dictionary → Base45 |

The last four exist to **decompose** the result: `dict-only-brotli` isolates the
dictionary, `schema-zlib-dict` isolates the schema layer. Without them the
comparison would say hzQR wins without saying which part of hzQR won — and the
answer turned out to be the interesting part.

## Method

`compare.mjs` imports hzQR's **own** modules — `server/schema.mjs`,
`server/codec.mjs`, `server/base45.mjs` — so hzQR's figures are the real
pipeline, not a reimplementation of it. Dictionary construction is replicated
from `profiles.mjs buildDictionaryAt()` (brotli: the last 110 kB of the
concatenated transformed samples; zstd: `--train --maxdict=65536`) so that
nothing is written into `data/profiler/`.

- **Corpus**: HL7's official FHIR R4 `examples-json.zip`, instance examples
  only, 300 B – 60 kB, 32 resource types with ≥ 8 examples each.
- **Split**: per resource type, the last **2** documents are held out. Every
  dictionary and every inferred schema sees only the training documents.
  64 held-out documents in total, median source 2730 B as published.
- **Dictionaries are per stack, from the same training documents**: hzQR's over
  transformed samples, their stack's over plain minified JSON, their hex
  stack's over hex of the same — each stack gets the dictionary its own design
  implies, which is the only fair construction.
- **QR version** is measured, not computed: `qrencode -l L -s 1 -m 0` and the
  version is read back from the PNG width (`17 + 4·version`), the same way
  `server/index.mjs` does it. A payload no QR version can hold is recorded as a
  miss, not silently dropped.
- Every dictionary-based stack is **round-trip verified** per document;
  `hzqr-profile` additionally round-trips through `schemaDecode` and is compared
  to the input object. 0/64 failures.

## Results

Medians over the 64 held-out documents.

| stack | payload | QR chars | QR version | fits in one QR | largest source that still fits |
|---|---:|---:|---:|---:|---:|
| `raw-json` | 2055 B | 2055 | 26 | 47/64 | 3.9 kB |
| `their-hex` | 883 B | 1766 | 24 | 56/64 | 19.7 kB |
| `their-hex-dict` | 268 B | 535 | 12 | 57/64 | 20.3 kB |
| `zlib-dict-b45` | 227 B | 340 | **9** | 61/64 | 51.6 kB |
| `hc1-cbor-zlib-b45` | 763 B | 1144 | 19 | 58/64 | 20.3 kB |
| `shc-deflate-numeric` | 765 B | 2041 | 20 | 58/64 | 20.3 kB |
| `hzqr-packed` | 616 B | 932 | 17 | 61/64 | 48.1 kB |
| `dict-only-brotli` | **208 B** | **313** | **9** | 62/64 | 51.6 kB |
| `schema-zlib-dict` | 227 B | 340 | **9** | 61/64 | 51.6 kB |
| `hzqr-profile` | **208 B** | 326 | **9** | **62/64** | 51.6 kB |
| `hzqr-profile-zstd` | 298 B | 460 | 11 | 62/64 | 51.6 kB |

### 1. What hex costs, isolated

`their-hex-dict` and `zlib-dict-b45` are the **same plan with the same
dictionary**; only hex differs. Dropping it:

- payload **268 → 227 B**, 15 % smaller
- QR characters **535 → 340**, 36 % fewer
- **QR version 12 → 9**

The character count falls further than the byte count because hex is paid for
twice — once in front of the compressor, once in the QR's alphabet.

### 2. hzQR against the proposal

`hzqr-profile` is smaller than `their-hex-dict` on **60 of 64** documents,
median **1.31×**, best **16.1×** (`plandefinition-zika-virus-intervention.json`,
20.3 kB source: 1688 B against 105 B).

The 4 exceptions are all documents that are near-copies of their training
samples, where both stacks collapse to almost nothing and the margin is 4–7
bytes: `SearchParameter` 23 B against 29 B, `Medication` 66 B against 73 B. At
that size the ranking is noise, not a finding.

### 3. Against what is already deployed — the real headline

`hc1-cbor-zlib-b45` is the EU digital covid certificate's construction, and
`shc-deflate-numeric` is SMART Health Cards'. Both land at QR version 19–20
where hzQR lands at 9. Against HC1, hzQR is **3.7× smaller**; against SHC,
**3.7× smaller in bytes and 6.3× fewer QR characters** — SHC pays the extra on
top for numeric mode.

Neither deployed standard uses a dictionary. That single omission is most of
the gap, and it is the point worth making in a publication: the health-QR stack
in production today leaves a factor of three to four on the table.

### 4. The result that goes against hzQR's own story

`dict-only-brotli` (208 B) equals `hzqr-profile` (208 B), and
`schema-zlib-dict` (227 B) equals `zlib-dict-b45` (227 B). **On FHIR, hzQR's
schema layer contributes nothing.** The entire advantage is the dictionary.

The reason is not subtle. hzQR infers its schema from sample documents, and on
this corpus `suggestSchema` succeeds for **0 of 32** resource types. Two
failure modes, in these proportions:

| failures | cause |
|---:|---|
| 17 | `Field "<x>" has mixed types` |
| 15 | `Suggested schema failed validation: <field> missing, but the schema requires it` |

Both are FHIR behaving exactly as specified. The mixed types are **choice
elements** (`value[x]`) and union references (`library`, `profile`,
`instantiates`, `targetProfile` are `Reference|canonical`). The missing-field
failures are **optionality**: nearly every FHIR element is `0..1` or `0..*`, so
any "required" inferred from 6–20 samples is wrong the moment a real document
omits it.

Neither can be recovered from samples at any sample count. Both are stated
outright in the resource's StructureDefinition.

So the conclusion is not "the schema layer does not work" — E01 measured the
headroom it is failing to claim: **not sending FHIR field names at all is worth
−35 % median** on top of everything above. It is the largest single unclaimed
win in this table, and claiming it means **generating the schema from
StructureDefinition instead of inferring it from samples**.

### 5. zstd loses here

`hzqr-profile-zstd` (298 B) against brotli's 208 B — brotli is 30 % smaller,
wider than the 5–9 % the repository's own README reports on its own corpus.
Worth noting because the opposite was plausible: zstd's trained dictionaries
carry entropy tables and were expected to do better on small inputs. On FHIR,
measured, they do not.

## What this experiment does not show

- **The corpus is HL7's published examples**, which are synthetic, hand-built
  for documentation, and skewed toward terminology artifacts (ValueSet,
  CodeSystem, StructureDefinition are the three largest types). The CoSPIRIT
  payloads — ResearchStudy, Group, CQL artifacts — are represented only by
  `Library` and `PlanDefinition`. **This needs re-running on the raw JSON from
  FEvIR.** The direction of every finding here is mechanical enough to survive
  a corpus change; the magnitudes are not.
- **No signature overhead is counted.** HC1 and SHC both carry COSE/JWS in
  reality (roughly 100–300 B, incompressible), and hzQR carries none. Adding
  signatures would widen hzQR's lead in bytes while raising a question hzQR has
  not answered: how a signature survives schema encoding (it does, but only
  because round-trip is byte-exact — see E04).
- **`their-hex-dict` is my reconstruction of the proposal**, from the Zenodo
  abstract and a description of a table I have not seen. If the intended
  construction differs, the hex findings stand (they are alphabet arithmetic)
  but this row should be rebuilt.
- **Per-type dictionaries, 2 held-out documents per type.** A production
  deployment would have one dictionary per FHIR profile and far more data;
  both stacks would improve, and the ranking between them is not obviously
  stable under that change.
- **ECC level L only.** A printed clinical code would plausibly want M or Q,
  which costs capacity; the ranking is unaffected but the "fits in one QR"
  column would shrink for every row.
- Documents that fit no QR at all (2/64 even for hzQR) are real capacity
  failures, verified individually: 4548 and 4935 characters against the 4296
  limit of version 40-L.

## Hypothesis generated for E03

`library-zika-virus-intervention-logic.json` is the worst document in the whole
set for every stack (13.4 kB → 3281 B, fits no QR). 80 % of it is a **single
base64 field**, `content[0].data`: 10,852 characters carrying 8137 bytes, so
2715 bytes of the file are pure base64 expansion — 20 % of the file, and
incompressible because base64 of compressed-ish data has no redundancy left.

Decoding base64 fields to their bytes before compression is therefore worth
~25 % on exactly the documents that currently do not fit. Together with
`urn:uuid:` (36 characters for 16 bytes) and the terminology system URIs that
appear in 60 % of the corpus, this is the defensible form of "convert to a
denser representation first" — the same instinct behind the hex proposal,
applied per field class instead of globally, and in the opposite direction.

## Reproduction

```sh
curl -sSLO https://hl7.org/fhir/R4/examples-json.zip
mkdir -p fhir && (cd fhir && unzip -oq ../examples-json.zip)
node research/E02-stack-comparison/compare.mjs ./fhir     # writes results.json
```

Needs `brotli`, `zstd` and `qrencode` on PATH, and Node 24 (`zlib.zstd*`).
Raw per-document measurements are in `results.json`: payload bytes, QR
character count and measured QR version for all 11 stacks on all 64 documents.
