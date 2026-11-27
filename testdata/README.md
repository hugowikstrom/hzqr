# Test data

Documents to try the encoder on — and, more importantly, the **independent
check on the catalogue's claims**. Nothing here comes from the generator that
produced the catalogue's training data. That matters: measuring a dictionary
against data from its own generator flatters it, because both share a bounded
vocabulary.

Two sets, two purposes.

## `catalogue/` — matches a catalogue type

Each file carries the key structure of a catalogue type and genuinely
different content: real dishes, real wine descriptions, real clinical dosage
text, a real German safety checklist, a real NDA. Ten were written by hand for
this repository; `telemetry-weather-sv.json` holds 261 real hourly
temperature readings from SMHI's Härnösand station.

Try one:

```sh
python3 python/hzqr.py fetch --id <id-from-catalog/profiles/index.json>
python3 python/hzqr.py encode --config profile-<ID>.json < testdata/catalogue/menu-lunch-sv.json
```

### What the honest numbers look like

```
== testdata/catalogue — mot matchande katalogprofil ==
dokument                   orig   utan    med   kvot   syntetisk  rundtur
checklist-safety-de         1113    533    382    72%       53%   OK
contract-nda-en             2835    873    784    90%       67%   OK
menu-lunch-sv               1399    610    457    75%       57%   OK
menu-winelist-fr            1338    624    484    78%       57%   OK
payment-iban-de             1064    531    370    70%       50%   OK
prescription-medicine-en     752    338    214    63%       50%   OK
receipt-retail-sv           1074    426    266    62%       49%   OK
recipe-baking-fr            1451    648    521    80%       56%   OK
schedule-timetable-es        840    317    211    67%       39%   OK
telemetry-weather-sv        8619   1177    909    77%       53%   OK
ticket-train-en              634    300    169    56%       41%   OK
SUMMA 4767 / 6377 = 74.8 %   (syntetiska katalogmedianen: 56 %)
```

**75 % against the catalogue's own 56 %.** That gap is the whole reason this
directory exists. The catalogue's figures are measured on documents from the
same generator as its training samples, so they share a vocabulary of a few
hundred words; real text does not. A catalogue profile still earns its place —
a quarter off, and more than that on short, structured documents like tickets
and receipts — but roughly half of the advertised benefit evaporates on real
prose. Treat the catalogue numbers as an upper bound and these as the floor.

The pattern within the table is consistent: the more of a document is real
prose, the less a dictionary helps. `contract-nda-en` is almost all unique
legal sentences and barely improves (90 %); `ticket-train-en` is mostly
structure and improves a lot (56 %).

## `holdout/` — never used for anything

Fifteen further documents, fifteen different catalogue types, all five
languages, written **after** every bug these other sets exposed was already
fixed. Measured once: **73.6 %**, zero failures. See
[holdout/README.md](holdout/README.md) — the point is that it agrees with the
74.8 % below, which means that number was not flattered by having been tuned
against.

## `wild/` — real API responses, no profile at all

Unmodified downloads from public open-data APIs, used to measure the **Packed**
type on data nobody shaped for this project. See [SOURCES.md](SOURCES.md) for
attribution and licences.

```
fil                              orig    packad   kvot   ryms i QR?  rundtur
gbfs-oslo-stations.json          143500     27706   19.3%   nej (41566 tkn)             OK
openfoodfacts-product.json         3070       916   29.8%   ja                          OK
smhi-harnosand-temperature.json   15021      1730   11.5%   ja                          OK
```

Note the spread, which is the real lesson about QR capacity. A time series of
numbers compresses to 11.5 % and fits comfortably. A product record with
prose and tags compresses to 30 % and fits. 252 bike-share stations with names,
addresses and coordinates compresses to 19 % — and still does not fit, because
143 kB is simply too much for any QR code. No amount of cleverness changes
that; it needs the Link type.

## Round-trips

Every file in both sets round-trips byte-identically through the pipeline
(verified for all 14 on 2026-11-27). Two real bugs were found this way and
fixed, both of them a dictionary overfitting its training samples:

1. A schema inferred the pattern `OCR{tal}` for an invoice reference because
   every training sample looked like that, then **refused** a real reference
   reading `RE-2027-004812`. Pattern fields now fall back to transmitting the
   whole string when it does not match, exactly as enum fields already did.
2. Earlier, a constant was inferred from five samples that happened to agree,
   and rejected a document that disagreed. Constants now need eight consistent
   observations and are never inferred for booleans.

Neither bug was visible from synthetic validation. That is what a separate test
set is for.
