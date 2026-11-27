#!/usr/bin/env python3
"""Harvest a broad, real corpus of QR-plausible payloads from open sources.

No credentials, no scraping of anything behind a login, nothing but public
APIs and public repositories that exist to be read programmatically. Every
document is stored with the kind it came from, so the clustering can be
told afterwards how well it generalised across kinds.

    python3 scripts/harvest-corpus.py <out-dir> [max-per-kind]
"""
import json, os, re, sys, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor

OUT = sys.argv[1]; CAP = int(sys.argv[2]) if len(sys.argv) > 2 else 400
UA = {"User-Agent": "hzqr-corpus-research/1.0 (compression research; contact proj@nattviken.com)"}
MINB, MAXB = 300, 120_000

def get(url, timeout=20, limit=400_000):
    try:
        req = urllib.request.Request(url, headers=UA)
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read(limit)
    except Exception:
        return None

def get_index(url):
    """Index endpoints must be read whole — a truncated one is not JSON."""
    return get(url, timeout=60, limit=40_000_000)

def jload(b):
    try: return json.loads(b)
    except Exception: return None

import hashlib
def save(kind, name, data, ext):
    if not data or not (MINB <= len(data) <= MAXB): return 0
    try: data.decode("utf-8")
    except Exception: return 0
    d = os.path.join(OUT, kind); os.makedirs(d, exist_ok=True)
    safe = re.sub(r"[^A-Za-z0-9._-]", "_", name)[:70] + "-" + hashlib.sha1(name.encode()).hexdigest()[:8]
    open(os.path.join(d, f"{safe}.{ext}"), "wb").write(data)
    return 1

def fetch_many(kind, urls, ext, namer=None):
    urls = urls[:CAP]
    def one(u):
        b = get(u)
        # name from the WHOLE url: last segments collide constantly (/latest, /json)
        return save(kind, (namer(u) if namer else re.sub(r"https?://", "", u)), b, ext)
    with ThreadPoolExecutor(max_workers=8) as ex:
        n = sum(ex.map(one, urls))
    print(f"  {kind:<18} {n:>4} documents")
    return n

def split_array(kind, url, ext="json"):
    """Endpoints that return one big array — each element is its own document."""
    b = get(url)
    if not b: print(f"  {kind:<18}    0 (unreachable)"); return 0
    arr = jload(b)
    if arr is None: return 0
    if isinstance(arr, dict): arr = list(arr.values())
    n = 0
    for i, el in enumerate(arr[:CAP]):
        n += save(kind, f"{i:04d}", json.dumps(el, ensure_ascii=False).encode(), ext)
    print(f"  {kind:<18} {n:>4} documents")
    return n

print("building URL lists from index endpoints...")
total = 0

# --- JSON Schema: the SchemaStore catalogue lists several hundred schemas
cat = get_index("https://www.schemastore.org/api/json/catalog.json")
j = jload(cat) if cat else None
if j:
    urls = [x["url"] for x in j.get("schemas", []) if x.get("url", "").endswith(".json")]
    total += fetch_many("json-schema", urls, "json")
else:
    print("  json-schema        0 (index unavailable)")

# --- OpenAPI: apis.guru indexes thousands of real API descriptions
lst = get_index("https://api.apis.guru/v2/list.json")
j = jload(lst) if lst else None
if j:
    specs = []
    for api in j.values():
        for v in api.get("versions", {}).values():
            u = v.get("swaggerUrl")
            if u: specs.append(u); break
    total += fetch_many("openapi", specs, "json")

# --- package registries
pkgs = ["express","react","lodash","axios","webpack","typescript","eslint","vue","next","jest",
        "chalk","commander","moment","rxjs","redux","babel-core","prettier","vite","svelte","yargs",
        "debug","semver","glob","uuid","dotenv","cors","mongoose","socket.io","three","d3"]
total += fetch_many("npm", [f"https://registry.npmjs.org/{p}/latest" for p in pkgs], "json")
pys = ["requests","numpy","pandas","flask","django","scipy","pillow","boto3","click","rich",
       "pydantic","httpx","sqlalchemy","pytest","black","mypy","fastapi","uvicorn","jinja2","pyyaml"]
total += fetch_many("pypi", [f"https://pypi.org/pypi/{p}/json" for p in pys], "json")

# --- small REST payloads, one document per element
for kind, u in (("placeholder-post","https://jsonplaceholder.typicode.com/posts"),
                ("placeholder-user","https://jsonplaceholder.typicode.com/users"),
                ("placeholder-comment","https://jsonplaceholder.typicode.com/comments"),
                ("placeholder-todo","https://jsonplaceholder.typicode.com/todos")):
    total += split_array(kind, u)

# --- weather: the same shape, many places
cities = [(59.33,18.07),(57.71,11.97),(55.60,13.00),(63.83,20.26),(65.58,22.15),(60.17,24.94),
          (59.91,10.75),(55.68,12.57),(64.15,-21.94),(51.51,-0.13),(48.86,2.35),(52.52,13.40),
          (41.90,12.50),(40.42,-3.70),(38.72,-9.13),(52.37,4.90),(50.85,4.35),(47.37,8.54),
          (48.21,16.37),(50.08,14.44),(52.23,21.01),(47.50,19.04),(44.43,26.10),(42.70,23.32),
          (37.98,23.73),(41.01,28.98),(55.75,37.62),(50.45,30.52),(53.35,-6.26),(40.71,-74.01)]
total += fetch_many("weather", [f"https://api.open-meteo.com/v1/forecast?latitude={a}&longitude={b}"
                                f"&hourly=temperature_2m,precipitation&daily=sunrise,sunset&timezone=auto"
                                for a, b in cities], "json", namer=lambda u: u.split("latitude=")[1][:12])

