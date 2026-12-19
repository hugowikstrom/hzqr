# hZqr — working report

**28 November 2026, revised 3 December.** What was measured, what it changed, what is broken, and
what comes next. The argued version is in [`paper/`](paper/hzqr-paper.md); the
per-experiment detail, including what each experiment does *not* show, is in
[`research/`](research/).

---

## The short version

A QR code holds at most 2,953 bytes. The two deployed designs for putting
structured health data through one — the EU Digital COVID Certificate and
SMART Health Cards — compress without a dictionary and therefore operate well
below what the channel allows. Measured against them on 136 held-out documents
across nine payload families, hZqr produces a median of **746 QR characters
against their 1,450 and 2,541**, and fits 132 of 136 documents into a single
symbol against 128 and 126. On FHIR JSON it reaches **QR version 9 where HC1
reaches version 22 and SHC version 23** — 53 modules a side against 105 and 109.

Uncompressed, 58 % of those documents do not fit in a QR code at all.

That is the headline. Most of what we learned is less flattering, and more
useful.

---

## What the measurements say to build

Four dimensions were measured in every combination, not one at a time. The
baseline is **minified JSON**, which is what the encoder feeds the codec; the
figures are from E22, 84 held-out FHIR documents, in bytes:

| dimension | worth at the median | in total bytes | note |
|---|--:|--:|---|
| **dictionary** | **65.7 %** (616 → 212 B) | 41.1 % | smaller in 84 of 84; more than the other three combined |
| codec | 4.3 % brotli over zlib | 12.0 % | 7.4 % and 11.0 % over zstd; all with a dictionary |
| alphabet | 3.0 % | | Base45 → packed base-44 |
| structure layer, as shipped | **−5.7 %** (212 → 224 B) | −3.1 % | smaller in 16 of 84; +2 % on the catalogue's own examples (E20) |
| structure layer, upper bound | 9.7 % | 8.9 % | field names not sent at all, which no decoder can reverse |

Until 7 December this table read "structure 35.9 % alone, 18.3 % on top of a
dictionary, 8.3 % with a real codec" and "codec 1.0 %". Those were measured
against the published files, whitespace included, and whitespace is a third of
every document. See the fifth correction below.

**They are not additive.** The better a structure layer performs alone, the
more of its work the dictionary has already done: an elaborate typed encoding
beats simply omitting field names by ten points when there is no dictionary,
and **loses to it by four points when there is one**. 69 % of what the typed
layer achieves is already in the dictionary before it runs — and worse, the
typed layer actively damages the dictionary, because replacing enum strings
with indices removes the very byte sequences the dictionary is made of.

The engineering conclusion inverts the intuitive one: **with a dictionary
present, build the simplest structure layer, not the cleverest.** That decision
saves an entire subsystem. E22 takes it one step further: with a dictionary
present, minified JSON with no structure layer at all is smaller than the
shipped transform in 66 of 84 documents.

And the dictionary must be chosen by what it saves, not by what the document is
called. 71 content-clustered dictionaries beat a pre-existing library of 1,000
type-named ones — 330 B against 662 B at a quarter of the storage — and still
won on the type-named library's own home ground, 486 B against 590 B.

**And the cap on those dictionaries turned out to be folklore.** The catalogue
ships a 32 kB limit, chosen as equal in effect to 110 kB. A source comment attributes that 110 kB to brotli's LZ
window. Brotli's
window at `-q 11` is 4 MB. Raising the cap costs nothing but storage, and
across 17 payload families it is worth up to a median **9.8 %** and a mean 18.5 %, if every family gets the size it can use (18.86 MB in all) —
the largest unclaimed gain left in the format. Family knees range from 48 kB to
2,048 kB, a factor of 43, so a single global cap is the wrong instrument at any
value. A sizing *policy* instead — `clamp(5 % of available, 32 kB, 256 kB)` —
stops at 256 kB and so captures a median 1.9 % (mean 5.0 %) for 1.99 MB of dictionaries, and on total payload **beats greedy marginal
allocation at equal storage**, which is not what one expects: greedy is optimal
only when the curves are convex, and several families are flat for three steps
and then drop. Measured in E16, not yet shipped.

---

## Five times we were wrong, four of them in the same direction

Four were measurements that flattered the layer under test; one was a summary figure with no source (a row that gave the structure layer as 6.7 % on top of a dictionary, where the experiment it cited measured 18.1 %). We report the
corrections and their sizes because the size of the correction is the finding.

**The structure layer: 35 % → 18.3 % → 8.3 %.** The first figure was measured
without the dictionary the layer would compete with. The second used a one-way
proxy that emits values and assumes the receiver knows the shape — true only if
the shape never varies, and in FHIR it varies constantly. A codec that actually
decodes pays 46 bytes of shape stream out of a 211-byte payload. The implementation never
got worse; the measurement got honest.

**The corpus: 31.0 % → 24.8 %.** The harvested corpus was never deduplicated.
An audit found 92 byte-identical duplicates, one validation document with a
byte-identical twin in training, and one RSS feed harvested twice under
different URLs, which compressed from 15,218 B to 24 B. In two families the
documents were 0.95-similar to one another — and they were exactly the two reporting the largest savings.
Bicycle-share feeds fell from **90.7 % to 8.3 %**; weather went from 55.8 % to
**not measurable at all**, because after a near-duplicate-aware split it has no
held-out documents left.

**zlib: "10 % behind brotli" → 1.0 % → 4.3 % at the median, 12.0 % in total.**
The 10 % figure compared brotli *with* a dictionary against zlib *without*
one. Measured on the same documents and dictionaries it became 1.0 %, and that
was the median of files with their whitespace. On minified JSON brotli is
4.3 % smaller at the median and 12.0 % smaller in total bytes, because zlib
loses most on the larger documents; zlib is still the smaller of the two in 32
of 84. It has a third of the decoder footprint and an in-stream dictionary
identity check brotli lacks, so the choice is a trade and not a rounding
error.

**The baseline: whitespace was counted as the structure layer's work.** E10,
E12 and E13 compared each structure layer against the document as published.
Minifying alone removes 35.1 % of the bytes, so every layer was credited with
that as well. Against minified JSON and with a dictionary, the shipped
reversible transform is 5.7 % *larger* at the median (3.1 % in total, on
per-type dictionaries; E20 found it about 2 % smaller on the catalogue's own
examples). The 18.3 % and 8.3 % are withdrawn as headline figures. The 8.3 %
cannot be re-measured, because its corpus is not in the repository.

A compression result measured on a harvested corpus without deduplication
should be assumed inflated until shown otherwise.

---

## What does not work, and why

**Hexadecimal as a first step enlarges every document.** 2,560 of 2,560, across
two corpora and three codecs, by a median of 20–35 %. Hexadecimal doubles the
symbol count while halving the information per symbol, which moves every match
length and back-reference into longer codes and destroys the byte alignment
brotli's context modelling assumes. As a transport alphabet it costs a further
33 % of QR capacity. The instinct behind it was partly right — a table mapping
field names to short codes is worth 18 % — but the saving comes from the table,
not from hexadecimal.

