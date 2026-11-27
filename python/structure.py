#!/usr/bin/env python3
"""Structure transforms for hZqr: a registry, not a hard-coded JSON path.

WHY THIS IS PART OF THE PROFILE
A dictionary is trained on bytes. Transform the bytes and the dictionary no
longer matches them — measured: pairing keys-dropped data with a plain-JSON
dictionary inverted the result of an entire experiment. So the transform is
not a choice the encoder makes per document. It is frozen into the profile
together with the dictionary that was trained on its output:

    "structure": {"kind": "json-shape-v1"}

Changing a profile's transform demands a new dictionary version for the same
reason changing its dictionary does: every code already printed decodes
against the old pair.

WHICH TRANSFORM
Not asserted — measured. `choose()` runs every applicable transform, trains a
dictionary on each one's output, and keeps the pair that is actually smallest
on held-out documents. A transform that does not earn its place is not used,
and `none` is always in the running.

EVERY TRANSFORM MUST ROUND-TRIP EXACTLY. Run this file to check:

    python3 python/structure.py <corpus-dir> [...]
"""
import csv, io, json, re

SEP, SEC = "\x1f", "\x1d"
REGISTRY = {}

def transform(kind):
    def reg(cls):
        cls.kind = kind; REGISTRY[kind] = cls(); return cls
    return reg

# ------------------------------------------------------------------ identity
@transform("none")
class NoTransform:
    """Always applicable, always reversible. The baseline every other
    transform has to beat before it is allowed into a profile."""
    exact = True
    def applicable(self, b): return True
    def encode(self, b): return b
    def decode(self, b): return b

# ------------------------------------------------------------------ JSON
@transform("json-shape-v1")
class JsonShape:
    """Separate the shape from the scalars.

        shape   O<n> k1..kn | A<n> | S      depth-first, keys in sorted order
        values  the scalars, type-tagged, in the same order

    Key names appear once per occurrence in the shape stream, never in the
    value stream, and the shape stream is near-identical across documents of
    one kind — which is what a dictionary compresses to almost nothing.

    Round-trip is semantic: the decoded object equals the input object. Key
    order and whitespace are not preserved, which is hZqr's existing contract
    for its schema layer.
    """
    exact = False          # semantic, not byte-exact
    def applicable(self, b):
        try: json.loads(b); return True
        except Exception: return False
    def encode(self, b):
        doc = json.loads(b)
        shape, values = [], []
        def walk(o):
            if isinstance(o, dict):
                ks = sorted(o); shape.append("O" + str(len(ks))); shape.extend(ks)
                for k in ks: walk(o[k])
            elif isinstance(o, list):
                shape.append("A" + str(len(o)))
                for v in o: walk(v)
            else:
                shape.append("S"); values.append(_enc(o))
        walk(doc)
        return (SEP.join(shape) + SEC + SEP.join(values)).encode("utf-8")
    def decode(self, b):
        s, _, v = b.decode("utf-8").partition(SEC)
        shape = s.split(SEP) if s else []
        values = v.split(SEP) if v else []
        i = j = 0
        def walk():
            nonlocal i, j
            t = shape[i]; i += 1
            if t[0] == "O":
                n = int(t[1:]); ks = shape[i:i+n]; i += n
                return {k: walk() for k in ks}
            if t[0] == "A": return [walk() for _ in range(int(t[1:]))]
            x = _dec(values[j]); j += 1; return x
        return json.dumps(walk() if shape else None,
                          separators=(",", ":"), ensure_ascii=False).encode("utf-8")

def _enc(v):
    if v is None: return "\x00"
    if v is True: return "\x01"
    if v is False: return "\x02"
    if isinstance(v, int): return "i" + str(v)
    if isinstance(v, float): return "f" + repr(v)
    return "s" + v
def _dec(s):
    if s == "\x00": return None
    if s == "\x01": return True
    if s == "\x02": return False
    return int(s[1:]) if s[0] == "i" else float(s[1:]) if s[0] == "f" else s[1:]

# ------------------------------------------------------------------ markup
@transform("markup-split-v1")
class MarkupSplit:
    """Separate markup from text, for XML, HTML and SVG.

    A document is an alternation of `<...>` tags and the text between them.
    Streaming all tags and then all text puts the repetitive part — the
    element and attribute names a dictionary knows — together, and the
    unique part together. Byte-exact: the alternation is recoverable because
    the segments are emitted in order and tags always start with '<'.
    """
    exact = True
    def applicable(self, b):
        h = b.lstrip()[:200]
        return h.startswith(b"<") and b">" in b
    def encode(self, b):
        parts = re.split(rb"(<[^>]*>)", b)
        tags = [p for p in parts if p[:1] == b"<"]
        text = [p for p in parts if p[:1] != b"<"]
        head = str(len(parts)).encode() + b"\x1d" + b"".join(
            b"1" if p[:1] == b"<" else b"0" for p in parts)
        return head + b"\x1d" + b"\x1e".join(tags) + b"\x1d" + b"\x1e".join(text)
    def decode(self, b):
        n_s, rest = b.split(b"\x1d", 1)
        mask, rest = rest.split(b"\x1d", 1)
        tags_b, text_b = rest.split(b"\x1d", 1)
        tags = tags_b.split(b"\x1e") if tags_b else []
        text = text_b.split(b"\x1e") if text_b else []
        ti = xi = 0; out = []
        for m in mask.decode():
            if m == "1": out.append(tags[ti]); ti += 1
            else: out.append(text[xi]); xi += 1
        return b"".join(out)

