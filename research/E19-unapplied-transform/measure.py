#!/usr/bin/env python3
"""E19 — what the unapplied transform actually costs.

31 of the 81 catalogue profiles declare a structure transform, and their
dictionaries were trained on TRANSFORMED bytes. Nothing applies the
transform, so those dictionaries are matched against untransformed bytes.
That has been recorded as a defect and never quantified, which makes it
impossible to judge against the cost of fixing it — and the fix is not
cheap, because the profiles cannot be changed in place without breaking
every code already printed against them.

So: compress each profile's own training-shaped documents both ways against
the SAME dictionary, and measure the difference.

    python3 research/E19-unapplied-transform/measure.py

Writes data.json beside this file.
"""

import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
sys.path.insert(0, str(ROOT / "python"))

import structure  # noqa: E402

CATALOG = ROOT / "catalog" / "profiles"
OUT = Path(__file__).resolve().parent / "data.json"


def brotli_with_dict(data: bytes, dict_path: Path) -> int:
    """Compressed size, using the same brotli binary the server uses."""
    r = subprocess.run(
        ["brotli", "-q", "11", "-D", str(dict_path), "-c"],
        input=data, capture_output=True)
    if r.returncode != 0:
        raise RuntimeError(r.stderr.decode("utf8", "replace")[:200])
    return len(r.stdout)


def documents_for(kinds: dict) -> list:
    """Example documents whose shape matches what this profile was trained
    on. The site's own examples, because they are the documents a visitor
    can actually click and therefore the ones the defect really affects."""
    out = []
    dirs = [ROOT / "testdata" / "catalogue", ROOT / "testdata" / "holdout",
            ROOT / "testdata" / "wild", ROOT / "examples"]
    for d in dirs:
        if not d.is_dir():
            continue
        for f in sorted(d.glob("*.json")):
            try:
                doc = json.loads(f.read_text())
            except Exception:
                continue
            if isinstance(doc, (dict, list)):
                out.append((f.name, doc))
    return out


def main():
    docs = documents_for({})
    if not docs:
        print("no documents found under testdata/", file=sys.stderr)
        return 1
    print(f"{len(docs)} documents", file=sys.stderr)

    rows = []
    for pdir in sorted(CATALOG.iterdir()):
        cfg = pdir / "profile.json"
        if not pdir.is_dir() or not cfg.is_file():
            continue
        meta = json.loads(cfg.read_text())
        kind = (meta.get("structure") or {}).get("kind", "none")
        if kind == "none":
            continue
        dict_path = pdir / "dict-v1.bin"
        if not dict_path.is_file():
            continue

        # Only documents the transform actually applies to.
        applicable = []
        for name, doc in docs:
            raw = json.dumps(doc, ensure_ascii=False,
                             separators=(",", ":")).encode()
            try:
                t = structure.REGISTRY[kind]
                if not t.applicable(raw):
                    continue
                enc = t.encode(raw)
                # The right equality, which is the one the registry declares.
                # json-shape-v1 sorts keys on purpose, so it is NOT
                # byte-exact and only promises the document back. Comparing
                # bytes discarded 28 of 29 documents and made the transform
                # look broken when it was the test that was wrong.
                back = t.decode(enc)
                if t.exact:
                    if back != raw:
                        continue
                elif json.loads(back) != json.loads(raw):
                    continue
            except Exception:
                continue
            applicable.append((name, raw, enc))

        if not applicable:
            continue

        plain, transformed = [], []
        for _name, raw, enc in applicable:
            try:
                plain.append(brotli_with_dict(raw, dict_path))
                transformed.append(brotli_with_dict(enc, dict_path))
            except Exception as exc:
                print(f"  {pdir.name}: {exc}", file=sys.stderr)
        if not plain:
            continue

        saved = [(p - t) / p * 100 for p, t in zip(plain, transformed)]
        rows.append({
            "profile": pdir.name,
            "kind": kind,
            "documents": len(plain),
            "medianPlain": sorted(plain)[len(plain) // 2],
            "medianTransformed": sorted(transformed)[len(transformed) // 2],
            "medianSavedPct": round(sorted(saved)[len(saved) // 2], 2),
            "bestPct": round(max(saved), 2),
            "worstPct": round(min(saved), 2),
        })
        print(f"  {pdir.name} {kind:16} n={len(plain):3} "
              f"median {rows[-1]['medianSavedPct']:+.2f} %", file=sys.stderr)

    OUT.write_text(json.dumps({"rows": rows}, indent=1) + "\n")
    print(f"\nwrote {OUT} ({len(rows)} profiles)", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main())
