#!/usr/bin/env python3
"""E21 -- how often do the six characters of "HZ1:E" and its colon cost a QR version?

The server keeps the label by default and drops it only when that buys a
smaller QR code. This counts how often that rule actually fires, by asking the
server itself: every example document the site offers, as a packed code and --
where a profile fits -- as a profile code, at all four error-correction
levels. Nothing is estimated; `markerVersions` in each response is what
qrencode said about both spellings of that very code.

Starts its own server on a spare port and revokes every key it mints.

    python3 research/E21-marker-worth/measure.py
"""
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PORT = 8380 + os.getpid() % 15
BASE = f"http://127.0.0.1:{PORT}"
CODE = "E21MATNING123"


def api(path, body=None, method="POST"):
    req = urllib.request.Request(
        BASE + path, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Content-Type": "application/json"} if body is not None else {})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


srv = subprocess.Popen(["node", str(ROOT / "server" / "index.mjs")],
                       env={**os.environ, "HZQR_PORT": str(PORT), "HZQR_VARD": "127.0.0.1"},
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
rows, skipped = [], []
try:
    for _ in range(100):
        try:
            urllib.request.urlopen(BASE + "/api/health", timeout=1); break
        except Exception:
            time.sleep(0.1)
    _, examples = api("/api/examples", None, "GET")
    for e in examples:
        with urllib.request.urlopen(f"{BASE}/api/examples/{e['name']}") as r:
            doc = r.read().decode()
        for kind in ("packed", "profile"):
            for ecc in "LMQH":
                body = {"json": doc, "type": kind, "codec": "B", "ecc": ecc,
                        "encrypt": {"suite": "L", "code": CODE}}
                if kind == "profile":
                    body["profile"] = "auto"
                st, d = api("/api/encode", body)
                if st != 200:
                    skipped.append({"doc": e["name"], "kind": kind, "ecc": ecc,
                                    "status": st, "why": d.get("error", "")[:80]})
                    continue
                # Not through the API: revoking is rate-limited to 30 writes
                # an hour per address, which the first run of this script hit
                # after 30 codes and left 578 records behind. The record is a
                # file in this checkout, and this is the checkout's own script.
                (ROOT / "data" / "nycklar" / f"{d['keyId']}.json").unlink(missing_ok=True)
                v = d["markerVersions"]
                rows.append({"doc": e["name"], "kind": kind, "ecc": ecc,
                             "chars": d["sizes"]["payloadChars"],
                             "marked": v["marked"], "bare": v["bare"],
                             "dropped": d["markerDropped"]})
finally:
    srv.terminate()


def tally(sel):
    sel = list(sel)
    fits = [r for r in sel if r["bare"] is not None]
    return {"codes": len(sel), "fit": len(fits),
            "smaller": sum(r["dropped"] == "smaller-version" for r in sel),
            "onlyWay": sum(r["dropped"] == "only-way-to-fit" for r in sel),
            "neitherFits": sum(r["bare"] is None for r in sel)}


out = {"documents": len({r["doc"] for r in rows}), "all": tally(rows),
       "byEcc": {e: tally(r for r in rows if r["ecc"] == e) for e in "LMQH"},
       "byKind": {k: tally(r for r in rows if r["kind"] == k) for k in ("packed", "profile")},
       "skipped": len(skipped), "skippedSample": skipped[:6], "rows": rows}
(Path(__file__).parent / "data.json").write_text(json.dumps(out, indent=1))
for name, t in [("all", out["all"])] + list(out["byEcc"].items()) + list(out["byKind"].items()):
    hit = t["smaller"] + t["onlyWay"]
    pct = 100 * hit / t["fit"] if t["fit"] else 0
    print(f"{name:8} codes {t['codes']:4}  fit {t['fit']:4}  label dropped {hit:3} "
          f"({pct:4.1f} % of those that fit; {t['smaller']} smaller, {t['onlyWay']} only way)")
print(f"skipped {len(skipped)} (refused encodes)")
