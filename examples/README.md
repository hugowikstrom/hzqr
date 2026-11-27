# Example documents

Fifty fictional JSON documents spanning roughly 250 bytes to 90 kB, named after
what they are. The point of the set is **structural** variety — flat versus
deeply nested, enum-heavy versus free text, integers versus floats, many small
records versus few large ones — because structure is what decides how far hzQR's
schema encoding and dictionary compression can go.

Regenerate with `python3 generate.py` (deterministic — one RNG seed per type, so
output is byte-identical). Pass type names to rebuild only those.

## What the numbers mean

`Packed` is the payload the **Packed** type produces: minify → brotli -q 11 →
Base45, with no profile and no dictionary. It is the honest baseline for "can I
put this in a QR code with no setup at all". A version 40/L code holds 4,296
alphanumeric characters; anything above that needs a profile, a link, or less
data. Measured against the live server on 2026-11-27.


## Tiny — under 1 kB

Single objects; the QR code is never the constraint here.

| File | Size | Keys | Packed | Fits one QR? | What it exercises |
|---|---:|---:|---:|---|---|
| `api-error.json` | 375 B | 38 % | 256 | ✓ v8 | Error envelope with a small array of field problems |
| `app-config.json` | 321 B | 61 % | 249 | ✓ v8 | Nested settings object, no arrays |
| `color-palette.json` | 754 B | 52 % | 264 | ✓ v8 | Parallel short strings (hex codes), high per-record entropy |
| `feature-flags.json` | 600 B | 72 % | 249 | ✓ v8 | Map keyed by flag name rather than an array |
| `geo-point.json` | 247 B | 56 % | 202 | ✓ v7 | A single GeoJSON Feature |
| `unit-conversions.json` | 540 B | 53 % | 235 | ✓ v8 | Small lookup table, floats, one optional field |
| `user-profile.json` | 282 B | 46 % | 234 | ✓ v8 | Flat record with a nested preferences object |
| `webhook-event.json` | 268 B | 52 % | 240 | ✓ v8 | Event envelope wrapping a payload object |

## Small — 1–5 kB

Realistic documents that fit comfortably once compressed.

| File | Size | Keys | Packed | Fits one QR? | What it exercises |
|---|---:|---:|---:|---|---|
| `bank-transactions.json` | 5,408 B | 48 % | 970 | ✓ v18 | Signed amounts, enum categories, repeated counterparties |
| `contact-list.json` | 5,395 B | 30 % | 1,215 | ✓ v20 | Personal data shapes: names, emails, phones, tag arrays |
| `flight-booking.json` | 1,682 B | 56 % | 657 | ✓ v14 | Two sibling arrays with deeply nested objects |
| `git-commits.json` | 5,144 B | 39 % | 1,497 | ✓ v23 | 40-char hex SHAs — partly incompressible among prose |
| `invoice.json` | 1,925 B | 55 % | 688 | ✓ v15 | Deep nesting: seller/buyer addresses plus line items |
| `playlist.json` | 3,886 B | 52 % | 862 | ✓ v17 | Repeating short strings from a small vocabulary |
| `recipe.json` | 1,776 B | 21 % | 796 | ✓ v16 | Mixed: measured ingredients and free-text steps |
| `survey-response.json` | 1,619 B | 32 % | 768 | ✓ v16 | Fixed questions, small integer answers, nullable comments |
| `weather-forecast.json` | 4,556 B | 59 % | 727 | ✓ v15 | Hourly series, enum symbols, one-decimal floats |

## Medium — 5–20 kB

Where profiles start paying off.

| File | Size | Keys | Packed | Fits one QR? | What it exercises |
|---|---:|---:|---:|---|---|
| `access-log.json` | 20,626 B | 40 % | 3,132 | ✓ v34 | HTTP access log, repeated paths and user agents |
| `calendar-events.json` | 10,326 B | 28 % | 1,702 | ✓ v24 | Events with attendee arrays and timestamps |
| `chat-messages.json` | 11,344 B | 24 % | 2,226 | ✓ v29 | Free text plus emoji reaction arrays |
| `employee-directory.json` | 13,211 B | 44 % | 2,215 | ✓ v28 | HR records, enum-heavy, nullable manager |
| `geojson-route.json` | 16,623 B | 2 % | 1,704 | ✓ v24 | One huge coordinate array — pure float pairs |
| `inventory.json` | 14,542 B | 56 % | 2,185 | ✓ v28 | Stock rows, enum categories, shelf codes |
| `iot-telemetry.json` | 17,232 B | 59 % | 2,086 | ✓ v27 | LoRaWAN uplinks: radio metrics plus nested payload |
| `log-entries.json` | 18,534 B | 40 % | 3,288 | ✓ v35 | Log lines: enum levels, hex request ids, repeated messages |
| `medical-record.json` | 8,683 B | 36 % | 1,885 | ✓ v26 | Nested vitals, ICD-10 codes, clinical free text |
| `order-list.json` | 16,067 B | 52 % | 2,371 | ✓ v30 | The reference shape: orders with nested line items |
| `product-catalog.json` | 19,501 B | 40 % | 3,423 | ✓ v36 | Products with nested dimensions and free-text descriptions |
| `sensor-readings.json` | 12,252 B | 57 % | 1,737 | ✓ v25 | Classic time series, six float columns per row |
| `shipping-manifest.json` | 12,961 B | 51 % | 2,110 | ✓ v27 | Consignments with nested receiver addresses |
| `translation-strings.json` | 11,066 B | 17 % | 2,476 | ✓ v30 | Four parallel locales per key — highly repetitive |

