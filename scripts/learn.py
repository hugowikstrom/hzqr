#!/usr/bin/env python3
"""The learning loop: search for better (transform, dictionary, codec)
combinations, and mint the ones that survive a generality gate.

WHAT IT DOES
Takes the shipped catalogue as the incumbents, builds candidate combinations
from the corpus, measures candidates AND incumbents on documents neither has
seen, and mints whatever beats the incumbents *and* proves itself general into
the EXPERIMENTAL id range. Nothing it mints is printable; promotion to the
permanent range is a separate, human step.

THE GATE, AND WHY EACH RULE IS THERE
A candidate is admitted only if all of these hold:

  1. enough training documents              a dictionary built from three
                                            documents has memorised three
                                            documents
  2. enough held-out documents to judge it  with too few, "best" is noise
  3. beats every incumbent for its kind     on the median AND at the 95th
                                            percentile, so it cannot win on
                                            the median by making the tail worse
  4. breadth                                best choice for many documents,
                                            spanning several source families
  5. leave-one-out                          remove the single document it
                                            serves best; if the gain collapses,
                                            the candidate WAS that document
  6. round-trip                             every held-out document survives
                                            the full pipeline

Rules 4 and 5 exist because best-of-N at MINT time is not the same thing as
best-of-N at ENCODE time. Choosing per document among published profiles is
legitimate and is what the encoder does. Choosing what to PUBLISH by the best
score any single document achieved is selection on the test set, and it
produces dictionaries that look spectacular and generalise to nothing.

The held-out set is split in two. The search sees only the selection half;
every number reported for an admitted candidate comes from the validation
half, which nothing that chose it has looked at.

    python3 scripts/learn.py <fhir-json> <fhir-xml> <web> [--thresholds corpus]
"""
import collections, hashlib, json, os, shutil, statistics, sys, time
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "python"))
import catalog_lib as L
import structure as ST
from packed44 import EXPERIMENTAL_BIT, MAX_ID, classify

ROOT = L.ROOT
WORK = "/tmp/claude-1000/-home-hugo-hzqr/a2282dc3-21dd-4ee5-8ac6-b9b279c04247/scratchpad/learn"
EXPERIMENTAL_DIR = os.path.join(ROOT, "data", "experimental")
N_CANDIDATE_CLUSTERS = 120
CODECS = ("B", "Z")

# Production thresholds, as specified. The corpus here is far smaller than
# real traffic, so --thresholds corpus scales them and says so in the report;
# it never silently relaxes anything.
THRESHOLDS = {
    "production": dict(min_train=100, min_heldout=100, min_best_for=20,
                       min_families=3, beat_by=0.05, loo_floor=0.05),
    "corpus":     dict(min_train=40,  min_heldout=20,  min_best_for=4,
                       min_families=2, beat_by=0.05, loo_floor=0.05),
}

def p95(xs):
    s = sorted(xs)
    return s[min(len(s) - 1, int(round(0.95 * (len(s) - 1))))]

