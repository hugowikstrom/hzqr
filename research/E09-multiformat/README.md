# E09 — hzQR as it now stands, against the other compressing-QR designs

**Status:** complete. **Date:** 2026-11-27.
136 held-out documents, nine payload families and one document never
trained on, nine stacks, QR versions
measured with `qrencode` at ECC level L.

## Stacks

| | pipeline |
|---|---|
| `raw` | the text itself, QR byte mode |
| `deflate-b45` | zlib -9 → Base45 — the naive compressing implementation |
| `their-hex-dict` | hex → zlib -9 + pre-trained dictionary → hex (the ResinTox proposal) |
| `hc1` | CBOR → zlib -9 → Base45 (EU digital covid certificate) |
| `shc` | raw deflate → base64url → QR numeric mode (SMART Health Cards) |
| `hzqr-packed` | brotli -q11, **no dictionary**, HZ1 long header + Base45 |
| `hzqr-today` | best of the 63 catalogue dictionaries, long header + Base45 |
| `hzqr-compact` | same payload, 1-character tree header + Base45 |
| `hzqr-packed44` | same payload, 6-bit header packed into base-44 (E08) |

Every document was excluded from the training set that built the dictionaries,
by reproducing the exact splits both catalogue builders used. The CoSPIRIT
ResearchStudy was never in any corpus at all.

## Pooled result

| stack | median characters | vs `hzqr-packed44` | fits in one QR |
|---|---:|---:|---:|
| `raw` | 3062 | 4.10× | **57/136** |
| `deflate-b45` | 1427 | 1.91× | 128/136 |
| `their-hex-dict` | 2210 | 2.96× | 121/136 |
| `hc1` | 1450 | 1.94× | 128/136 |
| `shc` | 2541 | 3.41× | 126/136 |
| `hzqr-packed` | 1209 | 1.62× | 130/136 |
| `hzqr-today` | 775 | 1.04× | 130/136 |
| `hzqr-compact` | 763 | 1.02× | 130/136 |
| **`hzqr-packed44`** | **746** | **1.00×** | **132/136** |

Uncompressed, **58 % of these documents cannot go in a QR code at all**. That
is the baseline every one of these designs exists to move.

## Median QR characters by family

| family | n | raw | deflate-b45 | their-hex | hc1 | shc | hzqr no-dict | **hzqr-packed44** |
|---|--:|--:|--:|--:|--:|--:|--:|--:|
| fhir-json | 30 | 2626 | 1448 | 2282 | 1458 | 2579 | 1215 | **330** |
| testdata-json | 2 | 1098 | 842 | 1342 | 831 | 1501 | 807 | **579** |
| catalog-json | 30 | 3050 | 1391 | 2124 | 1429 | 2477 | 1212 | **806** |
| system-xml | 30 | 3088 | 1394 | 2100 | 1413 | 2483 | 1155 | **882** |
| fhir-xml | 30 | 3923 | 1647 | 2608 | 1669 | 2933 | 1389 | **906** |
| plain-text | 2 | 1589 | 1190 | 1860 | 1210 | 2121 | 985 | **940** |
| markdown | 3 | 2829 | 2300 | 3656 | 2323 | 4093 | 1867 | **1737** |
| cospirit | 1 | 3551 | 2774 | 4400 | 2785 | 4937 | 2226 | **2062** |
| source-js | 4 | 6854 | 4025 | 6258 | 4050 | 7161 | 3460 | **3341** |
| examples-json | 4 | 13181 | 3762 | 6020 | 3885 | 6693 | 3132 | **3020** |

Only the four n=30 rows carry weight. markdown at n=3, plain-text at n=2,
source-js at n=4, testdata at n=2 and cospirit at n=1 are illustrations, not
measurements.

### Median QR version, where it is decided

| family | deflate-b45 | hc1 | shc | hzqr no-dict | **hzqr-packed44** |
|---|--:|--:|--:|--:|--:|
| fhir-json | 22 | 22 | 23 | 20 | **9** |
| catalog-json | 22 | 22 | 23 | 20 | **16** |
| system-xml | 21 | 21 | 22 | 19 | **16** |
| fhir-xml | 22 | 22 | 23 | 20 | **17** |

On FHIR JSON the full stack is **thirteen and fourteen QR versions** below the
deployed health-QR designs — version 9 against 22 for HC1 and 23 for SHC. That
is 53 modules a side against 105 and 109.

## What the comparison actually says

**1. The dictionary is the whole story, and only where it matches.**
`hzqr-packed` and `hzqr-packed44` differ only in the dictionary and the header.
On FHIR JSON that is 1215 → 330 characters, a factor of **3.7**. On markdown it
is 1867 → 1737, **7 %**. On source-js, **3 %**. A dictionary pays only when the
catalogue holds a cluster the document resembles; prose and code have no
reusable vocabulary to point at, and no amount of training invents one.

**2. CBOR buys nothing once you compress.** `hc1` (1450) is marginally *worse*
than `deflate-b45` (1427) on the same documents. CBOR removes the quoting and
punctuation that deflate was already removing for free, and adds length
prefixes that do not compress. The EU certificate's advantage over naive JSON
is its dictionary-free compression and Base45 — not CBOR.

**3. The hex proposal is worse than doing nothing clever, in every family.**
`their-hex-dict` at 2210 against plain `deflate-b45` at 1427 — and it has the
*benefit* of a 32 kB trained dictionary the baseline does not. The hex penalty
(E01: +20 % to +35 % through the compressor, +33 % through the QR alphabet)
swamps everything the dictionary wins back. This holds on JSON, XML, text and
code alike.

**4. SMART Health Cards pays dearly for numeric mode.** 2541 characters median
against HC1's 1450 for identical compressed bytes — the base64url→digits step
costs about 11 %, and numeric mode's character count does the rest.

**5. The header and encoding work is real but second-order.** `hzqr-today` →
`hzqr-compact` → `hzqr-packed44` is 775 → 763 → 746, about **3.7 %** end to
end, and it moves two more documents inside the one-QR limit. Worth doing,
nowhere near the dictionary's factor of 3.7 on matching content.

## What this does not show

- **Five of nine families have n ≤ 4.** The non-JSON catalogue was trained on a
  corpus 97 % XML, so markdown, plain text and source code have neither enough
  training data nor enough test documents to claim anything. They are in the
  table to show the *shape* of the failure, not to quantify it.
- **No signatures anywhere.** HC1 and SHC carry COSE/JWS in reality — roughly
  100–300 incompressible bytes — and hzQR carries none. Adding them would widen
  hzQR's lead in characters and raise a question hzQR has not answered.
- **ECC level L throughout.** A printed clinical code would plausibly want M or
  Q. The ranking is unaffected; every "fits in one QR" count would fall.
- **`their-hex-dict` is a reconstruction** of the proposal from its abstract and
  a description of a table not yet seen.
- **The catalogue is the one built today**, 63 dictionaries from 150 candidates.
  E05's ceiling test showed 400 candidates reach the same K with ~6 % smaller
  payloads, so every `hzqr-*` row here is pessimistic by roughly that much.
- **Oracle dictionary selection**: each document is measured against all 63 and
  the best is taken. At 63 that is what an encoder would really do — 0.94 s
  single-threaded, 0.08 s on twelve threads — so the oracle is realistic here,
  unlike in E02's 1000-profile row.

## Reproduction

```sh
python3 research/E09-multiformat/compare.py ./fhir ./fhirxml
```

Needs `brotli` and `qrencode`. Per-document measurements for all nine stacks
land in `results.json`.
