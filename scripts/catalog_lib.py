#!/usr/bin/env python3
"""The catalogue machinery, as a library.

Everything here was written inside scripts/build-catalog-v2.py and is lifted
out unchanged so that the learning loop uses the SAME code rather than a
second copy. Two copies of a selection rule drift, and when they drift the
symptom is a dictionary that quietly stops matching.

The pieces, and why each exists:

  collect / dedup        a harvested corpus contains duplicates, and one
                         validation document with a byte-identical twin in
                         training inflated a published figure by six points
  split_heldout          a document joins the held-out set only if it is NOT
                         a near-copy of anything left in training; a family of
                         mutual near-copies is reported unevaluable rather
                         than scored against its own twins
  cluster                farthest-point seeding over token features; it
                         maximises coverage, not utility, so it is a candidate
                         GENERATOR and never a selector
  build_dict            assembles a dictionary under a byte cap, round-robin
                         by ascending size so the cap holds a spread of sizes
  choose_transform       measured, never assumed, with "none" always in the
                         running and a verified round trip required
  greedy_select          facility location over the measurement matrix: a
                         dictionary earns a place only by being the best
                         choice for documents no earlier one covers

build-catalog-v2.py still carries its own copies of these. Collapsing it onto
this library needs the byte-for-byte acceptance test described in the plan
(it must reproduce catalog/profiles/index.json exactly), which is a full
rebuild; until then this library is the authority for new work and that
duplication is a known debt.
"""
import collections, glob, hashlib, json, os, re, statistics, subprocess, sys
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "python"))
import structure as ST                                    # the one transform authority

DICT_CAP = 32 * 1024
NEAR = 0.90                     # token-set similarity above which two documents are near-copies
WORKERS = 12

# ----------------------------------------------------------------- corpus
def collect(kind, paths, cap=None, lo=250, hi=100_000):
    out = []
    for p in (sorted(paths)[:cap] if cap else sorted(paths)):
        try:
            if not (lo <= os.path.getsize(p) <= hi): continue
            b = open(p, "rb").read(); b.decode("utf-8")
        except Exception: continue
        out.append({"kind": kind, "path": p, "bytes": b})
    return out

def standard_corpus(fhir=None, fhirxml=None, web=None):
    """The corpus the catalogue was built from, so learning sees the same world."""
    c  = collect("repo-examples", glob.glob(f"{ROOT}/examples/*.json"))
    c += collect("repo-testdata", glob.glob(f"{ROOT}/testdata/**/*.json", recursive=True))
    c += collect("catalog-docs",  glob.glob(f"{ROOT}/catalog/documents/*.json"))
    if fhir:
        c += collect("fhir-json", [p for p in glob.glob(f"{fhir}/*.json")
                                   if not any(x in p for x in (".profile.", ".canonical.", ".schema."))])
    if fhirxml:
        c += collect("fhir-xml", [p for p in glob.glob(f"{fhirxml}/*.xml") if ".profile." not in p])
    c += collect("system-xml", glob.glob("/usr/share/*/*.xml") + glob.glob("/usr/share/*/*/*.xml"), cap=1200)
    c += collect("repo-markdown", glob.glob(f"{ROOT}/**/*.md", recursive=True))
    c += collect("repo-text", glob.glob(f"{ROOT}/**/*.txt", recursive=True))
    c += collect("repo-source", glob.glob(f"{ROOT}/**/*.mjs", recursive=True)
                              + glob.glob(f"{ROOT}/**/*.js", recursive=True))
    if web and os.path.isdir(web):
        for k in sorted(os.listdir(web)):
            d = os.path.join(web, k)
            if os.path.isdir(d): c += collect(f"web-{k}", glob.glob(f"{d}/*"))
    return c

def dedup(corpus):
    """Drop byte-identical documents. Returns (corpus, dropped)."""
    seen, out, dropped = set(), [], 0
    for d in corpus:
        h = hashlib.sha256(d["bytes"]).hexdigest()
        if h in seen: dropped += 1; continue
        seen.add(h); out.append(d)
    return out, dropped

# ------------------------------------------------- near-duplicate aware split
TOKEN = re.compile(rb"[A-Za-z_][A-Za-z0-9_]{2,}")
def tokens(d, limit=40000):
    return frozenset(m.group().lower() for m in TOKEN.finditer(d["bytes"][:limit]))
def similarity(a, b):
    i = len(a & b)
    return 0.0 if not i else i / (len(a) + len(b) - i)