## Large — 20–100 kB

Mostly need a profile dictionary to fit at all.

| File | Size | Keys | Packed | Fits one QR? | What it exercises |
|---|---:|---:|---:|---|---|
| `air-quality-series.json` | 70,517 B | 41 % | 7,957 | ✗ needs a profile | Four measured parameters per hour, quality flags |
| `building-permits.json` | 42,242 B | 48 % | 5,338 | ✗ needs a profile | Case register, nullable decisions, mixed types |
| `customer-database.json` | 45,865 B | 50 % | 6,186 | ✗ needs a profile | Wide CRM records with nested addresses |
| `fishing-log.json` | 30,405 B | 55 % | 4,207 | ✓ v40 | Catch log, coordinates, species enum, sparse notes |
| `forest-inventory.json` | 55,602 B | 57 % | 6,637 | ✗ needs a profile | Forestry stands, enums, coordinates, nullable notes |
| `library-catalog.json` | 50,194 B | 51 % | 6,408 | ✗ needs a profile | Bibliographic records, ISBNs, Dewey codes |
| `municipal-budget.json` | 40,166 B | 48 % | 5,362 | ✗ needs a profile | Budget rows, large signed integers, enum dimensions |
| `power-meter-series.json` | 75,533 B | 57 % | 7,165 | ✗ needs a profile | Hourly meter series, three-decimal floats |
| `race-results.json` | 35,462 B | 39 % | 5,206 | ✗ needs a profile | Results with nested split-time arrays |
| `school-grades.json` | 33,710 B | 48 % | 3,258 | ✓ v35 | Students each carrying a nested grades array |
| `sensor-archive.json` | 90,445 B | 53 % | 12,718 | ✗ needs a profile | Month of 5-minute samples, abbreviated keys |
| `ticket-system.json` | 53,514 B | 27 % | 9,054 | ✗ needs a profile | Issues with nested comment threads and label arrays |
| `transaction-ledger.json` | 60,154 B | 45 % | 6,294 | ✗ needs a profile | Double-entry bookkeeping, nested line pairs |
| `vehicle-fleet.json` | 39,390 B | 57 % | 5,572 | ✗ needs a profile | Fleet records with nested cost objects |

## Edge cases — chosen deliberately

The limits of what compression can and cannot do.

| File | Size | Keys | Packed | Fits one QR? | What it exercises |
|---|---:|---:|---:|---|---|
| `high-entropy-ids.json` | 26,231 B | 14 % | 14,022 | ✗ needs a profile | Random UUIDs and checksums — the worst case |
| `long-form-text.json` | 42,001 B | 1 % | 8,194 | ✗ needs a profile | Prose paragraphs — natural-language redundancy only |
| `nested-org-chart.json` | 25,205 B | 52 % | 1,987 | ✓ v26 | Deep recursion, four levels of reports |
| `sparse-matrix.json` | 28,128 B | 51 % | 4,371 | ✗ needs a profile | Coordinate-format numeric triples, six decimals |
| `time-series-flat.json` | 32,134 B | 0 % | 4,135 | ✓ v40 | Bare [timestamp, value] pairs — near-best case |

## A measurement trap worth knowing

Measuring a sample against a dictionary that was built from that same sample is
meaningless — brotli just points into the dictionary. On one profile here that
produced 14 bytes where the honest figure was 881. Every number in this
repository is measured on data the dictionary has never seen, and
`snittPayload` on the server does the same: it builds a temporary dictionary
from all samples but the last, then measures the last one.

## Reading the set

35 of the 50 fit in a single QR code with no profile at all; the remaining
15 need a profile dictionary, the Link type, or less data.

Two entries are there to mark the boundaries. `high-entropy-ids.json` is random
UUIDs and checksums: 26 kB compresses to 14,022 characters, over three times the
ceiling, because there is simply no redundancy to exploit — no dictionary will
ever save it. `time-series-flat.json` is the opposite: 32 kB of bare
`[timestamp, value]` pairs squeezes into 4,135 characters and fits, because
almost all of it is structure rather than information. `nested-org-chart.json`
is the quiet surprise — 25 kB of deeply repeated shapes collapses to 1,987
characters, better than files a tenth its size.

The `Keys` column is the share of the minified document taken up by key names.
That is roughly the portion schema encoding can delete outright, which is why a
profile helps most on the key-heavy records and barely at all on the series.

Two larger order lists live here too, used by the live demo and the `ZZBEDU`
profile: `order-list-35kb.json` and `order-list-53kb.json`.
