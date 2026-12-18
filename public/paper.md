# hZqr: dictionary-selected compression for single-symbol QR codes and for compressible device protocols

**Contributors:** Hugo Wikström¹†

¹ Nattviken, Sweden

† Correspondence should be addressed to Hugo Wikström; e-mail: `proj@nattviken.com`.

Preprint draft, 2026-12-07. Not peer reviewed.

---

## Abstract

**Background:** A QR code holds at most 2,953 bytes in binary mode and 4,296
characters in alphanumeric mode. The deployed designs for carrying structured
health data through one, the EU Digital COVID Certificate (HC1) and SMART
Health Cards (SHC), compress without a dictionary. A recent working paper
(Nilsson, 2026a) proposes preset dictionaries and a token translation table
for zlib on HL7 FHIR JSON, and states its expected gains without measuring
them. We describe hZqr, a format that selects a dictionary from a measured
library, and we report what each part of such a design is worth.

**Methods:** hZqr combines a clustered dictionary library, a compact header
and a base-44 payload encoding. We compare it with HC1 and SHC on 136 held-out
documents from nine payload families, reading the QR version back from the
rendered symbol. We then cross codec, structure layer and dictionary on 84
held-out FHIR documents of 28 resource types, in bytes, against minified JSON.
For payloads beyond what a symbol holds we measure 178 real FHIR files of 60 kB
to 30 MB and bundles assembled up to 1 MB. Last, we cross four codecs, two of
them context mixers, with three kinds of prior knowledge on 15 held-out
documents and 275 unrelated system files. All selection and evaluation sets are disjoint.

**Results:** hZqr produces a median of 746 QR characters where HC1 produces
1,450 and SHC 2,541, and fits 132 of 136 documents into one symbol against 128
and 126. On FHIR JSON it reaches QR version 9 where HC1 reaches 22 and SHC 23.
Against minified JSON the dictionary saves 65.7 % at the median; Brotli over
zlib 4.3 % (12.0 % in total bytes); the alphabet 3.0 %. The shipped structure
transform makes these documents 5.7 % larger once a dictionary is present and
about 2 % smaller on the catalogue's own examples. Of five expectations in the working paper, three hold (zlib alone saves 88 %
of large FHIR JSON; a 32 KiB window loses matches; a dictionary improves
small payloads, by 62 % at 8 kB and 1 % at 1 MB), and two do not as stated
(its 21-string token table makes zlib's output 1.2 % smaller where 31.6 % was
projected, and tokenising first is slower end to end). A
hexadecimal pre-transform enlarges every one of 2,560 documents. CBOR confers
no benefit over minified JSON once either is compressed. Selecting
dictionaries by measured saving beats selecting by document type. A
context-mixing coder with a parser for context and one 518 kB general prior
built in needs no dictionary to be chosen and is 43 % smaller than Brotli
with the best catalogue dictionary on the held-out documents and 19 % smaller
on the system files; the transform makes it 47 % larger. It also accepts one
wrong password in ten unless a 16-bit check is added. Five of our
own earlier figures were wrong, four of them in the direction that flattered
the layer under test, and we report each correction with its size.

**Conclusions:** In a channel this narrow the dictionary dominates, and it is
dominated in turn by how it is chosen and how large it may be. With a
dictionary present, a structure layer has little left to remove, and the
simplest one is the right one. For documents under 8 kB a single general
prior inside a context-mixing coder does better than a library of
dictionaries, at 15 times Brotli's time and 52 MB. Confidentiality is
available at exactly zero expansion with an LZ codec and at two bytes with a
context mixer; issuer authentication is not.

**Keywords:** QR codes, dictionary compression, context mixing, Brotli, zlib, HL7® FHIR®,
constrained channels, air-gapped transport, negative results

---

## 1. Introduction

The two-dimensional symbol defined by ISO/IEC 18004 is a channel with a hard
ceiling. At the largest version and the weakest error correction a QR code
carries 2,953 bytes in binary mode, or 4,296 characters in alphanumeric mode.
Everything placed in that channel competes for the same budget, and every byte
not spent on content is spent on framing.

Two deployed designs carry structured health data through this channel. The EU
Digital COVID Certificate encodes a CBOR Web Token, deflates it, and renders
the result in Base45 (RFC 9285). SMART Health Cards deflates a JSON Web
Signature, renders it in base64url, and maps each character to two decimal
digits so the symbol can use numeric mode. Neither uses a compression
dictionary.

That omission is the subject of this work. A dictionary trained on the kind of
document being sent converts repeated structure — field names, terminology
URIs, boilerplate — from transmitted bytes into shared prior knowledge. The
cost is that both parties must hold the dictionary; the benefit, as we measure
below, is a factor of 1.9 against HC1 and 3.4 against SHC.

**Scope.** hZqr addresses two channels. The first is the QR symbol, where the
alphabet and the symbol version are the binding constraints and where the measurements
in this paper are taken. The second is device-to-device communication over a
link whose protocol messages are themselves compressible and repetitive. The
dictionary and header machinery is identical; only the final alphabet layer
differs, and for a byte-transparent link it is omitted entirely, which removes
the alphabet overhead of §2.1 and §5.3 — 2.89 % for Base45, 0.59 % for the packed form.

**Contributions.**

0. A measurement showing that a dictionary and a structure-encoding layer
   overlap: measured separately they appear to sum to more than they deliver
   together (§7.6).
1. A method for selecting a dictionary library by measured saving on held-out
   data rather than by document type, and the measured demonstration that this
   beats type-named allocation even on the types the names were chosen for
   (§4).
2. A compact header carrying the profile identity in a flat 24-bit field,
   chosen over an 8-bit field with four escapes because it removes a silent misdecode, reducing framing
   from 13 QR characters to approximately 4.4, or 7.6 with the `HZ:` marker measured in §5.4 (§5).
3. A payload encoding that converts the whole message in one radix conversion
   rather than two bytes at a time, recovering most of the 2.89 % that Base45
   discards — 2.3 % net, the remainder being the cost of dropping the space
   character from the alphabet (§5.3).
4. An evaluation against HC1, SHC, plain deflate and a proposed hexadecimal
   scheme across nine payload families (§6).
5. Nine negative and self-critical results that constrain the design space (§7).
6. Measured answers to the hypotheses of a published proposal for dictionary
   and token-table compression of FHIR with zlib (§2.3, §7.9).

---

## 2. Background

### 2.1 The alphabet layer

QR alphanumeric mode encodes two characters into 11 bits from a 45-symbol
alphabet. A character therefore costs 5.5 bits and carries at most
log₂ 45 = 5.4919. Base45 maps two bytes to three characters, carrying
16/3 = 5.3333 bits per character and wasting 2.89 % of the channel. Binary
mode wastes nothing but requires the scanner to handle the byte segment and
any ECI declaration correctly, which is not uniformly true in the field.

### 2.2 Dictionary compression

Brotli (RFC 7932) accepts a raw dictionary that functions as an LZ prefix:
back-references may point into it as though it preceded the data. Zstandard
accepts trained dictionaries that additionally carry entropy tables. Deflate
accepts a preset dictionary bounded by its 32 kB window, and the zlib container
records an Adler-32 of that dictionary in the header (`DICTID`, RFC 1950). A Zstandard frame has an optional
`Dictionary_ID` (RFC 8878) for formatted dictionaries, but the raw-content dictionaries hZqr passes to it carry none, and a Brotli stream has no such field at all.

An LZ prefix cannot be extended in place. Growing a dictionary shifts every
back-reference distance and silently invalidates every previously encoded
message. Dictionaries are therefore immutable, versioned artefacts, and this
property, not compression ratio, dominates their governance.

### 2.3 A related proposal

Nilsson (2026a) proposes, as a plan for collaborative work, to improve zlib on
HL7 FHIR JSON in two ways: a preset dictionary passed through
`deflateSetDictionary`, and a static translation table that replaces frequent
strings with two-byte tokens before compression. It gives a table of 21
tokens and a theoretical model in which a 1 MB bundle of 1,200 Observations
goes from 80 % saved by zlib alone to 86.3 % with the table. It expects a
dictionary to improve small resources "by up to 42 %" over standard zlib, and
tokenising to raise throughput. It reports no measurements. The use case
behind it is stated in Nilsson (2026c): a compressed study protocol carried
whole in a QR code and read on an air-gapped machine, with 4–6 kB manifests
in symbols of version 30 to 40.

hZqr was built independently and for the same channel. Its measurements
answer most of those hypotheses, and §7.9 takes them in turn.

### 2.4 Terms

Compression results are reported in the literature under words that are used
interchangeably and mean different things. We fix them here.

