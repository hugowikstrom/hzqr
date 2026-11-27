// Structure transforms for hZqr — the JavaScript half of the registry.
//
// python/structure.py is the conformance oracle. These two MUST produce
// byte-identical output, because a dictionary is trained on the bytes one of
// them emits and matched against the bytes the other emits. When they
// disagree the dictionary simply stops matching, silently, and the failure
// looks like "compression got worse" rather than like a bug. That is not
// hypothetical: pairing transformed data with a dictionary trained on
// untransformed data inverted the conclusion of a whole experiment (E10).
//
// testdata/transform-vectors.json, emitted by python/structure.py, is what
// holds the two together. See structure.test.mjs.
//
// WHY THE TRANSFORM BELONGS TO THE PROFILE
// It is frozen into the profile record beside the dictionary trained on its
// output. Changing a profile's transform requires a new profile id, for the
// same reason changing its dictionary does.

const SEP = "\x1f", SEC = "\x1d";
export const REGISTRY = new Map();
const def = (kind, impl) => REGISTRY.set(kind, { kind, ...impl });

// ------------------------------------------------------------------ identity
def("none", {
  exact: true,
  applicable: () => true,
  encode: (b) => b,
  decode: (b) => b,
});

// ------------------------------------------------------------------ JSON
// Keys sort by CODE POINT. Python's sorted() does that natively; JavaScript's
// default Array.sort() compares UTF-16 code units, which differs above the
// BMP — "\u{1F600}" sorts before "＀" by code point and after it by code
// unit. The vectors include an astral-plane key for exactly this reason.
function cmpCodePoint(a, b) {
  const A = [...a], B = [...b];
  const n = Math.min(A.length, B.length);
  for (let i = 0; i < n; i++) {
    const d = A[i].codePointAt(0) - B[i].codePointAt(0);
    if (d) return d;
  }
  return A.length - B.length;
}

// A number's SOURCE TEXT, not its value. json-shape-v1 tagged ints "i" and
// floats "f", which no JavaScript implementation can reproduce: JSON.parse
// gives 1 for "1.0" with no float-ness left to detect, and it loses precision
// above 2^53 outright. v2 carries the token, so there are no number
// formatting rules in the format and nothing left to diverge on.
class Num { constructor(text) { this.text = text; } }

def("json-shape-v2", {
  exact: false,                      // semantic: key order and whitespace are not kept
  applicable(b) { try { JSON.parse(b.toString("utf8")); return true; } catch { return false; } },
  encode(b) {
    const doc = JSON.parse(b.toString("utf8"), function (k, v, context) {
      return typeof v === "number" && context && context.source !== undefined
        ? new Num(context.source) : v;
    });
    const shape = [], values = [];
    (function walk(o) {
      if (o instanceof Num) { shape.push("S"); values.push("n" + o.text); return; }
      if (o === null || typeof o !== "object") {
        shape.push("S");
        values.push(o === null ? "\x00" : o === true ? "\x01" : o === false ? "\x02" : "s" + o);
        return;
      }
      if (Array.isArray(o)) { shape.push("A" + o.length); for (const v of o) walk(v); return; }
      const ks = Object.keys(o).sort(cmpCodePoint);
      shape.push("O" + ks.length); shape.push(...ks);
      for (const k of ks) walk(o[k]);
    })(doc);
    return Buffer.from(shape.join(SEP) + SEC + values.join(SEP), "utf8");
  },
  decode(b) {
    const text = b.toString("utf8");
    const cut = text.indexOf(SEC);
    const shape = cut > 0 ? text.slice(0, cut).split(SEP) : [];
    const vals = cut >= 0 ? text.slice(cut + 1) : "";
    const values = vals ? vals.split(SEP) : [];
    let i = 0, j = 0;
    const scalar = (s) =>
      s === "\x00" ? "null" : s === "\x01" ? "true" : s === "\x02" ? "false"
      : s[0] === "s" ? JSON.stringify(s.slice(1)) : s.slice(1);
    const walk = () => {
      const t = shape[i++];
      if (t[0] === "O") {
        const n = Number(t.slice(1)), ks = shape.slice(i, i + n); i += n;
        return "{" + ks.map((k) => JSON.stringify(k) + ":" + walk()).join(",") + "}";
      }
      if (t[0] === "A") {
        const n = Number(t.slice(1)), parts = [];
        for (let x = 0; x < n; x++) parts.push(walk());
        return "[" + parts.join(",") + "]";
      }
      return scalar(values[j++]);
    };
    return Buffer.from(shape.length ? walk() : "null", "utf8");
  },
});