**CBOR buys nothing once you compress.** 1,450 characters against 1,427 for
minified JSON through the same deflate and Base45 — marginally *worse*. CBOR
removes the quoting that deflate removes for free and adds length prefixes that
do not compress.

**Schema inference fails completely on FHIR.** 0 of 32 resource types, in two
modes: mixed types, which are FHIR's choice elements and union references; and
a field inferred as required that a real document omits, which is FHIR's
near-universal optionality. Neither is recoverable from samples at any sample
count. Both are stated in the resource's StructureDefinition.

**Utility allocation starves narrow families.** Greedy selection maximises
total bytes saved and therefore allocates by document volume, not by
compressibility. Short comment records gained 12.1 points from a dictionary of
their own. Two more dramatic examples have been **withdrawn** — they were
measured before deduplication.

---

## What is broken right now

**38 % of the shipped catalogue is used without the transform it was trained with.** 31 of
81 profiles declare a structure transform — 30 `json-shape-v1`, 1
`markup-split-v1` — and their dictionaries were trained on transformed bytes,
but neither encoder nor decoder here applies it, so those codes round-trip and compress a median 4.5 % worse than measured (E19). The transform
registry exists and is verified; it is not yet wired into the server.

~~**Automatic profile selection is dead.**~~ **Fixed, and the second half of
the fix was the surprise.** The catalogue index carried no signatures, so the
shortlist was empty for every document. Rebuilding them was not enough — with signatures back, seven of 22 documents still got none: the *scorer* was
also wrong. Signatures are now read off the dictionaries themselves — a brotli
raw dictionary **is** the concatenated training bytes — and that changes the
size of the sets being compared, from one document's keys to roughly fifty
documents' keys. Jaccard divides the overlap by the union of the two sets, so it punished a dictionary
for knowing more than the one document in hand, and set size decided the
ranking rather than the match. Containment asks the question a shortlist
actually asks: how much of *this document's* vocabulary does the dictionary
cover. Measured against ground truth established by running brotli with all 81
dictionaries, recall@16 went from **45 % to 86 %**, and seven empty shortlists
in 22 documents became none. E17.

**The web scanner uploaded every payload while saying it did not.** It POSTs
the decoded payload to `/api/decode` for decompression and then labelled the
result "decoded here, nothing sent". The server stored and logged nothing at the
time, so no data was retained — but the label was false, and it is now corrected.
(Since 5 December the server keeps a log of what each request did; it holds
sizes, types and error texts, never a payload or a password. See below.) The
command-line tools do decode locally and their claims
stand.

**Anyone who created a profile from private samples has already published
them.** A brotli dictionary built the ordinary way *is* the concatenated
training samples, and dictionaries are served publicly with immutable caching.
This is current behaviour, not a future risk.

---

## The format, respecified

A profile id now denotes a *combination* of a dictionary, a transform and a
codec. One dictionary can be shared by many profiles. The id is a flat 24-bit
field in a pure bitstream, and conversion to the QR alphabet is the last step.

The fixed width is the point. The previous variable-width design had header
widths of 8, 32 and 40 bits, all congruent to 0 modulo 8, so several are
arithmetically plausible for any given length and a decoder must cross-check
tags against widths. Without that check a reserved payload decodes as a
dictionary that does not exist, silently. One fixed width removes the class.

Measured cost: 2.9 characters. That gives back 4 of the 22 QR-version
improvements. No document gets worse, and the single-symbol ceiling still
rises from 2,855 to 2,926 bytes.

**Implemented and verified so far:** the bitstream codec in Python and
JavaScript, the transform registry in both, the length-preserving cipher in
both, and the v2 catalogue minted read-only — 51 of the 81 profiles, with
content-addressed dictionaries, each verified to resolve to the same bytes as
its v1 twin. **137 conformance vectors** assert that the two implementations
agree byte for byte. `./scripts/test.sh` runs 19 steps: 202 Node tests and 26 Python tests, plus the CLI, end-to-end, awkward-case and C++ scripts (counted 4 December).

The 30 remaining profiles are deliberately not minted: they were trained on
`json-shape-v1` output, and that transform cannot be reproduced in JavaScript
at all — Python's `json.loads("1.0")` is a float where `JSON.parse("1.0")` is
`1`, with no float-ness left to detect. They await a retrain.

**E20 has since priced what that retrain should be.** Retraining them with no
transform declared captures 58 % of the available gain and needs no new
transform code in any language; `json-shape-v2`, which carries number source
text instead of a type tag, measures indistinguishable from v1 and adds the
remaining +3 points. Two decisions rather than one, and the cheap half can ship
without the expensive half.

One live bug came out of this with no symptom of its own: `exportProfile`
looked in the user tree unconditionally, so **every catalogue profile exported
with an empty dictionary list** and a client following that export received a
profile it could not decode with. Nothing failed loudly. It now carries the
dictionary, its sha256 and a fetch URL.

The cross-implementation test is new, and it paid for itself immediately by
finding three divergences that would not have raised an exception — a number
tag that cannot be ported between Python and JavaScript at all, a key ordering
that differs above the Basic Multilingual Plane, and a segment-boundary
difference between a regex split and a scanning loop. A dictionary trained
against one implementation and matched against the other does not fail; it
quietly stops compressing.

---

## Confidentiality, with no room to put it

A QR code is readable by anyone holding a phone. Every self-contained hZqr type
is therefore plaintext to a bystander, and the catalogue ships `prescriptions`
and `credentials` profiles. Encryption was asked for with one condition, and the condition was the
hard part: **the payload must not grow when it is encrypted.**

**That rules out RSA, and the arithmetic is not close.** An RSA ciphertext is
the size of the modulus whatever goes in, OAEP padding costs 66 bytes before
anything else, and RSA-4096 — the only size whose modulus could hold a median
payload at all — caps the message at 446 bytes, below our median of 504. For
real payloads it means hybrid encryption and a 256-byte wrapped key, +56 % on
the median. RSA was the cipher first asked for. The *goal* behind that choice survives: the sender encrypts, only
the key holder reads, and the keys travel separately from the printed code. Only the
mechanism changes.

Zero expansion forces a cipher that is a permutation of the message space,
which over a variable-length message means a wide-block tweakable PRP. There is
no other option: a tag, a nonce and a wrapped key all cost bytes.

**`hZqr-E1` is two layers, each doing one job, together costing nothing:**

    write:  M = Feistel(K_code, P)    then   C = M xor pad
    read:   P = Feistel_inverse(K_code, C xor pad)

The outer layer is a one-time pad as long as the payload, fetched with the
profile's key. A pad used once is information-theoretically unbreakable and
length-preserving — nothing beats it on secrecy. The inner layer is a 4-round
unbalanced Feistel network keyed by a user-supplied password, over HMAC-SHA256.

