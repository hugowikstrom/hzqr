# E19 — What the unapplied transform costs, and why it is not simply switched on

## Claim

31 of the 81 catalogue profiles declare a structure transform whose
dictionary was trained on transformed bytes, and nothing applies it. That
has been recorded as a defect and never priced. Measured over 81 documents
against each profile's own dictionary:

| | |
|---|--:|
| profiles affected | 30 (`json-shape-v1`) + 1 (`markup-split-v1`) |
| median saving per document | **+4.5 %** |
| on the median-sized document | **+1.1 %** |
| best document seen | +14.9 % within a profile, +99.4 % across all |
| worst document seen | −3.2 % within a profile, −10.8 % across all |

**Those first two rows are the same data and they are both true.** The
median of the per-document savings is 4.5 %; the median document by *size*
saves 1.1 %. They differ because the transform helps proportionally more on
small documents, and the median-sized document is not the median-saving
one. Quoting only the larger number would be choosing the flattering
statistic, which is the mistake E18 made in its first draft.

So the honest headline is: **a few percent, usually, with a wide spread and
a real chance of being worse off.** That is small enough to matter less
than it sounds, and the cost of claiming it is high.

## Why it is not simply switched on

Because it would break every code already printed against those 31
profiles. A dictionary is an LZ prefix and the payload bytes depend on what
was fed to it: turning the transform on changes what the encoder produces
*and* makes the decoder un-transform bytes that were never transformed,
which corrupts them. The rule that makes dictionaries immutable is the same
rule here — **add, never substitute** — so the repair is new profile ids
alongside the old, not an edit.

There is a second obstacle, and it is the reason this has not already been
done. `json-shape-v1` tags integers and floats from Python's parsed values:
`json.loads("1.0")` is a float and emits `f1.0`, while JavaScript's
`JSON.parse("1.0")` is `1` and would emit `i1`. No JavaScript implementation
can agree with it, so the 30 profiles cannot be re-minted until the
transform is respecified — `json-shape-v2` exists for this — and the
dictionaries retrained. At +4.5 % median that is a real but modest prize for
a retraining cycle.

## A measurement trap worth recording

The first run of this experiment reported the transform making things
**worse**, −0.2 % to −2.5 %, over a single document per profile. Both the
sign and the sample were wrong, and for the same reason: the test compared
the transformed-then-reversed bytes against the original and discarded
every document where they differed — **28 of 29**.

But `json-shape-v1` declares `exact = False`. It sorts keys deliberately,
so it never promises the bytes back, only the document. The registry has an
`exact` flag precisely to say which transforms promise which, and the test
ignored it. Comparing with the right equality admitted all 81 documents and
flipped the sign.

The general shape, which has now appeared three times in this project: a
measurement that silently discards most of its input is not a weak
measurement, it is a different measurement.

## Method

For each profile declaring a transform, every example document the site
offers was compressed twice against **the same dictionary** — once as the
encoder actually feeds it today, and once transformed as the dictionary was
trained for — using the same `brotli -q 11` binary the server uses. A
document counted only if the transform round-tripped under the equality its
`exact` flag declares.

```sh
python3 research/E19-unapplied-transform/measure.py
```

## What this does not show

- **It does not measure a payload.** These are compressed byte counts, not
  codes: no header, no Base45, no QR version. A few percent of the body is
  less than a few percent of the payload.
- **The +99 % outlier is one document, not a result.** Some documents
  transform into something the dictionary matches almost perfectly. A mean
  over this distribution would be meaningless, which is why only medians
  and extremes are quoted.
- **It assumes the dictionaries really were trained on transformed bytes.**
  That is what `build-catalog-v2.py` does and what the profiles declare, but
  the training corpus is not in this repository, so it could not be
  confirmed directly. If it is wrong, the sign of this result is wrong.
- **`markup-split-v1` has one profile and is not separately reported.**
- **Nothing here says the retraining is worth doing.** It says what it would
  be worth, which is the number that was missing.
