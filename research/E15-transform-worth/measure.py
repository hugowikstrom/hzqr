#!/usr/bin/env python3
"""E15 — what is the structure transform actually worth, on its own?

E09 compared nine encodings but never applied a transform: its three hZqr
rows share the same compressed bytes and differ only in header and alphabet.
So the published comparison says nothing about the transform, and a summary
that implied otherwise was wrong.

This isolates it. For each payload family, two dictionaries are trained from
the SAME training documents — one on the documents as they are, one on their
transformed form — and held-out documents are measured both ways. Pairing a
transformed document with a dictionary trained on untransformed bytes is not
a test of the transform; it is a test of mismatched pairing, and it inverted
an earlier conclusion of ours.

Only documents the transform provably round-trips are counted, so no gain is
claimed on data the codec could not actually carry.

    python3 research/E15-transform-worth/measure.py <fhir-json> <fhir-xml> <web>
"""
import collections, os, statistics, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))), "scripts"))
import catalog_lib as L
import structure as ST

WORK = "/tmp/claude-1000/-home-hugo-hzqr/a2282dc3-21dd-4ee5-8ac6-b9b279c04247/scratchpad/e15"
os.makedirs(WORK, exist_ok=True)
CANDIDATE_TRANSFORMS = ("json-shape-v2", "markup-split-v1", "csv-transpose-v1")

fhir, fhirxml, web = (sys.argv[1:] + [None, None, None])[:3]
corpus = L.standard_corpus(fhir, fhirxml, web)
corpus, dropped = L.dedup(corpus)
train, held, unevaluable = L.split_heldout(corpus)
print(f"{len(corpus)} documents after dropping {dropped} duplicates; "
      f"{len(train)} training, {len(held)} held out\n")

by_train = collections.defaultdict(list)
for d in train: by_train[d["kind"]].append(d["bytes"])
by_held = collections.defaultdict(list)
for d in held: by_held[d["kind"]].append(d["bytes"])

print(f"{'family':<26}{'n':>3}{'no dict':>9}{'+dict':>8}{'+dict+tx':>10}"
      f"{'transform':<18}{'tx worth':>9}")
rows = []
for fam in sorted(by_held):
    tr, he = by_train.get(fam, []), by_held[fam]
    if len(tr) < 8 or len(he) < 3: continue
    dp_plain = os.path.join(WORK, f"{fam}-plain.bin")
    with open(dp_plain, "wb") as fh: fh.write(L.build_dict(tr))
    base_none = statistics.median(L.compress_len(d) for d in he)
    base_dict = statistics.median(L.compress_len(d, dp_plain) for d in he)

    best = None
    for kind in CANDIDATE_TRANSFORMS:
        usable = [d for d in he if ST.verify(kind, d)]
        trk = [L.transform_bytes(kind, d) for d in tr if ST.verify(kind, d)]
        if len(usable) < 3 or len(trk) < 8 or any(x is None for x in trk): continue
        dp = os.path.join(WORK, f"{fam}-{kind}.bin")
        with open(dp, "wb") as fh: fh.write(L.build_dict(trk))
        # compare on the same documents the transform can carry
        a = statistics.median(L.compress_len(d, dp_plain) for d in usable)
        b = statistics.median(L.compress_len(L.transform_bytes(kind, d), dp) for d in usable)
        if best is None or b < best[1]: best = (kind, b, a, len(usable))
    if best is None:
        print(f"{fam:<26}{len(he):>3}{base_none:>9.0f}{base_dict:>8.0f}{'—':>10}{'(none applies)':<18}{'—':>9}")
        continue
    kind, withtx, plain_same, n = best
    worth = 100 * (1 - withtx / plain_same)
    rows.append((fam, n, base_none, plain_same, withtx, kind, worth))
    print(f"{fam:<26}{n:>3}{base_none:>9.0f}{plain_same:>8.0f}{withtx:>10.0f}"
          f"{kind:<18}{worth:>8.1f}%")

if rows:
    print()
    w = [r[6] for r in rows]
    helped = [r for r in rows if r[6] > 0]
    print(f"transform helps in {len(helped)} of {len(rows)} families; "
          f"median {statistics.median(w):+.1f}%, best {max(w):+.1f}%, worst {min(w):+.1f}%")
    tot_plain = sum(r[3] * r[1] for r in rows)
    tot_tx = sum(min(r[3], r[4]) * r[1] for r in rows)
    print(f"taking the better of the two per family, as an encoder would: "
          f"{100*(1-tot_tx/tot_plain):.1f}% overall")
