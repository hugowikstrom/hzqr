# E29 — Argus at QR scale: hZqr keeps Aurgus

**Baseline:** Aurgus as shipped, codec letter `A`, model set 1.
**Unit:** bytes of the codec's own stream, headers included.
**Answer: no. Aurgus stays. Argus is 31.5 % larger on the same prior.**

## The question

[E28](../E28-argus-large/) showed that Argus — Aurgus's parser and column
predictor grafted onto DaVinci's model stack, with a CSV parser added and no
prior — earns its place on files of any size, and hyperZip now reaches for it
one rung above DaVinci. Argus is the newer codec, the parser is the same
idea, and the obvious next thought is that hZqr should inherit it and retire
the older one.

It should not, and the margin is not close.

## Method

`measure.py`, over all **1000 documents** of `catalog/documents`
(4 121 259 B raw, mean 4 121 B, none above Aurgus's documented 8192-byte
ceiling). Three conditions, the same ones [E27](../E27-codec-matrix/) used,
because the whole hZqr thesis is that at this scale prior knowledge decides
and the model is secondary:

| | |
|---|---|
| `cold` | Argus with no dictionary at all |
| `prior` | Argus primed with **Aurgus's own 518 471 bytes**, flattened out of `aurgus_prior.c` |
| `aurgus` | Aurgus as shipped, the same prior compiled in |

The prior is the same bytes in both rows on purpose: this is model against
model, not prior against none. Argus is upstream `argus raw` / `unraw`, the
unframed verbs, so neither side is charged for a container the other does not
have. **Every stream is decoded again and compared with the document** — 3000
round trips, zero failures, nothing excluded.

## Result

| | bytes | ratio | vs Aurgus |
|:--|--:|--:|--:|
| **Aurgus**, prior built in | **300 723** | **×13.70** | — |
| Argus, same prior | 395 599 | ×10.42 | **+31.5 %** |
| Argus, cold | 694 071 | ×5.94 | +130.8 % |

## What it means

**The prior is worth more than the model, by a wide margin.** Handing Argus
Aurgus's prior takes it from +130.8 % to +31.5 % — the dictionary closes
three quarters of the gap. That is E27's finding again, from the other
direction: at four kilobytes the question is what the coder already knows,
not how well it mixes.

**And the remaining 31.5 % is the tuning, which points the other way.**
Aurgus's tables are 22-18-16 against Argus's level-scaled ladder, and its
arena is 52.5 MB against a ceiling of 512 MiB. Argus's machinery is sized for
32 MiB shards and has to be *paid for* in the first few kilobytes of a
stream — a cost E28's files amortise over hundreds of kilobytes and a QR
document never gets to amortise at all. Argus is not a worse codec here; it
is a codec for a different size of problem, and 4 121 bytes is not that size.

So the two lines stay separate, and that is a result rather than inertia:

* **hZqr keeps `A` = Aurgus.** Swapping in Argus would make every code in the
  catalogue about a third bigger, which is versions on a scanner's screen.
* **hyperZip keeps `agz` = Argus.** Aurgus cannot take its place there: an
  8192-byte ceiling and one compiled-in prior do not address a 192 MiB block.
* **The shared part travelled the right way already.** Argus's `parser.h`
  credits Aurgus as its source, and E28 is the measurement that the parser
  survives the journey. Nothing further needs to move.

## What this does not show

Not whether Argus's **fourteen structural models** would help Aurgus if they
were ported *down* into its tables and its prior — the reverse direction, and
untested. That would be a new Aurgus model set and a new codec letter, and it
is the only version of "unify the lines" this measurement leaves open.

Not anything about documents over 8192 bytes, where Aurgus does not compete;
see [E23](../E23-large-bundles/) and E28.
