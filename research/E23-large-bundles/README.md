# E23 — large bundles: the window, a token table, the fading dictionary, time

**Status:** complete. **Date:** 2026-12-07.
178 real FHIR JSON files of 60 kB to 40 MB (as published) from HL7's R4 example pack, and 16
bundles of 8 kB to 1 MB assembled from held-out example resources. Unit:
bytes. Baseline everywhere: **minified JSON**. *Saving* means
1 − compressed / minified.

## Why

E22 measured documents of 0.4–60 kB, the sizes that fit a QR code. A working
paper, Nilsson (2026), *Optimizing zlib Compression for Repetitive Structured
Medical Data (HL7 FHIR)*, doi:10.5281/zenodo.24584625, states expectations
about payloads far larger than that, and gives none of them a measurement.
This experiment measures five.

| | the paper expects |
|---|---|
| H1 | zlib alone saves about 80 % on minified FHIR JSON bundles |
| H2 | the 32 KiB window loses matches in large bundles |
| H3 | a 2-byte token table before zlib reaches 86.3 % on a ~1 MB bundle of ~1,200 Observations, 31.6 % smaller than zlib alone |
| H4 | a preset dictionary improves small payloads by up to 42 % |
| H5 | tokenising first lowers total CPU time, since zlib sees fewer bytes (+28 % throughput targeted) |

## Design

| dimension | levels |
|---|---|
| codec | zlib -6 · zlib -9 (raw deflate, 32 KiB window) · brotli -q11 with a 32 KiB window (`-w 15`), a 16 MiB window (`-w 24`) and `--large_window=30` · zstd -19 with a 32 KiB window (`wlog=15`), its default window and `--long=27` |
| arrangement | minified · minified with a 32 kB dictionary · the paper's token table · a derived token table · derived table with a dictionary |

The two 32 KiB variants of Brotli and Zstandard are controls: the same codec
with only the window changed, which is what H2 is about.

**The paper's table** is its §3 verbatim, 21 strings, each replaced by `0x1F`
and one id byte. The Markdown-link debris in its three URIs was removed
(`"system":"http://loinc.org"`).

**The derived table** has 255 strings found on training documents by a greedy
count: every substring of 4, 6, 8, 12, 16, 24, 32, 48 or 64 bytes is counted,
the eight worth most as (length − 2) × occurrences are taken, blanked out, and
the count is repeated. It is deliberately simple and is not tuned.

Both token passes round-trip on every payload measured. `json.dumps` escapes
U+001F, so the escape byte never occurs in minified JSON and no document had
to be rejected.

**Dictionaries** are built as in E22: training documents in the same
arrangement, shortest first, cut at 32 kB.

### Corpus

**Real.** Every JSON file in the pack over 60 kB as published that parses and
has a `resourceType`: 178 files, 92,462,287 B minified (142,745,038 B as
published). 137 are Questionnaires, 19 are Bundles (the specification's own
definitional bundles; the largest is 29.8 MB minified), 5 CodeSystems, 4
ValueSets, 3 Libraries, 3 MeasureReports, 2 Lists and one each of Binary,
CapabilityStatement, ConceptMap, DiagnosticReport and QuestionnaireResponse.
**These are real files but few are patient records.** Their dictionary and
derived table come from 124 small documents of all types, none over 60 kB.

**Assembled.** `collection` Bundles built from example resources of 0.4–60 kB.
Every fourth example of a type trains the dictionary and the table; the other
three quarters are bundled and never train anything.

- *observation*: 48 held-out Observations (16 train).
- *mixed*: Patient, Observation, Condition, Encounter, MedicationRequest and
  DiagnosticReport in rotation, 114 held-out resources (40 train).

When the held-out resources run out they are used again, each copy with its
own `id` and `fullUrl`. **That overstates redundancy.** A real longitudinal
record repeats structure and codes, not whole resources. The rows below say
how many entries each bundle has and how many are distinct; **only the columns
where the two are equal are free of this**, and the real files are the check
on everything to the right of them.

Sizes are targets; a bundle stops at the first resource that passes the
target, so the smallest come out at 8–10 kB.

## H1 and H4: zlib -9 alone, and with a dictionary

Observation bundles:

