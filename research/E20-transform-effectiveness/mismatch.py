#!/usr/bin/env python3
"""The third state E19 never compared.

E19 priced the defect as the gap between two states:

  A  untransformed bytes against a v1-trained dictionary   <- what ships today
  B  v1-transformed bytes against a v1-trained dictionary  <- what was intended

and found B better by +4.5 %. But there is a third state, and it is the cheapest
repair available:

  C  untransformed bytes against an UNTRANSFORMED-trained dictionary

C is just an ordinary profile with no transform at all. If C beats A, then the
30 affected profiles are not merely missing an improvement -- they are worse
than a plain profile would have been, and the cheapest fix is to retrain
WITHOUT a transform rather than to respecify the transform, retrain, and re-mint.
E19's recommendation assumed the choice was A or B. It is A, B or C.

Same paired discipline as paired.py: each state scored against a dictionary
trained for the bytes it is actually fed, over repeated random splits.

    python3 research/E20-transform-effectiveness/mismatch.py [tmpdir]

Writes mismatch.json beside this file.
"""

import json
import random
import statistics
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT / "python"))

import structure  # noqa: E402

OUT = Path(__file__).resolve().parent / "mismatch.json"
DICT_CAP = 32 * 1024
SPLITS = 12


def brotli(data: bytes, dict_bytes: bytes, tmp: Path, tag: str) -> int:
    dp = tmp / f"d-{tag}.bin"
    dp.write_bytes(dict_bytes)
    r = subprocess.run(["brotli", "-q", "11", "-D", str(dp), "-c"],
                       input=data, capture_output=True)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode("utf8", "replace")[:200])
    return len(r.stdout)


def build_dict(blobs):
    """The shipped assembly, from build_from() in build-catalog-v2.py."""
    parts, total, idx = [], 0, 0
    blobs = sorted([b for b in blobs if b], key=len)
    while blobs and total < DICT_CAP and idx <= 4 * len(blobs):
        b = blobs[idx % len(blobs)]
        idx += 1
        if total + len(b) > DICT_CAP:
            b = b[: DICT_CAP - total]
        parts.append(b)
        total += len(b)
    return b"\n".join(parts)[:DICT_CAP]


def corpus():
    out = []
    for d in ["testdata/catalogue", "testdata/holdout", "testdata/wild",
              "examples"]:
        p = ROOT / d
        if not p.is_dir():
            continue
        for f in sorted(p.glob("*.json")):
            try:
                doc = json.loads(f.read_text())
            except Exception:
                continue
            if isinstance(doc, (dict, list)):
                out.append((f.name, json.dumps(
                    doc, ensure_ascii=False, separators=(",", ":")).encode()))
    return out


def v1_of(raw):
    t = structure.REGISTRY["json-shape-v1"]
    try:
        if not t.applicable(raw):
            return None
        enc = t.encode(raw)
        # exact = False: the document back, not the bytes back.
        return enc if json.loads(t.decode(enc)) == json.loads(raw) else None
    except Exception:
        return None


def main():
    tmp = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp")
    tmp.mkdir(parents=True, exist_ok=True)
    docs = corpus()
    v1 = {n: v1_of(r) for n, r in docs}
    raw = {n: r for n, r in docs}
    names0 = [n for n, _ in docs if v1[n] is not None]
    print(f"{len(names0)} of {len(docs)} documents", file=sys.stderr)

    rng = random.Random(20)
    rows = {"A_plain_on_v1_dict": [], "B_v1_on_v1_dict": [],
            "C_plain_on_plain_dict": []}
    # Paired per document, then median per split -- the statistic to quote.
    # Comparing medians of bytes instead loses the pairing and lands a point
    # lower; both are below, and the paired one is the honest comparison.
    paired = {"B_over_A": [], "C_over_A": []}
    for s in range(SPLITS):
        names = names0[:]
        rng.shuffle(names)
        cut = int(len(names) * 0.75)
        train, hold = names[:cut], names[cut:]
        d_v1 = build_dict([v1[n] for n in train])
        d_plain = build_dict([raw[n] for n in train])

        a = [brotli(raw[n], d_v1, tmp, "v1") for n in hold]
        b = [brotli(v1[n], d_v1, tmp, "v1") for n in hold]
        c = [brotli(raw[n], d_plain, tmp, "pl") for n in hold]
        rows["A_plain_on_v1_dict"].append(statistics.median(a))
        rows["B_v1_on_v1_dict"].append(statistics.median(b))
        rows["C_plain_on_plain_dict"].append(statistics.median(c))
        ab = statistics.median([(x - y) / x * 100 for x, y in zip(a, b)])
        ac = statistics.median([(x - y) / x * 100 for x, y in zip(a, c)])
        paired["B_over_A"].append(ab)
        paired["C_over_A"].append(ac)
        print(f"  split {s + 1:2}/{SPLITS}  A {rows['A_plain_on_v1_dict'][-1]:5.0f} B "
              f"{rows['B_v1_on_v1_dict'][-1]:5.0f} C "
              f"{rows['C_plain_on_plain_dict'][-1]:5.0f} B   "
              f"B over A {ab:+6.2f} %   C over A {ac:+6.2f} %", file=sys.stderr)

    med = {k: round(statistics.median(v), 1) for k, v in rows.items()}
    over_a = {}
    for k in ("B_v1_on_v1_dict", "C_plain_on_plain_dict"):
        over_a[k] = round(
            (med["A_plain_on_v1_dict"] - med[k])
            / med["A_plain_on_v1_dict"] * 100, 2)

    OUT.write_text(json.dumps({
        "documents": len(names0), "splits": SPLITS, "trainFraction": 0.75,
        "states": {
            "A_plain_on_v1_dict": "untransformed bytes against a dictionary "
                                  "trained on v1 output -- what the 30 "
                                  "affected catalogue profiles do today",
            "B_v1_on_v1_dict": "v1 bytes against a v1-trained dictionary -- "
                               "what those profiles were built for",
            "C_plain_on_plain_dict": "untransformed bytes against an "
                                     "untransformed dictionary -- an ordinary "
                                     "profile with no transform",
        },
        "medianBytesOverSplits": med,
        "pairedPerDocumentMedianOverSplits": {
            k: {"median": round(statistics.median(v), 2),
                "lowSplit": round(min(v), 2), "highSplit": round(max(v), 2)}
            for k, v in paired.items()},
        "transformOwnMarginalPoints": round(
            statistics.median(paired["B_over_A"])
            - statistics.median(paired["C_over_A"]), 2),
        "percentBetterThanA_unpairedMedianBytes": over_a,
    }, indent=1) + "\n")

    print(f"\nmedian held-out bytes over {SPLITS} splits:", file=sys.stderr)
    for k, v in med.items():
        extra = "" if k == "A_plain_on_v1_dict" else \
            f"   {over_a[k]:+.2f} % against A (unpaired)"
        print(f"  {k:24} {v:7.1f} B{extra}", file=sys.stderr)
    print("\npaired per document, median over splits -- the figure to quote:",
          file=sys.stderr)
    for k, v in paired.items():
        print(f"  {k:10} {statistics.median(v):+.2f} %   "
              f"(splits {min(v):+.2f}..{max(v):+.2f})", file=sys.stderr)
    print(f"\nso retraining with NO transform captures "
          f"{statistics.median(paired['C_over_A']) / statistics.median(paired['B_over_A']) * 100:.0f} %"
          f" of what the transform repair would, and the transform's own "
          f"marginal contribution is "
          f"{statistics.median(paired['B_over_A']) - statistics.median(paired['C_over_A']):+.1f} points",
          file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
