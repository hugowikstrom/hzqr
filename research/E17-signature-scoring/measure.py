#!/usr/bin/env python3
"""Does a shortlist built on set SIMILARITY find the right dictionary?

    python3 research/E17-signature-scoring/measure.py

Ground truth is not a judgement here: for each document we run brotli with
every one of the catalogue's 81 dictionaries and take the one that actually
compresses it smallest. Then we ask whether a shortlist of 16, built from
precomputed signatures, contains that dictionary.
"""
import collections
import glob
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
IDX = json.load(open(os.path.join(ROOT, "catalog/profiles/index.json")))
PROFILES = [p for p in IDX["profiles"] if p.get("sig")]
SHORTLIST_N = 16
THRESHOLD = 0.15


def signature(doc):
    """The same two sets server/catalog.mjs computes for an incoming document."""
    keys, freq = set(), collections.Counter()

    def walk(v):
        if isinstance(v, list):
            for x in v:
                walk(x)
        elif isinstance(v, dict):
            for k, x in v.items():
                keys.add(k)
                walk(x)
        elif isinstance(v, str):
            for w in re.split(r"[^\w]+", v.lower(), flags=re.UNICODE):
                if len(w) >= 3:
                    freq[w] += 1

    walk(doc)
    return {"keys": sorted(keys), "words": sorted(w for w, _ in freq.most_common(24))}


def jaccard(a, b):
    if not a or not b:
        return 0.0
    sb = set(b)
    inter = sum(1 for x in a if x in sb)
    return inter / (len(a) + len(b) - inter)


def containment(doc, profile):
    """How much of the DOCUMENT's set the profile covers."""
    if not doc:
        return 0.0
    sp = set(profile)
    return sum(1 for x in doc if x in sp) / len(doc)


SCORERS = {
    "jaccard": lambda s, c: 2 * jaccard(s["keys"], c["keys"]) + jaccard(s["words"], c["words"]),
    "containment": lambda s, c: (2 * containment(s["keys"], c["keys"])
                                 + containment(s["words"], c["words"])),
}


def dict_path(p):
    return os.path.join(ROOT, "catalog/profiles", p["id"],
                        f"dict-v{p.get('dictVersion', 1)}.bin")


def compressed_length(data, dp):
    r = subprocess.run(["brotli", "-q", "11", "-D", dp, "-c", "-"],
                       input=data, capture_output=True)
    return len(r.stdout) if r.returncode == 0 else None


def main(limit=22):
    paths = []
    for pat in ("examples/*.json", "testdata/*.json", "catalog/documents/*.json"):
        for f in sorted(glob.glob(os.path.join(ROOT, pat))):
            if 300 <= os.path.getsize(f) <= 40000:
                paths.append(f)
    paths = list(dict.fromkeys(paths))[:limit]

    hits = {k: 0 for k in SCORERS}
    empty = {k: 0 for k in SCORERS}
    n = 0
    for f in paths:
        raw = open(f, "rb").read()
        try:
            obj = json.loads(raw)
        except Exception:
            continue
        best = min(PROFILES,
                   key=lambda p: compressed_length(raw, dict_path(p)) or 10 ** 9)
        sig = signature(obj)
        n += 1
        row = []
        for name, fn in SCORERS.items():
            ranked = sorted(((fn(sig, p["sig"]), p["id"]) for p in PROFILES), reverse=True)
            kept = [i for s, i in ranked if s > THRESHOLD][:SHORTLIST_N]
            if not kept:
                empty[name] += 1
            hit = best["id"] in kept
            hits[name] += hit
            row.append(f"{name[:3]}={'HIT ' if hit else 'miss'}")
        print(f"  {os.path.basename(f)[:34]:<34} best={best['id']} "
              f"{best['type'][:22]:<22} {' '.join(row)}")

    print(f"\n  recall@{SHORTLIST_N} over {n} documents, {len(PROFILES)} dictionaries each")
    for name in SCORERS:
        print(f"    {name:<12} {hits[name]:2}/{n} ({100 * hits[name] / n:.0f}%)"
              f"   empty shortlists: {empty[name]}")


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 22)
