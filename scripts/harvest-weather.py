#!/usr/bin/env python3
"""Weather from many services, so the family can actually be measured.

Thirty calls to one API is one schema with thirty sets of numbers in it. A
dictionary measured on that is measured against its own twins. This fetches
from providers with genuinely different schemas, and labels each by provider
so the split can be made across them as well as within them.

No API keys: every service here is open, and the User-Agent identifies the
research as met.no and weather.gov both require.
"""
import hashlib, json, os, re, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
OUT = sys.argv[1]
UA = {"User-Agent": "hzqr-corpus-research/1.0 (compression research; proj@nattviken.com)",
      "Accept": "*/*"}
MINB, MAXB = 300, 120_000

PLACES = [("stockholm",59.33,18.07),("goteborg",57.71,11.97),("malmo",55.60,13.00),
          ("umea",63.83,20.26),("kiruna",67.86,20.23),("oslo",59.91,10.75),
          ("bergen",60.39,5.32),("copenhagen",55.68,12.57),("helsinki",60.17,24.94),
          ("reykjavik",64.15,-21.94),("london",51.51,-0.13),("paris",48.86,2.35),
          ("berlin",52.52,13.40),("rome",41.90,12.50),("madrid",40.42,-3.70),
          ("lisbon",38.72,-9.13),("amsterdam",52.37,4.90),("vienna",48.21,16.37),
          ("warsaw",52.23,21.01),("athens",37.98,23.73),("newyork",40.71,-74.01),
          ("chicago",41.88,-87.63),("denver",39.74,-104.98),("seattle",47.61,-122.33),
          ("miami",25.76,-80.19),("anchorage",61.22,-149.90),("honolulu",21.31,-157.86),
          ("toronto",43.65,-79.38),("vancouver",49.28,-123.12),("sydney",-33.87,151.21)]

def get(url, timeout=25, limit=400_000, headers=None):
    try:
        req = urllib.request.Request(url, headers={**UA, **(headers or {})})
        with urllib.request.urlopen(req, timeout=timeout) as r: return r.read(limit)
    except Exception: return None

def save(provider, name, data, ext):
    if not data or not (MINB <= len(data) <= MAXB): return 0
    try: data.decode("utf-8")
    except Exception: return 0
    d = os.path.join(OUT, f"weather-{provider}"); os.makedirs(d, exist_ok=True)
    safe = re.sub(r"[^A-Za-z0-9._-]", "_", name)[:60] + "-" + hashlib.sha1(name.encode()).hexdigest()[:6]
    open(os.path.join(d, f"{safe}.{ext}"), "wb").write(data); return 1

# provider -> (url builder, extension, extra headers)
PROV = {
 "openmeteo-forecast": (lambda n,a,o: f"https://api.open-meteo.com/v1/forecast?latitude={a}&longitude={o}"
                        "&hourly=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m"
                        "&daily=sunrise,sunset,temperature_2m_max&timezone=auto", "json", None),
 "openmeteo-airquality": (lambda n,a,o: f"https://air-quality-api.open-meteo.com/v1/air-quality?latitude={a}"
                          f"&longitude={o}&hourly=pm10,pm2_5,ozone,nitrogen_dioxide&timezone=auto", "json", None),
 "openmeteo-marine": (lambda n,a,o: f"https://marine-api.open-meteo.com/v1/marine?latitude={a}&longitude={o}"
                      "&hourly=wave_height,wave_direction,wave_period&timezone=auto", "json", None),
 "metno": (lambda n,a,o: f"https://api.met.no/weatherapi/locationforecast/2.0/compact?lat={a:.3f}&lon={o:.3f}",
           "json", None),
 "nws": (lambda n,a,o: f"https://api.weather.gov/points/{a:.4f},{o:.4f}", "json", None),
 "wttr": (lambda n,a,o: f"https://wttr.in/{a},{o}?format=j1", "json", None),
 "7timer": (lambda n,a,o: f"https://www.7timer.info/bin/api.pl?lon={o}&lat={a}&product=civillight&output=json",
            "json", None),
 "smhi": (lambda n,a,o: f"https://opendata-download-metfcst.smhi.se/api/category/pmp3g/version/2/"
          f"geotype/point/lon/{o:.4f}/lat/{a:.4f}/data.json", "json", None),
 "geomet-ca": (lambda n,a,o: "https://api.weather.gc.ca/collections/climate-daily/items?"
               f"limit=20&bbox={o-0.3:.2f},{a-0.3:.2f},{o+0.3:.2f},{a+0.3:.2f}", "json", None),
}

total = 0
for prov, (mk, ext, hdr) in PROV.items():
    def one(p):
        n, a, o = p
        return save(prov, n, get(mk(n, a, o), headers=hdr), ext)
    with ThreadPoolExecutor(max_workers=5) as ex:
        n = sum(ex.map(one, PLACES))
    total += n
    print(f"  {prov:<24}{n:>4} documents")
print(f"\n{total} weather documents from {len(PROV)} services")
for k in sorted(os.listdir(OUT)):
    if k.startswith("weather-"):
        d = os.path.join(OUT, k); fs = os.listdir(d)
        sz = sorted(os.path.getsize(os.path.join(d, f)) for f in fs)
        print(f"  {k:<26}{len(fs):>4} docs  median {sz[len(sz)//2]:>7} B")