| term | meaning in this paper |
|---|---|
| original | the document as published, insignificant whitespace included |
| minified | the same JSON without insignificant whitespace. **The baseline, unless a figure says otherwise** |
| saving | 1 − output ÷ input, in per cent. Every saving names its input. We do not use "compression rate" |
| factor | input ÷ output, written 1.94× |
| at the median | the median over documents of one cell. A row of medians does not describe one document |
| in total bytes | the sum over all documents. It weights large documents; we give both where they differ |
| dictionary | bytes both ends hold, given to the codec as preset history. It is never transmitted |
| translation table | a fixed map from strings to short tokens, applied before the codec (Nilsson, 2026a). A structure layer, in our terms |
| structure layer, transform | a rearrangement of the document before the codec. *Reversible* if a decoder restores the document byte for byte; otherwise a *bound* |
| schema | a description of a document type that lets field names be left out |
| profile | a published triple of dictionary, transform and codec, named by an identifier in the header |
| held out | not used to train or select any dictionary, schema or table |
| QR character | one alphanumeric-mode character, costing 5.5 bits of the symbol |

---

## 3. Method

### 3.1 Corpus

The corpus held 7,906 documents in 29 evaluable families at the deduplication of §7.5, and has since been extended by 217 weather documents from eight providers and validated on 33 families: HL7 FHIR R4 instance examples in JSON and XML,
system XML, a generated catalogue of 1,000 document types, and 1,672 documents
harvested from public APIs and repositories — JSON Schema, OpenAPI, npm and
PyPI metadata, GBFS bicycle-share feeds, weather forecasts, RSS and Atom,
Wikipedia summaries, SVG, GeoJSON, CSV, Markdown and plain text.

### 3.2 Splits

Every family contributes 16 documents to a held-out set, which is divided into
a **selection** half and a **validation** half. The greedy selection in §3.4
sees only the selection half. Every figure reported for the final library is
computed on the validation half, which nothing that chose what to ship has
seen. This separation was introduced after we observed that selecting 400
candidates against a few hundred documents and then scoring on the same
documents is selection on test data.

### 3.3 Candidate generation

Documents are represented by the set of their 70 most frequent identifier-like
tokens, with Jaccard distance. 400 cluster centres are chosen by farthest-first
traversal; every training document is assigned to its nearest centre; and one
32 kB Brotli raw dictionary is built per cluster by concatenating members
round-robin in ascending size order, so that the cap is filled with a spread of
document sizes rather than the first few large ones.

Farthest-first maximises coverage, not utility, and deliberately seeds
outliers. It is therefore a candidate generator, not a selector, and the curve
it produces is a lower bound on what better candidate generation would reach.

### 3.4 Selection

A document's payload under a library *S* is `min(no-dictionary, min over S)`,
because an encoder measures its options and takes the best. Selection is greedy
facility location over the measurement matrix, which achieves at least
(1 − 1/e) of the optimum for this objective and yields the entire size-versus-saving curve from
a single matrix.

### 3.5 The per-format floor

Greedy selection maximises total bytes saved and therefore starves a family with few
documents however compressible it is. A per-family dictionary is admitted on
top of the greedy library when, on the selection half, it beats the library by
more than 5 %. §7.4 reports what this is worth.

---

## 4. The dictionary library

The shipped library is **81 dictionaries, 2.53 MB**, reducing the median
payload on the validation half from 920 B to 728 B (20.8 % on the unrounded medians) and reaching 88.6 %
of what all 401 candidates — the 400 clusters of §3.3 and one per-family floor dictionary of §3.5 — could attain, across 33 payload families. 30 of the
81 carry a structure transform chosen by measurement; 50 carry none; one
carries `markup-split-v1`.

Two cautions attach to that headline. It is **after** the deduplication of
§7.5, where the same pipeline previously reported 31.0 % — the difference is
leakage, not regression. And it is **not comparable** to the 24.8 % that §7.5 reports
after deduplication but before the weather corpus was re-harvested from eight providers: the median is taken
over validation documents, at most eight per family, and the number of families changed. Per family almost everything
improved; the aggregate did not, and the two should not be read as a trend.

Against 299 held-out documents, a library of 71 content-clustered dictionaries
reduced the median payload to 330 B where a pre-existing library of 1,000
type-named profiles reached 662 B, at one quarter of the storage. Restricting
the comparison to the 83 held-out documents whose types the type-named library
was built for — its home ground — the clustered library still won, 486 B
against 590 B.

That comparison confounds two variables: the clustered dictionaries average
28.0 kB and the type-named 9.1 kB. The honest claim is that a library of 71
large clustered dictionaries beats one of 1,000 small type-named dictionaries
at a quarter of the storage, not that clustering beats naming at matched size.

**Saturation.** With 400 candidates, greedy ran dry after 139 dictionaries;
95 % of the attainable gain was reached at 64, 99 % at 108, 99.9 % at 128. The
marginal value per dictionary falls by a factor of about 180 across that range: 14,311
bytes saved across the held-out set for each of the first eight, 79 for each of the hundredth through the
hundred-and-twenty-eighth. An earlier run with 150 candidates appeared to
saturate at 52; that was a property of the candidate generator, not of the
corpus, and is reported here because it changed the recommended library size.

### 4.1 How large should a dictionary be

The library was built under a 32 kB cap per dictionary, a figure chosen as a third of
the 110 kB that a source comment attributes to Brotli's LZ window. Brotli's window at
quality 11 is 4 MB, so the cap was a third of a number that was itself
mistaken. Because raising it costs storage and nothing else, this is the
cheapest unexamined parameter in the design, and it is the largest unclaimed
gain we have measured.

Building each payload family's dictionary at twelve caps from 32 kB to 2,048 kB
and measuring held-out documents against each gives a median improvement of
**9.8 %** and a mean of **18.5 %** across 17 families. The spread matters more
than the average: FHIR JSON improves 56.2 % and GeoJSON 2.6 %, and the knee —
the smallest cap within 1 % of a family's best — ranges from 48 kB
to 2,048 kB, a factor of 43. **A single global cap is therefore the wrong
instrument at any value.**

Two of our predictions were refuted. We expected the assembly order to matter
and tried descending size, typical-document-last and typical-document-first
against the shipped ascending round-robin; all three were worse. And we
expected structured data to keep benefiting from a larger dictionary while
prose flattened early. The opposite holds: plain text is the best earner per
kilobyte, and the driver is **document size**, not structure — a family of 4 kB
documents has more to gain than a family of 400 B documents whatever is inside
them.

A sizing *policy* outperforms a cap. Allocating `clamp(5 % of available
training material, 32 kB, 256 kB)` buys a median 1.9 % for 1.99 MB of
dictionaries, where reaching every family's measured best costs 18.86 MB. It
also **beats greedy marginal allocation at equal storage**, which is not the
expected result: greedy allocation is optimal when returns diminish — when the payload-against-size curves
are convex, and these are not. Several families are flat for three successive
caps and then drop, so greedy spends its budget on the families that improve
soonest rather than on those that improve most.

None of this is shipped. It is reported because the parameter was folklore, and
because a reader deciding how to size their own library should have the curve
rather than our cap.

---

## 5. Framing

### 5.1 The header before

`HZ1:R<K><ID>[.<V>]:` is 13 alphanumeric characters, 71.5 QR bits, carrying 18
bits of information — 25 % efficient. Measured over 64 held-out documents it
was 4.0 % of the printed string at the median and 22.8 % at worst, which is to
say it costs most where the system performs best.

### 5.2 The header after

The dictionary identity is an 8-bit slot field. Values 0–251 name fixed
library dictionaries; 252 introduces a 14-bit field, 253 a 24-bit serial, 254 a
32-bit serial, and 255 is reserved. Within the 14-bit field the first 256
values are themselves reserved for undefined functions, leaving 16,128 private
dictionary serials at the cheapest tier.

The format version is **not** transmitted. It is a property of the dictionary,
which the receiver looks up; re-stating it in every message restates what is
already known.

Two implementation hazards were found by building it. First, in a radix
encoding the leading digit is not under the encoder's control, and the QR
alphanumeric alphabet contains a space at index 36; a leading or trailing space
survives neither trimming nor transcription. Removing the space gives a
44-symbol alphabet at a cost of 0.59 %. Second, header widths of 8, 32 and 40
bits are all congruent to 0 modulo 8, so a decoder that infers the header width
from the total bit length must additionally verify that the tag agrees with the
width it is trying; without that check a reserved payload decodes as a
nonexistent dictionary, silently.

### 5.3 The payload

Rather than encoding bytes pairwise, the header bits and the payload bits are
converted as one integer into base 44, with a sentinel bit above the header so
that leading zero bytes survive and the payload length is recovered from the
bit length with no length field.

This recovers most of the 2.89 % Base45 discards and lets the header share the
payload's rounding instead of paying its own. Not all of it: the alphabet is
44 symbols rather than 45, because QR's alphanumeric table places a space at
index 36 and in a radix encoding the leading digit is not ours to choose — a
leading or trailing space survives neither trimming, nor copy-paste, nor a
scanner that strips whitespace. Dropping it costs 0.59 % of the character
capacity, so the net recovery measured against Base45 on the same payloads is
**2.3 %**.

The cost is interoperability: the result is no longer RFC 9285, no off-the-shelf
decoder reads it, and the conversion is bignum arithmetic over the whole
message — irrelevant for payloads under a few kilobytes that are always read
whole, and not irrelevant above that.

Over 64 held-out documents this framing, with the one-character header E08 measured and no marker, moves 27 to a lower QR version and
raises the largest payload that fits a single version-40-L symbol from 2,855 to
2,930 bytes.