**The inner layer is not decoration, and the measurement is why.** A one-time
pad is perfectly *malleable*: flipping a ciphertext bit flips exactly that
plaintext bit, so an attacker who cannot read a prescription can still turn a
dose of 10 into 11. Over 293 real catalogue documents:

| what an attacker does to the printed code | pad alone | permutation | both |
|---|--:|--:|--:|
| flips one chosen bit | **90/293 accepted** | 0/293 | **0/293** |
| flips eight chosen bits | 0/293 | 0/293 | 0/293 |
| reuses one key on two codes | reveals `P₁⊕P₂` | no | no |

"Accepted" means the altered code still decompressed, so a reader took it. The
permutation removes that because any change randomises the whole document and
the plaintext's own redundancy rejects it — measured at **about 15 bits**
(0 of 40,000 random strings decompressed to a non-empty document; log₂ 40,000
is 15.3).

**How hard is it to break?** Three cases, and they differ more than one would
guess:

| the attacker holds | work |
|---|---|
| neither the password nor the pad | **impossible**, not merely hard |
| the 50-bit password but not the pad | **impossible** — the password gains nothing |
| the pad but not the password | 2⁵⁰ scrypt evaluations |

The first two are information-theoretic. For a 504-byte payload there are 2⁴⁰³²
possible pads and roughly 2⁴⁰¹⁵ of them decrypt the printed code to something that
decompresses, so there are astronomically many equally plausible plaintexts and
nothing to choose between them. Unlimited computing power changes nothing. The
third is the only computation: at a measured 120 ms per scrypt it is 2,042 GPU
years, 2 years on a thousand GPUs, 7.5 days on a hundred thousand. Raising the
password from 50 to 64 bits buys a further 16,384× and costs nothing, so **entropy
is the cheap lever and KDF cost is not**.

**The gap, stated plainly: there is no issuer signature.** Anyone holding the
key can mint a code that decodes perfectly, and a pharmacy cannot distinguish
it from a genuine one. That is inherent to zero growth — not an oversight — and
it is why a third suite exists that pays for what it needs: RSA-2048 wrapping
an AES key plus a signature.

**The signature's size depends on a fact about Swedish healthcare PKI that I
could only partly establish, and it matters a lot.** SITHS end-entity
certificates are documented as RSA 2048–4096, which makes an RSA-PSS-2048
signature 256 bytes. But mobile SITHS is documented as also supporting ECDSA
on P-256, and a P-256 signature is about 72 bytes DER-encoded — a quarter of
the size. We could not establish what eIDAS qualified certificates require, and
found no primary specification either way.

So the costs below are the **conservative RSA case**, and the P-256 case would
be far cheaper. This needs checking against current Inera documentation before
anyone builds on it:

| suite | signature | overhead | largest document still carried |
|---|---|--:|--:|
| no signature | — | 0 B | 2,926 B |
| signature only, ECDSA P-256 | ~72 B | ~+76 B | ~2,850 B |
| signature only, RSA-PSS-2048 | 256 B | +260 B | 2,666 B |
| encryption and signature, RSA | 256 B | +544 B | 2,382 B |

The signature-only row is the one worth weighing: a prescription that must be
*provably issued*, but whose content is not secret from whoever already holds
the paper, does not need the encryption at all.

**And one honest consequence of fetching keys.** Caching would mean the
server sees only the first read of a profile's key — but nothing caches yet,
so today it sees every read, which is more than the other self-contained
types disclose. That belongs in the type table on the site, not in a
footnote, and it is there.

### Wired, and what the wiring cost

The cipher is now carried by the payload layer rather than sitting beside it.
A fifth payload type:

```
HZ1:E<KEYID>:<Base45>
```

The key id replaces the codec letter and the profile id together, because
the codec, profile, transform and dictionary all move into the key record.
**Measured on a real FHIR bundle through the live site: 318 characters in the
clear against 317 encrypted** — the Base45 body is character for character
identical, and the header is one shorter than the profile header it stands in
for. Against a self-contained packed code the header is five characters
longer, because a packed header carries no id at all. Those two numbers are
asserted by tests, not claimed in prose.

A second effect was not the goal but is worth having: the profile id leaves
the wire, so a bystander with a phone can no longer read `prescriptions` off
the symbol.

**Encryption is deliberately not part of a profile.** A profile is public,
shared and immutable; a key is per code, secret and revocable. Fusing them
would mean either a secret published to everyone or a profile nobody else can
use. The coupling runs one way only: a profile may carry
`meta.encryption.required`, and the encoder then refuses to produce a
readable code for it — enforced in the encoder, because the failure mode being
guarded against is a prescription printed in the clear by default.

Three suites, which differ in what can be taken back rather than in strength
of cipher:

| suite | the record holds | what it buys over the one above |
|---|---|---|
| `L` password only | no secret at all — the material is public and salts scrypt | a stolen server database reveals nothing |
| `K` password + server key | 32 secret bytes | **revocation**: deleting the record ends every code under it |
| `P` password + one-time pad | a pad as long as that one payload | unconditional secrecy, and the pad can be destroyed on first read |

**The password is what protects the content, and the key endpoint is public
because it has to be** — a decoder that cannot resolve the record cannot
decode at all. So `K`'s key and `P`'s pad do not keep the content from
someone who scanned the code and has a network. Encryption without a password
is obfuscation plus revocability, which is why the encoder refuses it.

Two findings from building it, both from tests rather than review:

- **The key endpoint destroyed a one-time pad before handing it over**, so the
  very first read of a suite `P` code failed. `recordDelivery` now returns the
  record as it was at delivery and persists the emptied one.
- **A profile can compress a document below the 16-byte floor**, and then it
  cannot be encrypted at all. The floor bites hardest when the dictionary fits
  *best* — a document close to the profile's own training samples compresses to
  almost nothing, and almost nothing has nothing to encrypt. The error now says
  so instead of reading as a bug.

One asymmetry that decides whether a document can be lost: for suite `P`, the
site's own decoder decrypts first and spends the pad only once the content has
come out, so a mistyped password costs nothing — while a remote decoder
fetches the pad over HTTP and the server cannot know whether the read then
succeeded, so the fetch *is* the delivery. Neither side can do better without
telling the server the plaintext.

### A fetch-free form, and twelve defects a matrix found

Two mapping passes over the source code and the tests turned up **twelve defects**,
four of which predate encryption. Fixing them cost less than finding them,
and finding them needed a different kind of test.

**The fetch-free form, `HZ1:F`.** The objection was simple: a crypto matrix
should not need a key fetch — RSA does, a matrix does not. The objection was
right. Even
the password-only suite needed one round trip, not for secrecy (its material
is public by construction) but because the envelope had moved into the key
record. So the envelope goes back on the wire:

```
HZ1:F<K><SALT>:                 no profile          header 13 (packed: 7)
HZ1:F<K><ID>[.<V>].<SALT>:      a profile           header 20 (profile: 13)
```

Six or seven characters, **body unchanged** — measured and asserted, not
claimed. In exchange the durability promise comes back: `README.md` and §9 of
the paper say a printed code decodes without this server existing, and for
`HZ1:F` that is true again. Verified the hard way: the server was stopped and
Python read both a packed and a profile code from the password alone.

