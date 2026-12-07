# What we measured

**hZqr against the alternatives, and against itself.**

Everything on this page is measured on documents the dictionaries were never
trained on. The set used to *choose* what to ship was kept separate from the
set used to *score* it. Where a number was wrong, the old one is still here
next to the new one, because the size of a correction is as informative as
the correction.

---

## The short version

Every compressing-QR design is three separate decisions: how the payload is
**packed**, how the packed bytes are **written into the symbol**, and whether
the two ends share a **dictionary**. Here is what each combination costs, on
136 documents none of the dictionaries had seen.

| Approach | How it packs | Payload | QR characters | QR version | Fits one symbol |
|---|---|---:|---:|---:|---:|
| Uncompressed | the text, byte mode | 3,129 B | 3,062 | 32 | 57 / 136 |
| Hex + dictionary | hex → zlib + dict → hex | 1,105 B | 2,210 | 27 | 121 / 136 |
| SMART Health Cards | deflate → base64url → digits | 951 B | 2,541 | 23 | 126 / 136 |
| EU covid certificate | CBOR → zlib → Base45 | 964 B | 1,450 | 22 | 128 / 136 |
| Plain deflate | zlib → Base45 | 951 B | 1,427 | 22 | 128 / 136 |
| hZqr, no dictionary | brotli → Base45 | 801 B | 1,209 | 20 | 130 / 136 |
| hZqr | brotli + dict → Base45 | 508 B | 775 | 16 | 130 / 136 |
| hZqr, compact header | brotli + dict → Base45 | 508 B | 763 | 15 | 130 / 136 |
| **hZqr, packed** | **brotli + dict → packed base-44** | **508 B** | **746** | **15** | **132 / 136** |

The last three rows carry **identical payloads**. They differ only in how the
header and the alphabet are written. The structure transform is not in this
table. It is measured on its own below.

### Payload size is the wrong thing to compare

Compare the two middle columns. **SMART Health Cards and plain deflate
produce identical payloads, 951 bytes, and SMART Health Cards needs 78 % more
characters.** Digits are cheaper to store than letters, so in symbol capacity
the difference is about 8 %, which is one QR version. Mapping base64url to
pairs of decimal digits still throws away part of what the alphanumeric mode
would have given it. The hexadecimal scheme is
the reverse: a *larger* payload than either, 1,105 bytes, yet fewer characters
than SMART Health Cards.

So a comparison in bytes ranks these designs differently from a comparison in
symbol capacity, and only the second decides whether a code can be printed.
That is why every figure on this page is in QR characters and measured QR
versions. The version is read back from the rendered symbol, not computed
from a table.

### What each layer is actually worth

| Layer | Worth at the median | In total bytes | Measured against |
|---|---:|---:|---|
| **A shared dictionary** | **65.7 %** | 41.1 % | the same codec with none |
| Codec | 4.3 % | 12.0 % | brotli against zlib, both with a dictionary |
| Alphabet | 3.0 % | | packed base-44 against Base45 |
| Structure transform, as shipped | −5.7 % | −3.1 % | minified JSON, both with a dictionary |

Every row starts from **minified JSON**, on 84 held-out FHIR documents. The
dictionary is worth more than the other three together. The codec comes
second, and matters more on large documents than the median shows. The
shipped structure transform makes these documents slightly larger once a
dictionary is present; on the catalogue's own examples it makes them about
2 % smaller, so its sign is not settled and its size is small either way.

### The codecs, head to head

Same documents, same 32 kB dictionaries, so only the algorithm differs:

| | no dictionary | with a dictionary |
|---|---:|---:|
| **brotli -q11** | 739 B | **240 B** |
| zlib -9 | 867 B | 242 B |
| zstd -19 | 884 B | 256 B |