---

### 5.4 A flat profile identifier, and what fixed width buys

The header described above carries a dictionary slot in a variable-width field
with escape tiers for privately registered dictionaries. That design has a
defect we found only by implementing it. Header widths of 8, 32 and 40 bits are
all congruent to 0 modulo 8, so for any given total bit length several are
arithmetically plausible, and a decoder that infers the width from the length
must additionally verify that the tag agrees with the width it is trying.
Without that check a reserved payload decodes as a dictionary that does not
exist — silently, with no error.

Replacing the variable field with a **flat 24-bit identifier** removes the
ambiguity rather than guarding it: one width, one modulo check, no tags to
cross-check. The identifier denotes a *combination* — a dictionary, a transform
and a codec — so the codec and the dictionary version leave the wire entirely,
the latter because a new dictionary becomes a new identifier rather than a
version bump of an old one.

Measured on the 64 held-out FHIR documents of §5.1, framing only:

| form | median characters | documents dropping ≥1 QR version | documents made worse |
|---|--:|--:|--:|
| `HZ1:R<K><ID>:` + Base45 | 326 | — | — |
| `HZ:` + 8-bit slot, packed | 310 | 22/64 | 0 |
| **`HZ:` + 24-bit flat, packed** | **314** | **18/64** | **0** |

The wider identifier costs 2.9 characters and gives back 4 of the 22 version
improvements. Nothing gets worse, and the single-symbol ceiling still rises
from 2,855 to 2,926 bytes. We judge removing an entire class of silent misdecode, in
what will eventually be four independent implementations, worth more than four
documents' worth of version improvement — but the trade should be stated
rather than assumed.

### 5.5 Two implementations must agree byte for byte

A dictionary is trained on the bytes one implementation emits and matched
against the bytes another emits. When the two disagree the dictionary does not
fail; it quietly stops matching, and the symptom presents as "compression got
worse" rather than as a bug. This failure mode has no analogue in ordinary
serialisation work, where a disagreement surfaces as a parse error.

Writing a second implementation of the transform layer and asserting it against
the first over generated vectors found three divergences, none of which would
have raised an exception:

1. **The number tag was not portable.** The original transform tagged integers
   and floats separately, but `json.loads("1.0")` is a float in Python while
   `JSON.parse("1.0")` is the number 1 in JavaScript with no float-ness left to
   detect. The two could not agree. The resolution carries each number's
   *source text* verbatim — both runtimes can produce it exactly — which
   removes number formatting from the format altogether and, as a side effect,
   fixes silent precision loss above 2⁵³ in any JavaScript decoder.
2. **Key ordering.** Python's `sorted()` is code-point order; JavaScript's
   default comparator is UTF-16 code-unit order. They differ above the Basic
   Multilingual Plane, so `{"＀":1,"😀":2}` sorts one way in one language and
   the other way in the other.
3. **Segment boundaries.** The markup transform used a capture-group regular
   expression split in Python, which emits empty segments at the boundaries,
   and a scanning loop in JavaScript, which does not. Both round-tripped
   correctly on their own; their outputs differed.

Each was found by a vector file and a trap case chosen for it, not by use. A
conformance vector set that omits the cases where implementations plausibly
differ proves nothing, and the three above are offered as a starting list for
anyone specifying a comparable format.

### 5.6 A binary frame

Everything in §5 is a text payload, because a QR code in alphanumeric mode
is what an ordinary scanner hands on. A decoder that owns its scanner can
read the symbol's bytes instead, and then the alphabet is not needed at all.
The binary frame is one marker byte followed by exactly the bytes the text
form would have encoded: `0xA1`, `0xB1`, `0xC1` and `0xD2` for the packed
forms of the four codecs, and four more for their password-only encrypted
forms, which add the six salt characters. No text payload begins with a
byte above `0x7F`, so the first byte tells the two apart. It is defined as
a re-packaging and nothing else: conversion in both directions is exact and
every other rule stays on the text form. Profile codes have no binary frame.

It is worth less than its appearance suggests. A byte-mode symbol holds
2,953 bytes and an alphanumeric one 4,296 characters, which the alphabet
layer turns into about 2,860 bytes, so the frame gains about 3 % of
capacity plus the header: 0.2 to 0.4 QR versions at the mean on the
documents of §7.10. The price is that a phone's camera application shows
noise, so it is an option for closed deployments and not the default.

## 6. Evaluation

136 held-out documents, nine payload families and one document never trained on, nine encodings, error
correction level L. The hZqr rows were measured against an earlier 63-dictionary
library; the shipped 81-dictionary library has not been re-measured on these documents,
so these rows describe the earlier library. QR versions were measured with `qrencode` and read back from the
rendered symbol rather than computed from the capacity tables.

| encoding | median QR characters | vs hZqr | fits one symbol |
|---|---:|---:|---:|
| uncompressed, byte mode | 3,062 | 4.10× | 57/136 |
| deflate + Base45 | 1,427 | 1.91× | 128/136 |
| hexadecimal + deflate + dictionary | 2,210 | 2.96× | 121/136 |
| HC1 (CBOR + deflate + Base45) | 1,450 | 1.94× | 128/136 |
| SHC (deflate + base64url + numeric) | 2,541 | 3.41× | 126/136 |
| Brotli, no dictionary | 1,209 | 1.62× | 130/136 |
| hZqr, long header | 775 | 1.04× | 130/136 |
| hZqr, one-character header, Base45 | 763 | 1.02× | 130/136 |
| **hZqr, compact header, packed base-44** | **746** | **1.00×** | **132/136** |

Uncompressed, 58 % of these documents do not fit in a QR code at all.

Median QR version on the four families with n = 30:

| family | deflate | HC1 | SHC | Brotli, no dict | hZqr |
|---|--:|--:|--:|--:|--:|
| FHIR JSON | 22 | 22 | 23 | 20 | **9** |
| catalogue JSON | 22 | 22 | 23 | 20 | **16** |
| system XML | 21 | 21 | 22 | 19 | **16** |
| FHIR XML | 22 | 22 | 23 | 20 | **17** |

**Codec selection.** Against identical 32 kB dictionaries on 32 held-out
documents, Brotli at quality 11 produced 57,542 bytes in total; Zstandard at
level 19 produced 63,381 (+10.1 %), at level 22 with `--ultra` 63,356, and with
`--patch-from` 63,405. Enlarging Brotli's window to 2²⁴ changed nothing, which
is expected at a 32 kB dictionary and indicates that Zstandard's deficit is not
a window effect. Nor is it explained by Brotli's mandatory 120 kB static dictionary:
§7.6 tests that attribution and it fails. The cause is not established; context modelling and block splitting at quality 11 are the most plausible candidates, and neither was measured.

**Implementation cost.** The compiled Brotli decoder is 55.7 kB against an
encoder of 686.9 kB, a ratio of 12. A conforming decoder must additionally
embed the 120 kB static dictionary, which dominates its footprint on
constrained targets. The asymmetry suits this application: encoding occurs
where the symbol is produced, decoding where it is read.

---

## 7. Negative and self-critical results

### 7.1 Hexadecimal pre-transform

A proposal under consideration was to convert the document to hexadecimal
before compressing. Across 2,560 documents in two corpora and three codecs,
**every** document grew: by a median of 20.4 % under Brotli on one corpus and
34.6 % on the other. Hexadecimal doubles the symbol count while halving the
information per symbol, which leaves the entropy nominally unchanged but moves
every match length and back-reference distance into longer codes and destroys
the byte-aligned structure Brotli's context modelling assumes. As a transport
alphabet it needs 33.3 % more QR characters than Base45 for the same bytes, which is 25 % less data in a given symbol.

The instinct behind the proposal was nonetheless partly correct. A table
mapping field names to short codes is worth −18.4 % on FHIR; not transmitting
the field names at all is worth −35.0 %. The saving comes from the table, not
from hexadecimal.

### 7.2 CBOR

HC1's CBOR encoding produced 1,450 median characters against 1,427 for
minified JSON through the same deflate and Base45 — marginally *worse*. CBOR
removes the quoting and punctuation that deflate removes for free and adds
length prefixes that do not compress. The deployed certificate's advantage over
naive JSON is its compression and its alphabet, not its serialisation.

### 7.3 Schema inference

hZqr's schema layer, which omits field names known to both parties, contributed
nothing on FHIR: a library with the layer and one without produced identical
medians. Schema inference succeeded for **0 of 32** FHIR resource types, in two
failure modes — 17 cases of mixed types, which are FHIR's choice elements and
union references, and 15 cases of a field inferred as required that a real
document omitted, which is FHIR's near-universal optionality. Neither is
recoverable from samples at any sample count; both are stated in the resource's
StructureDefinition.

The prize behind the fix is smaller than we first reported, and it shrank
twice.

§7.1 measured that not transmitting field names is worth 35 % — **without a
dictionary**. Training one dictionary per arrangement on documents in that same
arrangement, which is what the pipeline actually does, the structure layer is
worth **18.3 %** on top of the dictionary: the dictionary already encodes the
field names as shared prior knowledge, so about half of the structural saving
has been collected before the layer runs. Grouping values by field path buys
nothing further on FHIR — 189 B against 188 B — because each document is one
deeply nested record with no rows to transpose.

