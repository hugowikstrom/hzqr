# E28 — Argus: the Aurgus parser in a general coder, on files of any size

**Baseline:** DaVinci at its default level 6, which is what hz uses for text
and source code today. **Unit:** bytes of the packed file, headers included.

## The question

Aurgus (E26, E27) wins on documents under 8 kB with two things: a prior and
a parser that tells the models where in the structure each byte is. The prior
is worth a constant, so it cannot matter on large files. Is the parser still
worth anything when a strong general context mixer has megabytes to learn
from, and can it be had without hurting data that has no structure?

Argus (`/home/hugo/argus`, GPL-2.0-or-later, model set 1) is DaVinci's model
stack with the Aurgus parsers and column predictor beside it, a CSV parser
added, and no prior. It was developed on 153 files of its own corpus and its
log records 14 rounds, the failed ones included. The rule was fixed before
the test files were touched: **at least 1 % under DaVinci on the structured
test files, and no loss on data without structure.**

## Method

- **Structured test files:** the 125 files of Argus's *test* split: 78 XML,
  21 INI-style, 14 JSON and 12 CSV files of 8 kB to 364 kB from this
  machine's installed packages, 3 710 831 bytes. Never used while Argus was
  developed. Listed by checksum in Argus's `corpus.json`.
- **Silesia:** the standard 12 files, 211 938 580 bytes. Not blind: four of
  them (dickens, webster, reymont, nci) were used during development to
  decide when prose gets a parser.
- **Codecs** (`files.py`): zstd -19 and --ultra -22 --long=31, xz -9e, brotli
  -q 11 with and without a 1 GiB window, hzcm, DaVinci, Argus. The two context
  mixers were unpacked by a separate process and compared with the file.
- **Whole trees** (`trees.py`): each tree packed twice by one hz binary with
  Argus vendored, once with `HZ_NO_ARGUS=1`, the second archive unpacked and
  compared with the tree.
- **Encrypted data** for hzsvärm: 1 MiB of enwik8 under AES-256-CTR.

This repeats the measurement Argus's own author-agent reported; the figures
here are from an independent run of these scripts and agree with it to the
byte.

## Results

### 125 structured files it never saw

| codec | bytes | against DaVinci |
|---|---:|---:|
| zstd -19 | 605 068 | +33.0 % |
| zstd --ultra -22 --long=31 | 604 651 | +32.9 % |
| xz -9e | 551 732 | +21.2 % |
| hzcm | 530 510 | +16.6 % |
| brotli -q 11, 1 GiB window | 502 139 | +10.3 % |
| brotli -q 11 | 501 976 | +10.3 % |
| DaVinci | 455 085 | |
| **Argus** | **425 657** | **−6.47 %** |

Per format, Argus against DaVinci: CSV −17.1 %, INI −8.0 %, XML −7.5 %,
JSON −1.4 %. On its development files the order was different (JSON −5.9 %,
INI −3.0 %), and on the training files it was never fitted to, JSON was
−12.5 %: each format in each split is a handful of packages, so the
per-format figures are anecdotes and the totals (−5.2 %, −6.5 %, −9.1 %) are
the claim. Argus is larger than DaVinci on 1 of 608 files, by 157 bytes.

### Silesia

| file | bytes | parser | xz -9e | brotli, 1 GiB window | hzcm | DaVinci | Argus | |
|---|---:|---|---:|---:|---:|---:|---:|---:|
| dickens | 10 192 446 | lines | 2 831 220 | 2 827 779 | 2 234 894 | 2 131 887 | 2 097 365 | -1.62 % |
| mozilla | 51 220 480 | none | 13 376 248 | 13 806 141 | 14 366 242 | 12 230 295 | 12 230 295 | +0.00 % |
| mr | 9 970 564 | none | 2 751 900 | 2 823 137 | 2 205 358 | 2 123 501 | 2 123 501 | +0.00 % |
| nci | 33 553 445 | lines | 1 449 280 | 1 497 411 | 1 505 038 | 1 149 979 | 959 836 | -16.53 % |
| ooffice | 6 152 192 | none | 2 427 232 | 2 478 857 | 2 379 789 | 1 822 496 | 1 822 496 | +0.00 % |
| osdb | 10 085 684 | none | 2 844 564 | 2 816 279 | 2 395 972 | 2 212 813 | 2 212 813 | +0.00 % |
| reymont | 6 627 202 | lines | 1 315 600 | 1 332 159 | 1 053 488 | 908 379 | 900 227 | -0.90 % |
| samba | 21 606 400 | none | 3 739 532 | 3 761 899 | 3 377 043 | 3 080 541 | 3 080 541 | +0.00 % |
| sao | 7 251 944 | none | 4 425 672 | 4 586 094 | 4 509 261 | 3 764 474 | 3 764 474 | +0.00 % |
| webster | 41 458 703 | lines | 8 368 680 | 8 340 058 | 6 317 041 | 5 876 872 | 5 779 976 | -1.65 % |
| x-ray | 8 474 240 | none | 4 491 272 | 4 682 754 | 3 742 075 | 3 627 400 | 3 627 400 | +0.00 % |
| xml | 5 345 280 | xml | 434 900 | 430 568 | 353 039 | 314 865 | 289 178 | -8.16 % |
| **total** | 211 938 580 | | 48 456 100 | 49 383 136 | 44 439 240 | 39 243 502 | 38 888 102 | −0.91 % |