brotli wins, but by 1 % over zlib, not the 10 % we quoted
before measuring it properly. zlib's decoder is a third the size, and its
format carries a dictionary-identity check that brotli's does not. That makes
zlib the better choice for an embedded reader, and we found no case where it
is clearly the worse one.

zstd trails both by about 7 %. We expected the cause to be
brotli's built-in 120 kB dictionary of ordinary web vocabulary, and tested it
by compressing structure-stripped streams, which contain far fewer such words. The
gap narrowed by 1.5 points. The hypothesis was wrong, and whatever gives
brotli its lead is something else.

---

## Against what is already deployed

Two designs carry structured health data through a QR code today. The EU
Digital COVID Certificate deflates a CBOR token and writes it in Base45.
SMART Health Cards deflates a signed token, writes it in base64url, and maps
each character to two digits so the symbol can use numeric mode. Neither uses
a dictionary.

The test used 136 held-out documents from nine payload families, at error
correction level L. QR versions were read back from the rendered symbol, not
computed from a table.

| | median QR characters | fits in one symbol |
|---|---|---|
| Uncompressed | 3,062 | 57 / 136 |
| SMART Health Cards | 2,541 | 126 / 136 |
| EU covid certificate | 1,450 | 128 / 136 |
| Plain deflate | 1,427 | 128 / 136 |
| **hZqr** | **746** | **132 / 136** |

Uncompressed, **58 % of these documents do not fit in a QR code at all**. That
is the baseline every one of these designs exists to move.

On HL7 FHIR JSON specifically, hZqr reaches **QR version 9** where the EU
certificate reaches version 22 and SMART Health Cards version 23. That is 53
modules a side against 105 and 109: at the same printed size, each module is
twice as wide. How much further away that scans was not measured.

---

## Four dimensions, and they do not add up

A compressing QR format has four places to spend effort. Measured separately,
they look as if they should add up. Measured in combination, they do not.

| | worth at the median | note |
|---|---|---|
| **The dictionary** | **65.7 %** | more than the other three combined; 41.1 % in total bytes |
| The codec | 4.3 % | brotli over zlib, 12.0 % in total bytes; 7.4 % over zstd |
| The alphabet | 3.0 % | Base45 to a packed base-44 bitstream |
| The structure layer, as shipped | −5.7 % | on top of a dictionary; +2.0 % without one |
| The structure layer, upper bound | 9.7 % | field names never sent, which cannot be decoded; 23.3 % without a dictionary |

All against minified JSON. Until 7 December the structure row read 18.3 % and
the codec row 1.0 %; the fifth correction below says why they changed.

The interaction is the useful finding. **The better a structure layer
performs alone, the more of its work the dictionary has already done.** Take
an elaborate encoding that types every value: constants as nothing, enums as
an index, dates as integers. It beats simply omitting the field names by ten
points when there is no dictionary, and *loses to it by four points* when
there is one. Of what it achieves, 69 % has already been
collected by the dictionary.

The reason is simple. A dictionary is shared knowledge about bytes. A schema
is shared knowledge about structure. In a document whose structure *is*
repeated bytes, those are two descriptions of the same redundancy. The
elaborate layer also damages the dictionary: replacing enum strings with
indices removes exactly the byte sequences the dictionary was built from.

So with a dictionary present, build the simplest structure layer, not the
cleverest. That is the opposite of the intuitive answer, and it saves an
entire subsystem.

---

## Five times we were wrong

Four were measurements that flattered the thing being measured. One was
different in kind, and it reached this page.

**The structure layer: 35 % → 18.3 % → 8.3 %.** The first number left out the
dictionary the layer would be competing with. The second used a one-way proxy
that emits the values and assumes the receiver already knows the shape. That
is true only if the shape never varies, and in FHIR it varies in every
document. A codec that actually decodes has to send the shape, and that costs
46 bytes of a 211-byte payload. The code never got worse. The measurement got
honest.

