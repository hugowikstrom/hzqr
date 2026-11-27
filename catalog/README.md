# The hzQR type catalogue

A standard library of **1000 document types** in **five languages** — the
kinds of things people actually put behind a QR code: menus, payment
instructions, product descriptions, receipts, tickets, certificates,
timetables, manuals, prescriptions, contracts, checklists and more. Each type
ships with a trained dictionary, so a sender can pick a catalogue profile
instead of training one, and a decoder can fetch it from this repository.

    25 families x 8 subtypes x 5 languages = 1000 types

Names read `<family>-<subtype>-<lang>`, e.g. `menu-winelist-de`,
`payment-swish-sv`, `manual-safety-fr`. Languages: `sv` Swedish, `en` English, `de` German, `fr` French, `es` Spanish.

## Why language is a dimension and size is not

Both choices were measured rather than assumed.

**Size does not need its own dictionary.** A dictionary trained on one size
class lands within 1–4 percentage points of one trained on the target size,
because a short menu and a long menu share every word. So the catalogue trains
each dictionary on a *spread* of sizes (xs through xl) and serves the whole
range from one profile. Verified end-to-end: round-trips are byte-identical at
both extremes, including sizes no training sample used.

**Language does.** A Swedish-trained dictionary gives a 50 % discount on
Swedish text but only 20 % on English — more than half the benefit is
language-specific vocabulary, and only the JSON scaffolding survives the
switch. Spending the catalogue's slots on languages instead of sizes therefore
buys real capacity.

The effect is clean enough to be self-selecting. Compressing the same document
against all five language profiles, the matching language always wins, usually
by 40 % or more:

| Document | Right language | Best wrong language | No dictionary |
|---|---:|---:|---:|
| `menu-lunch-sv` | **476** (sv) | 707 (es) | 840 |
| `menu-lunch-de` | **481** (de) | 746 (fr) | 894 |
| `payment-iban-de` | **412** (de) | 636 (sv) | 817 |
| `ticket-train-sv` | **276** (sv) | 360 (es) | 718 |

## Layout

    catalog/lang.py                 vocabularies for the five languages
    catalog/generate.py             the generator (deterministic)
    catalog/documents/<type>.json   one canonical m-sized document per type
    catalog/profiles/index.json     id, type, measurements for all 1000
    catalog/profiles/<ID>/profile.json
    catalog/profiles/<ID>/ordbok-v1.bin

`<ID>` is a six-character identifier derived from the type name, because the
payload header `HZ1:R<K><ID>` is already out in printed codes and could not be
widened. `index.json` maps names to ids both ways.

## Results

Every figure compresses a document the dictionary has **never seen**.

| | |
|---|---|
| Types | 1000 across 5 languages |
| With an inferred schema | 837 (84 %) |
| Dictionary size | median 8 kB, capped at 32 kB |
| Total dictionary storage | 8.9 MB |
| Payload vs no dictionary | median **55 %**, best 34 %, worst 75 % |

Per language (median ratio — they land within a couple of points of each other,
which is what you want from vocabularies of comparable richness):

| German | English | Spanish | French | Swedish |
|---:|---:|---:|---:|---:|
| 53 % | 60 % | 57 % | 55 % | 54 % |

### Where it helps most, and least

| Type | Id | Plain | With profile | Ratio |
|---|---|---:|---:|---:|
| `shipping-cold-fr` | `RPDHSF` | 671 | 228 | 34 % |
| `shipping-pickup-fr` | `T8EZNG` | 651 | 229 | 35 % |
| `shipping-waybill-fr` | `QQRN72` | 648 | 229 | 35 % |
| `shipping-customs-es` | `NNBRNA` | 637 | 226 | 35 % |
| `shipping-waybill-de` | `NXEAVF` | 634 | 226 | 36 % |
| `report-annual-en` | `A43297` | 829 | 608 | 73 % |
| `report-progress-en` | `D3DRNF` | 855 | 628 | 73 % |
| `report-incident-en` | `J3VS7B` | 864 | 636 | 74 % |
| `report-environmental-en` | `C6K359` | 855 | 640 | 75 % |
| `report-audit-en` | `7E6DGV` | 845 | 634 | 75 % |

Small, boilerplate-heavy documents gain the most — a short timetable is almost
entirely structure the dictionary already knows. Long prose documents gain the
least: contracts and reports are mostly unique sentences, and no dictionary can
invent redundancy that is not there.

