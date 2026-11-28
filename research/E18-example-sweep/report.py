#!/usr/bin/env python3
"""Turn data.json into README.md.

Every figure in the report comes from here, so no number in the prose can
drift from the measurement. Run after measure.mjs:

    python3 research/E18-example-sweep/report.py
"""

import json
import statistics
from pathlib import Path

HERE = Path(__file__).resolve().parent
D = json.loads((HERE / "data.json").read_text())
ROWS = D["rows"]

QR_ALNUM_MAX = 4296          # version 40, error correction L
PATHS = [("packedB", "Packed, brotli"), ("packedZ", "Packed, zstd"),
         ("profile", "Profile (auto)"), ("free", "Encrypted, fetch-free"),
         ("keyed", "Encrypted, key record")]


def got(r, k):
    v = r.get(k)
    return v if isinstance(v, dict) and "chars" in v else None


def stats(key):
    vals = [got(r, key)["chars"] for r in ROWS if got(r, key)]
    fits = [r for r in ROWS if got(r, key) and got(r, key).get("fits") is not None]
    ok = [r for r in ROWS if got(r, key) and got(r, key).get("roundTrip")]
    pyr = [r for r in ROWS if got(r, key) and got(r, key).get("python") is not None]
    pyok = [r for r in pyr if got(r, key)["python"]]
    errs = [r for r in ROWS if isinstance(r.get(key), dict) and "error" in r[key]]
    return {
        "n": len(vals),
        "median": int(statistics.median(vals)) if vals else None,
        "fits": len(fits),
        "roundTrip": len(ok),
        "python": f"{len(pyok)}/{len(pyr)}" if pyr else "—",
        "errors": len(errs),
    }


def paired(key, against="packedB"):
    """Median of this path minus the baseline, over documents both encoded.

    Comparing two medians taken over different subsets is a way to publish a
    number that is true of nothing. `profile` skips the documents no profile
    beats plain packing on, and those are exactly the small ones, so its
    unpaired median looks worse than packed when per document it is better.
    """
    if key == against:
        return "—"
    pairs = [(got(r, key)["chars"], got(r, against)["chars"])
             for r in ROWS if got(r, key) and got(r, against)]
    if not pairs:
        return "—"
    diffs = [a - b for a, b in pairs]
    med = statistics.median(diffs)
    better = sum(1 for d in diffs if d < 0)
    return f"{med:+.0f} ch, smaller on {better}/{len(pairs)}"


def rows_md(header, lines):
    out = ["| " + " | ".join(header) + " |",
           "|" + "|".join("---" if i == 0 else "--:"
                          for i in range(len(header))) + "|"]
    out += ["| " + " | ".join(str(c) for c in l) + " |" for l in lines]
    return "\n".join(out)


# ----------------------------------------------------------------- summary
S = {k: stats(k) for k, _ in PATHS}
n = len(ROWS)
json_n = sum(1 for r in ROWS if r["json"])
fits_any = sum(1 for r in ROWS
               if any(got(r, k) and got(r, k).get("fits") is not None
                      for k, _ in PATHS))

prof_diffs = [got(r, "profile")["chars"] - got(r, "packedB")["chars"]
              for r in ROWS if got(r, "profile") and got(r, "packedB")]

# Encryption overhead, measured per document rather than asserted.
free_over = [got(r, "free")["over"] for r in ROWS if got(r, "free")]
keyed_over = [got(r, "keyed")["over"] for r in ROWS if got(r, "keyed")]
free_on_profile = [r for r in ROWS if got(r, "free") and got(r, "free")["basedOn"] == "profile"]
free_on_packed = [r for r in ROWS if got(r, "free") and got(r, "free")["basedOn"] == "packedB"]

# Documents where encryption was refused, and why.
refused = [(r["name"], r["free"]["error"]) for r in ROWS
           if isinstance(r.get("free"), dict) and "error" in r["free"]]

wrong_ok = [r["name"] for r in ROWS
            for k in ("free", "keyed")
            if got(r, k) and not got(r, k).get("wrongRejected")]

# Signatures, measured with real keys.
sig = [r["signed"] for r in ROWS if r.get("signed")]
rsa_sig = sig[0]["rsa"]["signatureBytes"] if sig else None
ec_sig = sig[0]["ecdsa"]["signatureBytes"] if sig else None
rsa_full_fits = sum(1 for s in sig if s["rsa"]["fullFits"])
rsa_sigonly_fits = sum(1 for s in sig if s["rsa"]["sigOnlyFits"])
ec_sigonly_fits = sum(1 for s in sig if s["ecdsa"]["sigOnlyFits"])
# The baseline must be the SAME starting point the signature rows were
# built on, which is the path `free` used. Taking "profile or packed"
# instead produced 58 against 66 for a signed code -- more documents fitting
# WITH a signature than without, which is impossible and was the giveaway.
def _baseline(r):
    bas = r["free"]["basedOn"] if got(r, "free") else "packedB"
    return got(r, bas)


base_fits = sum(1 for r in ROWS if r.get("signed")
                and _baseline(r) and _baseline(r).get("fits") is not None)
signed_n = sum(1 for r in ROWS if r.get("signed"))

