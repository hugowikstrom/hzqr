# hZqr — working report

**27 November 2026.** What was measured, what it changed, what is broken, and
what comes next. The argued version is in [`paper/`](/paper); the
per-experiment detail, including what each experiment does *not* show, is in
[`research/`](https://github.com/hugowikstrom/hzqr/blob/master/research/).

---

## The short version

A QR code holds at most 2,953 bytes. The two deployed designs for putting
structured health data through one — the EU Digital COVID Certificate and
SMART Health Cards — compress without a dictionary and therefore operate well
below what the channel allows. Measured against them on 136 held-out documents
across seven payload families, hZqr produces a median of **746 QR characters
against their 1,450 and 2,541**, and fits 132 of 136 documents into a single
symbol against 128 and 126. On FHIR JSON it reaches **QR version 9 where both
reach version 22** — 36 modules a side against 105.

Uncompressed, 58 % of those documents do not fit in a QR code at all.

That is the headline. Most of what we learned is less flattering, and more
useful.

---

## What the measurements say to build

Four dimensions were crossed rather than measured one at a time, each with the
others at their best:

| dimension | worth | note |
|---|--:|---|
| **dictionary** | **67.5 %** | more than the other three combined |
| structure layer | 18.3 % alone, **6.7 %** on top of a dictionary | negative on value-heavy documents |
| codec | **1.0 %** brotli over zlib | 6.9 % over zstd |
| alphabet | 3.0 % | Base45 → packed base-44 |

**They are not additive.** The better a structure layer performs alone, the
more of its work the dictionary has already done: an elaborate typed encoding
beats simply omitting field names by ten points when there is no dictionary,
and **loses to it by four points when there is one**. 69 % of what the typed
layer achieves is already in the dictionary before it runs — and worse, the
typed layer actively damages the dictionary, because replacing enum strings
with indices removes the very byte sequences the dictionary is made of.

The engineering conclusion inverts the intuitive one: **with a dictionary
present, build the simplest structure layer, not the cleverest.** That decision
saves an entire subsystem.

And the dictionary must be chosen by what it saves, not by what the document is
called. 71 content-clustered dictionaries beat a pre-existing library of 1,000
type-named ones — 330 B against 662 B at a quarter of the storage — and still
won on the type-named library's own home ground, 486 B against 590 B.

---

## Three times we were wrong, in the same direction

Each error was a measurement that flattered the layer under test. We report the
corrections and their sizes because the size of the correction is the finding.

**The structure layer: 35 % → 18.3 % → 8.3 %.** The first figure was measured
without the dictionary the layer would compete with. The second used a one-way
proxy that emits values and assumes the receiver knows the shape — true only if
the shape never varies, and in FHIR it varies constantly. A codec that actually
decodes pays 46 bytes of shape stream out of a 211-byte payload. The code never
got worse; the measurement got honest.

**The corpus: 31.0 % → 24.8 %.** The harvested corpus was never deduplicated.
An audit found 92 byte-identical duplicates, one validation document with a
byte-identical twin in training, and one RSS feed harvested twice under
different URLs that compressed 15,218 B to 24. Two families were 0.95-similar
to themselves — and they were exactly the two reporting the largest savings.
Bicycle-share feeds fell from **90.7 % to 8.3 %**; weather went from 55.8 % to
**not measurable at all**, because after a near-duplicate-aware split it has no
held-out documents left.

**zlib: "10 % behind brotli" → 1.0 %.** That figure compared brotli *with* a
dictionary against zlib *without* one. Measured properly, same documents, same
dictionaries, zlib is one per cent behind — at a third of the decoder footprint
and with an in-stream dictionary identity check brotli lacks.

A compression result measured on a harvested corpus without deduplication
should be assumed inflated until shown otherwise.

---

## What does not work, and why

**Hexadecimal as a first step enlarges every document.** 2,560 of 2,560, across
two corpora and three codecs, by a median of 20–35 %. Hexadecimal doubles the
symbol count while halving the information per symbol, which moves every match
length and back-reference into longer codes and destroys the byte alignment
brotli's context modelling assumes. As a transport alphabet it costs a further
33 % of QR capacity. The instinct behind it was partly right — a table mapping
field names to short codes is worth 18 % — but the saving comes from the table,
not from hexadecimal.

**CBOR buys nothing once you compress.** 1,450 characters against 1,427 for
minified JSON through the same deflate and Base45 — marginally *worse*. CBOR
removes the quoting that deflate removes for free and adds length prefixes that
do not compress.

**Schema inference fails completely on FHIR.** 0 of 32 resource types, in two
modes: mixed types, which are FHIR's choice elements and union references; and
a field inferred as required that a real document omits, which is FHIR's
near-universal optionality. Neither is recoverable from samples at any sample
count. Both are stated in the resource's StructureDefinition.

**Utility allocation starves narrow families.** Greedy selection maximises
total bytes saved and therefore allocates against document volume, not against
compressibility. Short comment records gained 12.1 points from a dictionary of
their own. Two more dramatic examples have been **withdrawn** — they were
measured before deduplication.

---

## What is broken right now

**37 % of the shipped catalogue cannot be decoded by this repository.** 30 of
81 profiles declare a structure transform and their dictionaries were trained
on transformed bytes, but no decoder here produces those bytes. The transform
registry exists and is verified; it is not yet wired into the server.

**Automatic profile selection is dead.** The catalogue index carries no
signatures, so the shortlist is always empty and `profile: "auto"` can never
reach the catalogue.

**The web scanner uploaded every payload while saying it did not.** It POSTs
the decoded payload to `/api/decode` for decompression and then labelled the
result "decoded here, nothing sent". The server stores and logs nothing, so no
data was retained — but the label was false, and it is now corrected. The
Android app and the command-line tools do decode locally and their claims
stand.

**Anyone who created a profile from private samples has already published
them.** A brotli dictionary built the ordinary way *is* the concatenated
training samples, and dictionaries are served publicly with immutable caching.
This is current behaviour, not a future risk.

---

## The format, respecified

A profile identifier now denotes a *combination* — a dictionary, a transform,
a codec — with one dictionary shared by many profiles, carried as a flat 24-bit
field in a pure bitstream whose conversion to the QR alphabet is the last step.

The fixed width is the point. The previous variable-width design had header
widths of 8, 32 and 40 bits, all congruent to 0 modulo 8, so several are
arithmetically plausible for any given length and a decoder must cross-check
tags against widths. Without that check a reserved payload decodes as a
dictionary that does not exist, silently. One fixed width removes the class.

Measured cost: 2.9 characters, giving back 4 of 22 QR-version improvements,
nothing made worse, and the single-symbol ceiling still rising from 2,855 to
2,926 bytes.

**Implemented and verified so far:** the bitstream codec in Python and
JavaScript, the transform registry in both, and 121 conformance vectors
asserting that the two agree byte for byte. 28 tests, `./scripts/test.sh`.

That cross-implementation test is new, and it earned itself immediately by
finding three divergences that would not have raised an exception — a number
tag that cannot be ported between Python and JavaScript at all, a key ordering
that differs above the Basic Multilingual Plane, and a segment-boundary
difference between a regex split and a scanning loop. A dictionary trained
against one implementation and matched against the other does not fail; it
quietly stops compressing.

---

## The learning loop runs, and refuses everything

The loop is built: it takes the shipped catalogue as the incumbents, searches
for better combinations of transform, dictionary and codec, and mints whatever
survives a generality gate into an experimental id range that is never
printable. It has been run twice. **It has minted nothing**, and the reasons
are worth more than profiles would have been.

**The first run searched the wrong space.** Candidates came from
farthest-point clustering — the same method that built the catalogue — and
that method maximises coverage, so it produced a handful of enormous clusters
and a long tail of singletons. The median candidate had eight training
documents and 174 of 240 had fewer than forty. A dictionary built from eight
documents has memorised eight documents, and the gate said so 174 times.

**The second run searched a real space and still found nothing.** Candidates
were rebuilt per payload family, which have genuine training mass, across
every transform that verifies and both codecs — deliberately including the
combinations the catalogue never tried, since all 81 shipped profiles use
brotli and none uses `json-shape-v2` or `csv-transpose-v1`. Of 48 candidates,
34 were the best choice for **zero** documents. The closest, a GBFS dictionary
with the new JSON transform, came in at 263 bytes against the incumbents'
261 — it missed by two.

That is the honest result: **there is nothing to learn from the corpus the
catalogue was already built from.** The incumbents were selected by greedy
facility location over 400 candidates drawn from this same data; a fresh
search over the same documents cannot beat them, and should not. A learning
loop needs new information, which is what contribution mode is for and why it
is the next thing to build.

We could produce new profile ids by lowering the thresholds. They would be
worse than what already ships, and the gate exists to refuse exactly that.

### The gate was wrong twice, and the adversarial tests caught both

The tests were written before the gate was trusted, which turned out to be the
right order.

**"Serves" compared against the wrong baseline.** A candidate counted as
serving a document whenever it beat sending *no* dictionary — even when an
already-published profile did better. A dictionary that had memorised one
document and marginally beat no-dictionary on twenty-nine others therefore
looked broad. It must beat every published profile, which is the only
comparison that means anything when the question is whether to publish
something new.

**The tail rule did nothing.** Median and 95th percentile were taken over the
documents the candidate won, where it beats the incumbents by construction, so
it could make its own families worse everywhere else for free. Both are now
measured over every held-out document of the families the candidate claims.

A third bug was in the test data rather than the gate: the duplicate-farm
fixture varied a station id as `"A10"`, which the token pattern reads as a
word, so the documents stopped being near-copies and the test passed for the
wrong reason. Real feeds of one kind differ in their numbers, not their field
names.

Seven adversarial tests now pass: the memoriser is rejected on breadth *and*
on leave-one-out, the duplicate farm is reported unevaluable rather than
scored against its own twins, a narrow winner is rejected by the family-wide
comparison, the tail rule fires, and — the case without which "reject
everything" would pass — a genuinely broad candidate is **accepted**.

## What comes next, in order

1. Grammar tests locking the current payload format **before** it is touched.
2. The v2 data model, read-only: content-addressed dictionaries and schemas,
   a resolver, and signatures rebuilt so automatic selection works again.
3. Wiring the transform layer into the server, which is what makes the 30
   stranded profiles decodable.
4. Usage accounting, so "fetch the most common profiles" has an input. Nothing
   records which profile is used today.
5. Contribution mode — with the k-contributor filter in the same commit as the
   upload endpoint, never after it. A byte sequence may enter a published
   dictionary only if at least five independent contributors sent it, because
   the published artefact *is* the training bytes.
6. ~~The learning loop and its generality gate.~~ **Built and running**; see
   above. It needs contributed traffic before it can find anything, which
   makes item 5 its precondition rather than its successor.

Items 5 and 6 are where the real risk lies, and both are governed by the same
principle the measurements kept teaching: an artefact that looks spectacular on
the data it was fitted to is not a result.

---

## Where things live

| | |
|---|---|
| [`paper/hzqr-paper.md`](/paper) | the argued version, with threats to validity |
| [`research/`](https://github.com/hugowikstrom/hzqr/blob/master/research/) | E01–E14, each stating what it does *not* show |
| [`catalog/`](https://github.com/hugowikstrom/hzqr/blob/master/catalog/) | 81 dictionaries, 2.53 MB, and how they were chosen |
| [`python/structure.py`](https://github.com/hugowikstrom/hzqr/blob/master/python/structure.py) | the transform registry and its conformance oracle |
| [`scripts/test.sh`](https://github.com/hugowikstrom/hzqr/blob/master/scripts/test.sh) | everything, both languages |