def split_heldout(corpus, n_per_kind=16, near=NEAR):
    """-> (train, held, unevaluable). A document is held out only when it is
    not a near-copy of anything remaining in training, so a family of mutual
    near-copies yields nothing to score and is named instead."""
    kinds = collections.Counter(d["kind"] for d in corpus)
    held, train, unevaluable = [], [], {}
    for k in kinds:
        grp = [d for d in corpus if d["kind"] == k]
        with ThreadPoolExecutor(max_workers=WORKERS) as ex:
            tk = list(ex.map(tokens, grp))
        step = max(1, len(grp) // n_per_kind)
        picked, rejected = [], 0
        for i in range(len(grp)):
            if i % step or len(picked) >= n_per_kind: continue
            if any(similarity(tk[i], tk[j]) > near for j in range(len(grp)) if j != i and j not in picked):
                rejected += 1; continue
            picked.append(i)
        if rejected and len(picked) < 4: unevaluable[k] = (len(picked), rejected)
        ps = set(picked)
        for i, d in enumerate(grp): (held if i in ps else train).append(d)
    return train, held, unevaluable

# ----------------------------------------------------------------- codecs
def compress_len(buf, dictpath=None, codec="B"):
    if codec == "B":
        a = ["brotli", "-q", "11", "-c", "-"] if not dictpath else ["brotli", "-q", "11", "-D", dictpath, "-c", "-"]
    else:
        a = ["zstd", "-19", "-q", "-c"] if not dictpath else ["zstd", "-19", "-q", "-D", dictpath, "-c"]
    r = subprocess.run(a, input=buf, capture_output=True)
    return len(r.stdout) if r.returncode == 0 and r.stdout else None

# ----------------------------------------------------------------- clustering
def features(d, top=70):
    c = collections.Counter(m.group().lower() for m in TOKEN.finditer(d["bytes"][:40000]))
    return frozenset(w.decode() for w, _ in c.most_common(top))
def jaccard_distance(a, b):
    i = len(a & b)
    return 1.0 if not i else 1.0 - i / (len(a) + len(b) - i)

def cluster(train, n_clusters):
    """Farthest-point seeding, then nearest-centre assignment. Deterministic.
    A coverage heuristic: it deliberately seeds outliers, so it generates
    candidates and must never be used to select them."""
    with ThreadPoolExecutor(max_workers=WORKERS) as ex:
        for d, f in zip(train, ex.map(features, train)): d["f"] = f
    train = [d for d in train if d["f"]]
    seeds = [max(range(len(train)), key=lambda i: len(train[i]["f"]))]
    dmin = [jaccard_distance(train[i]["f"], train[seeds[0]]["f"]) for i in range(len(train))]
    while len(seeds) < min(n_clusters, len(train)):
        nxt = max(range(len(train)), key=lambda i: dmin[i])
        seeds.append(nxt)
        for i in range(len(train)):
            dd = jaccard_distance(train[i]["f"], train[nxt]["f"])
            if dd < dmin[i]: dmin[i] = dd
    members = collections.defaultdict(list)
    for i, d in enumerate(train):
        members[min(seeds, key=lambda s: jaccard_distance(d["f"], train[s]["f"]))].append(i)
    return train, seeds, members

# ----------------------------------------------------------------- dictionaries
def build_dict(blobs, cap=DICT_CAP):
    """Round-robin by ascending size, so the cap holds a spread of document
    sizes rather than the first two large ones."""
    bs = sorted([b for b in blobs if b], key=len)
    parts, total, i = [], 0, 0
    while bs and total < cap and i <= 4 * len(bs):
        b = bs[i % len(bs)]; i += 1
        if total + len(b) > cap: b = b[: cap - total]
        parts.append(b); total += len(b)
    return b"\n".join(parts)[:cap]

def transform_bytes(kind, b):
    try: return ST.REGISTRY[kind].encode(b) if kind != "none" else b
    except Exception: return None

def choose_transform(docs, workdir, tag, codec="B", cap=DICT_CAP):
    """Measured, never assumed. 'none' is always in the running, and a
    transform may only be considered on documents it provably round-trips."""
    kinds = [k for k in ST.applicable(docs[0])
             if k != "json-shape-v1" and all(ST.verify(k, d) for d in docs[:8])]
    inner_tr, inner_te = (docs[:-2], docs[-2:]) if len(docs) > 3 else (docs, docs[:1])
    best = ("none", None)
    for k in kinds:
        tr = [transform_bytes(k, d) for d in inner_tr]
        te = [transform_bytes(k, d) for d in inner_te]
        if any(x is None for x in tr) or any(x is None for x in te): continue
        dp = os.path.join(workdir, f"probe-{tag}.bin")
        with open(dp, "wb") as fh: fh.write(build_dict(tr, cap))
        cost = sum(compress_len(x, dp, codec) or 1 << 30 for x in te)
        if best[1] is None or cost < best[1]: best = (k, cost)
    return best[0]

# ----------------------------------------------------------------- selection
def greedy_select(rows, n_cands, limit=None, min_share=0.0):
    """Facility location: at each step take the dictionary that improves the
    total most. Within (1 - 1/e) of optimal for this objective, so the curve
    it produces is a lower bound on what better selection reaches."""
    none = [r["none"] for r in rows]
    cur, order = list(none), []
    avail = set(range(n_cands))
    oracle = [min(none[i], min(rows[i]["with"])) for i in range(len(rows))]
    maxgain = max(1, sum(none) - sum(oracle))
    while avail and (limit is None or len(order) < limit):
        g = {j: sum(max(0, cur[i] - rows[i]["with"][j]) for i in range(len(rows))) for j in avail}
        j = max(g, key=lambda x: g[x])
        if g[j] <= 0 or g[j] < min_share * maxgain: break
        avail.discard(j); order.append(j)
        cur = [min(cur[i], rows[i]["with"][j]) for i in range(len(rows))]
    return order, cur

# ----------------------------------------------------------------- the gate
def p95(xs):
    s = sorted(xs)
    return s[min(len(s) - 1, int(round(0.95 * (len(s) - 1))))]

def served_by(rows, j):
    """Documents for which candidate j is the best candidate AND beats every
    already-published profile. Beating "no dictionary" is not serving: if a
    shipped profile already does better, the candidate adds nothing there.
    The first version of this rule only compared against no-dictionary, and
    the memoriser test walked straight through it."""
    out = []
    for i, r in enumerate(rows):
        v = r["cand"][j]
        if v is None: continue
        bar = min([x for x in r["inc"] if x] + [r["none"]])
        if v >= bar: continue
        others = [x for x in r["cand"] if x is not None]
        if others and v <= min(others): out.append(i)
    return out

def best_incumbent(rows, ix):
    """For each document, the best any already-published profile achieves,
    falling back to no dictionary. This is what a new candidate must beat —
    not merely 'better than nothing', which is a much lower bar."""
    return [min([v for v in rows[i]["inc"] if v] + [rows[i]["none"]]) for i in ix]

def gate(rows, j, train_n, thresholds):
    """-> (list of failure strings, documents served). Empty list means admit.

    The rules, and the reasoning, are documented in scripts/learn.py. The two
    that matter most are breadth and leave-one-out, because they are what
    separates a dictionary that learnt something from one that memorised a
    document. Best-of-N at ENCODE time is legitimate; best-of-N at MINT time
    is selection on the test set.
    """
    T, fail = thresholds, []
    if train_n < T["min_train"]:
        fail.append(f"only {train_n} training documents (needs {T['min_train']})")
    if len(rows) < T["min_heldout"]:
        fail.append(f"only {len(rows)} documents to judge on (needs {T['min_heldout']})")
    serves = served_by(rows, j)
    if len(serves) < T["min_best_for"]:
        fail.append(f"best choice for only {len(serves)} documents (needs {T['min_best_for']})")
    fams = {rows[i]["kind"] for i in serves}
    if len(fams) < T["min_families"]:
        fail.append(f"serves only {len(fams)} family/families (needs {T['min_families']})")
    if serves:
        # Measure over EVERY held-out document of the families this candidate
        # serves, not only the ones it wins. Scored on its wins alone it beats
        # the incumbents by construction, and could make its own families
        # worse everywhere else at no cost.
        fam_ix = [i for i, r in enumerate(rows)
                  if r["kind"] in fams and r["cand"][j] is not None]
        mine = [rows[i]["cand"][j] for i in fam_ix]
        inc = best_incumbent(rows, fam_ix)
        if not (statistics.median(mine) < statistics.median(inc) * (1 - T["beat_by"])):
            fail.append(f"median {statistics.median(mine):.0f} B does not beat the best "
                        f"incumbent's {statistics.median(inc):.0f} B by {T['beat_by']:.0%}")
        elif p95(mine) > p95(inc):
            fail.append(f"wins the median but loses the tail (p95 {p95(mine)} vs {p95(inc)})")
        if len(serves) > 1:
            drop = max((rows[i]["none"] - rows[i]["cand"][j], i) for i in serves)[1]
            rest = [i for i in serves if i != drop]
            m2 = [rows[i]["cand"][j] for i in rest]
            i2 = best_incumbent(rows, rest)
            if not (statistics.median(m2) < statistics.median(i2) * (1 - T["loo_floor"])):
                fail.append("leave-one-out: the gain was one document")
    return fail, serves