md = f"""# E18 — Every example document, every path, measured and verified

## Claim

Across the **{n} documents the site offers**, every path that is supposed to
work does, and every document that comes back comes back unchanged — checked
twice, once by the server and once by `python/hzqr.py`, because a
disagreement between the two does not raise an error. It decrypts to garbage
and looks like a wrong password.

The operational findings, in order of how much they decide:

1. **Encryption is free in the body and cheap in the header.** Measured over
   {len(free_over)} documents: the fetch-free form costs a median
   **{int(statistics.median(free_over)):+d} characters** and the key-record
   form **{int(statistics.median(keyed_over)):+d}** — it is *shorter* than
   the readable code it replaces. Not estimated: the same document encoded
   both ways and the two strings compared. The fetch-free spread is
   {min(free_over):+d} to {max(free_over):+d} and nothing else, because the
   cost is a fixed header and the body never changes.
2. **A profile is worth a median {abs(int(statistics.median(prof_diffs)))}
   characters** against plain packing, and is smaller on
   {sum(1 for d in prof_diffs if d < 0)} of the {len(prof_diffs)} documents
   where both paths work. Stated paired on purpose: `auto` declines the
   documents no profile beats, and those are the small ones, so the unpaired
   medians say the opposite of the truth.
3. **A wrong password was never accepted**, over
   {len([r for r in ROWS if got(r, 'free') or got(r, 'keyed')])} encrypted
   documents{'' if not wrong_ok else ' — except ' + ', '.join(wrong_ok)}.
4. **RSA is not implemented**, so nothing below is a payload this system can
   produce. The signature costs are measured with real keys on the real
   compressed bytes, to answer the one question that decides whether a signed
   prescription is possible at all: does it still fit.

## What was run

Each document was encoded by the live server through every path, decoded back
by the server, and decoded again by the Python implementation. Documents over
{D['crossCheckMaxBytes'] // 1024} kB skipped the cross-check only, not the
measurement.

{rows_md(["path", "measured", "fits one code", "round-trips", "Python agrees", "refused"],
         [[name, S[k]["n"], S[k]["fits"], S[k]["roundTrip"], S[k]["python"], S[k]["errors"]]
          for k, name in PATHS])}

Median payload. Note the second column: each path encodes a different
subset, so comparing the medians in the first column directly would be
comparing different documents. The paired column is the honest one — the
median over only those documents BOTH paths could encode. The two encrypted
rows were built on whichever readable path was best for that document, so
pairing them against packed measures *profile plus encryption* together,
which is why they come out ahead.

{rows_md(["path", "median characters", "paired against packed brotli"],
         [[name, S[k]["median"] if S[k]["median"] else "—", paired(k)]
          for k, name in PATHS])}

Of the {n} examples, **{json_n} are JSON** and {n - json_n} are not; the
profile path needs JSON and the others do not. **{fits_any}** fit in a single
QR code by at least one path.

## What encryption actually costs

The body is length-preserving, so the only cost is the header, and the two
forms differ in opposite directions:

{rows_md(["form", "documents", "median overhead", "what it buys"],
         [["Fetch-free, on a profile code", len(free_on_profile),
           f"+{int(statistics.median([got(r,'free')['over'] for r in free_on_profile]))} chars" if free_on_profile else "—",
           "needs no server, ever"],
          ["Fetch-free, on a packed code", len(free_on_packed),
           f"+{int(statistics.median([got(r,'free')['over'] for r in free_on_packed]))} chars" if free_on_packed else "—",
           "needs no server, ever"],
          ["Key record", len(keyed_over),
           f"{int(statistics.median(keyed_over)):+d} chars",
           "revocable, document kind hidden"]])}

The key-record form is **shorter than the readable code it replaces** on a
profile payload, because the key id displaces both the codec letter and the
profile id.

{"### Where encryption was refused" + chr(10) + chr(10) + chr(10).join(f"- `{nm}` — {er}" for nm, er in refused[:8]) if refused else ""}

## What a signature would cost, with real keys

**None of this is implemented.** The clinical suite is designed and not
built, so these are measurements of the cryptography, not of a payload the
system can emit. RSA-2048 because that is what SITHS end-entity certificates
are documented as; P-256 because mobile SITHS is documented as also
supporting it, which we could not confirm covers prescriptions.

{rows_md(["", "signature", f"of {signed_n} documents, still fit one code"],
         [["no signature", "—", base_fits],
          ["ECDSA P-256, signature only", f"{ec_sig} B", ec_sigonly_fits],
          ["RSA-PSS-2048, signature only", f"{rsa_sig} B", rsa_sigonly_fits],
          ["RSA, encrypted and signed", f"{rsa_sig} B + 256 B wrap", rsa_full_fits]])}

**An ECDSA signature costs no documents at all** — {ec_sig} bytes is not
enough to push any of them over the ceiling — while RSA costs
{base_fits - rsa_sigonly_fits} and RSA with encryption costs
{base_fits - rsa_full_fits}.

The gap between the ECDSA and RSA rows is the whole of the open question
flagged in the report: a signature that costs {ec_sig} bytes and one that
costs {rsa_sig} are not the same product, and which applies is a matter of
what a Swedish prescription's certificate chain can verify. We could not
establish it.

## What this does not show

- **It is not a compression benchmark.** The examples were chosen to
  demonstrate the site, so they flatter the catalogue: many were drawn from
  the same families the dictionaries were trained on. E02 and E12 measure
  compression on held-out documents and are the figures to quote.
- **One password, one key, one run.** Timing is not measured here, and
  scrypt dominates every encrypted operation.
- **The signature rows are arithmetic on real primitives, not a format.**
  There is no header design, no certificate, no chain, and no decoder. A real
  suite would add framing this does not count.
- **Round-trip equality is JSON equality**, so it does not catch key
  reordering or number reformatting that `json.loads` normalises away. The
  byte-exact check lives in the conformance vectors instead.
- **Only two implementations participate.** The C++ tool cannot read an
  encrypted code at all, and Android is out of scope.

## Reproducing

```sh
node research/E18-example-sweep/measure.mjs > research/E18-example-sweep/data.json
python3 research/E18-example-sweep/report.py
```

Generated {D['generated']} from `data.json`.
"""

(HERE / "README.md").write_text(md)
print(f"wrote {HERE / 'README.md'} from {len(ROWS)} rows")
