# hZqr

**hZ** in blue, **qr** in black.

Pack far more through a QR code than it was built to hold — and through any
other channel whose messages repeat themselves.

## What it is

A QR code holds at most 2,953 bytes. hZqr gets an order of magnitude more
useful content through one by not transmitting what the receiver already
knows.

Three layers do the work:

1. **A dictionary library.** 77 dictionaries, 2.4 MB, chosen by what they
   actually save on documents they were never trained on — not by what the
   documents are called. The encoder measures every one of them against your
   data and takes the best; at this size that takes under a second.
2. **A compact header.** A flat 24-bit identifier naming a *combination* — a
   dictionary, a transform, a codec — carried as bits in a pure bitstream whose
   conversion to the QR alphabet happens last.
3. **A tight alphabet.** Header and payload are converted together into the
   QR alphanumeric alphabet in a single pass, which wastes 2.9 % less of the
   symbol than the usual Base45.

## What it is for

**QR codes, first.** A printed symbol that carries a document instead of a
link: a prescription, a ticket, a patient summary, a machine configuration.
No network, no server, no account — the data is in the ink.

**Compressible protocols, second.** The same dictionary and header machinery
works on any link where devices exchange repetitive structured messages. Over
a byte-transparent connection the alphabet layer is simply dropped, and what
remains is the compressed bytes behind a one-byte header.

## Measured

Against 136 documents held out from training, across seven payload families.
The hZqr row used an earlier, smaller library, so it is conservative:

| | median QR characters | fits in one symbol |
|---|---:|---:|
| uncompressed | 3,062 | 57 / 136 |
| EU Digital COVID Certificate (HC1) | 1,450 | 128 / 136 |
| SMART Health Cards | 2,541 | 126 / 136 |
| plain deflate + Base45 | 1,427 | 128 / 136 |
| **hZqr** | **746** | **132 / 136** |

Uncompressed, 58 % of these documents do not fit in a QR code at all.

On HL7 FHIR JSON specifically, hZqr reaches **QR version 9** where both
deployed health-QR designs reach version 22 — 36 modules a side against 105,
which is the difference between a code that scans across a room and one that
does not.

## Four dimensions, and they are not additive

| dimension | worth | note |
|---|--:|---|
| **dictionary** | **67.5 %** | more than the other three combined |
| structure layer | 6.7 % | on top of a dictionary; 18.3 % alone |
| codec | 1.0 % | brotli over zlib; 6.9 % over zstd |
| alphabet | 3.0 % | Base45 → packed base-44 |

The better a structure layer performs alone, the more of its work the
dictionary has already done. So with a dictionary present, build the simplest
structure layer, not the cleverest — which is the opposite of the intuitive
answer and saves an entire subsystem.

## Honest limits

- The corpus is what is freely available, not a sample of what people actually
  put behind QR codes. It leans heavily on FHIR and XML.
- No digital signatures are counted. HC1 and SMART Health Cards carry them;
  hZqr does not yet.
- Prose does not compress against a dictionary. Markdown gains 12 %, plain
  text nothing. Structure is what pays.
- The tight alphabet is not RFC 9285 any more. No off-the-shelf Base45 decoder
  reads it.
- Our own first figures were 6 percentage points too good, because the
  harvested corpus contained near-duplicates on both sides of the split. The
  numbers above are after deduplication; two families that looked spectacular
  turned out to be memorisation and one of them can no longer be measured at
  all.

## Reading further

The [working report](../REPORT.md) is the short version. The
[paper](../paper/hzqr-paper.md) states the method, the measurements and the
negative results. The `research/` directory holds every experiment: the
claim tested, the corpus and its provenance, what the experiment does **not**
show, and the commands that reproduce it.