| target | minified B | entries / distinct | zlib -9 | saving | with dictionary | saving | dictionary makes it |
|---|--:|--:|--:|--:|--:|--:|--:|
| 4 k | 7,879 | 1 / 1 | 1,741 | 77.9 % | 660 | 91.6 % | 62.1 % smaller |
| 16 k | 22,213 | 3 / 3 | 2,413 | 89.1 % | 1,291 | 94.2 % | 46.5 % |
| 32 k | 32,990 | 6 / 6 | 3,106 | 90.6 % | 1,971 | 94.0 % | 36.5 % |
| 64 k | 66,031 | 21 / 21 | 6,526 | 90.1 % | 5,384 | 91.8 % | 17.5 % |
| 128 k | 131,978 | 48 / 48 | 14,923 | 88.7 % | 13,769 | 89.6 % | 7.7 % |
| 256 k | 264,045 | 96 / 48 | 29,265 | 88.9 % | 28,119 | 89.4 % | 3.9 % |
| 512 k | 526,356 | 191 / 48 | 57,747 | 89.0 % | 56,592 | 89.2 % | 2.0 % |
| 1024 k | 1,050,472 | 381 / 48 | 114,460 | 89.1 % | 113,301 | 89.2 % | 1.0 % |

Mixed bundles:

| target | minified B | entries / distinct | zlib -9 | saving | with dictionary | saving | dictionary makes it |
|---|--:|--:|--:|--:|--:|--:|--:|
| 4 k | 10,280 | 2 / 2 | 2,439 | 76.3 % | 1,709 | 83.4 % | 29.9 % smaller |
| 16 k | 16,817 | 4 / 4 | 3,814 | 77.3 % | 2,805 | 83.3 % | 26.5 % |
| 32 k | 33,606 | 8 / 8 | 6,266 | 81.4 % | 4,912 | 85.4 % | 21.6 % |
| 64 k | 66,707 | 18 / 18 | 10,253 | 84.6 % | 8,861 | 86.7 % | 13.6 % |
| 128 k | 132,830 | 46 / 41 | 20,095 | 84.9 % | 18,702 | 85.9 % | 6.9 % |
| 256 k | 263,784 | 101 / 70 | 38,351 | 85.5 % | 36,951 | 86.0 % | 3.7 % |
| 512 k | 524,457 | 212 / 102 | 77,435 | 85.2 % | 75,986 | 85.5 % | 1.9 % |
| 1024 k | 1,050,086 | 427 / 114 | 153,578 | 85.4 % | 152,197 | 85.5 % | 0.9 % |

The dictionary removes about the same number of bytes at every size — 1,081
to 1,159 B for Observations, 730 to 1,449 B mixed — so its share falls as the
payload grows.

Real files, zlib -9 alone: **88.4 %** of the total, median per file 88.0 %.
Four of the 178 save less than 80 %, and all four carry embedded base64 or
long narrative (26.0 %, 27.0 %, 35.2 %, 40.4 %).

## H2: the window

The same codec with a 32 KiB window and with a 16 MiB one. Brotli -q11, no
dictionary, bytes:

| | entries / distinct | 32 KiB window | 16 MiB window | larger window makes it |
|---|--:|--:|--:|--:|
| observation 32 k | 6 / 6 | 2,549 | 2,549 | 0.0 % smaller |
| observation 64 k | 21 / 21 | 5,496 | 5,473 | 0.4 % |
| observation 128 k | 48 / 48 | 12,703 | 11,893 | 6.4 % |
| mixed 32 k | 8 / 8 | 5,354 | 5,354 | 0.0 % |
| mixed 64 k | 18 / 18 | 8,685 | 7,953 | 8.4 % |
| mixed 128 k | 46 / 41 | 17,105 | 13,563 | 20.7 % |
| *observation 1024 k* | *381 / 48* | *98,233* | *20,184* | *79.5 % — cycling artefact* |
| *mixed 1024 k* | *427 / 114* | *131,541* | *37,399* | *71.6 % — cycling artefact* |

Real files, saving of the total by size of file:

| codec, no dictionary | 60–128 kB | 128–512 kB | 0.5–4 MB | over 4 MB | all |
|---|--:|--:|--:|--:|--:|
| files | 141 | 20 | 12 | 5 | 178 |
| zlib -9 | 87.4 % | 85.8 % | 86.8 % | 89.1 % | 88.4 % |
| brotli -q11, 32 KiB window | 90.0 % | 87.5 % | 88.6 % | 91.1 % | 90.4 % |
| brotli -q11, 16 MiB window | 90.2 % | 88.4 % | 92.5 % | 96.1 % | 94.6 % |
| zstd -19, 32 KiB window | 88.0 % | 86.4 % | 87.4 % | 89.7 % | 89.0 % |
| zstd -19, default window | 88.5 % | 87.6 % | 92.2 % | 95.8 % | 94.1 % |

