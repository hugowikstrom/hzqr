# The hzQR type catalogue

A standard library of **1000 document types** — the kinds of things people
actually want behind a QR code: menus, payment instructions, product
descriptions, tickets, certificates, timetables, prescriptions, checklists,
contracts and more. Each type ships with a trained dictionary, so a sender can
pick a catalogue profile instead of training one, and a decoder can fetch it
straight from this repository.

    25 families x 8 subtypes x 5 size classes = 1000 types

Names read `<family>-<subtype>-<size>`, for example `menu-winelist-m`,
`payment-swish-xs`, `manual-safety-xl`. Sizes are `xs` (~300 B), `s` (~1.2 kB),
`m` (~4 kB), `l` (~12 kB), `xl` (~35 kB). All content is fictional.

## Layout

    catalog/generate.py          the generator (deterministic)
    catalog/documents/<type>.json   one canonical document per type
    catalog/profiles/index.json     id, type, measurements for all 1000
    catalog/profiles/<ID>/profile.json
    catalog/profiles/<ID>/ordbok-v1.bin

`<ID>` is a six-character identifier derived from the type name, because the
payload header `HZ1:R<K><ID>` is already out in printed codes and could not be
widened. `index.json` maps names to ids both ways.

## How well do the dictionaries work?

Measured honestly — every figure below compresses a document the dictionary has
**never seen** (the canonical document uses a different RNG seed from the five
training variants).

| | |
|---|---|
| Types | 1000 |
| With an inferred schema | 797 (80 %) |
| Dictionary size | median 8 kB, capped at 32 kB |
| Total dictionary storage | 13.3 MB |
| Payload vs no dictionary | median **50 %**, best 19 %, worst 85 % |

A catalogue profile roughly **halves** the payload compared with plain
compression. It is not magic: the gain comes from the dictionary already
containing the type's vocabulary and boilerplate, plus schema encoding deleting
the key names.

### Where it helps most, and least

| Type | Id | Plain | With profile | Ratio |
|---|---|---:|---:|---:|
| `schedule-timetable-xs` | `E6JNKK` | 158 | 30 | 19 % |
| `schedule-broadcast-xs` | `TREETN` | 159 | 33 | 21 % |
| `invoice-recurring-xs` | `8E75QE` | 305 | 65 | 21 % |
| `credential-licence-xs` | `FSW49J` | 248 | 57 | 23 % |
| `route-cycling-xs` | `S7J6SG` | 162 | 38 | 23 % |
| `warranty-claim-xl` | `QG4SDS` | 4,199 | 3,546 | 84 % |
| `report-financial-xl` | `3ACRCE` | 4,323 | 3,655 | 85 % |
| `contract-nda-xl` | `H5F6FF` | 4,731 | 4,000 | 85 % |
| `contract-service-xl` | `6PN52U` | 4,714 | 3,988 | 85 % |
| `report-incident-xl` | `BGU56S` | 4,274 | 3,627 | 85 % |

The pattern is consistent and unsurprising once seen: **small, boilerplate-heavy
documents gain the most** (a tiny timetable is almost entirely structure the
dictionary already knows), while **large prose documents gain the least** — the
`xl` contracts and reports are mostly unique sentences, and no dictionary can
invent redundancy that is not there.

## Guarding against overfitted dictionaries

A dictionary that merely memorises its training data looks spectacular and is
worthless. Three measures keep that from happening here, each one prompted by a
real failure during construction:

1. **Never measure a sample against a dictionary built from it.** Doing so
   reported 14 bytes where the honest figure was 881 — brotli simply points
   into the dictionary. Every number here uses held-out data, and the server's
   own estimate now builds a temporary dictionary from all samples but the last.
2. **No inferred constants in catalogue profiles.** Schema inference can decide
   a field is constant and stop transmitting it. Five training samples happened
   to share `signedOff: true`, so a real document with `false` was rejected.
   Constants now require eight consistent observations and are never inferred
   for booleans — and catalogue training disables them outright, because a
   catalogue profile must fit *all* data of its type, not just its samples.
3. **A 32 kB dictionary cap rather than brotli's full 110 kB.** Measured across
   sizes: 110 kB and 32 kB performed within half a percentage point of each
   other (65.0 % vs 65.5 %), while 16 kB cost 2.5 points. The smaller cap gives
   away almost nothing, stores three times more cheaply, and generalises better.

A cross-type check backs this up: a dictionary trained on one subtype still
helps a *different* subtype in the same family (18 % saved instead of 35 %). It
has learnt the family's vocabulary rather than memorised its samples. And no
profile in the catalogue produces an implausibly small payload on held-out data.

**The honest caveat**: these documents come from one generator with a bounded
vocabulary, so real-world data of the same kind will do somewhat worse. Treat
the ratios as an upper bound and train your own profile on real samples when it
matters.

## Families

- **catalog** — 40 types (bundle, clearance, digital, rental, retail, seasonal, spareparts, wholesale)
- **certificate** — 40 types (calibration, insurance, membership, origin, quality, safety, training, vaccination)
- **checklist** — 40 types (audit, cleaning, closing, handover, install, opening, preflight, safety)
- **contact** — 40 types (association, business, customer, emergency, personal, staff, supplier, support)
- **contract** — 40 types (amendment, employment, lease, nda, purchase, service, sla, termination)
- **credential** — 40 types (accesskey, badge, idcard, licence, permit, staffcard, studentid, visitor)
- **form** — 40 types (application, booking, consent, feedback, incident, order, registration, survey)
- **inventory** — 40 types (batch, count, location, movement, reorder, serial, shrinkage, stock)
- **invoice** — 40 types (credit, export, partial, proforma, recurring, reminder, selfbilling, standard)
- **log** — 40 types (access, application, audit, driver, maintenance, security, temperature, transaction)
- **manual** — 40 types (assembly, cleaning, disposal, firmware, firstuse, safety, troubleshooting, wiring)
- **menu** — 40 types (allergen, buffet, dinner, drinks, lunch, takeaway, tasting, winelist)
- **payment** — 40 types (autogiro, bankgiro, card, crypto, iban, installment, invoice, swish)
- **prescription** — 40 types (allergy, discharge, dosage, labresult, medicine, referral, renewal, vaccination)
- **product** — 40 types (accessories, care, comparison, compliance, description, pricing, specs, variants)
- **program** — 40 types (church, conference, exhibition, festival, school, sports, theatre, workshop)
- **receipt** — 40 types (donation, fuel, online, parking, pharmacy, refund, restaurant, retail)
- **recipe** — 40 types (baking, bulk, dessert, drink, glutenfree, main, preserving, vegan)
- **report** — 40 types (annual, audit, environmental, financial, incident, inspection, progress, research)
- **route** — 40 types (boating, cycling, delivery, driving, hiking, patrol, ski, survey)
- **schedule** — 40 types (broadcast, class, delivery, maintenance, opening, shift, timetable, tournament)
- **shipping** — 40 types (cold, customs, dangerous, pallet, pickup, returns, tracking, waybill)
- **telemetry** — 40 types (airquality, battery, energy, flow, gps, vibration, water, weather)
- **ticket** — 40 types (bus, cinema, concert, conference, ferry, museum, season, train)
- **warranty** — 40 types (claim, commercial, consumer, exclusions, extended, labour, parts, transfer)

## Regenerating

    python3 catalog/generate.py --canonical catalog/documents
    python3 catalog/generate.py --variants 6 .traning/catalog
    node scripts/train-catalog.mjs

The generator is deterministic, so this reproduces the catalogue byte for byte.