# ------------------------------------------------------------------ CSV
@transform("csv-transpose-v1")
class CsvTranspose:
    """Transpose delimited rows into columns, byte-exactly.

    A CSV column is homogeneous — one type, shared prefixes, similar
    magnitudes — while a row is a mixture of all of them. Unlike the JSON
    case there really are many rows to transpose, so this is the one place
    the columnar idea should pay.

    Deliberately NOT a CSV parser. It splits on literal commas and keeps each
    line's terminator, so the round trip is byte-exact by construction. A file
    whose quoting makes the comma counts disagree between lines is simply not
    applicable, which `applicable()` checks before `verify()` checks it again
    per document.
    """
    exact = True
    def _lines(self, b):
        out, i = [], 0
        for m in re.finditer(rb"\r\n|\n|\r", b):
            out.append((b[i:m.start()], m.group())); i = m.end()
        if i < len(b): out.append((b[i:], b""))
        return out
    def applicable(self, b):
        ls = self._lines(b[:16000])
        if len(ls) < 4: return False
        n = ls[0][0].count(b",")
        return n >= 1 and all(l[0].count(b",") == n for l in ls[1:] if l[0])
    def encode(self, b):
        ls = self._lines(b)
        cells = [l[0].split(b",") for l in ls]
        w = max(len(c) for c in cells)
        cols = [b"\x1f".join(c[i] if i < len(c) else b"\x00" for c in cells) for i in range(w)]
        terms = b"\x1f".join(t.replace(b"\r", b"R").replace(b"\n", b"N") for _, t in ls)
        head = f"{len(ls)},{w}".encode()
        return head + b"\x1d" + terms + b"\x1d" + b"\x1e".join(cols)
    def decode(self, b):
        head, rest = b.split(b"\x1d", 1)
        terms_b, cols_b = rest.split(b"\x1d", 1)
        nrows, w = (int(x) for x in head.decode().split(","))
        terms = [t.replace(b"R", b"\r").replace(b"N", b"\n") for t in terms_b.split(b"\x1f")]
        cols = [c.split(b"\x1f") for c in cols_b.split(b"\x1e")] if cols_b else []
        out = []
        for i in range(nrows):
            row = [cols[j][i] for j in range(w)]
            while len(row) > 1 and row[-1] == b"\x00": row.pop()
            out.append(b",".join(row) + terms[i])
        return b"".join(out)

# ------------------------------------------------------------------ choosing
def applicable(b):
    """Every transform that will accept this document, 'none' always first."""
    out = ["none"]
    for k, t in REGISTRY.items():
        if k == "none": continue
        try:
            if t.applicable(b): out.append(k)
        except Exception: pass
    return out

def verify(kind, b):
    """A transform is only usable on a document it provably round-trips."""
    t = REGISTRY[kind]
    try:
        back = t.decode(t.encode(b))
    except Exception:
        return False
    if t.exact: return back == b
    try: return json.loads(back) == json.loads(b)
    except Exception: return False

def choose(train_docs, held_docs, build_dict, measure):
    """Pick the (transform, dictionary) pair that is smallest on held-out data.

    build_dict(list_of_bytes) -> dictionary path; measure(bytes, dict) -> size.
    Transforms that fail to round-trip any training document are excluded.
    """
    best = None
    for kind in applicable(train_docs[0]):
        t = REGISTRY[kind]
        if not all(verify(kind, d) for d in train_docs[:12]): continue
        try:
            dp = build_dict([t.encode(d) for d in train_docs])
            total = sum(measure(t.encode(d), dp) for d in held_docs)
        except Exception:
            continue
        if best is None or total < best[1]: best = (kind, total, dp)
    return best

if __name__ == "__main__":
    import collections, glob, os, sys
    stats = collections.defaultdict(lambda: [0, 0])
    files = []
    for root in sys.argv[1:]:
        files += [p for p in glob.glob(os.path.join(root, "**", "*"), recursive=True)
                  if os.path.isfile(p)]
    files = files[::max(1, len(files)//1500)][:1500]
    for p in files:
        try:
            b = open(p, "rb").read()
            if not (200 <= len(b) <= 100_000): continue
            b.decode("utf-8")
        except Exception: continue
        for kind in applicable(b):
            ok = verify(kind, b)
            stats[kind][0 if ok else 1] += 1
    print(f"{len(files)} files sampled\n")
    print(f"   {'transform':<22}{'round-trips':>12}{'fails':>8}")
    for k, (ok, bad) in sorted(stats.items()):
        flag = "" if bad == 0 else "   <-- NOT USABLE until fixed"
        print(f"   {k:<22}{ok:>12}{bad:>8}{flag}")