Both of those were measured with **one-way proxies**. A proxy emits the values
and assumes the receiver already knows the shape, which is true only if the
shape never varies; in FHIR it varies constantly through optional elements,
choice types and arrays of differing length. With a codec that actually
decodes — 84 of 84 held-out documents round-tripping — the structure layer is
worth **8.3 %**, and the difference is the shape stream, 46 bytes of a 211-byte
payload, which a proxy never pays for.

So the figure fell 35 % → 18.3 % → 8.3 %, and at no point did the implementation get
worse. Each step was a measurement becoming honest: first the dictionary
entered the comparison, then the decoder did. It had one more step to fall:
all three figures take the original, with its whitespace, as their input.
§7.8 restates them against minified JSON.

### 7.4 Utility allocation starves narrow families

Greedy facility location maximises total bytes saved and therefore allocates
against document volume, not against compressibility. On the validation half,
short comment records obtained 33.3 % from the best of the 53 utility-selected dictionaries of an earlier build, measured before the deduplication of §7.5,
and 45.4 % from a single dictionary of their own, a swing of 12.1
points, and a dedicated dictionary for them survives the admission test in the
shipped library.

Two more dramatic examples — weather forecasts at 57.2 points and
bicycle-share feeds at 39.9 — **are withdrawn**. Both were measured before the
deduplication of §7.5, and both families consist of documents that are
near-copies of one another; after a near-duplicate-aware split, weather, then a single family, had no
evaluable held-out documents at all and bicycle-share fell from 90.7 % to
8.3 %. The starvation effect is real and the mechanism is not in doubt, but
this corpus cannot quantify it on the families where it looked largest.

The converse holds equally. FHIR JSON obtained 68.5 % from the utility library
and only 20.7 % from a single dictionary of its own, because the library
contains several specialised FHIR clusters and one per-family dictionary is too
broad. Allocation per format is therefore not an alternative to utility
allocation but a floor beneath it: broad heterogeneous families need several
dictionaries that only measurement can find, and narrow homogeneous families
need one that only a guarantee will give them.

---

### 7.5 Our own figures were inflated by near-duplicate leakage

A dictionary measured against near-copies of its training data reports a ratio
no new document will see. An audit of the corpus found 92 byte-identical
duplicates, one validation document with a byte-identical twin in training, and
two families whose documents are 0.95-similar to one another — which were
precisely the two families producing the largest reported savings. One RSS
document compressed from 15,218 bytes to 24 at a similarity of 1.00: the same
feed harvested twice under different URLs.

The pipeline now drops exact duplicates and admits a document to the held-out
set only if its token-set similarity to every remaining training document is
below 0.90. A family whose documents are all near-copies therefore yields no
held-out documents and is reported as unevaluable rather than scored against
its own twins.

| | before | after |
|---|--:|--:|
| overall median saving | 31.0 % | **24.8 %** |
| bicycle-share feeds | 90.7 % | **8.3 %** |
| weather forecasts | 55.8 % | **unevaluable** |
| CSV | 11.2 % | 0.0 % |
| FHIR JSON | 74.4 % | 65.7 % |

Six percentage points of the headline figure were leakage. We report the
before-and-after rather than only the corrected number, because the magnitude
of the correction is itself the finding: a compression result measured on a
harvested corpus without deduplication should be assumed inflated until shown
otherwise.

### 7.6 The dimensions do not add up

Crossing the structure layer, the dictionary and the alphabet on 84 held-out
documents across 28 resource types, with every arrangement given a dictionary
trained on itself:

| structure | no dictionary | with dictionary |
|---|--:|--:|
| plain | 1,084 | 339 |
| keys-dropped | 695 | **278** |
| typed by inferred schema | 588 | 292 |

Main effects, each measured alone from the plain, dictionary-free baseline — not with the others at their best: the dictionary is worth
68.7 % on plain documents (1,084 → 339), the typed structure layer 45.7 % without a dictionary (1,084 → 588), the alphabet 3.0 % (350 → 339). With the others at their best the dictionary is worth 60 % (695 → 278) and the structure layer 18.1 %. Percentages are computed from unrounded medians.

The interaction is the result. Typing the values beats merely dropping the
field names by ten points when there is no dictionary — 45.7 % against 35.9 % —
and **loses to it by four points when there is one**, 14.0 % against 18.1 %.
Sixty-nine per cent of what the typed layer achieves has already been collected
by the dictionary before it runs, against forty-nine per cent for the simpler
layer.

A dictionary is shared prior knowledge about bytes and a schema is shared prior
knowledge about structure; in a document whose structure *is* repeated bytes,
they describe the same redundancy. The typed layer additionally damages the
dictionary, because replacing enum strings with indices and constants with
nothing removes exactly the byte sequences the dictionary was built from.

The engineering consequence is the opposite of the intuitive one: with a
dictionary present, the right structure layer is the simplest one.

**The codec, as the fourth dimension.** On the same documents, with each
arrangement given a dictionary trained on itself:

| codec | plain, no dict | plain + dict | shape, no dict | shape + dict |
|---|--:|--:|--:|--:|
| brotli -q11 | 739 | **240** | 604 | **224** |
| zstd -19 | 884 | 256 | 759 | 236 |
| zlib -9 | 867 | **242** | 734 | 228 |

A hypothesis failed here that is worth recording. Brotli's lead is widely
attributed to its mandatory 120 kB static dictionary of natural-language and
web vocabulary, of which a shape stream and a value stream contain far less. If
that were the explanation the gap should collapse under the transform. It
narrowed from +6.9 % to +5.4 % (ratios of the unrounded medians; the table shows them rounded) — 1.5 points, the right direction and nowhere
near enough.

More usefully: **raw deflate is 1.0 % behind Brotli on plain documents once a dictionary is present** (unrounded medians; 242 against 240 as tabulated), and about 1.8 % behind under the transform (228 against 224).
That corrects a figure we quoted earlier, which compared Brotli *with* a
dictionary against zlib *without* one. At a third of the decoder footprint, and
with the zlib container's `DICTID` available as an in-stream dictionary identity check for 10 further bytes (not in the 242: the measurement is raw deflate),
zlib is a live option for an embedded reader rather than a concession.

All four dimensions, as measured in this section, where "plain" is the
original with its whitespace: the dictionary 67.5 % on plain documents in
bytes (739 → 240; 68.7 % in QR characters above), the structure layer 35.9 %
without a dictionary and 18.3 % on top of a dictionary — 8.3 % once a codec
that actually decodes pays for the shape stream — the codec 1.0 % (Brotli over
raw deflate, plain documents, with a dictionary), the alphabet 3.0 %. They are
not additive. **§7.8 restates all of them against minified JSON, and the
structure and codec figures do not survive.**

An earlier version of this summary read "18.3 % alone and 6.7 % on top of a
dictionary". Both labels were wrong. 18.3 % is E10's figure for the structure
layer **on top of** a dictionary, which E12's crossed design independently
measured at 18.1 %; the figure without a dictionary is 35.9 %. The 6.7 % has no
measured source anywhere in the experiments and should never have been
published. It is recorded here rather than quietly removed, because a
mislabelled summary row that contradicted its own experiment's cells is the
same failure mode as §7.5 and reached further.

### 7.7 A shortlist asks containment, not similarity

The shipped encoder selects a profile through a cheap pre-filter: scoring 81 — or 1,000
— dictionaries by running the codec with each costs about 1.2 s single-threaded at 81 and 15 s at 1,000 (14.9 ms a run, E05),
so each profile carries a signature of key names and frequent words, and only a
shortlist is measured for real.

The mechanism was inert, and repairing the obvious fault did not revive it. The
shipped index carried no signatures at all, so the shortlist was always empty.
Rebuilding them exposed a second fault in the *scorer*. Signatures are now read
off the dictionaries themselves — a Brotli raw dictionary is the concatenated
training bytes — which changes the size of the sets being compared from one
document's key names to roughly fifty documents'. Jaccard similarity is defined
on that ratio,

    J(a, b) = |a ∩ b| / (|a| + |b| − |a ∩ b|),

so with |b| ≫ |a| the denominator is dominated by the dictionary's breadth and
**set size decides the ranking rather than the match**. A dictionary is
penalised for knowing more than the single document in hand. Containment asks
the question a shortlist actually asks:

    C(doc, profile) = |doc ∩ profile| / |doc|.

Ground truth here is measured rather than judged: for each document, Brotli is
run with all 81 catalogue dictionaries and the smallest output defines the right
answer. Over 22 documents, recall at a shortlist of 16 is **86 % for
containment against 45 % for Jaccard**, and containment produces no empty
shortlist where Jaccard produces seven.

The lesson generalises past this system. A similarity measure between a query
and a *corpus summary* is not the same object as a similarity measure between
two documents, and substituting one for the other fails quietly — the shortlist
is merely empty, which reads as "the feature does not work" rather than as a
wrong formula.

### 7.8 The baseline included whitespace

