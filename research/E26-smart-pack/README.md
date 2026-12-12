# E26 — Aurgus: a coder built for one QR code, structure as context, and a prior

## Why

Everything hZqr packs with today is a general coder with something bolted on:
brotli or zstd with a dictionary in front, or DaVinci (E24) with the same
dictionary used to warm its model. None of them knows *where in the document*
it is, all of them start nearly cold, and the result is wrapped in base45
text. E22 showed that rewriting the bytes into a "structured" form does not
help a blind coder once a dictionary is present; E24 and E25 showed that what
a context-mixing coder has read beforehand is worth more than anything else.

The question here: what does a coder look like that is built for exactly this
job (a structured document of at most 8 kB, into one QR code) from everything
those experiments taught, and how far does it get before it stops improving?
And, since a coder evolved on 26 documents learns those 26 documents: does it
hold on data it has never seen?

## Design

**The coder, Aurgus** (`src/sp.c`, about 900 lines of C, written from scratch; no
DaVinci code, which is GPL-2.0-only).

- *The bytes are never rewritten.* A tolerant parser for JSON, for XML, or
  for line-oriented text (YAML, INI, TOML, CSV, `.conf`, `.desktop`) runs
  beside the coder in both directions and supplies only **context**: the key
  or tag we are under, the path, how far into the token we are, what the
  previous sibling was. A parser that guesses wrong costs bits, never
  correctness, so there is no "falls back if it cannot round-trip" case. The
  parser is chosen by the first byte (`{` `[` → JSON, `<` → XML, else lines).
- *A column predictor.* At the start of every token the coder looks up where
  the last token with the same structural address began and predicts that the
  same bytes follow (the previous record's value for this field, the key that
  followed this key last time).
- *The model:* twenty hashed contexts (orders 1–6, word and word pair,
  key + value prefix, path + value prefix, word under key, an indirect
  context, the byte above in the previous line, and the column and match
  predictions as contexts), two match models, counters with a slow and a fast
  estimate and a per-count calibration, six mixers selected by different
  things (match state, token kind and position, the bits so far, the previous
  byte, the key), a final mixer, two APM stages.
- *A prior:* text the model reads before the document. Unlike an LZ
  dictionary it trains everything (counters, mixer weights, calibration), and
  the history buffer includes it, so the match models reach into it.
- *Binary out.* Two header bytes (parser, length), then the arithmetic
  coder's bytes. No base45, no hex; the payload goes into the QR code's byte
  mode as it is, and encryption would be applied to those bytes.

**The prior** (`mkprior.py`) is built from three sources, none of which is
any document measured below:

| part | source | size |
|---|---|---|
| prose in en, de, es, fr, sv | desktop help pages on this machine, markup removed | 20 kB each |
| real JSON, XML, line files | the `train` part of the system corpus, whole small files taken round-robin over packages | 60 kB per format |
| the catalogue's document types | `catalog/documents` (the generated training documents), round-robin over the 25 families | 100 kB, JSON prior only |
| one family, optional | that family's catalogue documents | 32 kB, one byte in the payload |

The **universal** prior needs no profile id: 360 kB for JSON, 200 kB each for
XML and lines (the same files in a different order, so about 0.4 MB to ship).
The 25 family priors add 0.77 MB.

**A corpus that is not ours** (`corpus.py`). 966 real structured files of
200 B to 8 kB shipped by the packages installed on this machine, split **by
package** into `train` (431 files, 48 packages: prior material), `dev`
(260 files, 25 packages: every decision) and `test` (275 files, 27 packages:
read once, at the end). No package is in two parts. Only paths and hashes
are in the repository. Beside it, `testdata/catalogue` + `testdata/wild` as
the second development set and `testdata/holdout` as the second final set.
One catalogue document and two wild ones exceed 8 kB minified and are out.

**The evolution** is in [`log.md`](log.md), every round with its figures,
including the ones that failed. The stop rule was fixed in advance: stop
after three rounds in a row that each gain less than 0.5 % on the development
sets. `test` and `td-hold` were then measured once (`final.py`).

**The unit.** Bytes, and the QR version at error-correction level L. Today's
payloads are counted as hZqr writes them (`HZ1:…:` + base45, alphanumeric
mode). A new payload is counted as one marker byte + the coder's output
(+ one byte when a family is named), in byte mode. `qr.py` holds the
capacity tables and checks them against `qrencode` (0 mismatches).