On the 17 real files of 0.5 MB and more, Brotli's output is 7,536,737 B with a
32 KiB window and 3,751,697 B with a 16 MiB one: half the size, from the
window alone. zlib -9 on the same files is 9,136,316 B. `--large_window=30`
and `--long=27` change nothing measurable (5,029,327 → 5,022,997 B over all
178 files); only one file is larger than 16 MiB.

## H3: a token table before zlib

Bytes after zlib -9:

| | minified B | after paper table | after derived table | zlib alone | paper table + zlib | derived table + zlib |
|---|--:|--:|--:|--:|--:|--:|
| observation 128 k (48 / 48) | 131,978 | 120,536 | 60,054 | 14,923 | 14,753 (1.1 % smaller) | 12,827 (14.0 %) |
| observation 1024 k (381 / 48) | 1,050,472 | 959,525 | 478,352 | 114,460 | 113,118 (1.2 %) | 94,460 (17.5 %) |
| mixed 128 k (46 / 41) | 132,830 | 124,299 | 67,490 | 20,095 | 19,943 (0.8 %) | 15,553 (22.6 %) |
| mixed 1024 k (427 / 114) | 1,050,086 | 978,604 | 545,574 | 153,578 | 150,543 (2.0 %) | 107,010 (30.3 %) |
| real, all 178 | 92,462,287 | 92,365,602 | 70,928,867 | 10,752,287 | 10,751,163 (0.0 %) | 10,036,515 (6.7 %) |

Savings against minified on the 1 MB Observation bundle: zlib alone 89.1 %,
paper table 89.2 %, derived table 91.0 %, derived table and dictionary 91.1 %.
The paper projected 80 % and 86.3 %.

The same derived table in front of a codec with a large window buys much less:
Brotli goes from 20,184 B to 18,742 B on the 1 MB Observation bundle (7.1 %)
and from 37,399 B to 35,469 B on the mixed one (5.2 %). On the real files it
changes Brotli's total from 94.56 % to 94.6 %.

## H5: time

