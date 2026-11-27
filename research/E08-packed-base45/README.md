# E08 — the header as bits in the payload, and the profile id as a tree

**Status:** designed, implemented, round-trip verified. Not wired into the server.
**Date:** 2026-11-27.

Two changes that turned out to be the same change: stop spending whole
characters on the header, and stop spending any of them on things the
catalogue already knows.

## 1. The version field does not belong in the payload

The format version is a property of the **dictionary**, not of the code that
names it. Slot 23's catalogue entry already says which grammar built it, what
codec it uses and which dictionary version it is. Transmitting four version
bits in every payload re-states what the decoder looks up anyway.

Removing them matters more than the four bits suggest, because of where the
character boundary falls:

| header contents | bits | characters |
|---|---:|---:|
| 4 version + 6 slot | 10 | **2** |
| 6 slot alone | 6 | **2** |
| **slot, ≤ 44 values** | **5.46** | **1** |

Four bits freed is worth nothing on its own — 6 bits still needs two
characters. The win only appears when the whole header drops below one
character's worth of information, 44 values. In-band versioning does not
disappear; it becomes one reserved value in the tree below.

## 2. The escape values, and what lives behind them

The slot field is `SLOT_BITS` wide and its **top four values are escapes**:

| value | name | what follows | addresses | header bits | extra characters on a 208 B payload |
|---:|---|---|---:|---:|---:|
| 0–251 | — | nothing | 252 fixed dictionaries | 8 | — |
| 252 | `ESC_14` | a 14-bit field | see below | 22 | **+3** |
| 253 | `ESC_24` | a 24-bit serial | 16,777,216 | 32 | +4 |
| 254 | `ESC_32` | a 32-bit serial | 4,294,967,296 | 40 | +6 |
| 255 | `RESERVED` | — | spare escape, undefined | — | — |

Inside `ESC_14` the **first 256 values are themselves reserved** — sub-escapes
for functions not yet defined. Private serials there therefore start at 256 and
run to 16,383: **16,128 private dictionaries at the cheapest tier**, with a
256-wide namespace held back for whatever the format turns out to need.

Fixed widths rather than a varint, because in the packed form bits are the unit
actually charged: a 14-bit field costs exactly 14 bits, with no character
rounding to absorb it. A registry handing out low numbers first gives early
private dictionaries a shorter code by itself. `ESC_24` and `ESC_32` are
reserve more than they are tiers — 16,128 cheap serials is a long way from
running out. The three defined escapes run contiguously by width, and the
spare sits at the very top of the field, where the next thing to need a door
will find it.

A decoder must refuse slot 255, and refuse any slot ≥ 252 read as a fixed
dictionary. Without that check a `RESERVED` payload decodes as dictionary
number 255, which does not exist — silently, with no error. The test suite
asserts the refusal.

Against today's 13-character header plus Base45, a 208-byte payload is 325
characters. With a fixed slot it is 307; with a 32-bit private serial, 313.

### An accident worth keeping

`ESC_14` makes the header 22 bits, and **22 ≡ 6 (mod 8)**. It is therefore the
one escape a decoder can identify from the total bit length alone. The fixed
slot (8 bits), `ESC_24` (32) and `ESC_32` (40) are all ≡ 0 (mod 8), so for any
given total length they stay arithmetically indistinguishable and need the tag
checks below. Dropping the 16-bit tier for a 14-bit one cost nothing — 16 bits
would have been 24 header bits, ≡ 0 again — and bought this.

### The slot budget

Four escapes cost four slots:

| `SLOT_BITS` | fixed dictionaries | header | characters |
|---:|---:|---:|---:|
| 6 | 60 | 6 bits | 1.10 |
| 7 | 124 | 7 bits | 1.28 |
| **8** | **252** | 8 bits | 1.47 |

E05's ceiling test measured JSON earning 139 dictionaries and the non-JSON
corpus 56 — 146 between them at the 99 % mark. **6 bits no longer fits the
catalogue that exists** (63 dictionaries against 60 fixed slots), and 7 bits
does not fit what the measurements say is worth shipping. The implementation
uses 8.

Widening the field costs 0.37 characters, once, and nothing else: in the packed
form the header shares the payload's rounding rather than paying its own.

### The decoding trap this exposed

