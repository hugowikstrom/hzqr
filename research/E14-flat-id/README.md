# E14 — What a flat 24-bit profile identifier costs

## Claim

Fixing the profile identifier at 24 bits costs **2.9 characters** on a median
payload and gives back **4 of the 22** QR-version improvements that an 8-bit
field would have bought. Nothing is made worse than the current format, and the
single-symbol ceiling still rises from 2,855 to 2,926 bytes.

The measurement exists because the width was about to be chosen by argument.
E08 had measured an 8-bit slot field moving 27 of 64 held-out documents to a
lower QR version; a 24-bit field must do worse, and if it did worse by enough
the width would be the wrong decision to make first.

## Method

No codec and no dictionary: this measures *framing only*. For each of 64
held-out payloads the character count is computed for five framings, and the
QR version each would need is obtained by asking `qrencode` and reading the
module count out of the PNG header — so the version boundaries are the real
ones and not a table we typed.

Payloads span 29 B to 3,281 B, which includes sizes no single symbol can hold;
those contribute to the character medians and not to the version counts.

## Results

| framing | median chars | drops ≥ 1 QR version | makes one worse |
|---|--:|--:|--:|
| `HZ1:R<K><ID>:` + Base45 (today) | 326 | 0 | 0 |
| `HZ:` + 8-bit id, packed | 310 | 22 | 0 |
| `HZ:` + 16-bit id, packed | 312 | 22 | 0 |
| **`HZ:` + 24-bit id, packed** | **314** | **18** | **0** |
| `HZ2:` + 24-bit id, packed | 314 | 18 | 0 |

Header cost in characters:

| | |
|---|--:|
| today, profile form | 13.00 |
| today, packed form | 7.00 |
| `HZ:` + 24-bit id | 7.58 |

So the profile form **saves 5.4 characters** and the packed form **costs 0.6**.
The packed case is close to a wash and wins only through the 2.3 % that Base45
gives away on every body character.

Largest payload a version-40-L symbol holds:

| | |
|---|--:|
| today | 2,855 B |
| `HZ:` + 24-bit id | 2,926 B |

## What this buys that is not characters

The predecessor design (`research/E08-packed-base45/packed45.py`) carried a
variable-width header and therefore a loop over four candidate widths with two
interlocking tag-and-width checks. Widths 8, 32 and 40 are all congruent to
0 modulo 8, so for a given bit length several are arithmetically plausible and
a decoder must cross-check the tag against the width to choose. Without that
check a reserved payload decodes as a dictionary that does not exist — and it
does so **silently**, producing bytes rather than an error.

One fixed width leaves a single modulo check and no ambiguity. That is what the
characters are being spent on, in four implementations that each have to get it
right independently.

## What this does not show

- **Nothing about compression.** Every figure is framing. The payload bytes are
  identical across all five rows.
- **Not an optimum.** 24 bits was the width proposed; 16 bits measures two
  characters cheaper with the same 22 drops, and whether 24 bits of identifier
  space is needed is a governance question, not one this experiment answers.
- **The `HZ2:` row is indistinguishable from `HZ:`** at this precision, so the
  marker length was chosen on grounds of unambiguous generation-detection
  rather than on size.
- **Version counts, not scan reliability.** A lower QR version is smaller
  modules for a fixed printed size or a smaller print for fixed modules. Which
  of those a reader benefits from is not measured here.

## Reproduction

    python3 research/E14-flat-id/measure.py

Needs `qrencode` on the path. Nothing else.
