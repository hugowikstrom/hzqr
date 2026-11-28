#!/usr/bin/env python3
"""E16 — optimise the dictionary itself, with no format change.

The transform is worth a median of +0.8% (E15) because brotli already does
most of that work. So the remaining gains are not in another layer on top —
they are in the dictionary, which is worth 67.5% and which nobody has tuned.

A brotli raw dictionary is an LZ PREFIX: back-reference distances are measured
from the start of the data, so material at the END of the dictionary is the
cheapest to point at. The current builder fills it round-robin by ascending
document size, which is an arbitrary order that was never measured. Four
things are tested here, all free — no format change, no new transform, the
same bytes available to the same codec:

  order      where in the dictionary the material sits
  size       32 kB against larger windows (brotli allows up to 110 kB here)
  content    whether filling with the most typical documents beats a spread
  dedup      whether removing repeated lines inside the dictionary frees room

    python3 research/E16-dictionary-layout/measure.py <fhir-json> <fhir-xml> <web>
"""
import collections, os, statistics, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))), "scripts"))
import catalog_lib as L

WORK = "/tmp/claude-1000/-home-hugo-hzqr/a2282dc3-21dd-4ee5-8ac6-b9b279c04247/scratchpad/e16"
os.makedirs(WORK, exist_ok=True)

def fill(blobs, cap, order):
    """Assemble a dictionary of at most `cap` bytes in a given order."""
    bs = [b for b in blobs if b]
    if order == "ascending":   bs = sorted(bs, key=len)
    elif order == "descending": bs = sorted(bs, key=len, reverse=True)
    elif order == "typical-last":
        # most typical = highest token overlap with the family as a whole,
        # placed at the END where back-references are cheapest
        vocab = collections.Counter()
        for b in bs: vocab.update(set(L.TOKEN.findall(b[:40000])))
        score = lambda b: sum(vocab[t] for t in set(L.TOKEN.findall(b[:40000])))
        bs = sorted(bs, key=score)
    elif order == "typical-first":
        vocab = collections.Counter()
        for b in bs: vocab.update(set(L.TOKEN.findall(b[:40000])))
        score = lambda b: sum(vocab[t] for t in set(L.TOKEN.findall(b[:40000])))
        bs = sorted(bs, key=score, reverse=True)
    parts, total, i = [], 0, 0
    while bs and total < cap and i <= 4 * len(bs):
        b = bs[i % len(bs)]; i += 1
        if total + len(b) > cap: b = b[: cap - total]
        parts.append(b); total += len(b)
    return b"\n".join(parts)[:cap]

def dedup_lines(blob):
    """Repeated lines inside a dictionary buy nothing: brotli can already
    reach the first copy. Removing them frees room under the cap."""
    seen, out = set(), []
    for line in blob.split(b"\n"):
        if line in seen: continue
        seen.add(line); out.append(line)
    return b"\n".join(out)

fhir, fhirxml, web = (sys.argv[1:] + [None, None, None])[:3]
corpus = L.standard_corpus(fhir, fhirxml, web)
corpus, _ = L.dedup(corpus)
train, held, _ = L.split_heldout(corpus)
by_train, by_held = collections.defaultdict(list), collections.defaultdict(list)
for d in train: by_train[d["kind"]].append(d["bytes"])
for d in held: by_held[d["kind"]].append(d["bytes"])
fams = [k for k in sorted(by_held) if len(by_train.get(k, [])) >= 20 and len(by_held[k]) >= 8]
print(f"{len(fams)} families with enough documents\n")

VARIANTS = [
    ("baseline  32k ascending", 32768, "ascending", False),
    ("          32k descending", 32768, "descending", False),
    ("          32k typical-last", 32768, "typical-last", False),
    ("          32k typical-first", 32768, "typical-first", False),
    ("          32k line-deduped", 32768, "ascending", True),
    ("          64k ascending", 65536, "ascending", False),
    ("         110k ascending", 112640, "ascending", False),
    ("         110k typical-last", 112640, "typical-last", False),
    ("  110k dedup typical-last", 112640, "typical-last", True),
]
totals = collections.defaultdict(int)
per_fam = {}
for fam in fams:
    tr, he = by_train[fam], by_held[fam]
    row = {}
    for label, cap, order, dd in VARIANTS:
        blob = fill(tr, cap, order)
        if dd:
            blob = dedup_lines(blob)
            if len(blob) < cap:                 # refill the room dedup freed
                blob = dedup_lines(fill(tr, int(cap * 1.6), order))[:cap]
        dp = os.path.join(WORK, "d.bin")
        with open(dp, "wb") as fh: fh.write(blob)
        row[label] = statistics.median(L.compress_len(d, dp) for d in he)
        totals[label] += row[label] * len(he)
    per_fam[fam] = row

base = "baseline  32k ascending"
print(f"{'variant':<28}{'total B':>10}{'vs baseline':>13}{'families better':>17}")
for label, _, _, _ in VARIANTS:
    better = sum(1 for f in fams if per_fam[f][label] < per_fam[f][base])
    print(f"{label:<28}{totals[label]:>10.0f}{100*(totals[label]/totals[base]-1):>12.1f}%"
          f"{better:>12}/{len(fams)}")

best = min(VARIANTS, key=lambda v: totals[v[0]])[0]
print(f"\nbest: {best.strip()}  ({100*(1-totals[best]/totals[base]):.1f}% below the current builder)")
print(f"\nper family, baseline -> best:")
for f in fams:
    d = 100 * (1 - per_fam[f][best] / per_fam[f][base])
    print(f"  {f:<26}{per_fam[f][base]:>8.0f} -> {per_fam[f][best]:>8.0f}  {d:>+6.1f}%")