The decoder recovers the payload length from `bit_length` alone, with no length
field — so it must work out how wide the header was. Header widths 8, 32 and 40
are **all ≡ 0 (mod 8)**, so for any total bit length they are all
arithmetically plausible and the naive loop picks the wrong one.

Two checks resolve it, and both are necessary:

1. the slot tag must agree with the width tried — an escape tag may only be
   read at an escape width, a fixed slot only at `SLOT_BITS`;
2. the tag must name *that* width — `ESC_32` read at a 24-bit width is rejected.

Only `ESC_14` is unambiguous on arithmetic alone. The test suite covers every
tier at its lowest legal serial, the next one, and 2^bits − 1, precisely
because this is where a plausible-looking implementation decodes silently
wrong rather than failing. It also asserts that serials 0–255 are refused.

## 3. The payload: Base45 wastes 2.9 % of every character

Base45 (RFC 9285) is a byte codec: 2 bytes → 3 characters, so it carries
16/3 = 5.3333 bits per character into a slot that holds log2(45) = 5.4919.

A direct radix conversion of the whole bit string wastes nothing but the final
partial character, and the header stops being characters at all — it becomes
leading bits of the same integer, sharing the rounding with the payload instead
of paying its own.

```
value = 1 << (H + 8N) | header << 8N | int(payload)
         ^ sentinel, so leading zero bytes survive the round trip
```

The sentinel sits above the header, so `bit_length` is exactly `H + 8N + 1` and
the decoder recovers `N = (bit_length - 1 - H) / 8` with no length field.

### The space problem, found by building it

QR's alphanumeric table has a space at index 36. In a radix encoding the
leading digit is not under our control, and **a leading or trailing space does
not survive copy-paste, trimming, or a scanner that strips whitespace**. The
same bug was already live in the first catalogue build: slot 17 and slot 62 had
a space in their header.

Dropping the space gives a 44-symbol alphabet at log2(44) = 5.4594 bits — it
costs **0.59 %** and removes the failure mode entirely. Everything below uses
44 symbols.

## What it all comes to

Medians over E02's 64 held-out documents, QR versions measured with `qrencode`:

| form | median characters | vs today | drops ≥1 QR version | v40-L ceiling |
|---|---:|---:|---:|---:|
| today, `HZ1:R<K><ID>:` + Base45 | 326 | — | — | 2855 B |
| `HZ` + 2 characters + Base45 | 317 | −2.8 % | 14/64 | 2861 B |
| 1-character tree header + Base45 | 314 | −3.7 % | 20/64 | 2863 B |
| **tree header, packed base-44** | **307** | **−5.8 %** | **27/64** | **2930 B** |

The packed form moves 27 of 64 documents down a QR version and lifts the
single-symbol ceiling by 75 bytes. Most of that is not the header — it is the
2.3 % that Base45 was giving away on every character of the payload.

## Verification

`packed45.py` round-trips 168 cases: real payloads from the real catalogue
(24 documents × 6 dictionaries), plus adversarial ones — empty, a single zero
byte, 40 zero bytes, leading zeros, all 256 byte values, 99 × 0xFF — at slots
0, 49, 62 and 63. 0 failures.

```sh
python3 research/E08-packed-base45/packed45.py
```

## What this does not show

- **Not wired in.** The encoder, all three decoders, the scanner and the
  catalogue id mapping would have to change together, and no printed code may
  use the packed form until every decoder understands it.
- **It is not RFC 9285 any more.** No off-the-shelf Base45 decoder reads the
  packed form. hzQR gave up an interoperable, specified encoding — the one the
  EU covid certificate uses — for 2.3 %. That is a real cost and it is not a
  size question.
- **Bignum, not streaming.** Radix conversion over the whole payload is O(n²)
  and needs the complete string. Irrelevant for QR payloads under ~3 kB, which
  are always read whole; not irrelevant above that.
- **The 1.05-character expectation is E05's corpus.** It holds exactly as long
  as the greedy utility order holds, and that order was fitted on documents
  70 % of which are FHIR.
- **Removing in-band version bits is a one-way door.** If a future grammar
  cannot be distinguished by a reserved tree value, old decoders will
  mis-parse rather than refuse. The reserved value must be allocated before the
  first packed code is printed, not after.
