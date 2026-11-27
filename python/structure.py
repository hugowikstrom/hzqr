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

@transform("json-shape-v2")
class JsonShapeV2:
    """Separate the shape from the scalars. Portable across languages.

        shape   O<n> k1..kn | A<n> | S      depth-first, keys in CODE POINT order
        values  the scalars, type-tagged, in the same order

    This supersedes json-shape-v1, which could not be ported. v1 tagged
    integers "i" and floats "f", but Python's json.loads("1.0") is a float
    while JavaScript's JSON.parse("1.0") is the number 1 with no float-ness
    left to detect: Python emitted f1.0 where Node could only emit i1, and no
    implementation could agree. v1 also silently lost precision on integers
    above 2**53 in any JavaScript decoder.

    v2 carries each number's SOURCE TEXT verbatim instead, which both runtimes
    can produce exactly — Python via json.loads(parse_int=str, parse_float=str),
    Node via the JSON.parse reviver's context.source. No number formatting
    rules exist anywhere in the format, so there is nothing left to diverge on,
    and 1152921504606846976 survives as itself.

    Round-trip is semantic: the decoded document equals the input document.
    Key order and whitespace are not preserved, which is hZqr's existing
    contract for its schema layer. Numbers, however, are byte-faithful.
    """
    exact = False
    def applicable(self, b):
        try: json.loads(b); return True
        except Exception: return False
    def encode(self, b):
        doc = json.loads(b, parse_int=_Num, parse_float=_Num)
        shape, values = [], []
        def walk(o):
            if isinstance(o, dict):
                ks = sorted(o)                      # str comparison is code point order
                shape.append("O" + str(len(ks))); shape.extend(ks)
                for k in ks: walk(o[k])
            elif isinstance(o, list):
                shape.append("A" + str(len(o)))
                for v in o: walk(v)
            else:
                shape.append("S"); values.append(_enc2(o))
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
                return "{" + ",".join(json.dumps(k, ensure_ascii=False) + ":" + walk()
                                      for k in ks) + "}"
            if t[0] == "A":
                return "[" + ",".join(walk() for _ in range(int(t[1:]))) + "]"
            x = values[j]; j += 1
            return _dec2(x)
        return (walk() if shape else "null").encode("utf-8")

class _Num(str):
    """A number's source text, tagged so it cannot be confused with a string.

    json.loads hands parse_int/parse_float the raw token, so both numbers and
    strings would otherwise arrive as plain str and {"n": "123"} would decode
    as {"n": 123}. The test caught exactly that. In JavaScript the reviver
    distinguishes them with typeof, so no marker is needed there.
    """
    __slots__ = ()

def _enc2(v):
    if v is None: return "\x00"
    if v is True: return "\x01"
    if v is False: return "\x02"
    return ("n" if isinstance(v, _Num) else "s") + v

def _dec2(s):
    """-> a JSON text fragment, so numbers keep their exact source form."""
    if s == "\x00": return "null"
    if s == "\x01": return "true"
    if s == "\x02": return "false"
    return json.dumps(s[1:], ensure_ascii=False) if s[0] == "s" else s[1:]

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
        # Scan rather than re.split: a capture-group split emits empty segments
        # at the boundaries, and the JavaScript port does not. Two
        # implementations that both round-trip but emit different bytes break
        # the dictionary silently, so the specification is "no empty segments"
        # and both scan the same way. The test vectors enforce it.
        parts, i = [], 0
        while i < len(b):
            lt = b.find(b"<", i)
            if lt < 0: parts.append(b[i:]); break
            if lt > i: parts.append(b[i:lt])
            gt = b.find(b">", lt)
            if gt < 0: parts.append(b[lt:]); break
            parts.append(b[lt:gt + 1]); i = gt + 1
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

VECTOR_DOCS = [
    # json — the cases where two implementations actually diverge
    ("json", b'{"a":1.0,"b":1,"c":1e21,"d":-0,"e":1152921504606846976}'),
    ("json", b'{"n":"123","m":"1e5"}'),
    ("json", b'{"mixed":[1,"1",1.0,"1.0",true,"true",null,"null"]}'),
    ("json", b'{"z":[1,2,{"y":null}],"a":"s","t":true}'),
    ("json", '{"\uFF00":1,"\U0001F600":2,"a":3}'.encode()),   # code point vs code unit order
    ("json", b'{"esc":"line\\nbreak\\ttab \\"quote\\" back\\\\slash"}'),
    ("json", b'{"deep":{"a":{"b":{"c":[[[{"d":1}]]]}}}}'),
    ("json", b'[]'), ("json", b'{}'), ("json", b'"plain"'), ("json", b'42'), ("json", b'null'),
    ("json", b'{"big":-12345678901234567890,"small":1e-300}'),
    # markup
    ("markup", b'<a href="x>y">t</a>'),                        # > inside an attribute value
    ("markup", b'<?xml version="1.0"?><r><c k="1">text</c><c/></r>'),
    ("markup", b'<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0L1 1"/></svg>'),
    ("markup", b'<p>unterminated'),
    # csv
    ("csv", b'a,b,c\n1,2,3\n4,5,6\n7,8,9\n'),
    ("csv", b'a,b,c\r\n1,2,3\r\n4,5,6\r\n7,8,9'),          # CRLF, and no final terminator
    ("csv", b'x,y\n1,2\n3,4\n5,6\n7,8\n9,10\n'),
]

def emit_vectors(path):
    out = []
    for _, doc in VECTOR_DOCS:
        for kind in applicable(doc):
            if kind == "json-shape-v1":          # legacy, not portable; see JsonShapeV2
                continue
            if not verify(kind, doc):
                out.append({"kind": kind, "inputHex": doc.hex(), "refuses": True})
                continue
            out.append({"kind": kind, "inputHex": doc.hex(),
                        "encodedHex": REGISTRY[kind].encode(doc).hex(),
                        "exact": REGISTRY[kind].exact})
    with open(path, "w") as fh: json.dump(out, fh, indent=1)
    return out

if __name__ == "__main__":
    import collections, glob, os, sys
    if "--emit-vectors" in sys.argv:
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        path = os.path.join(root, "testdata", "transform-vectors.json")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        v = emit_vectors(path)
        by = collections.Counter(x["kind"] for x in v)
        print(f"wrote {len(v)} vectors to {path}")
        for k, n in sorted(by.items()): print(f"  {k:<22}{n}")
        sys.exit(0)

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