The price is the document-kind leak returning, since the profile id is
visible again. `HZ1:E` keeps it hidden and keeps revocation; the two forms
are now a real choice rather than one design with a caveat.

**The password belongs to the profile.** A reader is given it once, so the
memory-hard step is salted by the profile and cached, and each code costs one
HMAC rather than a further 150–400 ms on a phone. A shared derivation per
profile is not a weakening: those codes share a password anyway, so breaking
one already breaks all, and the per-code salt is there to stop identical
documents producing identical symbols.

**The defects.** Four predate encryption:

1. **The fragment mode had been dead on the site since `46e5b16`** — the page
   sent `lank`, the server tested `link`, and every "Link fragment" a visitor
   chose for months produced an ordinary packed code. An unknown mode is now
   an error, which is what would have caught it.
2. **31 catalogue profiles declare a transform that is never applied**, so
   their dictionaries are matched against untransformed bytes and compress
   worse than measured. **E19 prices it at a median 4.5 % per document** —
   +1.1 % on the median-sized one, spread from −11 % to +99 %. Deliberately
   **not** switched on: every code already printed against them was packed
   untransformed, so the repair is new ids alongside, never an edit.

   **E20 then found that most of that 4.5 % is not the transform at all.**
   E19 compared two states; there are three. Retraining those dictionaries on
   the bytes the encoder really sends, with **no transform declared**, captures
   **58 %** of the available repair (+4.2 % of +7.2 %, paired per document over
   12 splits) — no respecification, no JavaScript port, no new conformance
   vectors. The transform's own marginal contribution is the remaining **+3
   points**. E20 also measured `json-shape-v2` against the v1 it must replace
   and found them indistinguishable, which answers E15's open item: the
   respecification costs nothing in compression. So the cheap repair and the
   expensive one are now priced separately, and the cheap one is most of it.
3. `pickBestProfile` could pick a profile that demands encryption.
4. **Codec `Z` was untested in the entire repository**, encrypted or not.

And eight in the encryption, of which two deserve naming:

- **A wrong password returned HTTP 200 with an empty document, 2 times in
  25.** Brotli read the garbage as a valid zero-length stream and the result
  was reported as a successful decode — a pharmacy would have seen an empty
  prescription rather than "wrong password". The roughly 15 bits of redundancy
  reject a wrong password only when the garbage fails to decompress. Garbage
  that decompresses to *nothing* was the case they missed. Rejecting an
  empty or non-text plaintext costs nothing and cannot refuse a real
  document: **0 of 200 after the fix.**
- **A `GET` of a key record spent a one-time pad.** It has the same shape as
  the invite prefetch bug described under Access below: crawlers and link previews fetch URLs unasked. A GET
  now withholds the pad and collecting it is a POST.

The rest: every post-decrypt failure was relabelled "wrong password",
including a deleted profile or a crashed codec; a failed `seal` left an
orphan key record; a failed bookkeeping write turned a successful decode into
a 500; `codeRequired:false` was refused two layers down, so which error you
got depended on your document's size; a lowercase payload came back as plain
text with 200; and `hzqr.py decode --base` defaulted to the catalogue rather
than the server, so an encrypted code could not be decoded without the flag.

**The matrix.** 82 generated cells — type × codec × suite × password × mode ×
content — each declaring its expected outcome before it runs, so "this
combination is impossible" is an assertion rather than an omission. That is
what found codec `Z`, and the gaps were not exotic: suite K with a wrong
password, suite P without `oneTime`, every profile/suite pair but one.

**Keys that survive the test.** A test used to revoke its key even when it
failed, so the evidence was destroyed exactly when it was wanted, and no
stored artefact anywhere could decrypt an `HZ1:E` string.
`testdata/encrypted-payload-vectors.json` now carries seven real payloads
with their passwords, materials and envelopes, and both languages open them
**with no server and no key store** — committed, and never regenerated by the
test run, so a future version has to prove it still reads codes this one
produced. A failing test now keeps its key and prints it.

Built and verified: the cipher in both languages, 16 cipher vectors and 7
payload vectors, zero growth, avalanche and tamper-rejection as tests, 82
matrix cells, 12 end-to-end tests over HTTP, and a cross-implementation
script. Not yet built: the clinical suite with a signature, and key caching
for `HZ1:E`. ~~`HZ1:F` in C++, which needs a vendored scrypt~~ — built on 3
December without vendoring anything; see "Encryption reaches the C++ tool"
below.

Two measurements worth keeping, both from the hard-case pass:

- **A wrong password was accepted 0 times in 1,000**, against 2 in 25
  before the empty-document fix.
- **4,000 random and adversarial payloads produced no 5xx at all** — every
  malformed header, truncation and bad salt was refused rather than
  crashing the decoder.

---

## The measured catalogue is now the published one

~~The measured catalogue is published nowhere.~~ **Fixed.** This section used
to describe two catalogues with **zero ids in common**: the 81 measured
profiles on the live server, and an older library of 1,000 synthetic profiles
in the published bundle, so a profile code made on the site named an id no
downloaded decoder had ever heard of.

The published repository `hugowikstrom/hzqr-catalog` now carries the 81
measured profiles (commit `6983252`). Verified on 3 December by downloading the
bundle itself rather than by reading the repository: **81 profiles, 561 kB in
one request**, and a decoder installed from it reads a code made on the site.

The rule this report states everywhere — add, never substitute — was set aside
here once, deliberately and on instruction: the 1,000 synthetic profiles were
removed from the published tip rather than kept alongside. They remain in that
repository's history at `420727e`, so a code printed against one of them is
recoverable but no longer decodes from a fresh `bundle`. No such code is known
to exist outside test runs.

---

## Access, and a bug that was worth finding

The site has no access control and says so in its own source: "deliberately
wide open — the brakes are brakes, not security." Invite links add access
control. A link grants access to the **browser** it is opened in, for a set number
of uses, and keeps it for a year.

A cookie rather than an IP address, because an address is shared by everyone
behind a router and changes when a phone moves between networks — binding to
one would both over-grant and lock people out. The cookie is a random id plus
an HMAC over it, verified in constant time, and revocable one grant at a time.

**The gate is off unless `HZQR_INVITE_ONLY` is set.** Switching a running
public site to invite-only locks out everyone already using it, including
whoever is reading a printed code at that moment, so it is a separate act
rather than a side effect of shipping the feature.

**And a use is spent only on POST, never on GET or HEAD.** That is not how it
was written first. We found it by spending one use with a single `HEAD` request
while testing: mail clients and chat applications fetch links to build
previews, so a five-use link that redeemed on GET could be empty before the
person it was sent to ever clicked. Opening the link now shows a page with a
button, and only the button redeems. It is the kind of mistake that would have
looked like someone else's fault.

