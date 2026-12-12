# E26 evolution log (Aurgus)

Every round, including the ones that did not help.  Bytes are coder output,
totals over a set.  `dev` = 260 system files of 25 packages (none of them in
the prior's sources); `td-dev` = 10 documents of `testdata/catalogue` + 1 of
`testdata/wild` (minified, at most 8 kB).  `test` and `td-hold` were not read
until the last entry.

Cold references (no prior, no dictionary): dev zstd 166 765, brotli 135 546,
DaVinci 156 351; td-dev zstd 7 057, brotli 6 131, DaVinci 6 629.

| round | what | dev | td-dev | kept |
|---|---|---|---|---|
| R0 | first coder, cold: orders 1-6, word, structure contexts, two match models, column predictor, 5 mixers, 2 APMs | 141 570 | 5 819 | yes |
| R0 | the same with structure and column off | – | 5 904 | – |
| R1 | prior = all 431 training files whole (958 kB) | 93 846 | 4 677 | no (too big) |
| R1 | brotli / DaVinci given the same 958 kB | 130 863 / 101 175 | 6 284 / 5 302 | reference |
| R2 | ablation on R1: no structure +3.3 % / +4.8 %; one mixer instead of five +3.9 % / +3.2 %; no APM +0.7 %; no deterministic vote +0.5 %; no calibration +0.2 %; no direct column input +0.2 % | | | all kept |
| R3 | prior size, whole files in hash order, own format only: 50 kB 106 354, 100 kB 102 894, 200 kB 98 825, 400 kB 97 623 | | | 100 kB for tuning |
| R3 | fragments occurring in at least two training files (7-29 kB) | 111 899 | 5 339 | no |
| R4 | parameters one at a time, then together: count limit 30→8, mixer rate 6→12, start weight 20000→8000, final mixer rate 4→1, short match 5→4, APM rate 7→4 | 101 790 (−2.3 %) | – | yes |
| R5 | priors for the catalogue's own types (system JSON 60 kB + catalogue documents round-robin over families 100 kB): universal 3 790; universal + family 32 kB 3 599; family only 3 826 | | | universal + family |
| R5 | brotli / DaVinci on the same priors, 10 catalogue documents: universal 4 305 / 3 587 (new 3 084); universal + family 4 021 / 3 208 (new 2 893) | | | reference |
| R6 | general prose in five languages from desktop help pages, in front: 10 kB each −3.3 %, 30 kB each −4.5 % | | 3 382 | yes |
| R7 | eight more contexts. Useful: word under key, indirect (what followed these two bytes last time), byte above in previous line. Useless: skip context, previous token, path+position, key+order 3 | 99 870 (−1.5 %) | 3 354 (−0.8 %) | the three + key+position |
| R8 | prior of whole files round-robin over packages instead of hash order: 100 kB is worth what 200 kB was | 95 422 (−3.6 %) | – | yes |
| R8 | the other two formats in the prior too (30 kB each −3.4 %, 60 kB each −3.9 %, 100 kB each −4.9 %); 200 kB own + 60 other −5.2 %; the curve is flat past roughly 180 kB | 92 403 at 60+60+60 | – | 60+60+60 |
| R8 | 20 kB English prose in front of the XML and line priors, 20 kB per language for JSON | 92 598 (−1.3 %) | 3 338 (−0.7 %) | yes |
| R9 | fast second estimate per counter (−0.3 %), a mixer selected by the previous byte (−0.8 % / −1.0 %); a mixer selected by path and a third APM on the predicted bytes: nothing | 91 560 (−1.1 %) | 3 294 (−1.2 %) | first two |
| R9b | a table where one nibble's nodes share a cache line (for speed) | 93 090 (+1.6 %) | 3 361 | no: 25 % faster, worse packing, reverted |
| R10 | strategy: the encoder tries all four parsers and keeps the smallest | 91 514 (−0.05 %) | 3 294 (0) | no: the first byte already picks the right parser. With no parser at all: 96 669 / 3 553, so structure is worth 5.3 % / 7.3 % |
| R11 | strategy: the encoder tries all 25 family priors and keeps the smallest | – | 3 294 (0) | no gain, but it picks the named family in 10 of 10: a family needs no name, only a byte. Universal alone: 3 456 (+4.9 %) |
| R12 | strategy: the document's language last in the prose (chosen by measurement) | – | 3 289 (−0.15 %) | no. 60 kB prose per language instead of 20: 3 278 (−0.5 %) for 200 kB more: no |
| R13 | four text contexts for the string values (word trigram, case-folded order 4, case-folded order 3 + previous word, previous word + order 2) | 91 511 (−0.05 %) | 3 300 (+0.2 %) | no |

**Where the bytes are** (R12, three catalogue documents, family prior):
keys cost 0.2-0.3 bytes per document in total (0.00-0.01 bits per byte),
punctuation 1-2 bytes, numbers 4-28 bytes, and the string values
120-655 bytes at 2.2-3.3 bits per byte.  Structure is solved; what is left is
the wording inside the strings.

**Stop.**  R10-R13 are four rounds in a row under 0.5 %.  With these means
(context mixing, structure as context, a prior) the subject is exhausted on
this data; what remains is natural-language text, which the prose prior and
the text contexts did not move.

## Final measurement (once, coder frozen)

`final.py`, every round trip verified.  Bytes; new payloads include one
marker byte (and one family byte).

| set | brotli cold | DaVinci + same prior | new, universal | new, family |
|---|---|---|---|---|
| dev (260) | 135 546 | 105 087 | 91 820 | – |
| **test (275)** | 139 401 | 109 294 | **96 425** | – |
| td-dev (11 / 10) | 6 131 | 4 152 / 2 993 | 3 467 | 2 680 |
| **td-hold (15)** | 7 392 | 4 468 / 4 001 | **3 777** | **3 572** |

dev −32.3 % and test −30.8 % against brotli: the two agree within a point
and a half.  Afterwards, on the development sets only: the final model
without any prior is 133 748 / 5 550; smaller universal priors give
94 093 / 3 826 (139 kB JSON, 68 kB others) and 100 386 / 4 100 (54 kB, 27 kB).

Checks: 352 corrupted, truncated and random streams under ASan/UBSan, no
crash; `sp c` | `sp d` as separate processes on the 26 testdata documents,
26 of 26 identical.  One bug was found on the way: an edit that added the
cost statistics left the command-line `c` branch running the decoder after
the encoder.  It never touched the batch path the figures come from.
