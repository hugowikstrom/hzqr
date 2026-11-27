# E06 — the HZ1 header, and what a tighter form of it buys

**Status:** complete (design + measurement; not implemented).
**Date:** 2026-11-27.

This is a second, compact **form of the HZ1 header** — not a new format
generation. Same grammar family, same name, same version; the long form stays
valid forever and both decode under HZ1.

## The header today

```
HZ1:R<K><ID>[.<V>]:<Base45>      13 characters before the payload
HZ1:P<K>:<Base45>                 7 characters
```

QR alphanumeric mode costs 5.5 bits per character, so the profile header is
**71.5 bits**, the equivalent of 8.9 payload bytes. What it carries:

| field | values needed | bits |
|---|---:|---:|
| format version | a few | 2 |
| payload type | 4 | 2 |
| codec | 2 | 1 |
| profile id | 1000 | 10 |
| dictionary version | usually 1 | 3 |
| | | **18** |

**18 bits of information in 71.5 bits of header — 25 % efficient.**

And it is not evenly distributed. Measured over E02's 64 held-out documents, the
header is 4.0 % of the printed string at the median but **22.8 %** at worst, and
over 10 % on 10 of 64 documents. It costs the most on the smallest payloads,
which is exactly where hzQR is strongest.

## The compact form

The marker is `HZ`, followed by **two QR-alphanumeric characters**. That pair
carries 45² = 2025 values — 10.98 bits — and costs 11.0 QR bits whatever is put
in it. The field layout therefore spends all eleven:

```
HZ <2 chars> <Base45>

   4 bits  format version    1 today; 16 available
   1 bit   private flag      0 = fixed slot, 1 = a serial follows
   6 bits  dictionary slot   0..63; 50 used, 13 spare, 63 = no dictionary
```

Three things fell out of writing it down.

**Bits are not the unit the symbol charges in.** A layout of 4 + 5 = 9 bits and
one of 4 + 1 + 6 = 11 bits cost exactly the same: two characters. QR
alphanumeric mode bills 5.5 bits per character and only whole characters can be
sent, so nine bits buys eleven bits' worth of space and wastes two. Spending
the spare bit on the dictionary field is free, and it is not free in payload
terms — from E05's K-curve:

| field width | dictionaries | median payload |
|---:|---:|---:|
| 4 bits | 16 | 403 B |
| **5 bits** | **32** | **346 B** |
| **6 bits** | **64** | **330 B** |
| 7 bits | 128 | 330 B |

**5 → 6 bits is 4.6 % off the median payload for a bit that was already paid
for.** 7 bits buys nothing: E05's greedy selection ran dry at 71 dictionaries
and the last of those improve nothing measurable.

**Packing the header into the payload is worse than writing characters.** Nine
header bits prepended to the compressed bytes need 2 bytes, which Base45 turns
into 3 characters = 16.5 QR bits. The same nine bits as two alphanumeric
characters cost 11.0. Writing the header as characters is **33 % cheaper** than
folding it into the stream — the opposite of the intuition that binary packing
must be denser.

**The codec does not deserve a bit.** The compact form is brotli-only. E02
measured brotli 30 % smaller than zstd on FHIR, and the framing section below
finds zstd carrying a redundant 4-byte magic; a bit spent on reaching the worse
codec could not repay itself. zstd payloads keep using the long form.

### Telling the two forms apart

Both forms begin `HZ`, so a decoder needs an unambiguous test. The naive one is
nearly right and quietly broken: Base45's alphabet (RFC 9285) **includes `:`**,
so a compact payload whose two header characters happened to be `1` and `:`
would reproduce the literal string `HZ1:` and be misread as the long form.

Reserving that single value — **89**, of 2025 — makes the test exact:

```
text.startswith("HZ1:")  ->  long form, 13-character grammar
text.startswith("HZ")    ->  compact form, 4-character grammar
```

The slots occupy values 128–177, so the reservation costs nothing at all. It is
still not optional: without it the two forms are ambiguous on a payload that
will eventually occur.

### The marker is a priced choice

| marker | total header | drops ≥1 QR version | header share, median |
|---|---:|---:|---:|
| `H` | 3 | 19/64 | 0.9 % |
| **`HZ`** | **4** | **14/64** | **1.3 %** |
| `HZ1:` | 6 | 9/64 | 1.9 % |
| today | 13 | — | 4.0 % |

Each marker character costs 5.5 QR bits and buys recognisability — a longer
magic is easier for a generic scanner to spot and harder to collide with
arbitrary text. `HZ` is the middle choice and the one implemented.

## What it buys, measured

