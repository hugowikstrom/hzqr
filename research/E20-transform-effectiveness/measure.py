#!/usr/bin/env python3
"""E20 -- json-shape-v1 against json-shape-v2, and three states apart.

E19 priced ONE thing: the gap between what the 31 catalogue profiles declare
and what the encoder runs, and it measured only json-shape-v1 -- the version
that cannot be ported to JavaScript and therefore cannot be the one that ships.

Note what this file does NOT answer, because its numbers read as though it
does: it never establishes what the transform is WORTH. That needs each variant
scored against a dictionary trained for it, which is paired.py, and the
properly-paired figure on a corpus big enough for tight dictionaries is still
E15's 8.3 %. See the README's table of which number answers which question.

So this separates three effects that E19 ran together:

  1. the transform ALONE, with no dictionary at all
  2. the transform WITH each profile's own dictionary
  3. json-shape-v1 against json-shape-v2, the version that would actually be
     deployed

(3) carries a methodological limit that must be read with the number: every
catalogue dictionary was trained on v1-transformed bytes, so v2 is being
scored against a dictionary built for its predecessor. That understates v2 by
an unknown amount, and only retraining would settle it. What the comparison
does establish is whether v2 is in the same territory as v1 or a different
one -- which is the question that decides whether the retraining is worth
starting.

    python3 research/E20-transform-effectiveness/measure.py

Writes data.json beside this file.
"""

import json
import statistics
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT / "python"))

import structure  # noqa: E402

CATALOG = ROOT / "catalog" / "profiles"
OUT = Path(__file__).resolve().parent / "data.json"
KINDS = ["json-shape-v1", "json-shape-v2"]


def brotli(data: bytes, dict_path: Path | None) -> int:
    cmd = ["brotli", "-q", "11", "-c"]
    if dict_path is not None:
        cmd[3:3] = ["-D", str(dict_path)]
    r = subprocess.run(cmd, input=data, capture_output=True)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode("utf8", "replace")[:200])
    return len(r.stdout)


def corpus():
    """Every example document the site offers, which is the population the
    defect and the fix both act on."""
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


def round_trips(t, raw: bytes) -> bytes | None:
    """Encode, under the equality the registry's own `exact` flag declares.

    json-shape sorts keys deliberately, so it is NOT byte-exact and promises
    only the document back. Comparing bytes is what made E19's first run
    discard 28 of 29 documents and report the wrong sign."""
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


def pct(plain, other):
    return [(p - o) / p * 100 for p, o in zip(plain, other)]


def summarise(saved):
    s = sorted(saved)
    return {
        "n": len(s),
        "median": round(statistics.median(s), 2),
        "mean": round(statistics.fmean(s), 2),
        "best": round(s[-1], 2),
        "worst": round(s[0], 2),
        "worseOff": sum(1 for x in s if x < 0),
    }


def main():
    docs = corpus()
    print(f"{len(docs)} documents", file=sys.stderr)

    encoded = {}
    for kind in KINDS:
        t = structure.REGISTRY[kind]
        encoded[kind] = {name: round_trips(t, raw) for name, raw in docs}
        n = sum(1 for v in encoded[kind].values() if v is not None)
        print(f"  {kind}: {n}/{len(docs)} round-trip", file=sys.stderr)

    # ------------------------------------------------ 1. the transform alone
    print("\nno dictionary -- the transform's own contribution",
          file=sys.stderr)
    alone = {}
    plain_nodict = {name: brotli(raw, None) for name, raw in docs}
    for kind in KINDS:
        names = [n for n, _ in docs if encoded[kind][n] is not None]
        p = [plain_nodict[n] for n in names]
        q = [brotli(encoded[kind][n], None) for n in names]
        alone[kind] = summarise(pct(p, q))
        # The median document BY SIZE, which is a different document from the
        # median saving and the two are routinely confused.
        mid = sorted(zip(p, q))[len(p) // 2]
        alone[kind]["onMedianSized"] = round((mid[0] - mid[1]) / mid[0] * 100, 2)
        print(f"  {kind:16} median {alone[kind]['median']:+.2f} %  "
              f"on the median-sized doc {alone[kind]['onMedianSized']:+.2f} %  "
              f"worse off {alone[kind]['worseOff']}/{alone[kind]['n']}",
              file=sys.stderr)

    # ------------------------------- 2 and 3. with each profile's dictionary
    print("\nwith each profile's own dictionary", file=sys.stderr)
    rows = []
    for pdir in sorted(CATALOG.iterdir()):
        cfg = pdir / "profile.json"
        if not pdir.is_dir() or not cfg.is_file():
            continue
        meta = json.loads(cfg.read_text())
        kind = (meta.get("structure") or {}).get("kind", "none")
        if kind not in KINDS:
            continue
        dpath = pdir / "dict-v1.bin"
        if not dpath.is_file():
            continue

        names = [n for n, _ in docs
                 if all(encoded[k][n] is not None for k in KINDS)]
        if not names:
            continue
        by = {name: raw for name, raw in docs}
        plain = [brotli(by[n], dpath) for n in names]
        row = {"profile": pdir.name, "declares": kind,
               "documents": len(names),
               "medianPlainBytes": int(statistics.median(plain))}
        for k in KINDS:
            got = [brotli(encoded[k][n], dpath) for n in names]
            row[k] = summarise(pct(plain, got))
        rows.append(row)
        print(f"  {pdir.name}  v1 {row['json-shape-v1']['median']:+6.2f} %   "
              f"v2 {row['json-shape-v2']['median']:+6.2f} %", file=sys.stderr)

    agg = {}
    for k in KINDS:
        meds = [r[k]["median"] for r in rows]
        agg[k] = {"profiles": len(meds),
                  "medianOfMedians": round(statistics.median(meds), 2),
                  "best": round(max(meds), 2), "worst": round(min(meds), 2)}

    OUT.write_text(json.dumps({
        "documents": len(docs),
        "roundTripped": {k: sum(1 for v in encoded[k].values() if v is not None)
                         for k in KINDS},
        "withoutDictionary": alone,
        "withDictionary": {"perProfile": rows, "aggregate": agg},
        "unmeasured": {
            "markup-split-v1": "1 catalogue profile; the repository holds no "
                               "XML or HTML corpus, so it produced no data. "
                               "E19 said 'not separately reported', which was "
                               "softer than the truth: it was not measured.",
            "csv-transpose-v1": "no catalogue profile uses it, and the server "
                                "refuses non-JSON for the profile type, so it "
                                "is unreachable as well as unmeasured.",
        },
    }, indent=1) + "\n")
    print(f"\nwrote {OUT}", file=sys.stderr)
    for k in KINDS:
        print(f"  {k}: median-of-medians {agg[k]['medianOfMedians']:+.2f} % "
              f"with a dictionary, {alone[k]['median']:+.2f} % without",
              file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