# --- bike share: GBFS, a published feed standard, many operators
sysv = get_index("https://raw.githubusercontent.com/MobilityData/gbfs/master/systems.csv")
if sysv:
    rows = sysv.decode("utf-8", "replace").splitlines()[1:]
    disc = []
    for r in rows:
        parts = r.split(",")
        for p2 in parts:
            p2 = p2.strip().strip('"')
            if p2.startswith("http") and ("gbfs" in p2 or p2.endswith(".json")):
                disc.append(p2)
    def gbfs_feeds(u):
        b = get(u, timeout=12)
        if not b: return []
        jj = jload(b)
        if jj is None: return []
        out = []
        data = jj.get("data", {})
        langs = data.values() if isinstance(data, dict) else []
        for lang in langs:
            for f in (lang.get("feeds", []) if isinstance(lang, dict) else []):
                if f.get("name") in ("station_information","system_information","free_bike_status","vehicle_types"):
                    out.append(f["url"])
        return out
    with ThreadPoolExecutor(max_workers=8) as ex:
        feeds = [u for sub in ex.map(gbfs_feeds, disc[:60]) for u in sub]
    total += fetch_many("gbfs", feeds, "json", namer=lambda u: re.sub(r"https?://","",u)[:60])

# --- news feeds: RSS and Atom XML
feeds = ["https://feeds.bbci.co.uk/news/rss.xml","https://feeds.bbci.co.uk/news/world/rss.xml",
 "https://feeds.bbci.co.uk/news/technology/rss.xml","https://rss.nytimes.com/services/xml/rss/nyt/World.xml",
 "https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml","https://www.theguardian.com/world/rss",
 "https://www.theguardian.com/uk/technology/rss","https://news.ycombinator.com/rss",
 "https://lwn.net/headlines/rss","https://www.svt.se/nyheter/rss.xml",
 "https://api.sr.se/api/rss/program/83","https://feeds.arstechnica.com/arstechnica/index",
 "https://www.wired.com/feed/rss","https://hnrss.org/newest","https://blog.rust-lang.org/feed.xml",
 "https://devblogs.microsoft.com/feed/","https://github.blog/feed/","https://www.phoronix.com/rss.php",
 "https://xkcd.com/rss.xml","https://feeds.feedburner.com/TechCrunch"]
total += fetch_many("rss-atom", feeds, "xml", namer=lambda u: re.sub(r"https?://","",u).replace("/","_")[:60])

# --- Wikipedia REST summaries: short, highly structured JSON
titles = ["QR_code","Data_compression","Brotli","Zstandard","HL7","FHIR","Base64","Huffman_coding",
 "Arithmetic_coding","Lempel-Ziv","Information_theory","Claude_Shannon","Reed-Solomon_error_correction",
 "Barcode","Unicode","UTF-8","JSON","XML","YAML","CSV","Cryptography","Public-key_cryptography",
 "Digital_signature","Electronic_health_record","Clinical_trial","Systematic_review","Meta-analysis",
 "Randomized_controlled_trial","Evidence-based_medicine","Pharmacovigilance"]
total += fetch_many("wikipedia", [f"https://en.wikipedia.org/api/rest_v1/page/summary/{t}" for t in titles],
                    "json", namer=lambda u: u.rsplit("/",1)[-1])

# --- whole-repository trees: one index call, then raw files
def from_repo(kind, repo, branch, pattern, ext, cap=None):
    idx = get_index(f"https://api.github.com/repos/{repo}/git/trees/{branch}?recursive=1")
    j = jload(idx) if idx else None
    if not j or "tree" not in j:
        print(f"  {kind:<18}    0 (tree unavailable)"); return 0
    rx = re.compile(pattern)
    paths = [t["path"] for t in j["tree"] if t["type"] == "blob" and rx.search(t["path"])]
    step = max(1, len(paths) // (cap or CAP))
    paths = paths[::step][:cap or CAP]
    return fetch_many(kind, [f"https://raw.githubusercontent.com/{repo}/{branch}/{p}" for p in paths],
                      ext, namer=lambda u: u.split(f"/{branch}/", 1)[-1].replace("/", "_"))

total += from_repo("svg", "simple-icons/simple-icons", "master", r"^icons/.*\.svg$", "svg", cap=250)
total += from_repo("openapi-yaml", "OAI/OpenAPI-Specification", "main", r"\.(yaml|yml)$", "yaml", cap=120)
total += from_repo("csv", "datasets/covid-19", "main", r"\.csv$", "csv", cap=40)
total += from_repo("csv-core", "datasets/country-codes", "main", r"\.csv$", "csv", cap=20)
total += from_repo("markdown-web", "mdn/content", "main", r"^files/en-us/web/http/.*index\.md$", "md", cap=200)
total += from_repo("geojson", "johan/world.geo.json", "master", r"\.geo\.json$", "json", cap=200)
total += from_repo("ical", "niccokunzmann/python-recurring-ical-events", "master", r"\.ics$", "ics", cap=120)
total += from_repo("toml-yaml", "rust-lang/crates.io-index", "master", r"^[a-z]{2}/[a-z]{2}/", "json", cap=120)

print(f"\nharvested {total} documents into {OUT}")
for k in sorted(os.listdir(OUT)):
    p = os.path.join(OUT, k)
    if os.path.isdir(p):
        fs = os.listdir(p)
        sz = sorted(os.path.getsize(os.path.join(p, f)) for f in fs)
        print(f"  {k:<20}{len(fs):>5} docs   median {sz[len(sz)//2]:>6} B")
