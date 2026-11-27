# Sources and licences for `testdata/wild/`

These files are **real data, downloaded unmodified** from public APIs on
2026-11-27. They exist so the pipeline can be measured against the real world
rather than against its own generator. Each is reproduced here under its
source's licence, with attribution.

| File | Source | Licence |
|---|---|---|
| `smhi-harnosand-temperature.json` | [SMHI Open Data](https://opendata.smhi.se/) — hourly air temperature, Härnösand station 127380, `metobs` API v1.0 | Creative Commons Attribution 4.0 (CC BY 4.0) |
| `gbfs-oslo-stations.json` | [Oslo Bysykkel](https://oslobysykkel.no/apne-data) station information, GBFS feed | Norwegian Licence for Open Government Data (NLOD) 2.0 |
| `openfoodfacts-product.json` | [Open Food Facts](https://world.openfoodfacts.org/) product 737628064502 | Database: Open Database License (ODbL) 1.0; individual contents: Database Contents License 1.0 |

No field was edited; the files are the API responses as received, re-indented.
If you redistribute them, carry the attribution and licence terms above with
them.

`testdata/catalogue/telemetry-weather-sv.json` is derived from the SMHI file —
the same 261 real measurements, reshaped into the catalogue's telemetry
structure. Same attribution and licence apply.

Everything in `testdata/catalogue/` other than that file is fictional content
written by hand for this repository, free of any third-party rights.