**A summary row that contradicted its own experiment.** The table above used to
say the structure layer was worth "6.7 % on top of a dictionary, 18.3 % on its
own". Both labels were wrong, and the 6.7 % had **no measured source
anywhere**. It appeared only in summary rows, never in an experiment. 18.3 %
is the figure for the structure layer *on top of* a dictionary, measured twice
independently. Without a dictionary it is 35.9 %. The row is corrected above.
It is recorded here and not quietly fixed, because it was caught in a
different way. The other errors were caught by measuring more carefully.
This one was caught only by reading our own experiment against our own summary
of it.

**The corpus: 31.0 % → 24.8 %.** The corpus was never deduplicated. An audit found 92
byte-identical duplicates, one test document with an identical twin in
training, and a news feed harvested twice under two addresses that compressed
15,218 bytes to 24. Two families were near-copies of themselves, and they
were the two reporting the best savings. Bicycle-share feeds fell
from **90.7 % to 8.3 %**. Weather went from 55.8 % to **not measurable at
all**: after excluding near-copies it had no test documents left.

**zlib: "10 % behind brotli" → 1.0 % → 4.3 %.** The old figure compared brotli
*with* a dictionary against zlib *without* one. With the same documents and
the same dictionaries it became 1.0 %, but that was the median of files with
their whitespace left in. On minified JSON brotli is 4.3 % smaller at the
median and 12.0 % smaller in total bytes, because zlib loses most on the
larger documents. zlib's decoder is a third of the size, and its format has a
built-in dictionary-identity check that brotli lacks, so it is a trade.

**The baseline: whitespace was counted as the structure layer's work.** The
structure figures above were measured against each document as published.
Minifying alone removes 35.1 % of the bytes, and every structure layer was
credited with that too. Against minified JSON, with a dictionary, the shipped
transform is 5.7 % *larger* at the median on FHIR documents and about 2 %
smaller on the catalogue's own examples. The 18.3 % and 8.3 % are withdrawn
as headline figures. The 8.3 % cannot be measured again, because its corpus
was not kept.

A compression result measured on a harvested corpus without deduplication
should be assumed inflated until shown otherwise.

---

## Things that sound right and are not

**Converting to hexadecimal first makes everything bigger.** All 2,560
documents tested grew by 20–35 %, across two corpora and three codecs. Hexadecimal
doubles the number of symbols while halving the information in each, which
pushes every match length and back-reference into longer codes and destroys
the byte alignment the compressor's modelling assumes. As a transport alphabet
it costs another third of the code's capacity.

The instinct behind it was half right. A table mapping field names to short
codes *is* worth having. But the saving comes from the table, not from
hexadecimal.

**CBOR buys nothing once you compress.** It gives 1,450 characters against
1,427 for plain minified JSON through the same compression, which is very
slightly worse. CBOR removes the quoting that the compressor removes for
free, and adds length prefixes that do not compress.

**Naming dictionaries after document types loses to measuring them.** A
library of 71 dictionaries clustered by what documents contain beat a library
of 1,000 named after document types: 330 bytes against 662, at a quarter of
the storage. It also won on the documents the named library was built for,
486 against 590.

---

## What the dictionary library looks like now

81 dictionaries, 2.5 MB. They were chosen by greedy selection over measured
savings on held-out documents, with a floor so that a narrow but highly
compressible family is not starved by a large one. 31 of them carry a
structure transform that was chosen by measurement, not assumed. 50 carry
none, because none was measured to be better.

Across 33 payload families the library takes the median payload from 920 to
728 bytes.

The library stops helping at prose: Markdown gains on the order of a tenth (7–12 % on three documents, too few to be a finding), plain text essentially
nothing. The gain comes from structure, and a document that is mostly unique
sentences has none to share.

### And the size limit on those dictionaries was folklore

Each dictionary is capped at 32 kB. It was chosen because it measured the same as 110 kB, and 110 kB was taken for the ceiling because a comment in our own
source called it brotli's LZ window. **Brotli's window is
4 MB**, so the cap was a third of a ceiling that was never there.

