#!/usr/bin/env python3
"""E05 report — the K-curve, by greedy facility location over matrix.json.

For a set S of dictionaries, a document's payload is min(no-dict, min over S),
because an encoder measures its options and picks the best — that is what
hzQR's analyse step already does. Greedy facility location adds, at each step,
the dictionary that improves the total most. That gives the whole K-curve from
one measurement matrix, and greedy is within (1 - 1/e) of optimal for this
objective, so the curve is a lower bound on what a smarter selection reaches.
"""
import json, statistics, collections

M = json.load(open("research/E05-dictionary-set/matrix.json"))
rows, cand, catIds = M["rows"], M["cand"], M["catIds"]
N, C = len(rows), len(cand)
DICT_KB = 32

none = [r["none"] for r in rows]
CA = [r["cand"] for r in rows]
CT = [r["cat"] for r in rows]

def summarize(best):
    return (statistics.median(best), sum(best),
            100 * (1 - statistics.median(best) / statistics.median(none)))

# ---------------------------------------------------- greedy facility location
cur = list(none)
chosen, curve = [], []
avail = set(range(C))
while avail:
    gains = {j: sum(max(0, cur[i] - CA[i][j]) for i in range(N)) for j in avail}
    j = max(gains, key=lambda x: gains[x])
    if gains[j] <= 0: break
    avail.discard(j); chosen.append(j)
    cur = [min(cur[i], CA[i][j]) for i in range(N)]
    med, tot, pct = summarize(cur)
    fallback = sum(1 for i in range(N) if cur[i] == none[i])
    curve.append({"K": len(chosen), "median": med, "total": tot, "gain": pct,
                  "fallback": fallback, "dict": cand[j]["id"],
                  "seed": cand[j]["seedGroup"]})

oracle_all = [min(none[i], min(CA[i])) for i in range(N)]
oracle_cat = [min(none[i], min(CT[i])) for i in range(N)]

print(f"{N} held-out documents, median source {statistics.median([r['raw'] for r in rows])} B")
print(f"{C} candidate dictionaries trained, {len(catIds)} existing catalogue dictionaries\n")
print("baseline, no dictionary at all:  median %d B" % statistics.median(none))
print()
print("  K   median payload   vs no dict   documents better off with no dict   storage")
for e in curve:
    if e["K"] in (1,2,3,5,8,10,16,20,25,32,50,64,75,100,128) or e["K"] == len(curve):
        print(f"{e['K']:>3}   {e['median']:>10.0f} B   {e['gain']:>9.1f}%   "
              f"{e['fallback']:>33}   {e['K']*DICT_KB/1024:>5.2f} MB")
print()
print(f"all {len(curve)} chosen (oracle over the whole candidate set): median "
      f"{statistics.median(oracle_all):.0f} B, {summarize(oracle_all)[2]:.1f}% below no-dict")
print(f"all {len(catIds)} existing catalogue dictionaries (oracle): median "
      f"{statistics.median(oracle_cat):.0f} B, {summarize(oracle_cat)[2]:.1f}% below no-dict, "
      f"{len(catIds)*8.46/1024:.2f} MB storage")

# where does a K=100 set stand against the existing 1000?
K = min(100, len(curve))
sel = chosen[:K]
best100 = [min(none[i], min(CA[i][j] for j in sel)) for i in range(N)]
print(f"\nK={K} newly trained ({K*DICT_KB/1024:.2f} MB) against the existing "
      f"{len(catIds)} ({len(catIds)*8.46/1024:.2f} MB):")
print(f"  median {statistics.median(best100):.0f} B against {statistics.median(oracle_cat):.0f} B")
wins = sum(1 for i in range(N) if best100[i] < oracle_cat[i])
print(f"  the {K}-set is smaller on {wins}/{N} documents")

print("\nper source group, K=%d:" % K)
for g in ("examples", "testdata", "catalog", "fhir"):
    idx = [i for i, r in enumerate(rows) if r["group"] == g]
    if not idx: continue
    print(f"  {g:<10} n={len(idx):<4} no dict {statistics.median([none[i] for i in idx]):>6.0f} B"
          f" -> K={K} {statistics.median([best100[i] for i in idx]):>6.0f} B"
          f"  ({100*(1-statistics.median([best100[i] for i in idx])/statistics.median([none[i] for i in idx])):>4.1f}%)"
          f"   existing catalogue {statistics.median([oracle_cat[i] for i in idx]):>6.0f} B")

print("\nwhich clusters the first 10 dictionaries came from:")
for e in curve[:10]:
    print(f"  {e['K']:>2}. {e['dict']}  seeded from {e['seed']:<9} -> median now {e['median']:.0f} B")

print("\nselection cost at encode time, brute force over K dictionaries at 15 ms each:")
for k in (10, 32, 100, 150, 1000):
    print(f"  K={k:<5}{k*0.015:>6.2f} s single-threaded, {k*0.015/12:>5.2f} s on 12 threads")
json.dump(curve, open("research/E05-dictionary-set/curve.json", "w"), indent=1)
