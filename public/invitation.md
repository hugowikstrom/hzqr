# What hZqr does, and what it cannot do

*A brief for anyone considering whether this is useful to them — written for
people working with FHIR and printed clinical artefacts, but the arithmetic is
the same for tickets, configurations and telemetry.*

---

## The result, first

A QR code holds at most 2,953 bytes. Two designs are in production for putting
structured health data through one — the EU Digital COVID Certificate (HC1) and
SMART Health Cards — and **both compress without a dictionary**, which leaves a
factor of two to three on the table.

Measured on 136 documents none of the dictionaries had seen, across seven
payload families:

| design | median QR characters | fits in one code |
|---|--:|--:|
| SMART Health Cards | 2,541 | 126 of 136 |
| EU covid certificate (HC1) | 1,450 | 128 of 136 |
| **hZqr** | **746** | **132 of 136** |

On FHIR JSON that is **QR version 9 where both deployed designs reach version
22** — 36 modules a side against 105. That is the difference between a code
that scans off a sheet of paper at arm's length and one that does not.
Uncompressed, 58 % of those documents do not fit in a QR code at all.

## Why it works, in one paragraph

Not a better compressor. The two ends **share a dictionary** trained on
documents of that kind, so the parts every document of that kind has in common
never travel. Four layers were measured by crossing them rather than one at a
time, and the ranking is lopsided: the dictionary is worth 67.5 %, the
structure transform 18.3 % on top of it, the alphabet 3.0 %, the codec itself
1.0 %. The dictionary is worth more than the other three together, and
everything else is rounding.

They also do not add up. The better a structure layer performs on its own, the
more of its work the dictionary has already done — an elaborate typed encoding
beat simply omitting the field names by ten points without a dictionary and
*lost* to it by four points with one. With a dictionary present, the simplest
structure layer wins. That finding removed a whole subsystem from the design.

## What it cannot do, which matters more for clinical use

Encryption is free here. **Proof of authorship is not.**

A payload can be encrypted without growing by a single byte — that took a
length-preserving construction rather than anything conventional, since RSA's
ciphertext is the size of the key whatever goes in. So the content can be made
unreadable to whoever photographs the symbol.

But **anyone holding the key can also produce a code that decodes perfectly**,
so a pharmacy cannot distinguish a forgery from a genuine prescription.
Encryption answers *who may read this*. A signature answers *who wrote this*,
and a signature is incompressible evidence that has to be transmitted:

| | cost | largest document a QR code still holds |
|---|--:|--:|
| no signature | 0 B | 2,929 B |
| signature only, no encryption | +260 B | 2,669 B |
| encryption and signature, RSA-2048 | +544 B | 2,385 B |

The signature algorithm is set by what the verifier's certificate chain can
check, not by preference — and that is the one thing here I could only partly
establish. SITHS end-entity certificates are documented as RSA 2048–4096, which
makes the signature 256 bytes. But mobile SITHS is documented as also supporting
ECDSA on P-256, whose signature is about 72 bytes — so a signature-only code
could cost roughly +76 bytes rather than +260, leaving about 2,850 bytes of
document. I found no primary specification for what eIDAS qualified certificates
require.

**So treat the RSA rows as the conservative case, and check the ECDSA path
against current Inera documentation.** If P-256 is verifiable in your chain,
authenticity is three and a half times cheaper than the table above suggests,
which changes the trade rather than merely softening it.

**If printed clinical artefacts are the goal, this is the decision to make
first, and it is a policy question rather than a technical one.** Size and
authenticity pull in opposite directions, and no amount of engineering removes
the conflict.

## On the hexadecimal-first proposal

It was tested on 2,560 documents. **All 2,560 grew.** The reason is structural
rather than marginal: hex doubles the character count, and a QR code's
alphanumeric mode charges 5.5 bits per character regardless of how few distinct
characters are used. The hoped-for gain — landing in a narrower alphabet —
does not exist in this channel, because the encoding does not charge for the
alphabet's width.

The idea *behind* the proposal was right, and it turned out to be the most
important part of the whole system. Replacing recurring content with short
references to a table is exactly what a compression dictionary does — at the
byte level rather than the character level. So the proposal identified the
right mechanism and the wrong layer to put it in, and the right layer is worth
67.5 %.

## Why these numbers should be believed, and where to check

Four of our own published figures were wrong, and each is recorded with the
size of its correction:

| claim | was | is | what was wrong |
|---|--:|--:|---|
| the structure layer | 35 % | **8.3 %** | measured against no dictionary, then with a proxy that never sent the shape a real decoder must |
| overall saving | 31.0 % | **24.8 %** | the corpus was never deduplicated — 92 byte-identical documents |
| bicycle-share feeds | 90.7 % | **8.3 %** | the same leakage; weather data became unmeasurable at all |
| a summary row | 6.7 % | **no source** | a figure that appeared only in summary tables and in no experiment |

Everything is measured on held-out documents, with the set that chose what to
ship kept apart from the set that scores it. Every experiment is written up
with a section headed *what this does not show*, because that section is
usually where the useful part is.

The honest limit on all of it: seven payload families are seven payload
families. The figures are as sound as we know how to make them and they are
not a promise about your data.

## What would actually settle it

Run it against your own payloads. The dictionaries that exist now are trained
on FHIR R4 but not on your document types, and the dictionary is the factor
that dominates everything else — so the measurement that matters is the one
nobody has done yet, and it is not a long job.

Two concrete offers:

1. **A measurement on your documents**, reported the same way as everything
   above, including whatever it fails to improve.
2. **A dictionary trained for your document types**, which is where the 67.5 %
   comes from and the one thing a generic compressor cannot borrow.

## Read further

- [The working report](/report) — what was measured, what is broken, what comes next
- [The paper](/paper) — the argued version, with threats to validity
- [What we measured](/results) — the head-to-head comparison
- [What it is](/about) — the plain description, in English and Swedish

The hexadecimal test is experiment E01 if you want it in detail.