§7.3 and §7.6 compare each structure layer with the original document. The
encoder never sends the original: where no transform applies it sends minified
JSON. Repeating the crossed design in one unit, bytes, with the original size
kept and minified JSON as its own column, on the same 84 held-out documents
(original: median 3,328 B):

| codec | dictionary | original | minified | shipped transform | keys not sent | typed |
|---|---|--:|--:|--:|--:|--:|
| none | no | 3,328 | 2,078 | 2,037 | 1,443 | 1,075 |
| Brotli -q11 | no | 739 | 616 | 604 | 473 | 400 |
| **Brotli -q11** | **yes** | 240 | **212** | 224 | 191 | 198 |
| zlib -9 | no | 867 | 746 | 734 | 582 | 508 |
| zlib -9 | yes | 242 | 221 | 228 | 196 | 202 |
| Zstandard -19 | no | 884 | 772 | 759 | 610 | 530 |
| Zstandard -19 | yes | 256 | 228 | 236 | 214 | 226 |

Median bytes, each cell on its own. "Keys not sent" and "typed" are bounds:
nothing decodes them. The cells this design shares with §7.6 reproduce
exactly.

**A third of every document is whitespace.** Minifying alone saves 35.1 % of
the total bytes. Every structure figure in §7.3 and §7.6 includes it.

**With a dictionary, minified JSON is smaller than the shipped transform.**
212 B against 224 B at the median, smaller in 66 of 84 documents, and 3.1 %
smaller in total bytes. zlib and Zstandard agree, in 67 and 63 of 84. Without
a dictionary the order reverses and the transform saves 2.0 % at the median.
The shape stream moves the field names out of the places the dictionary
learned to find them. On the 81 example documents of the shipped catalogue,
whose dictionaries are trained differently, the transform was about 2 %
ahead over twelve random splits. Its sign is therefore not settled; its size,
a few per cent in either direction, is.

**What a structure layer could still reach is small.** The undecodable bound
is 191 B, 9.7 % below minified JSON with a dictionary; without a dictionary
the same bound is 23.3 % below. The dictionary has taken the difference.

**The codec matters more than the median said.** On minified JSON with a
dictionary, Brotli is 4.3 % smaller than zlib at the median and 12.0 % smaller
in total bytes, because zlib loses most on the larger documents. zlib is still
the smaller of the two in 32 of 84. The 1.0 % of §7.6 was a median, of
originals. Against Zstandard, Brotli is 7.4 % smaller at the median and
11.0 % in total. Dropping Zstandard's checksum and dictionary identifier
saves exactly 4 B per document, so its container does not explain the gap.

Restated against minified JSON:

| dimension | saving at the median | in total bytes |
|---|--:|--:|
| dictionary (Brotli) | 65.7 % | 41.1 % |
| codec, Brotli over zlib, with a dictionary | 4.3 % | 12.0 % |
| alphabet, packed base-44 over Base45 | 3.0 % | |
| structure, shipped transform, with a dictionary | −5.7 % | −3.1 % |
| structure, undecodable bound, with a dictionary | 9.7 % | 8.9 % |

The 8.3 % of §7.3 cannot be restated: it was measured on a per-family corpus
that was not kept. It is withdrawn as a headline figure, with the 18.3 %.
The conclusion of §7.6 stands and is stronger: with a dictionary present, the
right structure layer for these documents is none.

This is the fifth error, and the fourth of its kind. The baseline was chosen
by the experiment's convenience, the file as it lay on disk, and not by what
the system under test would otherwise have sent.

### 7.9 Large payloads, and the cost in time

The measurements above stop at 60 kB, the sizes a QR code can hold. Nilsson
(2026a) states five expectations about larger payloads. We measured them on
178 real FHIR JSON files of 60 kB to 30 MB from the same example pack (92 MB
minified; mostly Questionnaires and the specification's own bundles, few of
them patient records), and on bundles of 8 kB to 1 MB assembled from held-out
example resources. An assembled bundle repeats its resources once it runs out
of distinct ones, which overstates redundancy; claims below rest on the sizes
where every resource is distinct, and on the real files.

| | expectation | measured | verdict |
|---|---|---|---|
| H1 | zlib alone saves about 80 % of minified FHIR JSON | 88.4 % of the real total; 89.1 % of a 1 MB Observation bundle; under 80 % only below about 10 kB | holds, and is conservative |
| H2 | the 32 KiB window loses matches in large payloads | on the 17 real files of 0.5 MB and more, a 16 MiB window halves Brotli's output (7.54 → 3.75 MB); zlib -9 gives 9.14 MB | holds |
| H3 | a 21-string token table before zlib makes a 1 MB Observation bundle 31.6 % smaller than zlib alone | 1.2 % smaller. The 21 strings cover 8.7 % of the bundle, not 55 % | the projection fails; the mechanism holds |
| H4 | a preset dictionary improves small payloads by up to 42 % | 62.1 % at 8 kB, 46.5 % at 22 kB, 36.5 % at 33 kB, 7.7 % at 132 kB, 1.0 % at 1 MB | holds below about 25 kB |
| H5 | tokenising first lowers total CPU time | with the 21-string table, zlib's own time falls 4 to 7 % and the whole pipeline is 31 to 41 % slower | fails as implemented; open for a compiled matcher |

**The dictionary is worth a constant, not a percentage.** It removes 0.7 to
1.4 kB at every size. In a QR code that is most of the payload; in a 1 MB
bundle it is 1 %. This is the same dictionary that saves 65.7 % in §7.8, and
it is why the two designs, one for a symbol and one for a bulk transfer, should
not share a conclusion.

**A token table does work when it is derived from data.** A table of the 255
most valuable strings found in training documents halves the input and makes
zlib's output 14.0 to 17.5 % smaller on Observation bundles, 22.6 to 30.3 % on
mixed bundles, and 6.7 % on the real files. The mixed 1 MB figure is close to
the 31.6 % projected, but its training examples are in the style of the
bundle it is tested on, and the real files are the fairer number.

**A larger window does more than either.** On the real files of 0.5 MB and
more, zlib with the derived table gives 8.51 MB and Brotli with a 16 MiB
window and no table gives 3.75 MB. Where the payload is large and the codec
is free to choose, the window is the instrument; the table is what remains if
the codec must be zlib.

**Time.** On a 1 MB bundle, in-process zlib compresses at 56.5 MB/s at level 6
and 41.0 MB/s at level 9. The derived table cuts zlib's own time by 30 % and
44 %, so the hypothesis is right about zlib; it is the token pass that costs.
Break-even needs a token pass faster than about 185 MB/s at level 6 or
94 MB/s at level 9. Those thresholds are derived from zlib's share and were
not tested against a compiled tokeniser. Decompression is slower with tokens
in every case. Timings are from a shared machine and are indicative.

Not measured: real patient records; a bundle of 1,200 short vital-sign
Observations as the proposal describes it, which would suit its table better
than the pack's examples (2.7 kB each); a compiled Aho–Corasick pass; memory
for Brotli and Zstandard.

### 7.10 Context mixing: one prior in place of a catalogue

Everything above assumes an LZ codec, for which a dictionary is a store of
strings to copy from. A context-mixing coder (Mahoney, 2005) predicts each
bit from many models at once and has no copying layer; given a dictionary it
does not look anything up in it, it *reads* it first, and every model starts
warm. We measured what that is worth in four steps (E24 to E27), and the
fourth removes the catalogue from the picture for small documents.

**A general context mixer in the codec slot.** DaVinci, a context-mixing
coder written for archives, is worse than Brotli on QR-sized documents when
neither has a dictionary (+3.3 % and +6.2 % on two test sets) and 12 to 14 %
smaller once both are given the same catalogue dictionary, which put 19 of 26
test documents on a strictly smaller QR version. The dictionary is worth
about three times as much to it as to Brotli. Dictionaries built for it from
whole training documents, one per document family, took it a further 24 %
down on the held-out documents (5,958 to 4,527 bytes).

**A coder built for the job.** Aurgus is a context mixer for a single
document of at most 8,192 bytes. It differs from a general one in three
ways. A tolerant JSON, XML and line-format parser runs beside the coder and
supplies *context only* (which key a byte is the value of, how deep, which
field of a repeated record); the bytes coded are the document's own, so there
is no transform to invert and a document the parser misreads costs bits, not
correctness. A column predictor looks up where the last token at the same
structural address began and predicts that the same bytes follow. And a
single general prior of 518 kB is compiled into the coder: the project's own
prose, documents from its catalogue rendered as JSON, XML and YAML, and 172 kB
of system files whose licences permit redistribution. It was arrived at in
22 measured steps on a development set, of which the failed ones are
recorded with the rest.

**The matrix.** Four codecs, three kinds of prior knowledge and the shipped
structure transform, on 15 held-out documents of types the catalogue does not
hold (16,053 bytes minified) and on 275 XML, line-format and JSON files from
installed software packages that nothing here was built for (465,100 bytes,
each at most 8 kB). The catalogue profile is, for each document, whichever of
the 81 Brotli does best with; the universal prior is the same 518 kB for all
four codecs. Bytes, without the transform:

| | no dictionary | catalogue profile | universal prior |
|---|---:|---:|---:|
| *held-out documents* | | | |
| Zstandard -19 | 8,383 | 7,457 | 6,237 |
| Brotli -q 11 | 7,392 | 6,814 | 5,958 |
| DaVinci | 7,853 | 5,958 | 4,711 |
| Aurgus | 6,707 | 4,795 | **3,869** |
| *system files* | | | |
| Zstandard -19 | 167,145 | 153,091 | 149,527 |
| Brotli -q 11 | 139,401 | 135,190 | 140,132 |
| DaVinci | 155,773 | 125,050 | 127,822 |
| Aurgus | 133,395 | 111,126 | **109,183** |

Aurgus without a prior and Aurgus primed with a catalogue dictionary are not
shipped configurations; they are measured with the same model built without
its prior so that the table has no empty cells.

Four things follow. *First*, the coder with its built-in prior is the
smallest cell in both halves and is the configuration with nothing to
choose: 43 % under Brotli with the best profile on the held-out documents
and 19 % under it on the system files, smallest of the shippable
configurations on 15 of 15 and 262 of 275 documents, and 4.4 QR versions
lower at the mean than the best text code the catalogue produces. *Second*,
most of that is the prior and not the coder: the same 518 kB takes Brotli
from 7,392 to 5,958 and DaVinci from 7,853 to 4,711, so one general prior
beats the per-type profile for every codec on these documents. What belongs
to the parser and the column predictor is the remaining 18 %, and it is
present with no prior at all. *Third*, on foreign formats a universal prior
stops helping an LZ codec (Brotli is 0.5 % larger with it than without),
while both context mixers still gain 18 % from the same bytes: they learn
statistics from text they cannot copy from. *Fourth*, the structure
transform has no place beside any of this. It makes Aurgus 47 % larger on
the held-out documents (3,869 to 5,699), because it moves the document away
from the text the prior was made of and removes the structure the parser
reads; on the system files it changes no codec by more than 4 %.

**Cost.** Brotli packs the median held-out document in 5 ms. Aurgus takes
76 ms to write a code and 75 ms to read one, in a fixed 52 MB, after a
one-off 11 seconds per machine to read the prior, the result of which is
kept in a 52 MB file. DaVinci given the same prior needs 3.4 seconds for
every code, because it reads the prior each time. Timings are from a shared
machine and none is from a phone.

**A context mixer accepts a wrong password.** §8 relies on the plaintext's
own redundancy to reject a wrong key: garbage does not decompress. That is a
property of the LZ codecs, not of compression. A context mixer turns any bit
string into text its model finds likely, and with the password-only suite 18
of 180 wrong passwords came back as plausible-looking documents with Aurgus
and 1 of 180 with DaVinci, against none for Brotli and Zstandard. For these
two codecs, under encryption only, the format therefore carries a 16-bit CRC
of the document after the stream. This is the first place the design pays
bytes for integrity, and it pays two.

**Pinning.** A context-mixing stream is readable only by the exact model
that wrote it, so a codec letter here names a *model set*: table sizes and,
for Aurgus, the prior's hash. A change to either is a new letter. All four
implementations build the two coders from one source, and assert the same
vector file.

What this does not show: the held-out set is fifteen synthetic documents in
the style of the catalogue from which the prior's JSON was drawn, so the
system files are the fairer generality figure; no FHIR document was rerun,
and a FHIR profile is where the catalogue is strongest; documents over 8 kB
are refused, and for those the catalogue stands.

### 7.11 The same parser in a general coder

Aurgus stops at 8 kB because its prior does the work and a prior is worth a
constant (§7.9). The parser is not so limited. Argus is DaVinci's model stack
with the Aurgus parser and column predictor beside it, a CSV parser added,
and no prior: seven structural models go in, the seven of DaVinci's that
serve binary tables and executables are silenced while a parser is active,
and where a sniffer finds no structure the coder writes DaVinci's bytes
unchanged. It was developed on 153 files and tested once on 125 others
(78 XML, 21 INI-style, 14 JSON and 12 CSV files of 8 kB to 364 kB from
installed software packages, 3,710,831 bytes), with a rule fixed in advance: at least 1 % under
DaVinci on the test files, and no loss on data without structure.

| 125 structured files | bytes | against DaVinci |
|---|---:|---:|
| Zstandard -19 | 605,068 | +33.0 % |
| xz -9e | 551,732 | +21.2 % |
| hzcm | 530,510 | +16.6 % |
| Brotli -q 11 | 501,976 | +10.3 % |
| DaVinci | 455,085 | |
| **Argus** | **425,657** | **−6.5 %** |

The second half of the rule holds to the byte. On the seven files of the
Silesia corpus that the sniffer calls binary, Argus writes exactly DaVinci's
size; on the other five it is 0.9 to 16.5 % smaller, and 38,888,102 bytes
against 39,243,502 in total, where xz -9e gives 48,456,100. Four of those
five were used to decide when prose is given a parser and are not blind.
Where a document is a long list of similar records the gain is much larger:
a 251 kB streaming-video manifest packs to 19,412 bytes with Brotli, 17,659
with DaVinci and 12,335 with Argus. Inside an archiver that chooses a codec
per block, with Argus offered only where DaVinci had already won, the 125
files as one archive are 5.5 % smaller, 58 MB of source code 4.3 % and the
Silesia corpus 0.7 %, the last at half as much packing time again.

The parser is therefore worth 5 to 9 % to a strong general context mixer on
structured text of any size, against 18 % to a small one with a prior
(§7.10): most of what it knows, a large model learns for itself given enough
input. No single structural idea carries the result; removing any one costs
at most 0.18 %. It costs 1.4 to 1.5 times DaVinci's time, in both
directions.

---

## 8. Confidentiality under a zero-growth constraint

A QR code is readable by anyone holding a phone, so every self-contained
payload type described above is plaintext to a bystander. Carrying prescription
or credential data therefore requires encryption, under a constraint the
channel imposes rather than invites: **the payload must not grow**, because a
symbol that no longer fits one QR code has lost the property the entire design
exists to provide.

### 8.1 What the constraint excludes

Zero expansion admits only a cipher that is a permutation of the message space.
Over a variable-length message that means a wide-block tweakable
pseudorandom permutation; an authentication tag, a transmitted nonce and a
wrapped key each cost bytes, and there is no fourth option.

This is not a novel situation but a standardised one. IEEE Std 1619.2,
*Wide-Block Encryption for Shared Storage Media*, specifies EME2-AES for
precisely this shape of problem, and its own rationale states the trade we
arrive at independently: it favours fixed-size blocks without expansion, and
offers an *optional* expansion mode where tamper detection is required. The
constraint and its consequence are therefore the standard's position as well as
ours — confidentiality is available at zero expansion, and detection is not.

This excludes RSA, and not marginally. An RSA ciphertext is the size of the
modulus whatever the input; OAEP padding costs 2·hashlen + 2 = 66 bytes before
anything else; and RSA-4096, the only common modulus (512 bytes) at least as long as a median
payload, caps the message at 512 − 66 = 446 bytes, below our median of 504. For
real payloads RSA means hybrid encryption — a 256-byte wrapped key, a 12-byte nonce and a 16-byte tag, 284 bytes, 56 % of
the median. X25519 with ChaCha20-Poly1305 costs 60 bytes, password-derived
AES-GCM 44 bytes, and a length-preserving symmetric construction zero.

### 8.2 The construction

We specify `hZqr-E1` as two layers, each with one responsibility:

    write:  M = Feistel(K_code, P)    then   C = M ⊕ pad
    read:   P = Feistel⁻¹(K_code, C ⊕ pad)

The outer layer is a one-time pad as long as the payload, distributed with the
profile's key. A pad used once is information-theoretically secure and
length-preserving. The inner layer is a four-round unbalanced Feistel network
keyed by a user-supplied password, with HMAC-SHA256 as the round function.

The choice of primitive is dictated by portability rather than preference.
HMAC-SHA256 is the only keyed primitive common to Python's standard library,
Node's `node:crypto`, Android's `javax.crypto.Mac` and a short portable C++
file. Python's standard library has no AES, which excludes HCTR2 and EME2 — both of which
additionally require GF(2¹²⁸) arithmetic — and the NIST FF1/FF3 constructions.
Selecting the primitive on the weakest implementation is what keeps four
implementations in byte-for-byte agreement, and a disagreement in this layer
does not raise an exception: it decrypts to garbage and presents as a wrong
password. We use four rounds rather than three because Luby–Rackoff yields a *strong*
pseudorandom permutation, secure under chosen ciphertext, only at four, and a
printed symbol can be photographed and modified at leisure.

### 8.3 Why the inner layer is not redundant

A one-time pad is optimally secure and perfectly **malleable**: flipping a
ciphertext bit flips exactly the corresponding plaintext bit. An adversary who
cannot read a prescription can still alter a dose. Measured over 293 catalogue
documents compressed with a matching dictionary:

| adversary action | pad alone | permutation | both |
|---|--:|--:|--:|
| flip one chosen bit | **90/293 accepted** | 0/293 | **0/293** |
| flip eight chosen bits | 0/293 | 0/293 | 0/293 |
| reuse one pad across two symbols | reveals P₁ ⊕ P₂ | no | no |

"Accepted" means the modified payload still decompressed and was therefore
accepted by a reader. The permutation eliminated the single-bit case in this test because any
change randomises the entire plaintext, which the plaintext's own redundancy
then rejects: 0 of 40,000 random byte strings survived decompression, bounding
that redundancy at about 15 bits (log₂ 40,000 = 15.3; 13.7 at 95 % confidence), once an empty result is refused. The composition also degrades gracefully under
the operator's worst plausible error, pad reuse, where a bare pad surrenders
P₁ ⊕ P₂ and the composition does not.

### 8.4 Security, stated as three cases

| the adversary holds | work to recover the plaintext |
|---|---|
| neither the password nor the pad | **information-theoretically impossible** |
| the 50-bit password, not the pad | **information-theoretically impossible** |
| the pad, not the password | up to 2⁵⁰ scrypt evaluations, 2⁴⁹ expected |

The first two are not computational claims. For a 504-byte payload there are
2⁴⁰³² candidate pads, and one of them for every well-formed 504-byte compressed document decrypts the observed
ciphertext to it — fewer than one pad in 2¹⁵ by the measurement of §8.3, and still as many as there are such documents; unbounded computation yields
astronomically many equally consistent plaintexts and no means of
discrimination. Holding the password without the pad gains nothing at all, which is
worth stating as a design property: the pad carries the entire secrecy, and the
password exists solely to resist the party that *has* the pad.

The third case is the only computation, and its cost is dominated by the key
derivation — measured at 120 ms per scrypt evaluation at N = 2¹⁵, r = 8, which
is 681 times the cost of the Feistel inversion. Assuming memory-bandwidth-bound
scrypt at 8,736 evaluations per second on a 3.35 TB/s GPU, a 50-bit password
requires 2,042 GPU-years on average (2⁴⁹ evaluations; 4,084 to exhaust the space), two years on a thousand GPUs and 7.5 days on a
hundred thousand. Raising the password to 64 bits multiplies that by 16,384 at no
cost in bytes or latency, whereas raising scrypt to N = 2¹⁷ multiplies it by
four and quadruples a mobile client's memory requirement. **Entropy is the
cheap parameter; key-derivation cost is not.**

**A fifth suite removes the offline search altogether.** The middle case
above assumes the adversary can evaluate the key derivation at will, which
holds because the key record is served to anyone presenting the identifier
printed in the symbol. Suite S withholds one 32-byte secret: the reader
computes x = scrypt(password, salt) and the server alone computes
y = HMAC(secret, id ‖ x), from which the reader derives the key. Each guess is
then a request, and the server admits five wrong ones per key in fifteen
minutes — 480 a day, so a 30-bit password lasts about 3,000 years on average
irrespective of the adversary's hardware. The symbol is no longer, since the
suite is recorded in the key record and bound into the tweak. The costs are a
network round trip at every read, a fifteen-minute lockout that anyone holding
the symbol can provoke, and a server that sees x; an adversary who obtains
both the server's store and the symbol is back in the middle case. The
construction uses only HMAC-SHA256 and scrypt. A blinded evaluation (an OPRF)
would also hide x from the server, at the price of group arithmetic in every
implementation, and is left as future work.

### 8.5 What zero growth cannot provide

The construction supplies confidentiality and tamper diffusion. It supplies
**no issuer authentication whatever**: any party holding the key can produce a
symbol that decodes correctly, and a verifier cannot distinguish it from a
genuine one. This is a consequence of the constraint, not an oversight — a
signature is incompressible evidence and must be transmitted.

A clinical suite therefore pays for what it needs: RSA-2048-OAEP wrapping an
AES-256-GCM key together with an **RSA-PSS-2048 signature**, 544 bytes, which
reduces the largest document a single QR code can carry from 2,926 to 2,382
bytes.

The choice of signature algorithm is constrained by deployed PKI rather than by
cryptographic preference, and we were able to establish that constraint only
partly. SITHS end-entity certificates are documented as RSA 2048–4096, which
sets an RSA-PSS-2048 signature at 256 bytes; mobile SITHS is documented as also
supporting ECDSA on P-256, whose signature is approximately 72 bytes
DER-encoded. We found no primary specification stating what eIDAS qualified
certificates require. We therefore report the RSA case as the conservative
bound, and note that an ECDSA path, where the verifier's chain admits one,
reduces the signature by a factor of three and a half. Ed25519 is not in
evidence in either chain. **An implementer must verify this against current
Inera documentation: it is the one assumption in this section that we did not
measure.**

A signature-only variant costs 260 bytes under RSA, or approximately 76 under
ECDSA, and merits separate consideration: a prescription that must be *provably
issued* but whose contents are not secret from the holder of the paper does not
require encryption at all.

Distributing a key also has a privacy cost that caching would reduce but not
remove: a decoder that cached a key would read offline thereafter, so the
issuing server would observe the first use and not every scan — still more
than the other self-contained types disclose, and a property that belongs in
the user-facing comparison rather than in a footnote. **No decoder caches
yet**, so at present the server observes every read.

The wire format in service is still the `HZ1:` header with a Base45 body; the packed form of §5.3–5.4 exists as a verified codec and is not yet wired in. `hZqr-E1` is implemented and carried on that wire as a fifth payload type,
`HZ1:E<KEYID>:`, in which the six-character key id replaces both the codec
letter and the profile identifier; the codec, profile, transform and
dictionary move into the key record the decoder fetches. The consequence is
that the encrypted form of a profile payload is **one character shorter** than
the readable one — measured at 317 against 318 characters on a FHIR bundle —
because the Base45 body is length-identical and the header loses a character.
Against a self-contained packed payload, whose header carries no identifier at
all, the same envelope costs five characters. A side effect of moving the
profile identifier off the wire is that the kind of document is no longer
legible from the symbol, which removes a leak the earlier design accepted.

Three key-distribution suites are implemented, distinguished by what can be
revoked rather than by cipher strength: one in which the record holds no
secret and the password is the entire key, one in which the record holds
32 secret bytes and deletion revokes every symbol under it, and one in
which the record holds a one-time pad bound to a single payload. The key
record is served publicly, necessarily — a decoder unable to resolve it cannot
decode — so the password, which the issuing server never holds, is the only
component that withholds the content from a reader who has both the symbol and
a network. We therefore treat encryption without a password as obfuscation
with revocation, and the implementation refuses it.

---

## 9. Threats to validity

The corpus is not a sample of what is placed behind QR codes; it is a sample of
what is freely available, and it is dominated by FHIR and XML because those are
published in bulk. Families with few validation documents — plain text, CSV,
PyPI — are reported for the shape of their behaviour and support no
quantitative claim. Weather forecasts had none at all after deduplication; re-harvested from eight providers, four provider families now have validation documents.

No signatures are counted anywhere. HC1 and SHC carry COSE and JWS respectively,
roughly 100–300 incompressible bytes, and hZqr carries none. Including them
would widen the reported margin while raising a question this work does not
answer.

All measurements are at error correction level L. A printed clinical artefact
would plausibly require M or Q; the ranking is unaffected but every
fits-in-one-symbol count would fall.

The hexadecimal encoding evaluated in §6 and §7.1 is a reconstruction from a
written description, not from a reference implementation.

The context-mixing results of §7.10 rest on a held-out set of fifteen
synthetic documents whose style is that of the catalogue the prior's JSON was
drawn from, although their types are not in it. The 275 system files are
independent of the project but come from one machine's installed packages.
The coder's 22 design steps were selected on a development split of the same
kind of file, disjoint from the test split by file but not by origin. Its
timings are from a shared desktop machine; the cost of reading the prior on
a phone was not measured.

Dictionary selection is oracular: each document is measured against the whole
library and the best taken. The shipped encoder does not do this — it measures a signature shortlist of 16 (§7.7), which contains the oracle's choice for 86 % of documents — but an encoder could in
practice — 784 ms single-threaded over an earlier 55-dictionary build, measured, and not re-timed for the shipped 81 — so the oracle is attainable at
this scale, and was not at the 1,000-profile scale it replaced.

---

## 10. Governance

A printed symbol must remain decodable for as long as the artefact it is
printed on survives. Three properties follow and are not negotiable.
Dictionaries are immutable: an LZ prefix cannot be extended without
invalidating every message already encoded against it. Dictionaries are
versioned, and every version is retained. Dictionaries are published
independently of any implementation, so that a symbol printed today decodes
without an account and without this particular server existing.

Encryption initially violated the third property, and the violation was the
reason to change the construction rather than to qualify the property. We
therefore specify two encrypted forms. In the fetch-free form the codec, the
profile identifier, the dictionary version and a per-code salt are carried in
the header, and the key is derived from a password the reader already holds;
no record is stored and no request is made, so the third property holds
unconditionally. The cost is six or seven characters of header and the
return of the document-kind leak that moving the profile identifier off the
wire had removed.

