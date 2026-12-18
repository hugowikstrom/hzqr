# Aurgus

A context-mixing coder for one job: a single document of 1 to 8192 bytes that
has to fit in a QR code, with **no profile, no schema and no dictionary to
choose**. hZqr's codec letter `A` is Aurgus, **model set 1**.

    make            # a C11 compiler and nothing else
    make check      # pinned bytes, two builds, hostile streams
    ./aurgus c < doc.json > doc.au
    ./aurgus d < doc.au

`research/E26-smart-pack/` is how it was arrived at (22 measured steps, the
ones that failed included) and `research/E27-codec-matrix/` is what the
shipped model set measures against zstd, brotli and DaVinci.

## What it is

- **Bitwise context mixing** into a 32-bit binary arithmetic coder: hashed
  byte, word and structure contexts and two match models, mixed and then
  calibrated. Integers only - no floating point anywhere, so every compiler
  writes the same bytes.
- **A parser that supplies context and rewrites nothing.** A tolerant
  JSON / XML / line-format reader follows the document and tells the model
  where each byte is: which key it is the value of, how deep, which column of
  a repeated record. The bytes that are coded are the document's own, so there
  is no transform to invert and nothing that can fail on odd input - a
  document the parser does not understand is coded with worse context, not
  refused.
- **A column predictor.** At the start of every token the coder looks up
  where the last token with the same structural address began, and predicts
  that the same bytes follow. This is what makes the tenth record of an array
  nearly free.
- **A prior compiled in.** Before a document is coded the model has read
  519 276 bytes of general text. That is what a dictionary is to brotli, with
  two differences: there is exactly one, and it is part of the codec.

## Model set 1

A stream is readable only by the exact model that wrote it, so the letter `A`
means all of this and nothing else:

| | |
|---|---|
| tables | `AU_TBITS 22`, `AU_HISTBITS 20`, `AU_MTBITS 18`, `AU_SEEDBITS 16` |
| prior | 519 276 bytes, sha256 `00bb82b1b71dc766…` (`aurgus_prior.c`, generated) |
| stream | 2 bytes (`format << 13 \| length - 1`, top bit reserved), then the coder's bytes with trailing zeros dropped |
| memory | one 52.5 MB arena |

Change any of it and it is model set 2 with a new letter. `tests/vectors.tsv`
pins the bytes for 26 documents; `make check` also builds with
`-O3 -march=native` and requires the same bytes from it.

The table sizes were chosen from a measured curve (E26 development set /
hZqr's own development documents, bytes):

| tables (T-MT-SEED) | system files | hZqr documents |
|---|---:|---:|
| 24-22-20, the research sizes | 105 379 | 3 461 |
| 22-20-18 | 106 719 | 3 488 |
| **22-18-16** | **106 789** | **3 493** |
| 21-18-16 | 107 745 | 3 551 |
| 20-18-16 | 108 964 | 3 602 |
| 20-16-14 | 109 608 | 3 620 |

The context table is a quarter of the research one and costs 1.3 %; the
arena is then 52.5 MB, inside the 64 MB that was the requirement for a phone.

## The prior, and where it comes from

It has to be general - a prior that contained the documents it is tested on
would measure nothing - and everything in it has to be redistributable under
this repository's licence. It is built by `mkprior.py`, deterministically:

| section | bytes | from |
|---|---:|---|
| prose, English and Swedish | 108 283 | this repository's own `README.md` and `public/about*.md` |
| JSON | 159 997 | documents from hZqr's own catalogue, round-robin over families |
| XML | 182 715 | 40 kB of catalogue documents rendered as XML, 144 kB of system files |
| line formats | 67 476 | 40 kB of catalogue documents rendered as YAML, 28 kB of system files |

The system files are 79 files from 21 Debian packages whose machine-readable
copyright file names only licences compatible with GPL-3.0-or-later (GPL-2+,
LGPL, BSD, ISC, MIT/Expat, CC0, FSFAP, and three GPL-3 files).
`prior-1.sources.tsv` lists every one with its checksum, package and licence.
They come from the **training** split of E26's corpus; the development and
test splits are never read, and neither is `testdata/`. Of 431 training files
only these 79 passed the licence test, and none of them is JSON - which is
why most of the prior is the project's own material.

Five candidate mixes were measured before this one was fixed
(E26 development set / hZqr development documents):

| candidate | bytes of prior | system files | hZqr documents |
|---|---:|---:|---:|
| own material only | 278 k | 115 730 | 3 538 |
| + 100 kB of system files | 406 k | 107 850 | 3 490 |
| **+ 200 kB, 60 kB prose per language** | **519 k** | **105 379** | **3 461** |
| + more catalogue JSON | 639 k | 106 928 | 3 448 |
| smaller everything | 350 k | 105 928 | 3 533 |
| research prior (not redistributable) | 421 k | 97 602 | 3 456 |

So the licence-clean prior gives up 8 % on system files against the research
prior and nothing on the documents hZqr is for.

## What it costs to run

Priming the model with the prior takes about twelve seconds. It is done once
per machine: the primed arena is written to a cache file (52 510 016 bytes,
mode 0600) and mapped copy-on-write ever after, so a code then takes about a
tenth of a second to write or read. The cache is in `$AURGUS_CACHE`, else
`$XDG_CACHE_HOME/aurgus`, else `~/.cache/aurgus`; `-n` runs without it. A
damaged, truncated or foreign cache file is detected by its header and
checksum and rebuilt. Output is identical with and without the cache, and
`make check` says so.

## Limits, stated

- **8192 bytes.** More is refused, never silently packed another way.
- **No checksum in the stream.** A damaged stream decodes to wrong bytes, not
  to an error. In a QR code the symbol's own error correction stands in front
  of it, and an encrypted hZqr code has the cipher's check; a bare stream in a
  file has nothing.
- **Hostile input** cannot make the decoder write outside its buffers or ask
  for memory the stream chose: the length field is 13 bits and the arena is
  fixed. `make check` feeds it 154 mutated streams; the fuzzing was done under
  AddressSanitizer and UBSan.
- **The first run is slow**, and a phone pays it too.

## Using it as a library

`aurgus.h` is the whole interface: `au_open(NULL, 0, cache_dir)` gives a
primed model, `au_encode` / `au_decode` each consume one. No global state.
`hzqr-cli` and the Android library link `aurgus.c` and `aurgus_prior.c`
directly.

## Licence

`aurgus.c`, `aurgus.h`, `aurgus_cli.c` and `aurgus_noprior.c` are
GPL-2.0-or-later, so that they can be combined with DaVinci and hz, which
are. `aurgus_prior.c` contains the system files listed in
`prior-1.sources.tsv` and is distributed under GPL-3.0-or-later, which every
one of their licences permits; a program that links it is therefore
GPL-3.0-or-later as a whole, as hZqr is. A GPL-2.0 program can use the coder
with a prior of its own (`-p`, or `aurgus_noprior.c`).