On the seven files the sniffer calls binary, Argus writes exactly DaVinci's
size: the "no loss" half of the rule, to the byte.

### Inside hz, on whole trees

| tree | files | raw | hz without Argus | hz with Argus | | pack s | unpack s |
|---|---:|---:|---:|---:|---:|---|---:|
| the 125 structured files | 125 | 3 710 831 | 318 807 | 301 248 | −5.51 % | 30 → 60 | 22 |
| `corpus/kod` (source code) | 5 974 | 58 237 899 | 6 884 591 | 6 587 175 | −4.32 % | 162 → 254 | 211 |
| `corpus/silesia` | 12 | 211 938 580 | 40 171 012 | 39 898 459 | −0.68 % | 176 → 264 | 217 |

hz asks Argus only about a block DaVinci has already won, and takes it only
if it is 2 % smaller on the sample. Every archive unpacked to its tree.

### hzvideo's manifests

| manifest | raw | brotli -q 11 | DaVinci | Argus | Argus against brotli |
|---|---:|---:|---:|---:|---:|
| tos | 258 977 | 20 588 | 18 606 | 12 786 | −37.9 % |
| bbb | 250 636 | 19 412 | 17 659 | 12 335 | −36.5 % |
| bbb-4k | 44 812 | 4 983 | 4 933 | 3 787 | −24.0 % |
| bbb-klipp | 37 161 | 4 164 | 4 153 | 3 217 | −22.7 % |
| crowdrun | 16 454 | 2 389 | 2 437 | 2 043 | −14.5 % |
| var-crf3 | 9 265 | 1 942 | 2 013 | 1 777 | −8.5 % |

### Encrypted data (hzsvärm)

1 048 592 bytes of ciphertext become 1 048 600 (brotli), 1 048 632 (zstd),
1 048 712 (xz), 1 048 748 (hz) and 1 049 136 (DaVinci). The plaintext it was
made from packs to 240 243 with DaVinci. hzsvärm handles only what restic has
already encrypted, so no codec belongs in it.

## What it shows

1. **The parser survives the move to a large model, at a third of its
   size.** It is worth 18 % to Aurgus (E27) and 5 to 9 % to Argus: a model
   with megabytes of input learns most of the structure for itself.
2. **The pass mark is met on both halves:** −6.47 % where 1 % was asked, and
   zero bytes of difference on binary data.
3. **Where a document is a long list of similar records the gain is far
   larger** - 36 to 38 % under brotli on hzvideo's two large manifests, and
   30 % under DaVinci there (17 659 → 12 335).
4. **It is not free.** Argus takes 1.4 to 1.5 times DaVinci's time in both
   directions. On Silesia as an hz archive that is 50 % more packing time for
   0.7 %, which is a poor trade and is what `HZ_NO_ARGUS=1` is for.
5. **No single idea carries it.** In Argus's leave-one-out round no
   structural model is worth more than 0.18 %; silencing DaVinci's
   binary-data models on text, with no parser information at all, is 0.33 %
   of the gain.

## What this does not show

- **The corpus is one machine's packages**, mostly XML; CSV in the
  development split is one file, YAML is absent from the test split, there
  are no log files, and nothing is under 8 kB.
- **Four Silesia rows are fitted on**, as said above. enwik8 was not rerun
  here; Argus's own run gives −0.55 % against DaVinci.
- **No comparison with paq8, cmix or zpaq**, which are not installed.
- **Times are from a shared machine.** With no parser chosen Argus is 6 to
  11 % slower than DaVinci for identical bytes; that cost is unexplained.
- **hzbackup's own benchmark was not rerun:** its corpus no longer exists on
  this machine, and hzbackup calls the installed `hz`, which was not replaced.
- **Nothing here is installed or deployed.** Argus has no release and no
  commit; hz and hzvideo carry it in their working trees only.

## Reproduce

```sh
make -C /home/hugo/argus && make -C /home/hugo/nvpack && make -C codecs
python3 research/E28-argus-large/files.py /home/hugo/argus/src/argus \
    codecs/davinci/davinci /home/hugo/nvpack/src/hz \
    structured-test=DIR silesia=/home/hugo/nvpack/corpus/silesia
python3 research/E28-argus-large/trees.py /home/hugo/nvpack/src/hz \
    structured-test=DIR kod=/home/hugo/nvpack/corpus/kod silesia=/home/hugo/nvpack/corpus/silesia
```

`DIR` is the test split of Argus's corpus copied into one directory
(`corpus.py` in Argus rebuilds the list for the machine it runs on).
`results-files.json` and `results-trees.json` hold every figure above except
the manifest and ciphertext rows, which were measured by hand as stated.