QR versions are measured with `qrencode -l L -s 1 -m 0` and read back from the
PNG width, not computed from the capacity tables.

| | median share | worst | over 10 % |
|---|---:|---:|---:|
| today, 13 characters | 4.0 % | 22.8 % | 10/64 |
| compact, 4 characters | **1.3 %** | **8.3 %** | **0/64** |

The saving is 9 characters = 49.5 QR bits = 6.2 payload bytes equivalent.
Because QR versions are quantised, that crosses a boundary often:

**14 of E02's 64 held-out documents drop at least one QR version.**

A version is not cosmetic. One version down is 4 fewer modules per side, so at
the same printed size every module is larger, and the scan succeeds from
further away, in worse light, on a worse camera. Where the boundaries fall:

| payload | today | compact |
|---:|---:|---:|
| 70 B | v5 | **v4** |
| 100 B | v6 | **v5** |
| 180 B | v9 | **v8** |
| 220 B | v10 | **v9** |
| 260 B | v11 | **v10** |
| 350 B | v13 | **v12** |
| 500 B | v16 | **v15** |
| 2000 B | v34 | **v33** |

At the very top end the gain is negligible — the largest payload that fits in a
single version 40-L code goes from 2855 B to 2861 B, 6 bytes. This is a
small-payload optimisation, and that is the right place for it.

## A second, independent saving: codec framing

Measured on a 3 kB document against a 32 kB dictionary:

| | bytes | framing |
|---|---:|---|
| brotli -q11 | 689 | no magic number, nothing to strip |
| zstd -19 | 794 | 4-byte magic `28 B5 2F FD`, strippable |

The HZ1 header already states which codec produced the stream, so zstd's magic
number is redundant by construction. Four bytes is **13.8 % of a 29-byte
payload** and 1.9 % of a 208-byte one. (`--no-dictID` changes nothing here: a
raw prefix dictionary carries no dictionary id to begin with.)

Brotli has no equivalent waste, which is a third independent reason to keep it
as the default — E02 measured it 30 % smaller than zstd on FHIR.

## Private dictionaries: a 31-bit serial, written as a varint

A standard library only works if anyone can train their own dictionary
alongside it. The private flag in the header says one follows; the question is
how to write it.

**Fixed width.** A 31-bit serial is 2,147,483,648 ids with no allocation
authority, no tiers and nothing to renumber. At 5.5 bits per character it needs
`ceil(31/5.5)` = **6 characters**, always — 10 in total.

**The same 31-bit serial as a base-45 varint.** Two of the spare header values
say how many characters follow, so a serial is written in as few as it needs.
Early serials are short; the address space is unchanged.

| | serial range | total header |
|---|---|---:|
| standard dictionary | slot 0–49 | **4** |
| private | 45 – 2,069 | 6 |
| private | 2,070 – 93,194 | 7 |
| private | 93,195 – 4,193,819 | 8 |
| private | 4,193,820 – 188,721,944 | 9 |
| private | beyond, to 2³¹ | 10 |
| private, fixed width | any 31-bit value | 10 |
| today | any profile | 13 |

Six base-45 characters reach 8,492,487,569, well past 2³¹, so a varint serial
never costs more than the fixed-width form would have. It is therefore never
worse and usually much better: the **first two thousand private dictionaries
cost 6 characters instead of 10**.

The two ideas compose rather than compete. The serial stays flat and
first-come-first-served — nobody decides who deserves a short id, the registry
just counts — and the encoding makes early registration cheaper by itself.

## What this experiment does not show

- **Nothing is implemented.** These are measured properties of a proposed
  encoding, not of working code. The encoder, all three decoders and the
  catalogue id mapping would have to change together, and the `HZ1:` prefix test
  would have to land in every decoder before any compact code is printed.
- **The slot field is 6 bits, so the catalogue can never exceed 64** without a
  format version bump. E05 found the gain curve saturating near 50 and running
  dry at 71, so 64 holds with margin — but it is a hard ceiling, not a soft
  one, and 14 of the 64 slots are already the entire reserve.
- **ECC level L only.** The version boundaries move at M, Q and H; the character
  saving does not, so the count of documents that drop a version would differ.
- **Scanner compatibility of a one-character marker is unmeasured**, and it is
  the one place where the cheap choice carries a real risk. hzQR has scan
  telemetry; that is where the question should be settled, not here.
- The 14/64 figure, and the marker table's 19/64 and 9/64, are specific to
  E02's payload-size distribution. A
  corpus of mostly large documents would see almost no version changes; one of
  mostly small documents would see more.

## Reproduction

```sh
python3 research/E06-header/header.py     # needs qrencode; reads E02's results.json
```