Administration is `bin/hzqr-invite`, built to be scripted rather than typed:
`create` prints the URL and nothing else, so `URL=$(hzqr-invite create)` is the
whole idiom, everything a person needs to read goes to stderr, `--json` is
there for anything that parses, and the exit codes distinguish *failed* from
*wrong usage* from *used up*. Both tools now have man pages.

---

## The learning loop runs, and refuses everything

The loop is built: it takes the shipped catalogue as the incumbents, searches
for better combinations of transform, dictionary and codec, and mints whatever
survives a generality gate into an experimental id range that is never
printable. It has been run twice. **It has minted nothing**, and the reasons
are worth more than profiles would have been.

**The first run searched the wrong space.** Candidates came from
farthest-point clustering — the same method that built the catalogue — and
that method maximises coverage, so it produced a handful of enormous clusters
and a long tail of singletons. The median candidate had eight training
documents and 174 of 240 had fewer than forty. A dictionary built from eight
documents has memorised eight documents, and the gate said so 174 times.

**The second run searched a real space and still found nothing.** Candidates
were rebuilt per payload family, which have genuine training mass, across
every transform that verifies and both codecs — deliberately including the
combinations the catalogue never tried, since all 81 shipped profiles use
brotli and none uses `json-shape-v2` or `csv-transpose-v1`. Of 48 candidates,
34 were the best choice for **zero** documents. The closest, a GBFS dictionary
with the new JSON transform, came in at 263 bytes against the incumbents'
261 — it missed by two.

That is the honest result: **there is nothing to learn from the corpus the
catalogue was already built from.** The incumbents were selected by greedy
facility location over 400 candidates drawn from this same data; a fresh
search over the same documents cannot beat them, and should not. A learning
loop needs new information, which is what contribution mode is for and why it
is the next thing to build.

We could produce new profile ids by lowering the thresholds. They would be
worse than what already ships, and the gate exists to refuse exactly that.

### The gate was wrong twice, and the adversarial tests caught both

The tests were written before the gate was trusted, which turned out to be the
right order.

**"Serves" compared against the wrong baseline.** A candidate counted as
serving a document whenever it beat sending *no* dictionary — even when an
already-published profile did better. A dictionary that had memorised one
document and marginally beat no-dictionary on twenty-nine others therefore
looked broad. A candidate must now beat every published profile, which is the only
comparison that means anything when the question is whether to publish
something new.

**The tail rule did nothing.** Median and 95th percentile were taken over the
documents the candidate won, where it beats the incumbents by construction, so
it could make its own families worse everywhere else for free. Both are now
measured over every held-out document of the families the candidate claims.

A third bug was in the test data rather than the gate: the duplicate-farm
fixture varied a station id as `"A10"`, which the token pattern reads as a
word, so the documents stopped being near-copies and the test passed for the
wrong reason. Real feeds of one kind differ in their numbers, not their field
names.

Seven adversarial tests now pass: the memoriser is rejected on breadth *and*
on leave-one-out, the duplicate farm is reported unevaluable rather than
scored against its own twins, a narrow winner is rejected by the family-wide
comparison, the tail rule fires, and — the case without which "reject
everything" would pass — a genuinely broad candidate is **accepted**.

## A pass over the code itself, 3 December

The measurements above were about the format. This pass was about the source:
every comment in `server/`, `python/`, `cpp/`, `public/`, `scripts/` and `bin/`
was read for two things — language, and whether it is still true.

**Language.** The project moved to English some time ago, but the first sweep
for leftovers found 16 Swedish comments and the last found 33: the earlier
searches looked for Swedish function words and so missed section rules
(`missbruksbroms`, `krypteringspanelen`), single-word trailers (`identiska.`)
and a half-deleted sentence in `server/profiles.mjs` that had been sitting
above the dictionary-immutability comment, cut off mid-clause. All 33 are now
English, across 10 files. Only comments changed; no identifier, string or
statement was touched in that part of the pass.

**Truth.** Ten comments and help strings described something that is no
longer so, most of them the catalogue as it was three versions ago:

| where | said | is |
|---|---|---|
| `server/catalog.mjs`, `server/analysis.mjs`, `scripts/build-signatures.mjs` | 1000 profiles, "1000 brotli runs per request" | 81 |
| `cpp/hzqr.cpp` usage text and `python/hzqr.py` docstring | `bundle` installs 1000 profiles, 2.8 MB | 81 profiles, 561 kB — measured by downloading it |
| `cpp/hzqr.cpp` | dictionaries are named `ordbok-v<V>.bin` | `dict-v<V>.bin`, which is what the line below it opens |
| `server/index.mjs` header | "four QR types", then lists five and omits the fetch-free form | four types and two encrypted forms, `HZ1:F` included |
| `server/codec-runner.mjs` | invoked as `kodek-runner.mjs` | `codec-runner.mjs` |

`README.md` carried the same 1,000-profile claims in four places and said the
published bundle "has not been replaced yet"; it has, and the section above
records that. `catalog/README.md` describes a 63-dictionary set and its tables
could not be re-derived for the 81, so it now opens with a note saying so
rather than being rewritten around figures nobody measured.

**What was deliberately left.** Swedish *identifiers* — `kropp`, `vag`,
`nyckel`, about 600 uses — along with CSS class names, the data directories
(`data/nycklar`, `data/lankar`, `data/profiler`) and `HZQR_VARD`. Renaming
those is a refactor with deployment consequences, not a comment fix, and is
its own decision. Swedish test data and the Swedish half of the interface are
content, not leftovers.

**Verified after the pass (3 December; the suite has since grown to 19 steps, 202 Node and 26 Python tests).** C++ rebuilt; the whole suite run: 15 steps, 158
Node tests and 25 Python tests passing, the CLI through a QR image and back,
server and Python agreeing in both directions, and C++ reading back 154 of
154 payloads. `data/nycklar` empty afterwards.

## Encryption reaches the C++ tool

`cpp/hzqr-cli` was the one implementation that could not read an encrypted
code. It refused them politely — "the C++ core has no scrypt yet" — and the
plan said the repair was 250 lines of vendored scrypt, because the Android
NDK ships no OpenSSL. Android has since been dropped, and with it the reason:
on the machine this tool is for, scrypt is a library call.

So nothing was vendored. `cpp/hzqr_crypt.cpp` is a 300-line port of
`server/encrypt.mjs` over libcrypto (HMAC-SHA256, scrypt) and ICU (NFKC), kept
outside the dependency-free core. The tool now reads `HZ1:F` and `HZ1:E` in
every suite, and writes `HZ1:F`.

| | |
|---|--:|
| cipher vectors reproduced on the first build | 16 of 16 |
| stored encrypted codes opened with `--offline`, no server | 7 of 7 |
| server-made encrypted codes read, packed and profile | 152 |
| C++-made packed codes read by the server **and** Python | 80 |
| C++-made profile codes read by the server | 70 |
| awkward passwords agreeing in both directions | 6 of 6 |
| wrong passwords accepted | 0 of 200 |
| one encrypted decode, whole process | about 140 ms, against 9 ms unencrypted and 250 ms in Python |