In the key-record form the symbol resolves a record held by the issuing
server. Caching would reduce that dependency to a single fetch but cannot
remove it, and a decoder that has not fetched before the key server ceases to
exist is permanently unable to read the symbol; nor can the key be rotated,
since for a printed artefact the key is its readability. What the dependency
buys is revocation and an opaque envelope. Deployments that require the
unconditional guarantee should use the fetch-free form, and deployments that
require revocation should not.

The password is a property of the profile rather than of the individual symbol: a reader
is provisioned once and thereafter decodes without interaction. The
derivation is split accordingly, with the memory-hard step salted by the
profile and cached, and a per-code salt mixed in by a single HMAC. A shared
memory-hard derivation across a profile's symbols is not a weakening, since
those symbols share a password and compromising one compromises all; the
per-code salt exists to keep identical documents from producing identical
symbols, which the key-record form, having no nonce, cannot avoid.

Admission to the fixed library should require evidence rather than assertion: a
candidate dictionary demonstrating, on documents it was not trained on, an
improvement over the dictionaries that already exist. The escape tiers of §5.2, which the flat identifier of §5.4 replaces without yet providing a private range,
existed so that the long tail need not be permanent — a dictionary serving a
quarter of a byte on average and two hundred bytes to its own users belongs
behind a private serial, downloaded by those who need it, rather than carried
forever by everyone.

---

## 11. Conclusion

Compression for constrained symbolic channels is dominated by the dictionary,
and the dictionary is dominated by how it is chosen — and, we now find, by how
large it is allowed to be. That is the engineering result. The methodological
one is that we were wrong five times, four of them in the same direction, and
each time the error was a measurement that flattered the layer under test: a
structure layer measured without the dictionary it would compete with, a corpus
measured without deduplication, a transform measured with a proxy that never
paid for what a decoder must send, and a baseline that still held the
whitespace the encoder removes anyway. The remaining one was different in kind and
travelled further: a summary table that mislabelled which of its own
measurements was which, and a figure in it with no measured source at all,
reproduced from the paper onto the project's public pages. Selecting by measured
saving on held-out data outperforms selecting by document type even on the
types the names were chosen for, and the deployed health-QR designs — which
select no dictionary at all — leave a factor of 1.9 to 3.4 unclaimed.

Framing is worth pursuing and is second-order: the complete header and alphabet
work recovers 3.7 %, against the dictionary's factor of 3.5 on matching
content. Its value is not only in bytes — the flat identifier of §5.4 removes
a silent-misdecode class from every future implementation, which is worth more
than the characters it costs. The largest unclaimed gain is the dictionary cap of §4.1, a median 9.8 %. The schema layer of §7.3,
generated from specification rather than inferred from examples, is no longer second: measured
against minified JSON, with a dictionary, at most 9.7 % remains for any structure layer to take on FHIR documents (§7.8),
the shipped reversible transform takes none of it, and the elaborate
typed encoding it was designed to enable is measurably *worse* in combination
than simply not transmitting the field names (§7.6). The difference is the
dictionary doing the structure layer's work before it runs. It is the kind of
error that only appears when the dimensions are crossed rather than measured
one at a time, and it is why this paper reports a factorial design rather than a list
of improvements.

The first sentence of this section needs a qualification that arrived last
(§7.10). "The dictionary" need not be a library. For documents under 8 kB, one
general prior of 518 kB read by a context-mixing coder, with a parser
supplying context, is 43 % smaller than Brotli with the best of 81 selected
dictionaries on held-out documents and 19 % smaller on files it was never
built for, and it removes selection, the catalogue's permanence obligations
and the structure layer together. The dictionary still dominates; it is how
it is *used* that changed, from strings to copy to text to have read. The
price is 76 ms and 52 MB per code where Brotli needs 5 ms, a decoder pinned
to an exact model, and the discovery that the zero-growth confidentiality of
§8 had been resting on a property of LZ codecs: a context mixer decodes a
wrong key's garbage into plausible text, and needs two bytes to say so.

Two earlier results point in opposite directions about
how much is left. The dictionary size cap was never measured above 110 kB, a ceiling inherited
from a mistaken comment, and measuring it returns a median 9.8 % for storage
alone — so the dominant layer was not even being operated at its own optimum.
Against that, confidentiality turns out to be available at exactly zero
expansion, while issuer authentication is not: a signature is
incompressible evidence, and a channel this narrow cannot carry one for free.
For a printed clinical artefact that is the binding limitation, and it is
arithmetic rather than engineering.

---

## 12. Acknowledgments and Disclaimer

The author discloses extensive use of a Large Language Model coding assistant
(Claude, Anthropic) throughout this work. Under the author's direction it
wrote most of the implementation and of the measurement scripts, ran the
experiments, and drafted the text of this manuscript, including the
corrections reported in §7. The author set the questions, decided what was
built and what was measured, and is responsible for the result. Every figure
is produced by a script in the repository and can be regenerated without the
assistant; no figure rests on the assistant's statement alone.

The author assumes full and sole responsibility for the content, integrity
and conclusions of this work.

*Funding: to be stated by the author before deposit.*

## 13. Management of Author Interests

*To be stated by the author before deposit. A declaration of interests form
is attached to the preprint record for each author.*

## 14. Author Contributions - CRediT

Conceptualization: Hugo Wikström.

Data curation: Hugo Wikström.

Investigation: Hugo Wikström.

Methodology: Hugo Wikström.

Software: Hugo Wikström.

Validation: Hugo Wikström.

Writing - original draft: Hugo Wikström.

The assistant named in §12 is a tool and not a contributor. Roles of further
authors are to be added when they join.

## 15. Data and Software Availability

The implementation in three languages (JavaScript, Python, C++) and an
Android application, the two context-mixing coders in C (`codecs/`), the
dictionary catalogue, the test suite, every measurement script and the
per-document results of each experiment are public at
https://github.com/hugowikstrom/hzqr under GPL-3.0-or-later. The experiments
are under [`research/`](https://github.com/hugowikstrom/hzqr/tree/master/research), E01 through E28. The DaVinci coder is also published
separately at https://github.com/hugowikstrom/davinci under GPL-2.0-or-later;
the prior compiled into Aurgus contains third-party files, each listed with
its licence in `codecs/aurgus/prior-1.sources.tsv`. Each experiment directory states the
claim tested, the method, the provenance of its corpus, the results, **what
the experiment does not show**, and the commands that reproduce it.

The FHIR corpus of §7.6, §7.8 and §7.9 is HL7's published R4 example pack
(HL7 International, 2019) and is not redistributed; the scripts take its
location as an argument. The harvested corpus of §3.1 is not in the
repository; its manifests and harvest scripts are. Two figures therefore
cannot be regenerated from the repository alone, and the text says so where
they appear (§7.3, §7.8). The system files of §7.10 are identified by
checksum only; they are whatever one machine's packages installed, and are
not redistributed.

## 16. References

Alakuijala, J. & Szabadka, Z., 2016. Brotli Compressed Data Format. RFC 7932.
    Available at: https://doi.org/10.17487/RFC7932.

Collet, Y. & Kucherawy, M., 2021. Zstandard Compression and the
    'application/zstd' Media Type. RFC 8878. Available at:
    https://doi.org/10.17487/RFC8878.

Deutsch, P., 1996. DEFLATE Compressed Data Format Specification version 1.3.
    RFC 1951. Available at: https://doi.org/10.17487/RFC1951.

Deutsch, P. & Gailly, J.-L., 1996. ZLIB Compressed Data Format Specification
    version 3.3. RFC 1950. Available at: https://doi.org/10.17487/RFC1950.

eHealth Network, 2021. Technical Specifications for EU Digital COVID
    Certificates, Volume 1. European Commission.

Fältström, P., Ljunggren, F. & van Gulik, D.W., 2022. The Base45 Data
    Encoding. RFC 9285. Available at: https://doi.org/10.17487/RFC9285.

HL7 International, 2019. HL7 FHIR Release 4. Available at:
    https://hl7.org/fhir/R4/.

ISO/IEC, 2015. ISO/IEC 18004:2015 Information technology — Automatic
    identification and data capture techniques — QR Code bar code symbology
    specification. Geneva: International Organization for Standardization.

Mahoney, M.V., 2005. Adaptive Weighing of Context Models for Lossless Data
    Compression. Technical Report CS-2005-16, Florida Institute of
    Technology.

Nilsson, J.-P., 2026a. Optimizing zlib Compression for Repetitive Structured
    Medical Data (HL7® FHIR®). ResinTox Antivenoms Sweden. Available at:
    https://doi.org/10.5281/zenodo.24584625.

Nilsson, J.-P., 2026b. The Advisory Catalyst: Cultivating Insight Through
    Deterministic Sovereignty and Lightweight Models. ResinTox. Available at:
    https://doi.org/10.5281/zenodo.24138256.

Nilsson, J.-P., 2026c. Vision & Strategic Objectives for Automated Clinical
    Query Translation. ResinTox. Available at:
    https://doi.org/10.5281/zenodo.22961752.

SMART Health IT, 2021. SMART Health Cards Framework. Available at:
    https://spec.smarthealth.cards/.
