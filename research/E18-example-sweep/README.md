# E18 — Every example document, every path, measured and verified

## Claim

Across the **81 documents the site offers**, every path that is supposed to
work does, and every document that comes back comes back unchanged — checked
twice, once by the server and once by `python/hzqr.py`, because a
disagreement between the two does not raise an error. It decrypts to garbage
and looks like a wrong password.

The operational findings, in order of how much they decide:

1. **Encryption is free in the body and cheap in the header.** Measured over
   81 documents: the fetch-free form costs a median
   **+7 characters** and the key-record
   form **-1** — it is *shorter* than
   the readable code it replaces. Not estimated: the same document encoded
   both ways and the two strings compared. The fetch-free spread is
   +6 to +7 and nothing else, because the
   cost is a fixed header and the body never changes.
2. **A profile is worth a median 48
   characters** against plain packing, and is smaller on
   66 of the 73 documents
   where both paths work. Stated paired on purpose: `auto` declines the
   documents no profile beats, and those are the small ones, so the unpaired
   medians say the opposite of the truth.
3. **A wrong password was never accepted**, over
   81 encrypted
   documents.
4. **RSA is not implemented**, so nothing below is a payload this system can
   produce. The signature costs are measured with real keys on the real
   compressed bytes, to answer the one question that decides whether a signed
   prescription is possible at all: does it still fit.

## What was run

Each document was encoded by the live server through every path, decoded back
by the server, and decoded again by the Python implementation. Documents over
64 kB skipped the cross-check only, not the
measurement.

| path | measured | fits one code | round-trips | Python agrees | refused |
|---|--:|--:|--:|--:|--:|
| Packed, brotli | 81 | 64 | 81 | 77/77 | 0 |
| Packed, zstd | 81 | 61 | 81 | 77/77 | 0 |
| Profile (auto) | 73 | 58 | 73 | 69/69 | 8 |
| Encrypted, fetch-free | 81 | 66 | 81 | 77/77 | 0 |
| Encrypted, key record | 81 | 66 | 81 | 77/77 | 0 |

Median payload. Note the second column: each path encodes a different
subset, so comparing the medians in the first column directly would be
comparing different documents. The paired column is the honest one — the
median over only those documents BOTH paths could encode. The two encrypted
rows were built on whichever readable path was best for that document, so
pairing them against packed measures *profile plus encryption* together,
which is why they come out ahead.

| path | median characters | paired against packed brotli |
|---|--:|--:|
| Packed, brotli | 1317 | — |
| Packed, zstd | 1540 | +140 ch, smaller on 2/81 |
| Profile (auto) | 1582 | -48 ch, smaller on 66/73 |
| Encrypted, fetch-free | 1285 | -29 ch, smaller on 58/81 |
| Encrypted, key record | 1277 | -37 ch, smaller on 66/81 |

Of the 81 examples, **81 are JSON** and 0 are not; the
profile path needs JSON and the others do not. **66** fit in a single
QR code by at least one path.

## What encryption actually costs

The body is length-preserving, so the only cost is the header, and the two
forms differ in opposite directions:

| form | documents | median overhead | what it buys |
|---|--:|--:|--:|
| Fetch-free, on a profile code | 73 | +7 chars | needs no server, ever |
| Fetch-free, on a packed code | 8 | +6 chars | needs no server, ever |
| Key record | 81 | -1 chars | revocable, document kind hidden |

The key-record form is **shorter than the readable code it replaces** on a
profile payload, because the key id displaces both the codec letter and the
profile id.



## What a signature would cost, with real keys

**None of this is implemented.** The clinical suite is designed and not
built, so these are measurements of the cryptography, not of a payload the
system can emit. RSA-2048 because that is what SITHS end-entity certificates
are documented as; P-256 because mobile SITHS is documented as also
supporting it, which we could not confirm covers prescriptions.

|  | signature | of 81 documents, still fit one code |
|---|--:|--:|
| no signature | — | 66 |
| ECDSA P-256, signature only | 64 B | 66 |
| RSA-PSS-2048, signature only | 256 B | 63 |
| RSA, encrypted and signed | 256 B + 256 B wrap | 62 |

**An ECDSA signature costs no documents at all** — 64 bytes is not
enough to push any of them over the ceiling — while RSA costs
3 and RSA with encryption costs
4.

The gap between the ECDSA and RSA rows is the whole of the open question
flagged in the report: a signature that costs 64 bytes and one that
costs 256 are not the same product, and which applies is a matter of
what a Swedish prescription's certificate chain can verify. We could not
establish it.

## What this does not show

- **It is not a compression benchmark.** The examples were chosen to
  demonstrate the site, so they flatter the catalogue: many were drawn from
  the same families the dictionaries were trained on. E02 and E12 measure
  compression on held-out documents and are the figures to quote.
- **One password, one key, one run.** Timing is not measured here, and
  scrypt dominates every encrypted operation.
- **The signature rows are arithmetic on real primitives, not a format.**
  There is no header design, no certificate, no chain, and no decoder. A real
  suite would add framing this does not count.
- **Round-trip equality is JSON equality**, so it does not catch key
  reordering or number reformatting that `json.loads` normalises away. The
  byte-exact check lives in the conformance vectors instead.
- **Only two implementations participate.** The C++ tool cannot read an
  encrypted code at all, and Android is out of scope.

## Reproducing

```sh
node research/E18-example-sweep/measure.mjs > research/E18-example-sweep/data.json
python3 research/E18-example-sweep/report.py
```

Generated 2026-11-28 from `data.json`.
