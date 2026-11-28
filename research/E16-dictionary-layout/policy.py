#!/usr/bin/env python3
"""Price a dictionary-sizing POLICY, not just a cap.

Proposed: cap = clamp(5% of the available training data, 32 kB, 256 kB).

It is measured here against three references on the same held-out documents:
the flat 32 kB it replaces, each family's own measured knee (the unconstrained
best), and — the fair comparison — buying the SAME total storage by marginal
return, cheapest bytes-saved-per-kB first. A policy that allocates by how much
training data happens to exist is only right if that correlates with how much
the family can use.
"""
import collections, os, statistics, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(
    os.path.dirname(os.path.abspath(__file__)))), "scripts"))
import catalog_lib as L
WORK = "/tmp/claude-1000/-home-hugo-hzqr/a2282dc3-21dd-4ee5-8ac6-b9b279c04247/scratchpad/e16d"
os.makedirs(WORK, exist_ok=True)
GRID = [32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024, 2048]   # kB
MIN_KB, MAX_KB, SHARE = 32, 256, 0.05

fhir, fhirxml, web = (sys.argv[1:] + [None, None, None])[:3]
corpus = L.standard_corpus(fhir, fhirxml, web)
corpus, _ = L.dedup(corpus)
train, held, _ = L.split_heldout(corpus)
bt, bh = collections.defaultdict(list), collections.defaultdict(list)
for d in train: bt[d["kind"]].append(d["bytes"])
for d in held: bh[d["kind"]].append(d["bytes"])
fams = [k for k in sorted(bh) if len(bt.get(k, [])) >= 20 and len(bh[k]) >= 8]

# payload and dictionary bytes at every grid point, per family
curve = {}
for fam in fams:
    tr, he = bt[fam], bh[fam]
    avail = sum(len(b) for b in tr)
    pts = {}
    for kb in GRID:
        blob = L.build_dict(tr, kb * 1024)
        dp = os.path.join(WORK, "d.bin")
        with open(dp, "wb") as fh: fh.write(blob)
        pts[kb] = (statistics.median(L.compress_len(d, dp) for d in he), len(blob))
        if len(blob) < kb * 1024: break           # no more material to add
    curve[fam] = (avail, pts, len(he))

def totals(choice):
    pay = sum(curve[f][1][choice[f]][0] * curve[f][2] for f in fams)
    dic = sum(curve[f][1][choice[f]][1] for f in fams)
    return pay, dic

flat32 = {f: 32 for f in fams}
knee = {}
for f in fams:
    pts = curve[f][1]; best = min(v[0] for v in pts.values())
    knee[f] = min(kb for kb, v in pts.items() if v[0] <= best * 1.01)
policy = {}
for f in fams:
    avail_kb = curve[f][0] / 1024
    want = max(MIN_KB, min(MAX_KB, SHARE * avail_kb))
    policy[f] = min(curve[f][1], key=lambda kb: (abs(kb - want), kb))

p_flat, d_flat = totals(flat32)
p_pol, d_pol = totals(policy)
p_knee, d_knee = totals(knee)

# the fair comparison: same storage as the policy, bought by marginal return
budget = d_pol
alloc = {f: 32 for f in fams}
spent = sum(curve[f][1][32][1] for f in fams)
while True:
    best_step, best_f, best_kb = 0, None, None
    for f in fams:
        pts, n = curve[f][1], curve[f][2]
        cur = alloc[f]
        nxt = [kb for kb in pts if kb > cur]
        if not nxt: continue
        kb = min(nxt)
        d_cost = pts[kb][1] - pts[cur][1]
        if d_cost <= 0 or spent + d_cost > budget: continue
        gain = (pts[cur][0] - pts[kb][0]) * n
        if gain / d_cost > best_step: best_step, best_f, best_kb = gain / d_cost, f, kb
    if best_f is None: break
    spent += curve[best_f][1][best_kb][1] - curve[best_f][1][alloc[best_f]][1]
    alloc[best_f] = best_kb
p_marg, d_marg = totals(alloc)

print(f"{'strategy':<34}{'payload':>10}{'vs flat 32':>12}{'dictionaries':>14}")
for lab, p, d in (("flat 32 kB", p_flat, d_flat),
                  (f"policy: 5% of available, {MIN_KB}-{MAX_KB} kB", p_pol, d_pol),
                  ("same storage, bought by return", p_marg, d_marg),
                  ("each family's own knee", p_knee, d_knee)):
    print(f"{lab:<34}{p:>10.0f}{100*(p/p_flat-1):>11.1f}%{d/1e6:>12.2f} MB")

print(f"\n{'family':<26}{'avail':>9}{'policy':>9}{'by return':>11}{'knee':>8}{'payload pol':>13}")
for f in fams:
    print(f"{f:<26}{curve[f][0]//1024:>7} kB{policy[f]:>7} kB{alloc[f]:>9} kB"
          f"{knee[f]:>6} kB{curve[f][1][policy[f]][0]:>13.0f}")

bad = [(f, policy[f], alloc[f]) for f in fams if alloc[f] > policy[f] * 2]
if bad:
    print(f"\n  families the 5% rule underfunds relative to what they would earn:")
    for f, pol, mar in bad:
        pts = curve[f][1]
        print(f"    {f:<24}policy {pol:>5} kB -> {pts[pol][0]:>6.0f} B   "
              f"by return {mar:>5} kB -> {pts[mar][0]:>6.0f} B")
