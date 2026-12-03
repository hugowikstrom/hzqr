# The hzQR dictionary standard library

> **This page describes an earlier state.** The catalogue now holds **81**
> profiles (50 plain, 30 declaring `json-shape-v1`, 1 `markup-split-v1`), built
> by `scripts/build-catalog-v2.py`. The figures below are for the 63-dictionary
> set that preceded it and have not been re-measured for the 81; see
> `REPORT.md` and `research/E19`–`E20` for the current measurements.

**63 clustered dictionaries, 2.06 MB** — 50 for JSON, 13 for content that is not. This replaces the previous catalogue of
1000 type-named profiles (9.3 MB). The reasoning and the measurements are in
[`research/E05-dictionary-set/`](../research/E05-dictionary-set/); the header
that addresses them is in [`research/E06-header/`](../research/E06-header/).

> **Breaking change.** Every printed code naming an old six-character catalogue
> id is undecodable against this catalogue. hzQR's own rule is that dictionaries
> are immutable and old versions are kept forever, and this replacement breaks
> it deliberately, on request. The old 1000 are in git history
> (`git checkout <commit> -- catalog/`) and in the published
> [hzqr-catalog](https://github.com/hugowikstrom/hzqr-catalog) repository. If
> any code has been printed in the wild, the old profiles must be restored
> alongside these rather than replaced by them.

## Why 50

E05 measured every held-out document against every candidate dictionary and
built the gain curve by greedy facility location. It saturates early:

| fraction of the achievable gain | dictionaries needed |
|---:|---:|
| 90 % | 23 |
| 95 % | 31 |
| 99 % | 49 |
| 100 % | 52 |

50 buys 99 % of everything available. Measured against the 1000 that were here
before, on the same 299 held-out documents: **median payload 330 B against
662 B, at a quarter of the storage** — and on the old catalogue's own
`catalog/documents` types, where the comparison is fair, 486 B against 590 B.

The dictionaries are not named after document types. They are clusters found by
farthest-first traversal over key names and frequent vocabulary, then selected
by how much each actually saves. Slot 0 is the dictionary that helps most.

## Two addresses per dictionary

Every profile carries both, and both work:

| | written | characters |
|---|---|---:|
| long form | `HZ1:RB<ID>:<Base45>` | 13 |
| compact form | `HZ<2 chars><Base45>` | 4 |

`id` is six characters `[A-Z2-9]`, derived from the dictionary's SHA-256 so it
is reproducible from the bytes. `slot` is 0..49 and `compact` is the two
characters the compact form uses, both recorded in `profile.json` and
`index.json`.

The two characters after `HZ` carry 45² = 2025 values — 10.98 bits — and cost
11.0 QR bits whatever goes in them, so the layout spends all eleven:

```
4 bits  format version    1 here; 16 available
1 bit   private flag      0 = fixed slot, 1 = a serial follows
6 bits  dictionary slot   0..63; 50 used, 13 spare, 63 = no dictionary (packed)
```

The codec is **not** a field: the compact form is brotli-only. E02 measured
brotli 30 % smaller than zstd on FHIR and E06 found zstd carries a redundant
4-byte magic number, so a bit spent on reaching the worse codec could never pay
for itself. zstd payloads keep using the long form.

Value 89 is **reserved**: it renders as `1:`, which after the `HZ` marker would
reproduce the literal prefix `HZ1:` and be misread as the long form. The slots
occupy values 128–177, so the reservation costs nothing.

## Private dictionaries

A 32-bit serial number, written as a base-45 varint rather than at fixed width,
so early serials are short and the space is still 2³²:

| header | serial range | characters |
|---|---|---:|
| standard | slot 0–49 | **3** |
| private | 45 – 2,069 | 5 |
| private | 2,070 – 93,194 | 6 |
| private | 93,195 – 4,193,819 | 7 |
| private | up to 8.5 billion | 9 |

Fixed-width 32 bits costs 9 characters always; the varint costs 5 for the first
two thousand private dictionaries and never more than 9. Both beat today's 13.

## Slots 50–62: not JSON

The 6-bit slot field holds 64 values; 63 is the escape. The thirteen that
remain are spent rather than reserved, on a pooled corpus of **1991 real
documents** — 861 FHIR XML instances, 1083 system XML files from
`/usr/share`, plus the repository's own Markdown, plain text, JavaScript and
HTML. Nothing synthesised.

Held out every fifth document, 399 in total: **747 B → 575 B, 23.0 %**.

| kind | n | no dictionary | best of 13 |
|---|---:|---:|---:|
| FHIR XML | 173 | 806 B | 602 B (−25.3 %) |
| system XML | 216 | 731 B | 567 B (−22.4 %) |
| Markdown | 3 | 1936 B | 1701 B (−12.1 %) |

The corpus is 97 % XML, so the XML rows are the only ones that mean anything —
Markdown at n=3 and JavaScript at n=4 are not findings. **To fill these slots
properly I need real corpora for the formats you actually want behind a QR
code** (CSV, iCalendar, vCard, HL7 v2, plain text at volume). I will not
synthesise them: E01 measured what a dictionary trained on its own generator
reports, and it was 14 bytes against an honest 881.

Candidates were selected by greedy facility location, as in E05, not taken
straight from the clustering. Taking the clusters directly gave four slots that
were the best choice for zero held-out documents and a 17.1 % gain; greedy
selection gave 23.0 % and every slot earns its place.

## Layout

    catalog/documents/<type>.json   the 1000 source documents, unchanged
    catalog/profiles/index.json     id, slot, compact code, signature, measurements
    catalog/profiles/<ID>/profile.json
    catalog/profiles/<ID>/dict-v1.bin

Signatures are still written, so the existing shortlist path in
`server/catalog.mjs` keeps working untouched. It is no longer necessary:
measuring all 50 for real takes **715 ms single-threaded, measured**, and
returns the true best rather than the best of a shortlist. On the CoSPIRIT
ResearchStudy document the signature ranked `cluster-02` first; the actual best
was `cluster-23`, which the top five did not contain.

## Rebuilding

```sh
curl -sSLO https://hl7.org/fhir/R4/examples-json.zip
mkdir -p fhir && (cd fhir && unzip -oq ../examples-json.zip)
python3 research/E05-dictionary-set/build.py ./fhir /tmp/e05   # candidates + matrix
python3 scripts/build-catalog50.py ./fhir /tmp/e05             # this catalogue
```

Deterministic throughout — no RNG, no timestamps read at run time.

## No schemas

These profiles carry `"schema": null`. The dictionary does all the work.
E02 measured hzQR's schema inference succeeding for **0 of 32** FHIR resource
types, and E01 measured roughly 35 % still waiting behind a schema layer that
is generated rather than inferred. That is E04, and it is unclaimed.
