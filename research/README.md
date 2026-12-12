# research/

Experiment notes for the compression work, one directory per experiment.

Each directory holds the scripts that produced its figures and a `README.md`
stating, in this order: the claim being tested, the method, the corpora and
their provenance, the results, the interpretation, **what the experiment does
not show**, and how to reproduce it.

The convention exists so that a figure quoted in a paper can be traced to the
command that produced it, and so that a reviewer's question has an answer that
is not "I remember measuring that".

| | |
|---|---|
| [E01](E01-hex-first/) | Does hex conversion as a first step save bytes? — refuted; the code table behind it is sound and should go further |
| [E02](E02-stack-comparison/) | hzQR against the proposed hex/zlib stack and against HC1 and SMART Health Cards — 11 stacks, 64 held-out FHIR documents, QR version measured |
| [E05](E05-dictionary-set/) | How many dictionaries does a JSON standard library need? — saturates at ~50; 71 clustered beat the existing 1000 at a quarter of the storage |
| [E06](E06-header/) | The HZ1 header is 25 % efficient; a 4-character compact form (`HZ` + 11 packed bits) drops a QR version on 14/64 documents |
| [E08](E08-packed-base45/) | Header as bits in the payload, profile id as a 44-ary tree — expected header 1.05 characters, 27/64 documents drop a QR version |
| [E09](E09-multiformat/) | hzQR against HC1, SMART Health Cards, the hex proposal and plain deflate, across nine payload families — 1.9× to 4.1× fewer QR characters |
| [E10](E10-structure-values/) | Does the structure layer stack with the dictionary? — worth 18.3 %, not the 35 % reported earlier; columnar grouping adds nothing on FHIR |
| [E11](E11-typed-schema/) | Encoding values by an inferred schema's logic — 73.3 % alone, but only 14 % on top of a dictionary |
| [E12](E12-dimensions/) | Structure x dictionary x alphabet, crossed — the better a structure layer is alone, the more the dictionary already did its work |
| [E13](E13-structure-codec/) | A real reversible structure codec and a transform registry — the honest gain is 8.3 %, not the proxies' 18 % |
| [E14](E14-flat-id/) | A flat 24-bit profile identifier as a pure bitstream — 2.9 characters for the removal of a silent-misdecode class |
| [E15](E15-transform-worth/) | What the structure transform is worth once each arrangement gets its own dictionary — 8.3 %, and negative on value-heavy documents |
| [E16](E16-dictionary-layout/) | The 32 kB dictionary cap was folklore from a mistaken comment — a median 9.8 % left unclaimed, and no single right size |
| [E17](E17-signature-scoring/) | A shortlist must score containment, not similarity — recall@16 from 45 % to 86 % |
| [E18](E18-example-sweep/) | All 81 example documents through every path: encryption costs +6 or +7 header characters and nothing else, both implementations agree on every one, and an ECDSA signature costs no documents where RSA costs three |
| [E19](E19-unapplied-transform/) | The transform 31 catalogue profiles declare and nothing applies is worth a median 4.5 % against those dictionaries — real, modest, and not switchable on without breaking every code already printed |
| [E20](E20-transform-effectiveness/) | Most of that 4.5 % is a mismatched dictionary, not the transform: retraining with **no** transform captures 58 % of the repair, `json-shape-v2` is indistinguishable from the v1 it must replace, and two of the four transforms have never been measured at all |
| [E21](E21-marker-worth/) | The `HZ1:E` label costs a QR version for 8.7 % of encrypted codes and nothing for the rest, and is never the difference between fitting and not — so it is kept by default and dropped per code, only when it buys a version |
| [E22](E22-full-matrix/) | Codec × structure × dictionary in one unit, with the original size: a third of each FHIR document is whitespace, and with a dictionary present **minified JSON beats `json-shape-v1`** in 66 of 84 documents (3.0 % in total). zlib is 13.6 % behind Brotli in total bytes though only 4 % at the median. |
| [E23](E23-large-bundles/) | Payloads of 8 kB to 30 MB, against five expectations in Nilsson's zlib working paper: zlib alone saves **88 %** of minified FHIR JSON (not 80 %); a 16 MiB window **halves** Brotli's output on real files over 0.5 MB; the paper's 21-string token table makes zlib's output 1.2 % smaller, not 31.6 %, while a 255-string table derived from data gives 14–30 % (6.7 % on real files); a dictionary is worth a constant ~1 kB, so 62 % at 8 kB and 1 % at 1 MB; tokenising first does not pay for itself in time as implemented. |
| [E24](E24-davinci-codec/) | DaVinci, a context-mixing codec, as a third letter `D`. **Cold it is worse than brotli** on QR-sized documents (+3.3 % and +6.2 %); the dictionary is then worth **−21.8 %** to it against brotli's **−6.4 %**, because a CM dictionary warms the whole model where an LZ prefix only offers match sources. Net −12.5 %, and **19 of 26 documents land on a smaller QR version**. Two get bigger, both where the dictionary holds near-duplicate text. Levels 1–9 are byte-identical at this size. CLI-only: there is no DaVinci build for the browser. |
| [E25](E25-davinci-dictionaries/) | Dictionaries built for DaVinci from the catalogue's training documents only, measured on 26 hand-written documents with brotli given every dictionary too. **25 family dictionaries of whole documents: −24.0 % against DaVinci on today's catalogue, −33.6 % against brotli on it**; brotli gains −15.6 % from the same dictionaries, so most of it is tighter grouping, not the codec. **A dictionary holding no document — distinct `"key":value` members and words — gives DaVinci −12.6 % to −16.5 % and brotli almost nothing.** Removing the document's own type from training costs 0–2 points. A key skeleton alone makes DaVinci worse. Catalogue document types only; selection by type name, not measurement. |
| [E26](E26-smart-pack/) | **Aurgus**, a coder built for this one job: context mixing where a tolerant JSON/XML/line parser supplies **context** instead of rewriting bytes, a 0.4 MB universal prior, binary output. On 275 files from packages it never saw: **−30.8 % against brotli, −11.8 % against DaVinci on the same prior**, every file on a smaller QR version. On the 15 holdout documents: **3 777 B with no profile at all** against 6 814 for brotli + catalogue profile and 4 527 for DaVinci + E25's dictionaries, five QR versions lower on average. Keys end up costing 0.3 bytes per document; what is left is the wording in the strings, and four rounds in a row could not move it. Slow: 8–10 s per code as built. |
| E03 | Per-field-class binary encoding of FHIR (base64, UUID, system URI, timestamp) — not started; hypothesis stated in E02 |
| E07 | Does clustering beat type-naming, or is it just bigger dictionaries? — the confound E05 could not separate |
| E04 | Schema generated from StructureDefinition instead of inferred from samples — not started; E02 showed inference succeeds for 0/32 resource types |
