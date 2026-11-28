#!/usr/bin/env python3
"""The PAIRED comparison -- json-shape-v1 against json-shape-v2, each scored
against a dictionary trained for it.

This exists because the first half of E20 (measure.py) answers a different
question than it appears to. It scores every variant against the CATALOGUE's
dictionaries, which were trained on v1-transformed bytes. For E19's question --
"the encoder does not apply the transform these dictionaries were trained for,
what does that cost?" -- that mismatch IS the situation under measurement and
scoring it is correct. For "how effective is the transform?" it is not: E15
states the rule plainly, that compressing against a dictionary trained on the
other form "is not a test of the transform, it is a test of mismatched
pairing".

So: train one dictionary per variant from the SAME training documents, and
measure held-out documents each against the dictionary that matches it. That is
E13/E15's method, and this is the re-measurement E15's own limits section asks
for -- "the 8.3 % was measured with v1's behaviour and needs re-measuring after
that retrain".

    python3 research/E20-transform-effectiveness/paired.py

Writes paired.json beside this file.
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

OUT = Path(__file__).resolve().parent / "paired.json"
DICT_CAP = 32 * 1024
VARIANTS = ["none", "json-shape-v1", "json-shape-v2"]
SPLITS = 12          # repeated random splits, because 81 documents is thin


def brotli(data: bytes, dict_bytes: bytes | None, tmp: Path) -> int:
    cmd = ["brotli", "-q", "11", "-c"]
    if dict_bytes is not None:
        dp = tmp / "d.bin"
        dp.write_bytes(dict_bytes)
        cmd[3:3] = ["-D", str(dp)]
    r = subprocess.run(cmd, input=data, capture_output=True)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode("utf8", "replace")[:200])
    return len(r.stdout)


def build_dict(blobs: list[bytes]) -> bytes:
    """The same assembly the shipped builder uses: concatenate, shortest
    first, cycling, capped. Copied in shape from build_from() in
    scripts/build-catalog-v2.py so the dictionary is the kind the catalogue
    actually holds, not a better one invented here."""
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


def transformed(kind, raw):
    """Under the equality the registry's `exact` flag declares, never bytes
    for a transform that does not promise them."""
    if kind == "none":
        return raw
    t = structure.REGISTRY[kind]
    try:
        if not t.applicable(raw):
            return None
        enc = t.encode(raw)
        back = t.decode(enc)
        if t.exact:
            return enc if back == raw else None
        return enc if json.loads(back) == json.loads(raw) else None
    except Exception:
        return None


def main():
    tmp = Path(sys.argv[1] if len(sys.argv) > 1 else "/tmp")
    tmp.mkdir(parents=True, exist_ok=True)
    docs = corpus()
    forms = {k: {n: transformed(k, r) for n, r in docs} for k in VARIANTS}
    usable = [n for n, _ in docs
              if all(forms[k][n] is not None for k in VARIANTS)]
    print(f"{len(usable)} of {len(docs)} documents carry every variant",
          file=sys.stderr)

    rng = random.Random(20)
    per_split = {k: [] for k in VARIANTS}
    for s in range(SPLITS):
        names = usable[:]
        rng.shuffle(names)
        cut = int(len(names) * 0.75)
        train, hold = names[:cut], names[cut:]
        sizes = {}
        for k in VARIANTS:
            d = build_dict([forms[k][n] for n in train])
            sizes[k] = [brotli(forms[k][n], d, tmp) for n in hold]
        base = sizes["none"]
        for k in VARIANTS:
            gain = [(b - g) / b * 100 for b, g in zip(base, sizes[k])]
            per_split[k].append(statistics.median(gain))
        print(f"  split {s + 1}/{SPLITS}  " + "  ".join(
            f"{k.replace('json-shape-', ''):4} "
            f"{per_split[k][-1]:+6.2f} %" for k in VARIANTS), file=sys.stderr)

    res = {}
    for k in VARIANTS:
        v = sorted(per_split[k])
        res[k] = {"medianOverSplits": round(statistics.median(v), 2),
                  "lowSplit": round(v[0], 2), "highSplit": round(v[-1], 2)}

    OUT.write_text(json.dumps({
        "documents": len(usable),
        "splits": SPLITS,
        "trainFraction": 0.75,
        "method": "one dictionary per variant from the same training "
                  "documents; held-out documents scored against the matching "
                  "dictionary; gain is against the untransformed variant on "
                  "its own dictionary",
        "results": res,
    }, indent=1) + "\n")
    print("\nagainst untransformed, each on its own dictionary:",
          file=sys.stderr)
    for k in VARIANTS[1:]:
        r = res[k]
        print(f"  {k:16} {r['medianOverSplits']:+.2f} %  "
              f"(splits {r['lowSplit']:+.2f}..{r['highSplit']:+.2f})",
              file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
