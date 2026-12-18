# E27 — Four codecs, three kinds of prior knowledge, with and without schema

**Baseline:** minified JSON for hZqr's documents; the file as it is for
system files. **Unit:** the codec's bytes, which is what a QR code in byte
mode carries plus one marker byte. Every stream was decoded again and
compared.

## The question

*How good is Aurgus against DaVinci, brotli and zstd in hZqr's case, with or
without a dictionary and with or without a schema - and which is the best and
most general solution?* E24 to E26 each answered a part of it with a different
set-up. This is the whole table in one experiment, with the coder that ships
(`codecs/aurgus`, model set 1) rather than the research one.

## Method

| | |
|---|---|
| codecs | zstd -19, brotli -q 11, DaVinci model set 2 (raw, level 1), Aurgus model set 1 |
| no dictionary | the codec alone |
| catalogue profile | of the 81 shipped 32 kB dictionaries, the one **brotli** packs the document smallest with - the incumbent chooses, as in E24 - given to all four |
| universal prior | the 518 kB of general text compiled into Aurgus, given to the other three as a dictionary: **the same bytes for all four** |
| schema | off, or the shipped structure transform (`python/structure.py`): `json-shape-v2` for JSON, `markup-split-v1` for XML. Where none applies the document is packed as it is |
| hZqr holdout | the 15 documents in `testdata/holdout`, 16 053 bytes; types the catalogue does not hold |
| system files | the 275 files of E26's **test** split, 465 100 bytes: XML, line formats and JSON from this machine's packages, at most 8 kB each |

Neither set was used to build anything. The prior is made from the
repository's own text, the catalogue's documents and files from E26's
*training* split (`codecs/aurgus/README.md`); `testdata/` and the test split
are never read by the builder.

Two cells are not shippable configurations and are there so that the table
has no holes: Aurgus without a prior, and Aurgus primed with a catalogue
dictionary. Both use the same model built without its prior
(`aurgus_noprior.c`).

## Results

### hZqr holdout: 15 documents, 16053 bytes; a transform applies to 15

| codec | schema | no dictionary | catalogue profile | universal prior |
|---|---|---:|---:|---:|
| zstd -19 | without | 8 383 | 7 457 | 6 237 |
| zstd -19 | with | 8 030 | 6 995 | 7 297 |
| brotli -q 11 | without | 7 392 | 6 814 | 5 958 |
| brotli -q 11 | with | 7 200 | 6 493 | 6 995 |
| DaVinci | without | 7 853 | 5 958 | 4 711 |
| DaVinci | with | 7 497 | 5 673 | 6 020 |
| Aurgus | without | 6 707 | 4 795 | 3 869 |
| Aurgus | with | 6 771 | 5 264 | 5 699 |

smallest cell: Aurgus, plain, universal: 3869 bytes

Mean QR version at level L, binary frame (codec bytes + 1) / text frame (Base45 + 7):

| codec | schema | no dictionary | catalogue profile | universal prior |
|---|---|---:|---:|---:|
| zstd -19 | without | 15.9 / 16.3 | 14.8 / 15.3 | 13.3 / 13.5 |
| zstd -19 | with | 15.5 / 15.9 | 14.1 / 14.3 | 14.6 / 15.0 |
| brotli -q 11 | without | 14.7 / 14.9 | 14.1 / 14.3 | 12.9 / 13.3 |
| brotli -q 11 | with | 14.6 / 14.8 | 13.4 / 13.7 | 14.3 / 14.6 |
| DaVinci | without | 15.3 / 15.7 | 12.9 / 13.5 | 11.3 / 11.5 |
| DaVinci | with | 14.7 / 15.3 | 12.5 / 12.9 | 13.1 / 13.5 |
| Aurgus | without | 13.9 / 14.3 | 11.3 / 11.7 | 9.9 / 10.2 |
| Aurgus | with | 14.0 / 14.3 | 11.9 / 12.1 | 12.6 / 12.9 |

Documents on which each configuration is the smallest of the shippable ones
  Aurgus        universal    15 of 15

### System files: 275 documents, 465100 bytes; a transform applies to 105

| codec | schema | no dictionary | catalogue profile | universal prior |
|---|---|---:|---:|---:|
| zstd -19 | without | 167 145 | 153 091 | 149 527 |
| zstd -19 | with | 167 313 | 153 078 | 150 090 |
| brotli -q 11 | without | 139 401 | 135 190 | 140 132 |
| brotli -q 11 | with | 139 978 | 135 584 | 141 153 |
| DaVinci | without | 155 773 | 125 050 | 127 822 |
| DaVinci | with | 156 049 | 126 024 | 129 863 |
| Aurgus | without | 133 395 | 111 126 | 109 183 |
| Aurgus | with | 134 974 | 113 545 | 113 728 |