def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    mode = "corpus" if "--thresholds" in sys.argv and "corpus" in sys.argv else "production"
    if "--thresholds" in sys.argv:
        i = sys.argv.index("--thresholds")
        mode = sys.argv[i + 1] if i + 1 < len(sys.argv) else "production"
    T = THRESHOLDS[mode]
    fhir, fhirxml, web = (args + [None, None, None])[:3]
    os.makedirs(WORK, exist_ok=True)

    print(f"thresholds: {mode}  {T}\n")
    corpus = L.standard_corpus(fhir, fhirxml, web)
    corpus, dropped = L.dedup(corpus)
    print(f"corpus {len(corpus)} documents after dropping {dropped} byte-identical duplicates")
    train, held, unevaluable = L.split_heldout(corpus)
    sel = [d for i, d in enumerate(held) if i % 2 == 0]
    val = [d for i, d in enumerate(held) if i % 2 == 1]
    print(f"training {len(train)}, selection {len(sel)}, validation {len(val)}")
    if unevaluable:
        print("kinds whose documents are near-copies of each other, not evaluable:")
        for k, (kept, rej) in sorted(unevaluable.items()):
            print(f"  {k:<26}{kept} held out, {rej} rejected")

    # ---------------------------------------------------------- incumbents
    idx = json.load(open(f"{ROOT}/catalog/profiles/index.json"))
    incumbents = [{"id": p["id"], "slot": p["slot"], "structure": p.get("structure", "none"),
                   "codec": p.get("codec", "B"),
                   "dict": f"{ROOT}/catalog/profiles/{p['id']}/dict-v1.bin"}
                  for p in idx["profiles"]]
    print(f"\n{len(incumbents)} incumbent profiles to beat")

    # ---------------------------------------------------------- candidates
    # The first version of this generated candidates with farthest-point
    # clustering, which is what built the catalogue. It found nothing, for two
    # reasons worth keeping written down:
    #
    #   1. farthest-point seeding maximises COVERAGE, so it produces a few
    #      enormous clusters and a long tail of singletons — the median
    #      candidate had 8 training documents and 174 of 240 had fewer than
    #      40. A dictionary built from eight documents has memorised eight
    #      documents, and the gate said so 174 times.
    #   2. more fundamentally, it searched the same space the incumbents
    #      already occupy. The catalogue was built from this corpus with this
    #      clustering; re-clustering the same documents cannot beat it.
    #
    # Learning needs either new documents or an unexplored combination. There
    # is no contributed traffic yet, so this searches what the catalogue never
    # tried: every shipped profile uses brotli and none uses json-shape-v2 or
    # csv-transpose-v1. Candidates are therefore built per payload FAMILY —
    # which have real training mass, unlike the clusters — across every
    # transform that verifies and both codecs.
    by_family = collections.defaultdict(list)
    for d in train: by_family[d["kind"]].append(d["bytes"])
    usable = {k: v for k, v in by_family.items() if len(v) >= T["min_train"]}
    print(f"\n{len(usable)} families with at least {T['min_train']} training documents "
          f"(of {len(by_family)})")

    cands = []
    for fam, docs in sorted(usable.items()):
        kinds = [k for k in ST.applicable(docs[0])
                 if k != "json-shape-v1" and all(ST.verify(k, d) for d in docs[:8])]
        for kind in kinds:
            blobs = [L.transform_bytes(kind, d) for d in docs]
            if any(b is None for b in blobs): continue
            blob = L.build_dict(blobs)
            if not blob: continue
            for codec in CODECS:
                dp = os.path.join(WORK, f"fam-{fam}-{kind}-{codec}.bin")
                with open(dp, "wb") as fh: fh.write(blob)
                cands.append({"cluster": fam, "structure": kind, "codec": codec,
                              "dict": dp, "train_n": len(docs),
                              "train_families": {fam}})
    combos = collections.Counter((c["structure"], c["codec"]) for c in cands)
    print(f"{len(cands)} candidate combinations")
    for (k, c), n in combos.most_common():
        print(f"    {k:<18} {c}  {n}")

    # ---------------------------------------------------------- measure
    def measure(d, entries):
        out = []
        for e in entries:
            k = e["structure"]
            b = d["bytes"] if k == "none" else L.transform_bytes(k, d["bytes"])
            if b is None or (k != "none" and not ST.verify(k, d["bytes"])):
                out.append(None); continue
            out.append(L.compress_len(b, e["dict"], e.get("codec", "B")))
        return out
    def rowfor(d):
        return {"kind": d["kind"], "raw": len(d["bytes"]),
                "none": L.compress_len(d["bytes"]),
                "cand": measure(d, cands), "inc": measure(d, incumbents)}
    print(f"\nmeasuring ({len(sel)} selection + {len(val)} validation) x "
          f"({len(cands)} candidates + {len(incumbents)} incumbents) ...")
    with ThreadPoolExecutor(max_workers=L.WORKERS) as ex:
        srows = list(ex.map(rowfor, sel))
        vrows = list(ex.map(rowfor, val))

    # ---------------------------------------------------------- the gate
    # The rules live in catalog_lib.gate() so that scripts/test-gate.py can
    # attack them directly with synthetic cases. Two were written wrong the
    # first time and the adversarial tests caught both: "serves" only counted
    # beating no-dictionary rather than beating the already-published
    # profiles, and the median was taken over the documents the candidate won
    # rather than over every held-out document of the families it claims.
    report, admitted = [], []
    for j, c in enumerate(cands):
        fail, serves = L.gate(srows, j, c["train_n"], T)
        rec = {"cluster": c["cluster"], "structure": c["structure"], "codec": c["codec"],
               "trainDocuments": c["train_n"], "bestForSelection": len(serves),
               "families": sorted({srows[i]["kind"] for i in serves}), "failed": fail}
        report.append(rec)
        if not fail: admitted.append((j, c, rec))

    print(f"\n{len(admitted)} of {len(cands)} candidates passed the gate")
    why = collections.Counter(f.split("(")[0].split(":")[0].strip()
                              for r in report for f in r["failed"][:1])
    print("first reason for rejection, by frequency:")
    for reason, n in why.most_common(8):
        print(f"  {n:>4}  {reason}")

    # ---------------------------------------------------------- mint
    os.makedirs(EXPERIMENTAL_DIR, exist_ok=True)
    minted = []
    for rank, (j, c, rec) in enumerate(sorted(admitted, key=lambda a: -a[2]["bestForSelection"])):
        data = open(c["dict"], "rb").read()
        pid = EXPERIMENTAL_BIT + (int.from_bytes(hashlib.sha256(data).digest()[:3], "big") & 0x7FFFFF)
        assert classify(pid) == "experimental"
        # validation numbers: the half nothing in the search has seen
        vserves = [i for i in range(len(vrows))
                   if vrows[i]["cand"][j] is not None and vrows[i]["cand"][j] < vrows[i]["none"]]
        vmine = [vrows[i]["cand"][j] for i in vserves]
        vinc = best_incumbent(vrows, vserves)
        d = os.path.join(EXPERIMENTAL_DIR, f"{pid:08d}")
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, "dict.bin"), "wb") as fh: fh.write(data)
        prof = {
            "format": "hzqr-profile-2", "id": pid, "idText": f"{pid:08d}",
            "range": "experimental", "printable": False,
            "codec": c["codec"], "transform": c["structure"],
            "dict": "sha256:" + hashlib.sha256(data).hexdigest()[:32],
            "dictBytes": len(data), "schema": None,
            "provenance": "public-corpus",
            "gate": {"thresholds": mode, **{k: v for k, v in rec.items() if k != "failed"}},
            "validation": {
                "documentsHelped": len(vserves),
                "medianBytes": statistics.median(vmine) if vmine else None,
                "medianBestIncumbent": statistics.median(vinc) if vinc else None,
                "improvement": (round(100 * (1 - statistics.median(vmine) / statistics.median(vinc)), 1)
                                if vmine and statistics.median(vinc) else None),
            },
            "created": time.strftime("%Y-%m-%d"),
        }
        with open(os.path.join(d, "profile.json"), "w") as fh: json.dump(prof, fh, indent=2)
        minted.append(prof)

    with open(os.path.join(EXPERIMENTAL_DIR, "report.json"), "w") as fh:
        json.dump({"thresholds": mode, "candidates": len(cands), "admitted": len(admitted),
                   "rejections": report}, fh, indent=1)

    if minted:
        print(f"\nminted {len(minted)} experimental profiles into data/experimental/\n")
        print(f"  {'id':<10}{'transform':<18}{'codec':<7}{'train':>6}{'helps':>7}"
              f"{'median':>9}{'incumbent':>11}{'better':>9}")
        for p in minted:
            v = p["validation"]
            print(f"  {p['idText']:<10}{p['transform']:<18}{p['codec']:<7}"
                  f"{p['gate']['trainDocuments']:>6}{v['documentsHelped']:>7}"
                  f"{(v['medianBytes'] or 0):>9.0f}{(v['medianBestIncumbent'] or 0):>11.0f}"
                  f"{(str(v['improvement']) + '%') if v['improvement'] is not None else '—':>9}")
        print("\n  None of these are printable. Promotion to the permanent range is a")
        print("  separate step and needs a human; the gate report travels with each one.")
    else:
        print("\nnothing was minted. That is a result, not a failure: the gate exists to")
        print("refuse candidates that have memorised rather than learnt.")

if __name__ == "__main__":
    main()