zlib in process (Python's `zlib`), CPU time, best of 7, one thread, on a
shared machine: **indicative, not a benchmark.** MB/s of minified input, end
to end. Peak memory is `tracemalloc`'s, which counts zlib's own state and
every buffer the step allocates. The 1 MB Observation bundle:

| pipeline | level | compress MB/s | decompress MB/s | compress peak | decompress peak |
|---|--:|--:|--:|--:|--:|
| zlib alone | 6 | 56.5 | 533 | 0.7 MB | 2.4 MB |
| paper table, then zlib | 6 | 33.3 | 240 | 2.0 MB | 3.6 MB |
| derived table, then zlib | 6 | 3.2 | 42 | 13.4 MB | 12.2 MB |
| zlib alone | 9 | 41.0 | 546 | 0.7 MB | 2.4 MB |
| paper table, then zlib | 9 | 28.3 | 240 | 2.0 MB | 3.6 MB |
| derived table, then zlib | 9 | 3.1 | 42 | 13.4 MB | 12.2 MB |

The token passes here are a chain of 21 `bytes.replace` calls for the paper's
table (80 MB/s on its own) and a Python regular expression for the derived one
(3.3 MB/s on its own). Neither is the Aho–Corasick automaton the paper has in
mind, so the pipelines above say what these two implementations cost and
nothing about a compiled one. What does not depend on the implementation is
**zlib's own share once the tokens are already made**:

| zlib's own time, per MB of original input | level 6 | level 9 |
|---|--:|--:|
| on minified JSON | 56.5 MB/s | 41.0 MB/s |
| on the paper table's output (8.7 % fewer bytes) | 58.7 MB/s | 44.3 MB/s |
| on the derived table's output (54.5 % fewer bytes) | 81.2 MB/s | 72.8 MB/s |

For scale only, as command-line tools on the same 1 MB file, wall time
including process start: zlib -9 20 MB/s, zstd -19 6.2 MB/s, brotli -q11
1.6 MB/s.

## What it shows

**H1 — confirmed, and conservative.** zlib -9 alone saves 88.4 % of the 178
real files in total (median 88.0 %), 89.1 % of a 1 MB Observation bundle and
85.4 % of a mixed one. It is below 80 % only on payloads under about 10 kB
(76.3 % and 77.9 % here; E22's 2 kB documents are at 64 %) and on four files
that are mostly embedded binary or narrative.

**H2 — confirmed where it can be seen honestly, and larger than the paper
suggests.** With every resource distinct, a 16 MiB window makes Brotli's
output 6.4 % smaller at 128 kB of Observations and 8.4 % smaller at 64 kB of
mixed resources; nothing at 32 kB. On the 17 real files of 0.5 MB and more it
halves the output (7.54 MB → 3.75 MB). The assembled bundles past 128 kB show
72–80 %, which is the cycling and not a finding.

**H3 — the projection is refuted; the mechanism is not.** The paper's 21
strings cover 8.7 % of a 1 MB Observation bundle's bytes, not 55 %, and after
zlib they make it **1.2 % smaller, not 31.6 %**. On the real files they change
nothing (0.01 %): few of those files are vital-sign Observations. A 255-string
table derived from training documents halves the input and makes zlib's
output 14.0 % smaller at 128 kB of distinct Observations, 17.5 % at 1 MB and
22.6–30.3 % on mixed bundles; on the real files it is 6.7 %. So a table chosen
from data does what the paper hopes a table would, and within reach of its
31.6 % on one assembled corpus. Two things qualify that. The table was derived
from examples written by the same authors in the same style as the bundles it
is tested on, which the real files (6.7 %) are the check on. And **a larger
window is worth far more than the table and needs no table**: on real files of
0.5 MB and more, zlib with the derived table gives 8.51 MB and Brotli with no
table 3.75 MB.

**H4 — confirmed below about 25 kB, and it fades as fast as arithmetic says.**
The dictionary makes zlib's output 62.1 % smaller at 8 kB of Observation,
46.5 % at 22 kB, 36.5 % at 33 kB, 17.5 % at 66 kB and 1.0 % at 1 MB. "Up to
42 %" is met for Observation bundles up to somewhere between 22 and 33 kB, and
is an understatement at QR sizes (E22: 746 → 221 B, 70 %). Mixed bundles get
less from one 32 kB dictionary shared by six types: 29.9 % at 10 kB. The
dictionary is worth a roughly constant 0.7–1.4 kB whatever the size.

**H5 — refuted for the paper's table; not decided for a good table and a
compiled matcher.** With the paper's table zlib's own time falls by 4 % at
level 6 and 7 % at level 9, because the input shrinks by only 8.7 %, and any
token pass costs more than that: end to end the pipeline is 41 % slower at
level 6 and 31 % slower at level 9. With the derived table zlib's own time
falls by 30 % at level 6 and 44 % at level 9. That is the room there is. To
break even the token pass must run faster than about 185 MB/s at level 6 or
94 MB/s at level 9, and to reach +28 % faster than about 660 MB/s or 190 MB/s.
Whether an Aho–Corasick pass over 255 patterns does that was not measured;
the Python regular expression used here runs at 3.3 MB/s and makes the
pipeline 13 to 18 times slower. Decompression is slower with tokens in every
case measured, since the expansion is an extra pass.

## What this does not show

- **No patient records.** The real files are mostly Questionnaires and the
  specification's own definitions. The assembled bundles are made of real
  example resources but are not anyone's record, and repeat past 128 kB
  (Observation) and 132 kB (mixed).
- **Nothing about the ~1,200-Observation bundle as the paper describes it.**
  The pack's Observations average 2.7 kB minified, so 1 MB holds 381 of them,
  not 1,200. A bundle of short vital-sign Observations would give the paper's
  table more to hit than this corpus does; how much more is not measured.
- **Nothing about a compiled token pass.** H5's break-even speeds are derived
  from zlib's measured share, not from a tokeniser that reaches them.
- **Timing is one shared machine, one run of seven, in Python.** The ratios
  between rows are the content; the absolute MB/s are not portable.
- **One way of deriving a table and one way of building a dictionary.** A
  table tuned to JSON token boundaries, or a trained Zstandard dictionary,
  could do better. Neither was tried.
- **The dictionary for the real files is generic.** 124 small documents of all
  types stand in for a dictionary per type, which large Questionnaires would
  need to show any gain at all. With it, zlib -9 moves from 88.37 % to 88.45 %.
- **Not in QR characters, and not QR-sized.** Nothing here fits a code; E22 is
  the experiment for that range.
- **No memory figures for Brotli or Zstandard**, which exist here only as
  command-line tools. A 16 MiB window costs the decoder up to that much
  memory; that cost is real and was not measured.

## Reproduce

    curl -LO https://hl7.org/fhir/R4/examples-json.zip && unzip -q examples-json.zip -d fhir
    python3 research/E23-large-bundles/bundles.py fhir /tmp/e23-work
    python3 research/E23-large-bundles/bundles.py fhir /tmp/e23-work timing-only

The first run takes about five minutes on 12 threads (40 CPU-minutes, nearly
all of it Brotli -q11 on the largest files). `results.json` holds every cell
for every payload, both token tables as derived, and the timing rows.