smallest cell: Aurgus, plain, universal: 109183 bytes

Mean QR version at level L, binary frame (codec bytes + 1) / text frame (Base45 + 7):

| codec | schema | no dictionary | catalogue profile | universal prior |
|---|---|---:|---:|---:|
| zstd -19 | without | does not fit / does not fit | does not fit / does not fit | does not fit / does not fit |
| zstd -19 | with | does not fit / does not fit | does not fit / does not fit | does not fit / does not fit |
| brotli -q 11 | without | 13.9 / 14.2 | 13.6 / 14.0 | 13.9 / 14.3 |
| brotli -q 11 | with | 13.9 / 14.3 | 13.6 / 14.1 | 14.0 / 14.3 |
| DaVinci | without | 14.9 / 15.2 | 13.0 / 13.4 | 13.1 / 13.5 |
| DaVinci | with | 14.9 / 15.2 | 13.1 / 13.5 | 13.3 / 13.6 |
| Aurgus | without | 13.6 / 13.9 | 12.0 / 12.5 | 11.9 / 12.2 |
| Aurgus | with | 13.6 / 14.0 | 12.2 / 12.6 | 12.2 / 12.5 |

Documents on which each configuration is the smallest of the shippable ones
  Aurgus        universal   262 of 275
  DaVinci       profile      13 of 275

By format (without schema; bytes):

| format | documents | bytes | brotli | brotli + universal | DaVinci | DaVinci + universal | Aurgus |
|---|---:|---:|---:|---:|---:|---:|---:|
| json | 28 | 37576 | 9670 | 10219 | 10866 | 8913 | 7462 |
| lines | 169 | 242832 | 77962 | 78014 | 89675 | 72045 | 61725 |
| xml | 78 | 184692 | 51769 | 51899 | 55232 | 46864 | 39996 |

### Time and memory for one code

Median of 9 runs as a program, on `form-consent-de.json` (943 bytes),
on a shared machine capped at about 2 GHz. Memory under 24 MB cannot be seen
by this measurement and is printed as such.

| configuration | bytes | encode ms | decode ms | encode MB | decode MB |
|---|---:|---:|---:|---:|---:|
| zstd -19, no dictionary | 449 | 44 | 2 | 83.3 | < 24 |
| brotli -q 11, no dictionary | 398 | 5 | 1 | < 24 | < 24 |
| DaVinci, no dictionary | 441 | 11 | 11 | < 24 | < 24 |
| zstd -19, catalogue profile, 32 kB | 454 | 8 | 2 | < 24 | < 24 |
| brotli -q 11, catalogue profile, 32 kB | 417 | 7 | 1 | < 24 | < 24 |
| DaVinci, catalogue profile, 32 kB | 357 | 219 | 222 | < 24 | < 24 |
| zstd -19, universal prior, 518 kB | 306 | 85 | 2 | < 24 | < 24 |
| brotli -q 11, universal prior, 518 kB | 300 | 19 | 2 | < 24 | < 24 |
| DaVinci, universal prior, 518 kB | 223 | 3340 | 3378 | 24.5 | 24.5 |
| Aurgus, built-in prior (cached) | 192 | 76 | 75 | 52.5 | 52.2 |
| Aurgus, first run on a machine (primes and caches) | 192 | 11018 |  | 51.9 |  |

## What it shows

**1. Aurgus with its built-in prior is the smallest cell in both tables, and
it is the cell with nothing to choose.** On hZqr's holdout: 3 869 bytes,
against 6 814 for brotli with the best catalogue profile (-43 %), 5 958 for
DaVinci with the same profile (-35 %) and 7 392 for brotli alone (-48 %). It
is the smallest of the shippable configurations on 15 of 15 documents and
puts every one of them on a smaller QR version than today's best text code,
4.4 versions at the mean. On system files, which nothing here was built for:
109 183 against 135 190 for brotli with a profile (-19 %); smallest on 262 of
275, and DaVinci with a profile takes the other 13.

**2. Most of that is the prior, and the prior is worth the same to DaVinci.**
Read the last column down: the same 518 kB takes brotli from 7 392 to 5 958
on the holdout, DaVinci from 7 853 to 4 711 and Aurgus from 6 707 to 3 869.
One general prior beats the per-type catalogue profile for every codec on
hZqr's documents - 81 dictionaries and a selection step, replaced by one
file. What is specifically Aurgus's - the parser's context and the column
predictor - is the remaining step from 4 711 to 3 869, 18 %, and it is also
there with no prior at all (6 707 against 7 853).