## Guarding against overfitted dictionaries

A dictionary that merely memorises its training data looks spectacular and is
worthless. Four measures prevent that, each prompted by a real failure:

1. **Never measure a sample against a dictionary built from it.** Doing so
   reported 14 bytes where the honest figure was 881 — brotli simply points
   into the dictionary. Every figure here uses held-out data, and the server's
   own estimate builds a temporary dictionary from all samples but the last.
2. **No inferred constants in catalogue profiles.** Schema inference can decide
   a field is constant and stop transmitting it; five samples that happened to
   share `signedOff: true` made the profile reject a real document with
   `false`. Constants now need eight consistent observations, are never
   inferred for booleans, and are disabled entirely here.
3. **A 32 kB dictionary cap rather than brotli's full 110 kB.** Measured: 110 kB
   and 32 kB performed within half a percentage point, while 16 kB cost 2.5
   points. The smaller cap gives away almost nothing and generalises better.
4. **Training spread across sizes**, so a profile is not quietly tuned to the
   one size it saw.

Cross-checks back this up: a dictionary trained on one subtype still helps a
different subtype in the same family (18 % saved instead of 35 %), so it has
learnt family vocabulary rather than memorised samples — and no profile in the
catalogue produces an implausibly small payload on held-out data.

**The honest caveat**: these documents come from one generator with a bounded
vocabulary, so real-world data of the same kind will do somewhat worse. Treat
the ratios as an upper bound, and train your own profile on real samples when
it matters.

## Families

- **catalog** — bundle, clearance, digital, rental, retail, seasonal, spareparts, wholesale
- **certificate** — calibration, insurance, membership, origin, quality, safety, training, vaccination
- **checklist** — audit, cleaning, closing, handover, install, opening, preflight, safety
- **contact** — association, business, customer, emergency, personal, staff, supplier, support
- **contract** — amendment, employment, lease, nda, purchase, service, sla, termination
- **credential** — accesskey, badge, idcard, licence, permit, staffcard, studentid, visitor
- **form** — application, booking, consent, feedback, incident, order, registration, survey
- **inventory** — batch, count, location, movement, reorder, serial, shrinkage, stock
- **invoice** — credit, export, partial, proforma, recurring, reminder, selfbilling, standard
- **log** — access, application, audit, driver, maintenance, security, temperature, transaction
- **manual** — assembly, cleaning, disposal, firmware, firstuse, safety, troubleshooting, wiring
- **menu** — allergen, buffet, dinner, drinks, lunch, takeaway, tasting, winelist
- **payment** — autogiro, bankgiro, card, crypto, iban, installment, invoice, swish
- **prescription** — allergy, discharge, dosage, labresult, medicine, referral, renewal, vaccination
- **product** — accessories, care, comparison, compliance, description, pricing, specs, variants
- **program** — church, conference, exhibition, festival, school, sports, theatre, workshop
- **receipt** — donation, fuel, online, parking, pharmacy, refund, restaurant, retail
- **recipe** — baking, bulk, dessert, drink, glutenfree, main, preserving, vegan
- **report** — annual, audit, environmental, financial, incident, inspection, progress, research
- **route** — boating, cycling, delivery, driving, hiking, patrol, ski, survey
- **schedule** — broadcast, class, delivery, maintenance, opening, shift, timetable, tournament
- **shipping** — cold, customs, dangerous, pallet, pickup, returns, tracking, waybill
- **telemetry** — airquality, battery, energy, flow, gps, vibration, water, weather
- **ticket** — bus, cinema, concert, conference, ferry, museum, season, train
- **warranty** — claim, commercial, consumer, exclusions, extended, labour, parts, transfer

## Published separately

These artifacts are mirrored to the public repository
[hugowikstrom/hzqr-catalog](https://github.com/hugowikstrom/hzqr-catalog) under CC0 — profiles and
dictionaries only, no documents and no code. That is the address the profiles
name in their `bas` field and the one decoders use by default. Re-run
`scripts/train-catalog.mjs` and the mirror needs updating too.

## Regenerating

    python3 catalog/generate.py --canonical catalog/documents
    python3 catalog/generate.py --variants 6 .traning/catalog
    node scripts/train-catalog.mjs

Deterministic — this reproduces the catalogue byte for byte. Adding a language
means adding a vocabulary to `catalog/lang.py`; the type count grows by 200.
