#!/usr/bin/env python3
"""Adversarial tests for the generality gate.

The gate exists to refuse dictionaries that memorised rather than learnt. A
suite that only checks it accepts good candidates proves nothing — and so does
one that only checks it rejects bad ones, because "reject everything" would
pass. All three cases are here.

    python3 scripts/test-gate.py
"""
import os, sys, unittest
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import catalog_lib as L

T = dict(min_train=40, min_heldout=20, min_best_for=4, min_families=2,
         beat_by=0.05, loo_floor=0.05)

def rows(spec):
    """spec: list of (kind, no_dict_bytes, candidate_bytes, incumbent_bytes)."""
    return [{"kind": k, "none": n, "cand": [c], "inc": [i]} for k, n, c, i in spec]

class TheMemoriser(unittest.TestCase):
    """A dictionary that is one held-out document verbatim. It wins
    enormously on that document and does nothing anywhere else — the exact
    shape of an artefact that looks spectacular and generalises to nothing."""
    def setUp(self):
        spec = [("fhir", 1000, 12, 900)]                       # the memorised one
        spec += [("fhir", 1000, 995, 900) for _ in range(29)]  # no help elsewhere
        self.rows = rows(spec)

    def test_rejected(self):
        fail, serves = L.gate(self.rows, 0, train_n=100, thresholds=T)
        self.assertTrue(fail, "the memoriser was admitted")
        self.assertEqual(serves, [0], "it should serve exactly the document it memorised")

    def test_rejected_on_breadth(self):
        fail, _ = L.gate(self.rows, 0, train_n=100, thresholds=T)
        self.assertTrue(any("best choice for only" in f for f in fail),
                        f"breadth did not catch it: {fail}")

    def test_narrow_winner_rejected_on_its_own_families(self):
        """A candidate can win a handful of documents outright and still be
        worse than the incumbents across the families it claims. Judging it
        only on its wins would admit it; judging it on every held-out
        document of those families does not."""
        spec = [("fhir", 1000, 12, 900), ("fhir", 1000, 11, 900),
                ("fhir", 1000, 10, 900), ("xml", 1000, 9, 900),
                ("xml", 1000, 400, 900)]
        spec += [("fhir", 1000, 995, 900) for _ in range(25)]
        r = rows(spec)
        fail, serves = L.gate(r, 0, train_n=100, thresholds=T)
        self.assertGreaterEqual(len(serves), T["min_best_for"],
                                "breadth alone would have let this through")
        self.assertFalse(any("best choice for only" in f for f in fail))
        self.assertTrue(any("does not beat" in f for f in fail),
                        f"the family-wide comparison did not catch it: {fail}")

class TheDuplicateFarm(unittest.TestCase):
    """100 training and 100 held-out documents that are all near-copies of one
    another. The split must empty the held-out set rather than score the
    candidate against its own twins."""
    def test_split_reports_it_unevaluable(self):
        # Real feeds of one kind differ in their NUMBERS, not their field
        # names — which is exactly why they are near-copies for compression
        # purposes. (An earlier version of this fixture varied a station id
        # as "A10", which the token pattern reads as a word, so the documents
        # stopped being near-copies and the test passed for the wrong reason.)
        corpus = [{"kind": "gbfs", "path": f"d{i}",
                   "bytes": (f'{{"station":"A","free":{i},"docks":{i+4},'
                             f'"lat":59.{i},"lon":18.{i}}}').encode()} for i in range(60)]
        train, held, unevaluable = L.split_heldout(corpus, n_per_kind=16)
        self.assertIn("gbfs", unevaluable,
                      f"a family of mutual near-copies was scored anyway: held={len(held)}")
        kept, rejected = unevaluable["gbfs"]
        self.assertGreater(rejected, 0)
        self.assertLess(kept, 4)

    def test_genuinely_distinct_documents_are_kept(self):
        """The same machinery must not throw away a varied family."""
        corpus = [{"kind": "mixed", "path": f"d{i}",
                   "bytes": (f'{{"topic":"subject number {i}",'
                             f'"body":"unrelated prose about {i*7} things",'
                             f'"tag{i}":"value {i*13}"}}').encode()} for i in range(60)]
        train, held, unevaluable = L.split_heldout(corpus, n_per_kind=16)
        self.assertNotIn("mixed", unevaluable)
        self.assertGreaterEqual(len(held), 8, "a varied family lost its held-out set")

class AGenuineCandidate(unittest.TestCase):
    """Without a positive case, 'reject everything' passes the suite."""
    def test_admitted(self):
        spec  = [("fhir", 1000, 400, 900) for _ in range(8)]
        spec += [("xml",  800,  340, 700) for _ in range(8)]
        spec += [("npm",  600,  260, 520) for _ in range(8)]
        spec += [("text", 2000, 1990, 1900) for _ in range(6)]   # does not help here
        fail, serves = L.gate(rows(spec), 0, train_n=120, thresholds=T)
        self.assertEqual(fail, [], f"a genuine candidate was rejected: {fail}")
        self.assertEqual(len(serves), 24)

class TheTailRule(unittest.TestCase):
    """A candidate must not win the median by making the worst cases worse."""
    def test_rejected_for_losing_the_tail(self):
        spec  = [("fhir", 1000, 400, 900) for _ in range(10)]
        spec += [("xml",  1000, 420, 900) for _ in range(9)]
        # same family, and the candidate is far worse than the incumbent here:
        # it does not "serve" this document, but it must still be judged on it
        spec += [("xml",  3000, 2900, 400) for _ in range(4)]
        fail, _ = L.gate(rows(spec), 0, train_n=120, thresholds=T)
        self.assertTrue(any("loses the tail" in f for f in fail),
                        f"the tail rule did not fire: {fail}")

if __name__ == "__main__":
    unittest.main(verbosity=2)