Raising the cap costs storage and nothing else: no format change and no new code.
Across 17 payload families it is worth up to a median **9.8 %** and a mean of 18.5 %, with every family at its own best size: 18.9 MB of dictionaries where 0.5 MB ship today.
FHIR JSON improves by 56 %. A larger cap also reverses the finding about
prose above. With a big
enough dictionary, **plain text gains the most per kilobyte**, because what
drives the gain is document *size*, not structure.

The complication is that there is no single right size. The point where a
family stops benefiting ranges from 48 kB to 2,048 kB, a factor of 43. So one
global cap is the wrong tool at any value. A rule that scales with how much
material a family has, `clamp(5 % of available, 32 kB, 256 kB)`, gives a
median 1.9 % (mean 5.0 %) for 2 MB of dictionaries: a fifth of that gain for a tenth of the storage. On total payload that beats allocating greedily at the
same storage.

None of this is shipped yet. It is the largest unclaimed gain we have measured.

---

## Encryption, and what a QR code cannot carry

A QR code is readable by anyone with a phone. Carrying a prescription needs
encryption, and the channel sets a constraint: **the payload must not grow**.
A payload that no longer fits in one code defeats the purpose.

That rules out RSA. An RSA ciphertext is the size of the key whatever goes in.
Its padding costs 66 bytes before anything else. And the only key size big
enough to hold a typical payload directly caps the message *below* our median.
What works at zero cost is a one-time key of the same length as the payload,
combined with
a length-preserving permutation.

Both layers are needed, and this is why:

| what an attacker does to the printed code | key alone | permutation | both |
|---|--:|--:|--:|
| flips one bit | **90 of 293 accepted** | 0 of 293 | **0 of 293** |
| flips eight bits | 0 of 293 | 0 of 293 | 0 of 293 |

A one-time key is unbreakable but **perfectly malleable**. Flipping a bit in
the code flips exactly that bit in the document. Someone who cannot read a
prescription can still change a dose from 10 to 11, and in 31 % of real cases
the reader accepted it. With the permutation, any change randomises the whole
document, and it then fails to decode.

How hard is it to break? Three very different answers:

| the attacker has | work |
|---|---|
| neither the password nor the key | **impossible**, not merely hard |
| the password but not the key | **impossible** — the password does not help at all |
| the key but not the password | 2,042 GPU-years at 50 bits; 7.5 days on 100,000 GPUs |

The first two are not "very expensive". For a 504-byte payload there are far
more possible keys than plausible documents. Every possible document is
therefore equally consistent with the code, and nothing distinguishes one from
another. More computing power does not help.

**What encryption cannot provide is proof of who wrote the document.** Anyone with the key can
make a code that decodes perfectly, so a pharmacy cannot tell a forgery from a
genuine prescription. A signature fixes that, but a signature cannot be free. RSA-2048
with a signature costs 544 bytes, which cuts the largest document a QR code
can hold from 2,926 to 2,382 bytes. For clinical use that is the right trade.
The signature algorithm is set by what the reader's certificate chain can
check. End-entity certificates in SITHS, the Swedish healthcare identity
service, are documented as RSA 2048–4096, giving
the 544 bytes above. Mobile SITHS also documents ECDSA on P-256, whose
signature is about 72 bytes instead of 256. We could not establish what eIDAS
qualified certificates require. So the RSA figure is the conservative one, and
a cheaper path may be available.

### Against other ways to protect a code

| System | Added to the payload | Keeps the content secret | Detects a change | Proves who wrote it |
|---|---|---|---|---|
| **hZqr** | **0 bytes** | yes, with the password | yes, through the document's own structure | no |
| AES-GCM or ChaCha20-Poly1305 | 28 bytes, 42 characters | yes | yes, with an authentication tag | no |
| RSA encryption | at least 66 bytes, and it cannot hold a document of median size | yes | yes | no |
| RSA-2048 encryption with a signature | 544 bytes | yes | yes | yes |
| EU covid certificate, SMART Health Cards | one signature | **no, signed only** | yes | yes |