Two traps, both recorded where the next port will meet them. **scrypt's
memory ceiling must be set, and the obvious value fails:** these parameters
need 128·r·(N+p+2) bytes, which is 32 MiB plus 3,072, so both OpenSSL's default
and a hand-written `32 * 1024 * 1024` are refused, with an error that reads
like a bug. **And scrypt was never the hard half.** The derivation is
`scrypt(NFKC(strip(password)))`, C++ has no NFKC, and a password normalised
differently throws nothing — it derives another key and reads as a typo.

### The defect this found, in the two implementations that already worked

Running the new tool over every example document made Python fail on one of
them with `bytes must be in range(0, 256)`. The document was 309 kB; the
server had sealed it without complaint.

The cipher's round function numbers its output blocks with **one byte**. That
caps a half-block at 255 × 32 = 8,160 bytes, which the comments have always
said — "above the largest half-block a QR code can hold" — and which nothing
enforced. Past it, Python could not write the counter and raised an unrelated
error; **Node wrapped the counter silently, so the keystream repeated inside a
single message**; and the new C++ port, being faithful, wrapped too.

No printed code is affected: the limit is 16,320 bytes and the largest QR code
holds 2,953. But a limit that exists has to be a refusal, and it was three
different behaviours in three implementations, one of them wrong in the way
ciphers must not be. All three now refuse above 16,320 bytes by name, the
server as a 400 rather than as a sealed payload, with the edge itself tested
to round-trip in each.

Once again the defect was in a path nobody reaches on purpose, and was found
by pointing a new implementation at inputs the old ones had only ever been
shown one at a time.

## The `HZ1:E` label: kept by default, dropped when it costs a version

The request was that the five characters `HZ1:E` should not take room in the
QR code — refined at once to the rule that matters: **the prefix stays, so the
format can be implemented widely and a reader knows what to do with the code;
it goes only when the room is needed.**

"Needed" had to mean something measurable, so it does. For every key-record
code the server now builds both spellings and hands both to qrencode at the
requested error-correction level:

```
HZ1:E<KEYID>:<Base45>     the default
<KEYID><Base45>           only if this one is a smaller QR version, or the only one that fits
```

The label with its colon is six characters. Across every example document
(E21): **37 of 427 codes that fit, 8.7 %, are a version smaller without it**
— 6.6 % at ECC L rising to 11.4 % at H. For the other eleven in twelve the
label is free and stays. In no case was it the difference between fitting and
not fitting; six characters do not rescue a document that is too big.

A bare code is recognised because its key record exists, and a reader has to
fetch that record anyway. The server, Python and C++ all read both forms; the response says
which was written and why, and the page shows it on the receipt. `encrypt.marker`
set to `true` or `false` overrides the rule in either direction.

**What it costs, since something this convenient always costs something.** A
bare code says nothing to a reader that does not know the format. And once
its key is revoked it cannot be told from ordinary text, because revoking
deletes the record and the record was the only thing that identified it; the
server answers *plain text — but if this is an encrypted code, its key is
gone*, which is all it can truthfully say. `HZ1:F` therefore keeps its header
always: it has no record to ask.

### Two defects found on the way

**Ordinary uppercase text could not be decoded at all.** `HELLO WORLD` is
made entirely of Base45 characters and is not valid Base45. The decoder
checked the alphabet, called the Base45 decoder, and let its exception escape
as a 400 — so a QR code holding a shouted sentence was an error instead of
text. It was live, and was found only because a new test asked what happens
to text that *looks* like a bare code. The server now answers "plain text";
the two command-line tools, which had the same escape, now say "unrecognized
payload format" instead of reporting a Base45 error for something that was
never Base45.

**Key records can be minted without limit; only revoking them is throttled.**
The E21 script revoked through the API, hit the 30-writes-an-hour limit after
30 codes, and left 578 records in the store while minting carried on freely.
They were identified by count, suite, read count and creation time, and
removed. The script is fixed. The asymmetry is not: `POST /api/encode` with
`encrypt` writes a file per call and has no budget. **Not fixed here** — it is
a design decision about what the public site should allow, not a bug to patch
in passing.

Verified: 18 end-to-end tests over HTTP including a document grown until it
sits exactly on a version boundary, truncation of a bare code at every fifth
character with none read as success, and the bare form read by Python and C++
for suites L, K and P.

## Suite S: a password that can only be guessed at the server, 4 December

Every suite so far hands its key record to whoever asks for it by the id
printed in the code. It has to, or no reader could open the code. The
consequence was stated in the attack table and not acted on: someone who has
photographed a code fetches the record once and then guesses passwords on
their own hardware. At the paper's assumption of 8,736 scrypt evaluations a
second per GPU, a 30-bit password — what a person picks — falls in about 17
GPU-hours.

Suite S closes that for codes that already depend on the server. One 32-byte
secret stays on the server and is never served:

    x   = scrypt(password, salt)              the reader; the salt is public
    y   = HMAC(secret, "/assist" | id | x)    the server only
    key = HMAC(y, "/key-assist")              the reader

`GET /api/keys/<ID>` returns the salt and the envelope with `material: null`.
`POST /api/keys/<ID>/unlock` takes `x` and returns `y`, or refuses. The
server stores `HMAC(y, "/verify")` when the code is made, so it can tell a
wrong password from a right one, and it counts only the wrong ones: five per
key in fifteen minutes, kept in the key record so a restart does not reset
it. Once the window is full nothing is evaluated, a correct `x` included.
The site's own decoder goes through the same function, so `/api/decode` is
not a way round the count.

Five in fifteen minutes is 480 guesses a day. A 30-bit password then lasts
about 3,000 years on average, and more hardware does not change that.

**The code does not grow.** The suite is in the key record and in the tweak,
not on the wire; an S code is exactly as long as a K code (asserted in
`server/assist.test.mjs`).

Only HMAC-SHA256 and scrypt are used, so Python and C++ needed no new
primitive, and all three implementations are held to the same vectors
(`testdata/encrypt-vectors.json`, `assist`). A blinded exchange (an OPRF)
would hide `x` from the server too. It needs elliptic-curve arithmetic in
every implementation and was left for a later suite.

What it costs, and does not do:

- The reader needs the network at every read. The fetch-free form cannot have
  this protection.
- Anyone holding the code can type five wrong passwords and lock its owner
  out for fifteen minutes. That is why it is a delay and not destruction.
- The server sees `x`. A remote reader sends it neither the password nor the
  content; the site's own decoder sends both, as it always has.
- Someone who steals the key store and has the code can guess offline again.
  It protects against the holder of the paper, not against the operator.
- It is the one suite that can tell a wrong password from a damaged code.

On the site the choice "can be revoked later" now makes S instead of K. K is
still read and can still be made from the command line.

**Generated passwords are 16 characters, up from 13.** That is 79 bits against
64, about 30,000 times the offline search, and nothing in the code. It
matters for F, L, K and P, where offline guessing remains possible. Codes
already printed keep their passwords; length is not checked on the way in.