**3. On foreign formats the universal prior stops helping an LZ codec.**
Brotli with the prior is *larger* than brotli alone on system files (140 132
against 139 401): a 518 kB dictionary of other people's files offers few
matches and costs longer distances. The context mixers still gain 18 %
(DaVinci) and 18 % (Aurgus) from the same bytes, because they learn
statistics from it rather than look for copies.

**4. The schema transform is not worth having beside any of this.** On system
files it changes nothing that matters for any codec (between -0.01 % and
+4 %), and it makes Aurgus larger everywhere: 3 869 becomes 5 699 on the holdout, +47 %. Two
reasons, and they add: the transform moves the document away from the text
the prior was made of, and it removes the structure the parser reads. On the
holdout it helps where E22 already found it - an LZ codec without a
dictionary, by 2.6 to 4.2 % - and brotli with a profile, by 4.7 %. The priors
here are untransformed text; a prior built from transformed documents was
not tried, and would be a second catalogue to maintain.

**5. What "most general" costs.** DaVinci can be given the same prior, and
then it is 22 % behind Aurgus and needs 3.4 seconds per code, because it
reads the prior again every time. Aurgus reads it once per machine (11
seconds, then a 52 MB file on disk) and afterwards takes 76 ms to write a
code and 75 ms to read one, in 52 MB. Brotli takes 5 ms and almost no
memory, and that is the honest price: Aurgus costs 15 times brotli's time
and a one-off start that a phone also pays.

## The answer

For a document of up to 8 kB that has to go into one QR code, **Aurgus in
the packed form is both the smallest and the most general**: no profile to
publish, select or keep forever, no schema, any text format, and a code that
depends on nothing but the decoder. DaVinci with a catalogue profile is the
runner-up and wins on about one foreign document in twenty. The profile
catalogue remains the right tool where a decoder cannot run a 52 MB model, or
must decode in a millisecond, and for documents over 8 kB, which Aurgus
refuses.

## What this does not show

- **The holdout is fifteen documents**, synthetic, in the style of the
  catalogue the prior's JSON was taken from. They are of types the catalogue
  does not contain, but the *style* is shared, and the system files are the
  fairer generality figure: -19 %, not -43 %.
- **No FHIR.** E22's 84 FHIR documents were not rerun; the prior holds no
  FHIR, and a FHIR profile's dictionary is where the catalogue is strongest.
- **Profile selection is the incumbent's.** Each document gets the profile
  brotli likes best; DaVinci choosing its own was worth nothing in E24 and
  was not repeated.
- **Timings are from a shared machine** and are indicative. Nothing was
  timed on a phone; priming there is unmeasured.
- **Encrypted codes are two bytes longer with A and D** than the figures
  here (next section); the tables are unencrypted streams.

## Found on the way: a wrong password was accepted

hZqr's cipher adds no tag; a wrong password is rejected because garbage does
not decompress. That is true of brotli and zstd. It is not true of a context
mixer, which turns any bits into text its model finds likely: with the
fetch-free suite, 18 of 180 wrong passwords came back as plausible-looking
nonsense with Aurgus and 1 of 180 with DaVinci, against 0 for brotli and
zstd. Under encryption, codecs A and D now carry a two-byte CRC of the
document after the stream (`codecs/FORMAT.md`), in all implementations; with
it 0 of 80 (Python), 0 of 120 (Node, on noise plaintexts) and 0 of 18 (C++)
were accepted, and the expected rate is one in 65 536. Unencrypted streams
are unchanged and still have no checksum.

## Reproduce

```sh
make -C codecs
cc -O2 -std=c11 -D_POSIX_C_SOURCE=200809L -o /tmp/aurgus-noprior \
   codecs/aurgus/aurgus.c codecs/aurgus/aurgus_noprior.c codecs/aurgus/aurgus_cli.c
python3 research/E26-smart-pack/corpus.py          # system files; writes corpus.local.json
export E26_WORK=/tmp/e26 E27_WORK=/tmp/e27 AURGUS_NOPRIOR=/tmp/aurgus-noprior
python3 research/E27-codec-matrix/measure.py td-hold test
python3 research/E27-codec-matrix/table.py
python3 research/E27-codec-matrix/timing.py
```

The holdout half needs nothing outside the repository. The system files are
whatever this machine's packages installed; `research/E26-smart-pack/corpus.json`
lists them by checksum, and another machine will have other files.
`results-*.json` hold every cell for every document.
