# E12 — the dimensions of packing, crossed

**Status:** complete. **Date:** 2026-11-27.
84 held-out documents across 28 FHIR resource types, three documents per type
never seen by any dictionary or schema. Unit: QR characters at ECC level L,
versions read back from the rendered symbol.

## Design

| dimension | levels |
|---|---|
| structure | plain · keys-dropped · typed by inferred schema |
| dictionary | none · one trained on the same arrangement |
| alphabet | Base45 (RFC 9285) · packed base-44 (E08) |

Every arrangement gets a dictionary trained on **itself**, per resource type,
from training documents only. Measuring a transformed document against a
dictionary built from untransformed ones is a test of mismatched pairing, not
of the transform — E10 made that mistake and it inverted the conclusion.

The typed layer encodes constants as nothing, enums as an index, booleans as a
bit, integers and 2-decimals as varints, ISO datetimes as epoch minutes and
UUIDs as 16 bytes. A held-out value that violates the inference pays an escape
byte and falls back to a literal, so the inference's mistakes are charged.

## The cells

| structure | dictionary | Base45 | packed b44 | QR version |
|---|---|--:|--:|--:|
| plain | none | 1112 | 1084 | 19 |
| plain | own | 350 | 339 | 10 |
| keys-dropped | none | 714 | 695 | 15 |
| **keys-dropped** | **own** | 286 | **278** | **8** |
| typed | none | 605 | 588 | 13 |
| typed | own | 300 | 292 | 9 |

## Main effects

Each measured with the other dimensions at their best:

| dimension | from | to | effect |
|---|--:|--:|--:|
| dictionary | 1084 | 339 | **68.7 %** |
| structure | 1084 | 588 | 45.7 % |
| alphabet | 350 | 339 | 3.0 % |

## The interaction, which is the finding

| structure layer | alone | on top of the dictionary | already collected |
|---|--:|--:|--:|
| keys-dropped | 35.9 % | **18.1 %** | 49 % |
| typed | 45.7 % | **14.0 %** | **69 %** |

**The better a structure layer performs alone, the more of its work the
dictionary has already done.** Typing the values beats merely dropping the
names by ten points when there is no dictionary — 45.7 % against 35.9 % — and
loses to it by four points when there is one: 14.0 % against 18.1 %. Sixty-nine
per cent of what the typed layer achieves is already in the dictionary by the
time it runs.

The mechanism is not mysterious. A dictionary is shared prior knowledge about
the bytes; a schema is shared prior knowledge about the structure; and in a
document whose structure *is* repeated bytes, these are two descriptions of the
same redundancy. Worse, the typed layer actively damages the dictionary: by
replacing enum strings with indices and constants with nothing, it removes
precisely the byte sequences the dictionary was built from, so the literal tail
that remains compresses against a weaker match set.

## What this says to do

**Build the simple layer, not the clever one.** With a dictionary present,
`keys-dropped` — do not transmit field names, nothing else — is the best cell
in the table at 278 characters and QR version 8. The elaborate typed encoding
hzQR's declarative schema types were designed for is measurably worse in
combination, and it is far more work to implement, specify and version.

The three dimensions in order: the dictionary is worth 68.7 %, the structure
layer 18.1 % on top of it, and the alphabet 3.0 %. They are not additive and
should never be quoted as if they were.

## What this experiment does not show

- **FHIR only**, and one corpus. FHIR is 60 % free-text string paths by count
  (5,340 of 10,914), which is exactly the material a typed layer cannot help
  with. A family of numeric telemetry would plausibly invert the typed-versus-
  keys-dropped result, and that case is untested.
- **The structure layers are proxies.** They bound what a codec could reach;
  they do not decode. A working implementation pays for reconstructing field
  order and absent fields, which these do not.
- **One dictionary per resource type**, trained on 7+ documents. The shipped
  catalogue selects from a shared library instead, which is a different and
  harder problem.
- **Codec and error-correction level are held fixed** at Brotli -q11 and L.
  E09 measured the codec dimension separately (Brotli 10.1 % ahead of
  Zstandard); ECC is untested.

## Reproduction

```sh
python3 research/E12-dimensions/factorial.py <fhir-json-dir>
```

Needs `brotli` and `qrencode`.