The AES-GCM row is calculated, not measured: a 12-byte nonce and a 16-byte
tag, written in Base45. The others are measured above or taken from the
documented key sizes.

The EU covid certificate and SMART Health Cards solve the opposite problem. Their codes prove
who issued them, and anyone with a scanner can read the content. An hZqr code
keeps the content from anyone without the password, and proves nothing about
who made it.

The zero bytes are paid for elsewhere. hZqr-E1 is our own construction, and
nobody outside the project has reviewed it. AES-GCM is standardised and widely
examined, so where 42 characters can be spared it is the safer choice. hZqr-E1
has no authentication tag: a changed code is rejected because the result no
longer decompresses, not because a check value fails. And everything rests on
the password, because the key record is public. How the cipher works is
described step by step in [how it works](/about).

### What this costs in the code, now that it is built

Encryption is built and running. An encrypted code is a fifth payload type,
`HZ1:E<KEYID>:`. The key id replaces both the codec letter and the profile id,
because the codec, profile and dictionary move into the key record the
decoder fetches.

| the same FHIR bundle | characters |
|---|--:|
| profile code, readable | 318 |
| **the same, encrypted with a key record** | **317** |
| the same, encrypted fetch-free, needing no server at all | 325 |

The Base45 body has the same length, character for character, in all three.
That is what length-preserving means. Only the header differs, and the two
encrypted forms differ in opposite directions.

The **key-record** form moves the codec, profile and dictionary out of the
code and into a record the decoder fetches. Its header is one character
shorter than the readable profile code, and a bystander can no longer tell a
prescription from a train ticket by looking at the symbol. It costs a fetch
on every read, and the code stops working if the key server does.

The **fetch-free** form does the opposite. The codec and the profile id stay
on the paper
with a per-code salt, so the reader needs the paper and the password and
nothing else. That works offline, with the server gone, for as long as the
paper lasts. It costs six characters on a packed code and seven on a profile code, and the document kind is visible
again. This was verified by stopping the server and reading the code anyway.

**The password belongs to the profile, not the code.** A reader is given it
once. The memory-hard half of the derivation is salted by the profile and
cached, so the second code of a profile costs one HMAC instead of another
150–400 ms on a phone.

**Encryption is not part of the profile**, and that is deliberate. A profile
is public, shared and immutable. A key is per code, secret and revocable. A
profile may *demand* encryption, and then the encoder refuses to produce a
readable code for it. But the key and the password are never stored in it.

There are five suites, and they differ in what can be taken back and in
where a password can be guessed. The first
is the password alone in the fetch-free form, with nothing stored anywhere.
The second is the password alone with a key record, where the record holds
nothing secret. The third is the password plus a server-held key that can be
deleted, which revokes every code under it permanently. The fourth is the
password plus a one-time matrix that can be destroyed on first read. The
fifth is the password plus a secret the server never hands out: a password
can then be tested only by asking the server, which allows five wrong ones
per key in fifteen minutes.

**In the first four, the password is what protects the
content.** The key record has to be public, or no decoder could fetch it. So
the server key and the matrix do not keep the content from someone who
scanned the code and has a network, and a short password can be guessed
offline. The fifth suite is the one where it cannot. Encryption without a password only
obscures the content and makes it revocable, and the encoder refuses it.

---

## Read further

The [working report](/report)
is the short version: what was measured, what is broken, what comes next. The
[paper](/paper)
is the argued version, with threats to validity. Each experiment in the
`research/` directory of the repository, which is private and open
[on request](/access), states
the claim it tested, where its corpus came from, the result, **what it does not
show**, and the commands that reproduce it.
