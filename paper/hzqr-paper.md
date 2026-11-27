# hZqr: dictionary-selected compression for single-symbol QR codes and for compressible device protocols

**Hugo Wikström**
Nattviken · `proj@nattviken.com`
Draft, 2026-11-27

---

## Abstract

A QR code holds at most 2,953 bytes in binary mode and 4,296 characters in
alphanumeric mode. Deployed designs for carrying structured data through one —
the EU Digital COVID Certificate (HC1) and SMART Health Cards (SHC) — compress
without a dictionary and therefore operate far below the achievable bound. We
describe hZqr, which combines a measured, clustered dictionary library with a
compact header and a radix-45-family payload encoding, and we evaluate it
against those designs on 136 held-out documents drawn from seven payload
families. hZqr produces a median of 746 QR characters where HC1 produces 1,450
and SHC 2,541 — factors of 1.94 and 3.41 — and fits 132 of 136 documents into a
single symbol against 128 and 126. On FHIR JSON the full stack reaches QR
version 9 where both deployed designs reach version 22. We further report four
negative or self-critical results: a proposed hexadecimal pre-transform
enlarges every one of 2,560 documents tested; CBOR confers no benefit over
minified JSON once either is compressed; hZqr's own schema-inference layer
succeeds for 0 of 32 FHIR resource types; and utility-maximising dictionary
allocation starves narrow, homogeneous payload families, one of which gained
57.2 percentage points from a guaranteed dictionary of its own. All figures are
measured on held-out data with the selection and evaluation sets disjoint.

**Keywords** — QR codes, dictionary compression, Brotli, HL7 FHIR, constrained
channels, protocol compression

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
below, is a factor of three to four against the deployed alternatives.

**Scope.** hZqr addresses two channels. The first is the QR symbol, where the
alphabet and the symbol version are the binding constraints and the measurements
in this paper are taken. The second is device-to-device communication over a
link whose protocol messages are themselves compressible and repetitive. The
dictionary and header machinery is identical; only the final alphabet layer
differs, and for a byte-transparent link it is omitted entirely, which removes
the 3 % alphabet overhead described in §5.

**Contributions.**

0. A measurement showing that a dictionary and a structure-encoding layer
   overlap: measured separately they appear to sum to more than they deliver
   together (§7.3).
1. A method for selecting a dictionary library by measured saving on held-out
   data rather than by document type, and the measured demonstration that this
   beats type-named allocation even on the types the names were chosen for
   (§4).
2. A compact header carrying the dictionary identity in a single 8-bit field
   with four escapes for privately registered dictionaries, reducing framing
   from 13 QR characters to approximately 1.5 (§5).
3. A payload encoding that converts the whole message in one radix conversion
   rather than two bytes at a time, recovering the 2.9 % that Base45 discards
   (§5.3).
4. An evaluation against HC1, SHC, plain deflate and a proposed hexadecimal
   scheme across seven payload families (§6).
5. Four negative results that constrain the design space (§7).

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
records an Adler-32 of that dictionary in the header, giving a dictionary
identity check the other two formats lack.

An LZ prefix cannot be extended in place. Growing a dictionary shifts every
back-reference distance and silently invalidates every previously encoded
message. Dictionaries are therefore immutable, versioned artefacts, and this
property, not compression ratio, dominates their governance.

---

## 3. Method

### 3.1 Corpus

7,906 documents in 29 evaluable families, after deduplication: HL7 FHIR R4 instance examples in JSON and XML,
system XML, a generated catalogue of 1,000 document types, and 1,672 documents
harvested from public APIs and repositories — JSON Schema, OpenAPI, npm and
PyPI metadata, GBFS bicycle-share feeds, weather forecasts, RSS and Atom,
Wikipedia summaries, SVG, GeoJSON, CSV, Markdown and plain text.

### 3.2 Splits

Every family contributes 16 documents to a held-out set, which is divided into
a **selection** half and a **validation** half. The greedy selection in §3.4
sees only the selection half. Every figure reported for the final library is
computed on the validation half, which nothing that chose what to ship has
seen. This separation was introduced after observing that selecting 400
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
facility location over the measurement matrix, which is within (1 − 1/e) of
optimal for this objective and yields the entire size-versus-saving curve from
a single matrix.

### 3.5 The per-format floor

Greedy maximises total bytes saved and therefore starves a family with few
documents however compressible it is. A per-family dictionary is admitted on
top of the greedy library when, on the selection half, it beats the library by
more than 5 %. §7.4 reports what this is worth.

---

## 4. The dictionary library

The shipped library is **77 dictionaries, 2.40 MB**, reducing the median
payload on the validation half from 906 B to 681 B (24.8 %) and reaching 84.3 %
of what all 401 candidates could attain. These figures are after the
deduplication described in §7.5; before it the same pipeline reported 31.0 %,
and the difference is leakage, not improvement.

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
marginal value per dictionary falls by a factor of 240 across that range: 22.0
bytes each for the first eight, 0.00 for the hundredth through the
hundred-and-twenty-eighth. An earlier run with 150 candidates appeared to
saturate at 52; that was a property of the candidate generator, not of the
corpus, and is reported here because it changed the recommended library size.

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
bit length with no length field. This recovers the 2.9 % Base45 discards and
lets the header share the payload's rounding instead of paying its own.

The cost is interoperability: the result is no longer RFC 9285, no off-the-shelf
decoder reads it, and the conversion is bignum arithmetic over the whole
message — irrelevant for payloads under a few kilobytes that are always read
whole, and not irrelevant above that.

