# What hZqr does, and what it cannot do

*A brief for anyone considering whether this is useful to them — written for
people working with FHIR and printed clinical artefacts, but the arithmetic is
the same for tickets, configurations and telemetry.*

---

## The result, first

A QR code holds at most 2,953 bytes. Two designs are in production for putting
structured health data through one: the EU Digital COVID Certificate (HC1) and
SMART Health Cards. **Both compress without a dictionary**, and that gives up
a factor of two to three.

Measured on 136 documents none of the dictionaries had seen, across nine
payload families:

| design | median QR characters | fits in one code |
|---|--:|--:|
| SMART Health Cards | 2,541 | 126 of 136 |
| EU covid certificate (HC1) | 1,450 | 128 of 136 |
| **hZqr** | **746** | **132 of 136** |

On FHIR JSON that is **QR version 9 where the EU certificate reaches version
22 and SMART Health Cards version 23** — 53 modules a side against 105 and
109. At the same printed size each module is twice as wide. Scanning distance
was not measured.
Uncompressed, 58 % of those documents do not fit in a QR code at all.

## Why it works, in one paragraph

hZqr is not a better compressor. The two ends **share a dictionary** trained on
documents of that kind, so the parts every such document has in common never
travel. Four layers were measured in combination, not one at a time. The
ranking is lopsided: against minified JSON the dictionary is worth 65.7 %,
the codec 4.3 % (brotli over zlib), the alphabet 3.0 %, and the structure
transform between −6 % and +2 % depending on the documents. The dictionary is
worth more than the other three together.

The layers also do not add up. The better a structure layer performs on its
own, the more of its work the dictionary has already done. An elaborate typed
encoding beat simply omitting the field names by ten points without a
dictionary, and *lost* to it by four points with one. With a dictionary
present, the simplest structure layer wins. That finding removed a whole
subsystem from the design.

## What it cannot do, which matters more for clinical use

Encryption is free here. **Proof of authorship is not.**

A payload can be encrypted without growing by a single byte. That took a
length-preserving construction, because conventional ciphers do not offer it:
an RSA ciphertext is the size of the key whatever goes in. So the content can
be made unreadable to whoever photographs the symbol.

But **anyone holding the key can also produce a code that decodes perfectly**,
so a pharmacy cannot tell a forgery from a genuine prescription. Encryption
answers *who may read this*. A signature answers *who wrote this*. A signature
cannot be compressed and has to be transmitted:

| | cost | largest document a QR code still holds |
|---|--:|--:|
| no signature | 0 B | 2,926 B |
| signature only, no encryption | +260 B | 2,666 B |
| encryption and signature, RSA-2048 | +544 B | 2,382 B |

The signature algorithm is set by what the verifier's certificate chain can
check, not by preference. This is the one thing here we could only partly
establish. SITHS end-entity certificates are documented as RSA 2048–4096, which
makes the signature 256 bytes. But mobile SITHS is documented as also supporting
ECDSA on P-256, whose signature is about 72 bytes. A signature-only code could
then cost roughly +76 bytes instead of +260, leaving about 2,850 bytes of
document. We found no primary specification for what eIDAS qualified certificates
require.

**So treat the RSA rows as the conservative case, and check the ECDSA path
against current documentation from Inera, which runs SITHS.** If P-256 is verifiable in your chain,
authenticity is three and a half times cheaper than the table above suggests.
That is large enough to change the decision.

**If printed clinical artefacts are the goal, this is the decision to make
first, and it is a policy question, not a technical one.** Size and
authenticity pull in opposite directions, and engineering cannot remove the
conflict.

## On the hexadecimal-first proposal

The proposal is to convert a document to hexadecimal before compressing it.
It was tested on 2,560 documents. **All 2,560 grew.** The reason is
structural. Hex doubles the character count, and a QR code's alphanumeric mode
charges 5.5 bits per character however few distinct characters are used. The
hoped-for gain was a narrower alphabet. It does not exist in this channel,
because the encoding does not charge for the width of the alphabet.

The idea *behind* the proposal was right, and it turned out to be the most
important part of the whole system. Replacing recurring content with short
references to a table is exactly what a compression dictionary does, at the
byte level instead of the character level. So the proposal identified the
right mechanism and the wrong layer to put it in. The right layer is worth
67.5 %.

## Why these numbers should be believed, and where to check

Five of our own published figures were wrong, and each is recorded with the
size of its correction:

| claim | was | is | what was wrong |
|---|--:|--:|---|
| the structure layer | 35 % | **8.3 %** | measured against no dictionary, then with a proxy that never sent the shape a real decoder needs |
| overall saving | 31.0 % | **24.8 %** | the corpus was never deduplicated — 92 byte-identical documents; bicycle-share feeds alone fell from 90.7 % to 8.3 % and weather could not be measured at all |
| zlib behind brotli | 10 % | **4.3 %** | brotli with a dictionary had been compared against zlib without one; it then read 1.0 % on files with their whitespace, and is 12.0 % in total bytes |
| the structure layer, again | 8.3 % | **−5.7 % to +2 %** | the baseline was the published file, and a third of that is whitespace; against minified JSON the transform is small in either direction |
| a summary row | 6.7 % | **no source** | a figure that appeared only in summary tables and in no experiment |

Everything is measured on held-out documents. The set that chose what to ship
is kept apart from the set that scores it. Every experiment is written up with
a section headed *what this does not show*, because that section is usually
the most useful one.

The limit on all of it: the head-to-head comparison covers nine payload families, and only four of them — FHIR JSON, FHIR XML, system XML and a generated catalogue, 30 documents each — carry weight. The figures
are as sound as we know how to make them, and they are not a promise about
your data.

## What would actually settle it

Run it against your own payloads. The dictionaries that exist now are trained
on FHIR R4 but not on your document types, and the dictionary matters more
than everything else together. So the measurement that matters is one nobody
has done yet. It is not a long job.

Two concrete offers:

1. **A measurement on your documents**, reported the same way as everything
   above, including whatever it fails to improve.
2. **A dictionary trained for your document types.** That is where the 67.5 %
   comes from, and it is the one thing a generic compressor cannot borrow.

## Read further

- [The working report](/report) — what was measured, what is broken, what comes next
- [The paper](/paper) — the argued version, with threats to validity
- [What we measured](/results) — the head-to-head comparison
- [What it is](/about) — the plain description, in English and Swedish

The hexadecimal test is written up in detail as experiment E01 in the
repository.