## What comes next, in order

1. ~~Grammar tests locking the current payload format **before** it is
   touched.~~ **Done** — 137 vectors across three modules.
2. ~~The v2 data model, read-only: content-addressed dictionaries and schemas,
   a resolver, and signatures rebuilt so automatic selection works again.~~
   **Done** — 51 profiles minted, resolver and content-addressed dictionary
   route live, selection working again at 86 % recall@16.
3. Wiring the transform layer into the server, which is what makes the 30
   `json-shape-v1` profiles left out of v2 usable there — and which must be preceded by retraining them
   against `json-shape-v2`, since v1's bytes cannot be reproduced in
   JavaScript.
4. ~~Encryption on the wire: key records, the two key modes, and the clinical
   suite.~~ **Done for the zero-growth suites** — `HZ1:E` carries them, three
   suites ship, and the site can turn encryption and a password on. The
   clinical suite with an RSA signature remains, as does key caching in the
   decoders, without which the server sees every read.
5. Raising the dictionary cap, which E16 prices at a median 9.8 % for 18.86 MB, or 1.9 % for 1.99 MB under the sizing policy, and which
   needs no format change at all.
6. Usage accounting, so "fetch the most common profiles" has an input. Nothing
   records which profile is used today.
7. Contribution mode — with the k-contributor filter in the same commit as the
   upload endpoint, never after it. A byte sequence may enter a published
   dictionary only if at least five independent contributors sent it, because
   the published artefact *is* the training bytes.
8. ~~The learning loop and its generality gate.~~ **Built and running**; see
   above. It needs contributed traffic before it can find anything, which
   makes item 7 its precondition rather than its successor.

Items 7 and 8 are where the real risk lies, and both are governed by the same
principle the measurements kept teaching: an artefact that looks spectacular on
the data it was fitted to is not a result.

---

## The site keeps a log, 5 December

A photo of a code would not decode on the site, and there was nothing to look
at afterwards: the service logged its own start and stop, the proxy logged
nothing for this host, and reading a QR image happens in the browser, so a
failed read never reached the server at all.

The server now writes one line per request, with what an encode or a decode
did and why it failed. The scanner page reports every read — the image's size,
how many attempts, which enhancement found the code, or that none did — and
any page reports a script error. `/log` shows a day at a time with
filters, counts and the most common errors, to everyone the gate has let in.
Key ids are shown to an admin only, since a key id is enough to revoke a key,
and an invite link's token is never written.

What it holds was decided before what it shows: no payload, no password, no
cookie, no address. A test asserts that a password and a document sent through
the server appear nowhere in the file. The log does record that a decode
happened, how long the code was and which profile it used, which the server
did not record before; two sentences that said it logged nothing are
corrected.

**Not covered:** the image itself is not kept, so a read that fails can be
described (size, format, attempts) but not replayed. The log is local to the
machine and unsigned.

---

## The whole matrix in one unit, 5 December

E12 had the structure layers in QR characters and the codecs in bytes, and
neither kept the original size. E22 runs every codec against every structure
with and without a dictionary, on the same 84 held-out FHIR documents, in
bytes. It reproduces E12's cells exactly where they overlap.

Three things it shows that the earlier tables could not:

- **The earlier baseline included whitespace.** A third of each document is
  whitespace (minifying alone saves 34.6 %), and E10, E12 and E13 measured
  their structure layers against the published file. With Brotli and a
  dictionary, minified JSON is 212 B and `json-shape-v1` is 224 B; minified is
  smaller in 66 of 84 documents and 3.0 % smaller in total.
- **zlib is 1.0 % behind Brotli at the median of as-file documents and 13.6 %
  behind in total bytes on minified ones.** The median hid the larger
  documents.
- **Zstandard's checksum and dictionary id are 4 bytes**, so its container
  does not explain its deficit.

**Carried into the headline tables on 7 December.** The site, the paper and
the table at the top of this report now state every dimension against minified
JSON. E20 found the transform about 2 % ahead on the catalogue's own examples,
so the sign for the shipped profiles is not settled; its size, a few per cent
either way, is.

---

## Large payloads, and five expectations checked, 7 December

E22 stops at 60 kB. E23 measures 178 real FHIR JSON files of 60 kB to 30 MB
and bundles assembled up to 1 MB, against five expectations in Nilsson's
working paper on zlib for FHIR (doi:10.5281/zenodo.24584625), which states
them without measurements.

- **zlib alone saves 88.4 %** of large minified FHIR JSON. The paper assumed
  80 %; that holds only below about 10 kB.
- **The 32 KiB window does lose matches.** On the 17 real files of 0.5 MB and
  more, a 16 MiB window halves Brotli's output, 7.54 MB to 3.75 MB. zlib -9
  gives 9.14 MB.
- **The paper's 21-string token table makes zlib's output 1.2 % smaller**, not
  the 31.6 % projected. Its strings cover 8.7 % of a 1 MB Observation bundle,
  not 55 %. A table of 255 strings derived from training documents gives 14 to
  30 % on assembled bundles and 6.7 % on the real files.
- **A dictionary is worth a constant 0.7 to 1.4 kB.** That is 62.1 % at 8 kB,
  36.5 % at 33 kB and 1.0 % at 1 MB. "Up to 42 %" holds below about 25 kB.
- **Tokenising first is slower end to end**, by 31 to 41 % with the paper's
  table. zlib's own time does fall, by up to 44 % with the derived table; the
  token pass costs more than it returns unless it runs above roughly 94 to
  185 MB/s, which was not tested with a compiled matcher.

Assembled bundles repeat their resources once they run out of distinct ones.
The claims above rest on the sizes where every resource is distinct and on the
real files, which are mostly Questionnaires and definitional bundles, not
patient records.

---

## A third codec, and what a dictionary is actually worth, 11 December