## What it shows

**1. On files from packages it has never seen, it is 31 % smaller than
brotli and 12 % smaller than DaVinci given the same prior.**

| `test`, 275 files, 465 100 B | bytes | vs brotli | mean QR version |
|---|---|---|---|
| zstd -19 | 166 842 | +19.7 % | 15.6 |
| brotli -q 11 (hZqr's default) | 139 401 | | 14.2 |
| DaVinci -6 | 155 773 | +11.7 % | 15.2 |
| brotli + the universal prior | 133 602 | −4.2 % | 13.8 |
| DaVinci + the universal prior | 109 294 | −21.6 % | 12.1 |
| **new, universal prior** | **96 425** | **−30.8 %** | **10.8** |

Every one of the 275 lands on a smaller QR version than brotli gives it, and
in neither `dev` nor `test` (535 files) is there a single file where another
coder, with or without the prior, is smaller. Per format on `test`: `.conf`
−31.6 %, JSON −34.5 %, XML −28.2 %, YAML −28.4 %, `.desktop` −45.9 %.

**2. It generalises.** `dev`, which every decision was made on, ends at
−32.3 % against brotli and −12.6 % against DaVinci with the same prior;
`test`, never looked at, at −30.8 % and −11.8 %. A point and a half of the
gain was fitted to `dev`; the rest is real.

**3. On the catalogue's own document types it halves what hZqr produces
today, without a profile.**

| `testdata/holdout`, 15 documents, 16 053 B minified | bytes | vs brotli cold | mean QR version |
|---|---|---|---|
| brotli, no profile | 7 392 | | 14.9 |
| brotli + catalogue profile (today's default) | 6 814 | −7.8 % | 14.3 |
| DaVinci + catalogue profile (E24) | 5 958 | −19.4 % | 13.5 |
| DaVinci + E25's family dictionary | 4 527 | −38.8 % | 11.4 |
| DaVinci + this experiment's family prior | 4 001 | −45.9 % | 10.6 |
| **new, universal prior, no profile id** | **3 777** | **−48.9 %** | **9.6** |
| **new, family prior** | **3 572** | **−51.7 %** | **9.4** |

All 15 land on a smaller version than both brotli and DaVinci with today's
profiles; on average five versions lower (version 14 is 73 modules a side,
version 9 is 53). The development set agrees: 10 catalogue documents,
brotli + profile 4 933, new universal 2 832, new family 2 680.
`ticket-train-en`, 636 bytes of minified JSON, is 93 bytes: version 5.

**4. One prior for everything is nearly as good as a matched one.** The
family prior is worth 5 % over the universal one (3 572 against 3 777). When
the encoder tries all 25 family priors and keeps the smallest, it picks the
family the file name names in 10 of 10, so a family never needs a name or a
catalogue lookup, only a byte, and leaving it out costs a twentieth.

**5. Where the gain comes from, in order.**

- *The prior:* 133 748 → 91 560 on `dev` (−31.5 %) with the final model;
  cold, that model is 1.3 % smaller than brotli, which carries a built-in
  dictionary of its own. Half of that arrives with
  the first 50 kB, and the curve is flat past about 180 kB per format. *Which*
  files matters as much as how many: taking them round-robin over packages
  made 100 kB worth what 200 kB had been, and 60 kB of each of the *other*
  two formats was worth more than doubling the own one. A 54 kB universal
  JSON prior still gives 4 100 on the 11 development documents (brotli cold
  6 131); 139 kB gives 3 826; 360 kB gives 3 456.
- *Structure as context:* 5.3 % on `dev`, 7.3 % on the catalogue documents
  (parser off against on). E22's finding the right way round: the same
  knowledge that did nothing as a rewrite is worth this much as context.
- *The coder itself against DaVinci on the same prior:* 10–16 %. Part
  structure, part a model sized for kilobytes instead of gigabytes.
- *General prose in five languages:* 4.5 % on the catalogue documents.
- *Several mixers instead of one:* 3–4 %. Parameters: 2.3 %. More contexts:
  1.5 %. Fast counters and one more mixer: 1.1 %.

**6. Binary output is worth little on its own.** The same brotli or DaVinci
bytes in byte mode instead of base45 text lower the mean version by 0.2 to
0.5. It is the right container, since it has no surcharge and encryption
applies to bytes anyway, but the versions come from the coder.

**7. Where it stopped, and why.** Four rounds in a row gained under 0.5 %:
letting the encoder try every parser (−0.05 %), every family prior (0),
every language order of the prose (−0.15 %), and four more text contexts
(−0.05 %). The cost breakdown says why. In a catalogue document the keys
cost 0.2–0.3 **bytes in total**, the punctuation 1–2 bytes, the numbers 4–28
bytes; the string values cost everything else, at 2.2–3.3 bits per
character. Structure is solved. What is left is the wording inside the
strings, and that did not move with more prose, a matched language, or more
text contexts.

**8. What did not work.** Fragments that occur in at least two training
files (a 7–29 kB prior, far worse than whole files). A table layout with one
nibble's nodes per cache line (25 % faster, 1.6 % larger). A mixer selected
by path, a third APM, a skip context, the previous token as context. All in
`log.md`.

## What it does not show

- **It is slow, and that is a real limit.** On this machine (clock capped
  at 2 GHz) the model reads about 46 kB of prior per second, so one encode or
  decode through the command line takes **8–10 s**, nearly all of it reading
  the 392 kB prior; an 8 kB document on its own takes about 0.2 s. A product would
  have to read the prior once and keep the trained state (128 MB of tables as
  measured here, 64 MB at a cost of 0.1–0.2 %), or ship a much smaller prior.
  Neither is built. brotli decodes in a millisecond; this is not a
  replacement for it where time matters.
- **No browser, no phone, no C++ port, no codec letter.** It is a research
  binary with a Python harness. The decoder's data is 0.4 MB (universal) or
  1.15 MB (with the 25 families), against the catalogue bundle's 0.56 MB.
- **The system corpus is configuration and metadata, not QR payloads**, and
  packages share boilerplate. The longest byte run a test file shares with
  its prior is 417 bytes (a licence header); the median is 19 and 6 % of the
  test bytes lie in a shared 24-byte run. For the catalogue documents: median
  39, maximum 60, 24 % coverage with the universal prior; 54, 87 and 37 %
  with a family prior, which is where E25's whole-document dictionaries were
  (76 and 37 %). The prior holds the document types, not the documents.
- **The holdout has been opened before** (E24, E25), though nothing here was
  tuned on it. The catalogue documents share their type names and key
  structure with the catalogue's training documents by design; a document
  type the catalogue has never seen is what `dev`/`test` measure, not this.
- **Numbers are untested.** The one numeric document (261 temperature
  readings) is over 8 kB minified and was excluded; the coder has no numeric
  model beyond the column predictor.
- **Limits of the format as built:** 8 192 bytes, a fixed prior per format,
  no versioning of priors. A changed prior makes every old code unreadable,
  exactly as a changed dictionary does today.
- **Not exhaustive in the strict sense.** "Exhausted" means with these
  means: context mixing, structure as context, a text prior. A neural
  language model for the string values is the obvious next thing and was not
  tried; it would not fit a QR reader.
- 26 hand-written documents and one machine's packages. Time was measured
  on a throttled laptop CPU, once.

## Reproducing

```sh
cd research/E26-smart-pack
gcc -O3 -march=native -o src/sp src/sp.c -lm
export E26_WORK=/tmp/e26-work  HZQR_DAVINCI=/path/to/davinci

python3 corpus.py                       # corpus.json + corpus.local.json (needs the same packages installed)
python3 qr.py --check                   # capacity tables against qrencode
python3 mkprior.py $E26_WORK/s4 --sysprose 20 --prose 20
mkdir -p $E26_WORK/s4u && cp $E26_WORK/s4/*.prior $E26_WORK/s4u/
python3 final.py                        # all four sets, every round trip verified -> results.json
python3 final.py show                   # the tables again from results.json
python3 roundtrip.py                    # sp c / sp d as two separate processes, 26 documents
python3 leak.py                         # longest shared run and coverage, prior against documents
ASAN_OPTIONS=detect_leaks=0 python3 fuzz.py <sp built with -fsanitize=address,undefined> $E26_WORK
python3 sweep.py $E26_WORK/s4 base= nostruct=struct=0,col=0   # any ablation: name=param=value,...
```

`corpus.json` identifies each file by the SHA-256 of its content and each
package by an opaque number; the paths stay in `corpus.local.json`, which is
not committed. On a machine with other packages the corpus, and so the
figures, will differ. `results/` holds the baselines and
every sweep that was run.