Over 64 held-out documents this framing moves 27 to a lower QR version and
raises the largest payload that fits a single version-40-L symbol from 2,855 to
2,930 bytes.

---

## 6. Evaluation

136 held-out documents, seven payload families, nine encodings, error
correction level L. The hZqr rows were measured against an earlier 63-dictionary
library; the shipped 87-dictionary library is better on every family measured,
so these rows are conservative. QR versions measured with `qrencode` and read back from the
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
a window effect. We attribute it to Brotli's mandatory 120 kB static
dictionary, which Zstandard has no counterpart to.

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
alphabet it costs a further 33.3 % of QR capacity against Base45.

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

The prize behind the fix is smaller than we first reported. §7.1 measured that
not transmitting field names is worth 35 % — **without a dictionary**. Training
one dictionary per arrangement on documents in that same arrangement, which is
what the pipeline actually does, the structure layer is worth **18.3 %** on top
of the dictionary rather than 35 %: the dictionary already encodes the field
names as shared prior knowledge, so about half of the structural saving has
been collected before the layer runs. Grouping values by field path buys
nothing further on FHIR — 189 B against 188 B — because each document is one
deeply nested record with no rows to transpose.

### 7.4 Utility allocation starves narrow families

Greedy facility location maximises total bytes saved and therefore allocates
against document volume, not against compressibility. On the validation half,
short comment records obtained 33.3 % from the best of 53 utility-selected
dictionaries and 45.4 % from a single dictionary of their own, a swing of 12.1
points, and a dedicated dictionary for them survives the admission test in the
shipped library.

Two more dramatic examples — weather forecasts at 57.2 points and
bicycle-share feeds at 39.9 — **are withdrawn**. Both were measured before the
deduplication of §7.5, and both families consist of documents that are
near-copies of one another; after a near-duplicate-aware split, weather has no
evaluable held-out documents at all and bicycle-share falls from 90.7 % to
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
| plain | 1084 | 339 |
| keys-dropped | 695 | **278** |
| typed by inferred schema | 588 | 292 |

Main effects, each with the others at their best: the dictionary is worth
68.7 %, the structure layer 45.7 %, the alphabet 3.0 %.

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

## 8. Threats to validity

The corpus is not a sample of what is placed behind QR codes; it is a sample of
what is freely available, and it is dominated by FHIR and XML because those are
published in bulk. Families with few validation documents — plain text, CSV,
PyPI — are reported for the shape of their behaviour and support no
quantitative claim. Weather forecasts have none at all after deduplication.

No signatures are counted anywhere. HC1 and SHC carry COSE and JWS respectively,
roughly 100–300 incompressible bytes, and hZqr carries none. Including them
would widen the reported margin while raising a question this work does not
answer.

All measurements are at error correction level L. A printed clinical artefact
would plausibly require M or Q; the ranking is unaffected but every
fits-in-one-symbol count would fall.

The hexadecimal encoding evaluated in §6 and §7.1 is a reconstruction from a
written description, not from a reference implementation.

Dictionary selection is oracular: each document is measured against the whole
library and the best taken. At this scale this is what an encoder does in
practice — 784 ms single-threaded over 55 dictionaries, measured — so the oracle is realistic at
this scale, and was not at the 1,000-profile scale it replaced.

---

## 9. Governance

A printed symbol must remain decodable for as long as the artefact it is
printed on survives. Three properties follow and are not negotiable.
Dictionaries are immutable: an LZ prefix cannot be extended without
invalidating every message already encoded against it. Dictionaries are
versioned, and every version is retained. Dictionaries are published
independently of any implementation, so that a symbol printed today decodes
without an account and without this particular server existing.

Admission to the fixed library should require evidence rather than assertion: a
candidate dictionary demonstrating, on documents it was not trained on, an
improvement over the dictionaries that already exist. The escape tiers of §5.2
exist so that the long tail need not be permanent — a dictionary serving a
quarter of a byte on average and two hundred bytes to its own users belongs
behind a private serial, downloaded by those who need it, rather than carried
forever by everyone.

---

## 10. Conclusion

Compression for constrained symbolic channels is dominated by the dictionary,
and the dictionary is dominated by how it is chosen. Selecting by measured
saving on held-out data outperforms selecting by document type even on the
types the names were chosen for, and the deployed health-QR designs — which
select no dictionary at all — leave a factor of three to four unclaimed.

Framing is worth pursuing and is second-order: the complete header and alphabet
work recovers 3.7 %, against the dictionary's factor of 3.7 on matching
content. The largest unclaimed item remains the schema layer of §7.3,
generated from specification rather than inferred from examples — but measured
fairly, against a dictionary trained on the same arrangement, it is worth about
18 %, not the 35 % a dictionary-free measurement suggests, and the elaborate
typed encoding it was designed to enable is measurably *worse* in combination
than simply not transmitting the field names (§7.6). The difference is the
dictionary doing the structure layer's work before it runs. It is the kind of
error that only appears when the dimensions are crossed rather than measured
one at a time, and it is why this paper reports a factorial rather than a list
of improvements.

---

## Availability

Implementation, corpora manifests, every measurement script and the per-document
results for each experiment are in the project repository under `research/`.
Each experiment directory states the claim tested, the method, the provenance of
its corpus, the results, **what the experiment does not show**, and the commands
that reproduce it.