E24 measures [DaVinci](https://github.com/hugowikstrom/davinci), a
context-mixing codec, as a third codec letter `D`, on 29 `testdata/`
documents against all 82 catalogue dictionaries. Dictionary selection is left
to brotli: for each document the dictionary used is the one brotli does best
with, which is the incumbent's own best case.

The interesting result is not the headline but the pair of columns behind it.

| set | docs | brotli | DaVinci | brotli + dict | DaVinci + dict | |
|---|---|---|---|---|---|---|
| `catalogue` | 11 | 6 367 | 6 574 | 6 069 | 5 321 | **−12.3 %** |
| `holdout` | 15 | 7 392 | 7 853 | 6 814 | 5 958 | **−12.6 %** |
| `wild` | 3 | 30 358 | 26 042 | 30 284 | 25 975 | **−14.2 %** |

- **Cold, DaVinci is worse than brotli** on short documents, +3.3 % and
  +6.2 %. A context-mixing model has learned almost nothing at 700 bytes.
- **The dictionary is worth −21.8 % to it and −6.4 % to brotli**, three and a
  half times as much. Every codec hZqr has measured until now uses a
  dictionary as an LZ prefix — match *sources*. DaVinci has no LZ layer, so
  its dictionary runs the whole model over the dictionary bytes without
  coding them, warming every context table, both match indices, the word
  model and all five mixers. That is the difference the two columns measure,
  and it is why this is the one domain where it matters most: a CM codec pays
  its whole cost at the start of a stream, and a QR payload is almost all
  start.
- **19 of 26 short documents land on a strictly smaller QR version.**
  `product-specs-de` goes from version 12 to 9.
- **Two get bigger**, and are named rather than averaged away:
  `contract-nda-en` 21 → 23 and `shipping-customs-en` 10 → 11. Both have
  dictionaries holding near-duplicate text, which an LZ match copies for
  almost nothing. Free choice among all 82 dictionaries fixes neither.
- **The level does nothing** at these sizes: levels 1–9 are byte-identical,
  because the tables are capped by the input. So the letter can pin a model
  set without also pinning a level.
- **The cost is the dictionary, not the payload**: ~130 ms each way, of which
  the payload is ~5 ms. Fine per code, too slow inside automatic profile
  selection — score the shortlist with brotli, pack the winner with D.

`D` is in no catalogue profile. When this was measured it was also reachable
only from the Python tool; since E27 the server, the C++ tool and the Android
app build the same DaVinci source (`codecs/davinci/`), and the web pages read
`D` through the server. The letter pins **model set 2** and every
implementation asks the build and refuses a mismatch, because a context-mixing stream
is decodable only by the exact model stack that produced it and a printed code
has to decode forever — the discipline the dictionaries are already under.

Found on the way, in DaVinci rather than here: a framed stream that declared
its length unknown and a block of 4 GiB ran until it was killed. Fixed there.

## A coder with the dictionary built in (E26, E27)

Aurgus is a context-mixing coder for one document of at most 8 kB: a
JSON/XML/line parser supplies context without rewriting a byte, and 518 kB of
general prior is compiled in. It takes no profile and no schema. E27 crosses
it with the other three codecs, on 15 held-out documents of hZqr's kind and
on 275 system files nothing here was built for:

| bytes | holdout (16 053) | system files (465 100) |
|---|---:|---:|
| zstd -19 | 8 383 | 167 145 |
| brotli -q 11 | 7 392 | 139 401 |
| brotli + best catalogue profile | 6 814 | 135 190 |
| DaVinci + the same profile | 5 958 | 125 050 |
| brotli + Aurgus's prior as a dictionary | 5 958 | 140 132 |
| DaVinci + Aurgus's prior | 4 711 | 127 822 |
| **Aurgus** (codec `A`) | **3 869** | **109 183** |

- **Smallest on 15 of 15 and 262 of 275**, and 4.4 QR versions lower at the
  mean on the holdout than the best text code the catalogue gives.
- **Most of it is the prior.** One general prior beats the per-type profile
  for every codec on hZqr's documents. On foreign files it stops helping
  brotli and still gives both context mixers 18 %.
- **The structure transform makes Aurgus 47 % larger** (3 869 → 5 699).
- **Cost:** 76 ms and 52 MB per code after an 11-second one-off per machine;
  brotli takes 5 ms. DaVinci with the same prior takes 3.4 s per code.
- **A context mixer accepts wrong passwords**: 18 of 180 with A before a
  two-byte check was added for A and D under encryption.

The parser without the prior, in a general coder, is **Argus** (E28): 6.5 %
under DaVinci on 125 structured files it never saw, exactly DaVinci's bytes
on binary data, 1.4 to 1.5 times its time. It is in hz and hzvideo, not in
hZqr, which never sees a document that large.

A QR code can also carry the bytes directly (`--binary`, one marker byte and
no Base45): 0.2 to 0.4 versions at the mean, readable only by a scanner that
hands over bytes.

---

## Argus is not Aurgus's replacement, 18 December (E29)

hyperZip gained a codec this month — **Argus**, which is Aurgus's parser and
column predictor grafted onto DaVinci's model stack, with a CSV parser added
and no prior. It sits one rung above DaVinci there and earns it
([E28](research/E28-argus-large/)). Since the parser was taken *from* here,
the obvious next thought was that hZqr should inherit the newer codec and
retire letter `A`.

[E29](research/E29-argus-at-qr-scale/) asked, over all 1000 documents of the
published catalogue (4 121 259 B raw, mean 4 121 B), with every stream
decoded again and compared — 3000 round trips, no failures:

| | bytes | ratio | vs Aurgus |
|:--|--:|--:|--:|
| **Aurgus**, prior built in | **300 723** | **×13.70** | — |
| Argus, given Aurgus's own prior | 395 599 | ×10.42 | **+31.5 %** |
| Argus, cold | 694 071 | ×5.94 | +130.8 % |

Both Argus rows use the same 518 471 bytes Aurgus has compiled in, so the
middle row is model against model rather than prior against none.

**The answer is no, and not narrowly.** Two things in that table, and they
say the same thing E27 said from the other side. The prior closes three
quarters of the gap, which is prior knowledge deciding and the model coming
second — at four kilobytes that is the whole game. The 31.5 % that is left is
the tuning: Aurgus's tables are 22-18-16 in a 52.5 MB arena, Argus's ladder
reaches 512 MiB, and machinery sized for a 32 MiB shard has to be paid for in
the first kilobytes of a stream. E28's files amortise that over hundreds of
kilobytes. A QR document never gets to.

So letter `A` stays Aurgus, `agz` stays Argus in hyperZip, and the two lines
are two specialisations of one idea rather than a codec and its successor.
What this does **not** settle is the reverse port — Argus's fourteen
structural models brought *down* into Aurgus's tables and prior. That would
be a new model set and a new letter, and it is the only version of "unify
them" still open.

---

## Where things live

| | |
|---|---|
| [`paper/hzqr-paper.md`](paper/hzqr-paper.md) | the argued version, with threats to validity |
| [`research/`](research/) | E01–E29, each stating what it does *not* show |
| [`codecs/`](codecs/) | DaVinci and Aurgus in source, and [`FORMAT.md`](codecs/FORMAT.md): the letters, the binary frame, the check under encryption |
| [`catalog/`](catalog/) | 81 dictionaries, 2.53 MB, and how they were chosen |
| [`catalog/v2/`](catalog/v2/) | the same dictionaries, content-addressed, 51 profiles |
| [`python/structure.py`](python/structure.py) | the transform registry and its conformance oracle |
| [`python/encrypt.py`](python/encrypt.py) | `hZqr-E1`, and the reasoning in its header comment |
| [`server/invite.mjs`](server/invite.mjs) | the access model, including what it deliberately does not do |
| [`man/`](man/) | `hzqr(1)`, `hzqr-cli(1)`, `hzqr-keys(1)` and `hzqr-invite(1)`, each with a CAVEATS section; rendered on the site as `/man-<name>.html` |
| [`public/invitation.md`](public/invitation.md) | what this does and does not do, for someone deciding whether to use it |
| [`scripts/test.sh`](scripts/test.sh) | everything, both languages |