// json-shape-v1 exists in 30 shipped catalogue profiles and cannot be
// implemented here — see the Num comment. Refuse it loudly rather than
// producing bytes that merely look plausible.
def("json-shape-v1", {
  exact: false,
  applicable: () => false,
  encode() { throw new Error("json-shape-v1 is not portable to JavaScript; re-mint the profile on json-shape-v2"); },
  decode() { throw new Error("json-shape-v1 is not portable to JavaScript; re-mint the profile on json-shape-v2"); },
});

// ------------------------------------------------------------------ markup
// Byte-level throughout. Decoding to a string and back would corrupt any
// input that is not valid UTF-8 and quietly break byte-exactness.
def("markup-split-v1", {
  exact: true,
  applicable(b) {
    const head = b.subarray(0, 200);
    let i = 0; while (i < head.length && (head[i] === 32 || head[i] === 9 || head[i] === 10 || head[i] === 13)) i++;
    return head[i] === 0x3c /* < */ && b.includes(0x3e /* > */);
  },
  encode(b) {
    const parts = [];
    let i = 0;
    while (i < b.length) {
      const lt = b.indexOf(0x3c, i);
      if (lt < 0) { parts.push(b.subarray(i)); break; }
      if (lt > i) parts.push(b.subarray(i, lt));
      const gt = b.indexOf(0x3e, lt);
      if (gt < 0) { parts.push(b.subarray(lt)); break; }
      parts.push(b.subarray(lt, gt + 1));
      i = gt + 1;
    }
    const isTag = parts.map((p) => p[0] === 0x3c);
    const tags = parts.filter((_, k) => isTag[k]);
    const text = parts.filter((_, k) => !isTag[k]);
    return Buffer.concat([
      Buffer.from(String(parts.length)), Buffer.from([0x1d]),
      Buffer.from(isTag.map((t) => (t ? 0x31 : 0x30))), Buffer.from([0x1d]),
      Buffer.concat(joinWith(tags, 0x1e)), Buffer.from([0x1d]),
      Buffer.concat(joinWith(text, 0x1e)),
    ]);
  },
  decode(b) {
    const a = b.indexOf(0x1d), c = b.indexOf(0x1d, a + 1), d = b.indexOf(0x1d, c + 1);
    const mask = b.subarray(a + 1, c);
    const tags = splitOn(b.subarray(c + 1, d), 0x1e);
    const text = splitOn(b.subarray(d + 1), 0x1e);
    const out = []; let ti = 0, xi = 0;
    for (const m of mask) out.push(m === 0x31 ? tags[ti++] : text[xi++]);
    return Buffer.concat(out);
  },
});

