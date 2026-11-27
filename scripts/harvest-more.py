#!/usr/bin/env python3
"""Second harvest: the formats the first one left too thin to qualify a floor.

RSS/Atom, CSV, iCalendar, plain text and markdown had 3-14 documents each, so
neither the selection half nor the validation half could say anything about
them. This goes after volume in those kinds specifically.
"""
import hashlib, json, os, re, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
OUT = sys.argv[1]; CAP = int(sys.argv[2]) if len(sys.argv) > 2 else 300
UA = {"User-Agent": "hzqr-corpus-research/1.0 (compression research; contact proj@nattviken.com)"}
MINB, MAXB = 300, 120_000

def get(url, timeout=25, limit=400_000):
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
            return r.read(limit)
    except Exception: return None
def get_index(u): return get(u, 60, 40_000_000)
def jload(b):
    try: return json.loads(b)
    except Exception: return None
def save(kind, name, data, ext):
    if not data or not (MINB <= len(data) <= MAXB): return 0
    try: data.decode("utf-8")
    except Exception: return 0
    d = os.path.join(OUT, kind); os.makedirs(d, exist_ok=True)
    safe = re.sub(r"[^A-Za-z0-9._-]", "_", name)[:70] + "-" + hashlib.sha1(name.encode()).hexdigest()[:8]
    open(os.path.join(d, f"{safe}.{ext}"), "wb").write(data); return 1
def fetch_many(kind, urls, ext):
    urls = urls[:CAP]
    def one(u): return save(kind, re.sub(r"https?://", "", u), get(u), ext)
    with ThreadPoolExecutor(max_workers=8) as ex: n = sum(ex.map(one, urls))
    print(f"  {kind:<18}{n:>5} documents"); return n