// ------------------------------------------------------------------ CSV
// Not a CSV parser: it splits on literal commas and keeps each line's own
// terminator, so the round trip is byte-exact by construction. A file whose
// quoting makes the comma counts disagree is simply not applicable.
def("csv-transpose-v1", {
  exact: true,
  applicable(b) {
    const ls = csvLines(b.subarray(0, 16000));
    if (ls.length < 4) return false;
    const n = count(ls[0].body, 0x2c);
    return n >= 1 && ls.slice(1).every((l) => l.body.length === 0 || count(l.body, 0x2c) === n);
  },
  encode(b) {
    const ls = csvLines(b);
    const cells = ls.map((l) => splitOn(l.body, 0x2c));
    const w = Math.max(...cells.map((c) => c.length));
    const cols = [];
    for (let i = 0; i < w; i++)
      cols.push(Buffer.concat(joinWith(cells.map((c) => (i < c.length ? c[i] : Buffer.from([0]))), 0x1f)));
    const terms = Buffer.concat(joinWith(ls.map((l) =>
      Buffer.from([...l.term].map((x) => (x === 0x0d ? 0x52 : 0x4e)))), 0x1f));
    return Buffer.concat([
      Buffer.from(`${ls.length},${w}`), Buffer.from([0x1d]),
      terms, Buffer.from([0x1d]), Buffer.concat(joinWith(cols, 0x1e)),
    ]);
  },
  decode(b) {
    const a = b.indexOf(0x1d), c = b.indexOf(0x1d, a + 1);
    const [nrows, w] = b.subarray(0, a).toString().split(",").map(Number);
    const terms = splitOn(b.subarray(a + 1, c), 0x1f).map((t) =>
      Buffer.from([...t].map((x) => (x === 0x52 ? 0x0d : 0x0a))));
    const colsRaw = b.subarray(c + 1);
    const cols = colsRaw.length ? splitOn(colsRaw, 0x1e).map((x) => splitOn(x, 0x1f)) : [];
    const out = [];
    for (let i = 0; i < nrows; i++) {
      const row = [];
      for (let j = 0; j < w; j++) row.push(cols[j][i]);
      while (row.length > 1 && row[row.length - 1].length === 1 && row[row.length - 1][0] === 0) row.pop();
      out.push(Buffer.concat(joinWith(row, 0x2c)), terms[i]);
    }
    return Buffer.concat(out);
  },
});

// ------------------------------------------------------------------ helpers
function joinWith(bufs, sep) {
  const out = [];
  bufs.forEach((b, i) => { if (i) out.push(Buffer.from([sep])); out.push(b); });
  return out.length ? out : [Buffer.alloc(0)];
}
function splitOn(buf, sep) {
  const out = []; let start = 0;
  for (let i = 0; i < buf.length; i++) if (buf[i] === sep) { out.push(buf.subarray(start, i)); start = i + 1; }
  out.push(buf.subarray(start));
  return out;
}
function count(buf, byte) { let n = 0; for (const x of buf) if (x === byte) n++; return n; }
function csvLines(b) {
  const out = []; let i = 0;
  while (i < b.length) {
    let j = i;
    while (j < b.length && b[j] !== 0x0a && b[j] !== 0x0d) j++;
    if (j >= b.length) { out.push({ body: b.subarray(i), term: Buffer.alloc(0) }); break; }
    let end = j + 1;
    if (b[j] === 0x0d && b[j + 1] === 0x0a) end = j + 2;
    out.push({ body: b.subarray(i, j), term: b.subarray(j, end) });
    i = end;
  }
  return out;
}

// ------------------------------------------------------------------ the API
export function applicable(b) {
  const out = ["none"];
  for (const [kind, t] of REGISTRY) {
    if (kind === "none") continue;
    try { if (t.applicable(b)) out.push(kind); } catch { /* not applicable */ }
  }
  return out;
}

// Semantic equality for the non-exact transforms, order-insensitively.
// JSON.stringify preserves insertion order, so comparing its output rejects a
// correct round trip whose keys came back sorted — which is exactly what
// json-shape does on purpose. Python's verify() compares parsed objects, where
// dict equality ignores order; this has to mean the same thing or the two
// implementations disagree about what "round-trips" means.
function canonical(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  return "{" + Object.keys(v).sort(cmpCodePoint)
    .map((k) => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}";
}

/** A transform may only be used on a document it provably round-trips. */
export function verify(kind, b) {
  const t = REGISTRY.get(kind);
  if (!t) return false;
  let back;
  try { back = t.decode(t.encode(b)); } catch { return false; }
  if (t.exact) return Buffer.compare(back, b) === 0;
  try { return canonical(JSON.parse(back.toString("utf8")))
             === canonical(JSON.parse(b.toString("utf8"))); } catch { return false; }
}