def from_repo(kind, repo, branch, pattern, ext, cap=None):
    j = jload(get_index(f"https://api.github.com/repos/{repo}/git/trees/{branch}?recursive=1"))
    if not j or "tree" not in j:
        print(f"  {kind:<18}    0 (tree unavailable)"); return 0
    rx = re.compile(pattern)
    paths = [t["path"] for t in j["tree"] if t["type"] == "blob" and rx.search(t["path"])]
    step = max(1, len(paths) // (cap or CAP)); paths = paths[::step][:cap or CAP]
    return fetch_many(kind, [f"https://raw.githubusercontent.com/{repo}/{branch}/{p}" for p in paths], ext)

total = 0
# --- CSV at volume: statistical and reference datasets
for kind, repo, br, pat in (
    ("csv", "datasets/finance-vix", "main", r"\.csv$"),
    ("csv", "datasets/gdp", "main", r"\.csv$"),
    ("csv", "datasets/population", "main", r"\.csv$"),
    ("csv", "datasets/s-and-p-500-companies", "main", r"\.csv$"),
    ("csv", "datasets/geo-countries", "main", r"\.csv$"),
    ("csv", "plotly/datasets", "master", r"\.csv$"),
    ("csv", "vega/vega-datasets", "main", r"^data/.*\.csv$"),
):
    total += from_repo(kind, repo, br, pat, "csv", cap=120)
# --- iCalendar
for repo, br, pat in (("niccokunzmann/python-recurring-ical-events", "main", r"\.ics$"),
                      ("collective/icalendar", "main", r"\.ics$"),
                      ("jazzband/icalevents", "master", r"\.ics$")):
    total += from_repo("ical", repo, br, pat, "ics", cap=150)
# --- RSS and Atom at volume
feeds = [l.strip() for l in """
https://feeds.bbci.co.uk/news/rss.xml https://feeds.bbci.co.uk/news/world/rss.xml
https://feeds.bbci.co.uk/news/business/rss.xml https://feeds.bbci.co.uk/news/politics/rss.xml
https://feeds.bbci.co.uk/news/health/rss.xml https://feeds.bbci.co.uk/news/education/rss.xml
https://feeds.bbci.co.uk/news/science_and_environment/rss.xml https://feeds.bbci.co.uk/news/technology/rss.xml
https://feeds.bbci.co.uk/sport/rss.xml https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml
https://rss.nytimes.com/services/xml/rss/nyt/World.xml https://rss.nytimes.com/services/xml/rss/nyt/US.xml
https://rss.nytimes.com/services/xml/rss/nyt/Business.xml https://rss.nytimes.com/services/xml/rss/nyt/Technology.xml
https://rss.nytimes.com/services/xml/rss/nyt/Science.xml https://rss.nytimes.com/services/xml/rss/nyt/Health.xml
https://rss.nytimes.com/services/xml/rss/nyt/Sports.xml https://rss.nytimes.com/services/xml/rss/nyt/Arts.xml
https://www.theguardian.com/world/rss https://www.theguardian.com/uk/technology/rss
https://www.theguardian.com/science/rss https://www.theguardian.com/business/rss
https://www.theguardian.com/uk/environment/rss https://www.theguardian.com/education/rss
https://news.ycombinator.com/rss https://lwn.net/headlines/rss https://hnrss.org/newest
https://hnrss.org/frontpage https://hnrss.org/best https://www.svt.se/nyheter/rss.xml
https://feeds.arstechnica.com/arstechnica/index https://www.wired.com/feed/rss
https://blog.rust-lang.org/feed.xml https://devblogs.microsoft.com/feed/ https://github.blog/feed/
https://www.phoronix.com/rss.php https://xkcd.com/rss.xml https://feeds.feedburner.com/TechCrunch
https://blog.golang.org/feed.atom https://planet.debian.org/rss20.xml https://lobste.rs/rss
https://www.reddit.com/r/programming/.rss https://stackoverflow.blog/feed/
https://aws.amazon.com/blogs/aws/feed/ https://engineering.fb.com/feed/
https://netflixtechblog.com/feed https://blog.cloudflare.com/rss/ https://www.theregister.com/headlines.atom
https://www.sciencedaily.com/rss/all.xml https://feeds.nature.com/nature/rss/current
""".split() if l.strip()]
total += fetch_many("rss-atom", feeds, "xml")
# --- plain text at volume: Project Gutenberg plain-text, and RFCs
total += fetch_many("plain-text", [f"https://www.rfc-editor.org/rfc/rfc{n}.txt" for n in
                                   list(range(1945, 1960)) + list(range(2616, 2626)) + list(range(7230, 7240)) +
                                   list(range(8259, 8266)) + list(range(9110, 9115))], "txt")
# --- markdown at volume
total += from_repo("markdown-web", "mdn/content", "main", r"^files/en-us/webassembly/.*index\.md$", "md", cap=120)
total += from_repo("markdown-doc", "kubernetes/website", "main", r"^content/en/docs/concepts/.*\.md$", "md", cap=200)
# --- more GBFS operators
sysv = get_index("https://raw.githubusercontent.com/MobilityData/gbfs/master/systems.csv")
if sysv:
    disc = []
    for r in sysv.decode("utf-8", "replace").splitlines()[1:]:
        for p2 in r.split(","):
            p2 = p2.strip().strip('"')
            if p2.startswith("http") and ("gbfs" in p2 or p2.endswith(".json")): disc.append(p2)
    def feeds_of(u):
        j = jload(get(u, 12))
        if not j: return []
        out = []
        for lang in (j.get("data", {}) or {}).values():
            for f in (lang.get("feeds", []) if isinstance(lang, dict) else []):
                out.append(f["url"])
        return out
    with ThreadPoolExecutor(max_workers=8) as ex:
        urls = [u for sub in ex.map(feeds_of, disc[60:200]) for u in sub]
    total += fetch_many("gbfs", urls, "json")
print(f"\nadded {total} documents")
for k in sorted(os.listdir(OUT)):
    d = os.path.join(OUT, k)
    if os.path.isdir(d): print(f"  {k:<20}{len(os.listdir(d)):>5}")
