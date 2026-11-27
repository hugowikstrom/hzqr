#!/usr/bin/env python3
"""Generate the hzQR type catalogue: 1000 real-world document types.

The catalogue is a standard library of the kinds of documents people actually
want behind a QR code — menus, payment instructions, product descriptions,
tickets, certificates, timetables, prescriptions, checklists and so on. Each
type ships with a trained dictionary, so a sender can pick a catalogue profile
instead of training one.

    25 families x 8 subtypes x 5 languages = 1000 types

Names read `<family>-<subtype>-<lang>`, e.g. `menu-winelist-de`,
`payment-swish-sv`, `manual-safety-fr`.

**Language is a type dimension; size is not.** Measured: a dictionary trained
on one size class works within 1-4 percentage points of a dictionary trained on
the target size itself, because sizes of the same type share all their
vocabulary. Natural language is the opposite — a Swedish-trained dictionary
gives a 50 % discount on Swedish text but only 20 % on English. So the
catalogue spends its 1000 slots on languages and generates every size from the
same type.

Sizes: xs ~300 B, s ~1.2 kB, m ~4 kB, l ~12 kB, xl ~35 kB.

    python3 generate.py --list
    python3 generate.py --one menu-winelist-de m
    python3 generate.py --canonical DIR            one m-sized doc per type
    python3 generate.py --variants N DIR           N training docs per type,
                                                   spread across size classes

All content is fictional.
"""

import json
import random
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from lang import LANGS, CODES          # noqa: E402

SIZES = {"xs": 300, "s": 1200, "m": 4000, "l": 12000, "xl": 35000}
# Training spreads across the range so one dictionary serves every size.
TRAIN_SIZES = ["xs", "s", "m", "m", "l", "xl"]

# ------------------------------------------------------------------ helpers
class Ctx:
    """Language-bound generation helpers."""
    def __init__(self, lang, r):
        self.lang, self.r, self.L = lang, r, LANGS[lang]

    def nam(self):    return f"{self.r.choice(self.L['first'])} {self.r.choice(self.L['last'])}"
    def gata(self):   return f"{self.r.choice(self.L['street'])} {self.r.randint(1, 90)}"
    def stad(self):   return self.r.choice(self.L["city"])
    def tel(self):    return (f"+467{self.r.randint(0,9)}-{self.r.randint(100,999)} "
                              f"{self.r.randint(10,99)} {self.r.randint(10,99)}")
    def dat(self, y=2026): return f"{y}-{self.r.randint(1,12):02d}-{self.r.randint(1,28):02d}"
    def tid(self, y=2026): return (f"{self.dat(y)}T{self.r.randint(0,23):02d}:"
                                   f"{self.r.randint(0,59):02d}:00Z")
    def mening(self, lo=5, hi=14):
        w = [self.r.choice(self.L["words"]) for _ in range(self.r.randint(lo, hi))]
        return (" ".join(w)).capitalize() + "."
    def prosa(self, n=2):  return " ".join(self.mening(8, 20) for _ in range(n))
    def kr(self, lo, hi):  return round(self.r.uniform(lo, hi), 2)
    def term(self, familj): return self.r.choice(self.L["terms"][familj])
    def termer(self, familj): return self.L["terms"][familj]
    def valuta(self):      return self.L["money"][0]

FAMILIES = {}

def family(namn, subtyper, nyckel):
    def dek(fn):
        FAMILIES[namn] = {"subtyper": subtyper, "nyckel": nyckel, "fn": fn}
        return fn
    return dek

# --- 1. menu ----------------------------------------------------------------
@family("menu", ["lunch", "dinner", "drinks", "winelist", "allergen", "buffet",
                 "takeaway", "tasting"], "items")
def _(c, sub):
    r = c.r
    return {"header": {"venue": f"{c.r.choice(c.L['city'])} {sub}", "menu": sub,
                       "validFrom": c.dat(), "currency": c.valuta(),
                       "address": {"street": c.gata(), "city": c.stad()}},
            "record": lambda i: {
                "no": i + 1, "name": c.term("menu"),
                "description": c.mening(6, 14),
                "priceSek": c.kr(65, 495),
                "allergens": r.sample(c.termer("allergen"), r.randint(0, 3)),
                "vegetarian": r.choice([True, False]),
                **({"glass": c.kr(95, 240), "vintage": r.randint(2008, 2024)}
                   if sub == "winelist" else {})}}

# --- 2. payment -------------------------------------------------------------
@family("payment", ["swish", "bankgiro", "iban", "invoice", "card", "crypto",
                    "installment", "autogiro"], "instructions")
def _(c, sub):
    r = c.r
    varde = {"swish": f"123 {r.randint(100,999)} {r.randint(10,99)} {r.randint(10,99)}",
             "bankgiro": f"{r.randint(100,999)}-{r.randint(1000,9999)}",
             "iban": f"SE{r.randint(10,99)} 5000 0000 0583 {r.randint(1000,9999)}",
             "invoice": f"INV-2026-{r.randint(1000,9999)}",
             "card": f"**** **** **** {r.randint(1000,9999)}",
             "crypto": "".join(r.choice("0123456789abcdef") for _ in range(34)),
             "installment": f"{r.randint(3,24)}",
             "autogiro": f"{r.randint(100,999)}-{r.randint(1000,9999)}"}[sub]
    return {"header": {"documentType": "payment-instruction", "method": sub,
                       "payee": {"name": f"{c.stad()} AB", "orgNumber": "556677-8899",
                                 "vatNumber": "SE556677889901"},
                       "reference": f"OCR{r.randint(10**9, 10**10-1)}",
                       "currency": c.valuta(), "issued": c.dat(), "dueDate": c.dat(),
                       "totalSek": c.kr(120, 48000)},
            "record": lambda i: {
                "step": i + 1, "instruction": c.mening(6, 16),
                "field": c.term("payment"), "value": varde,
                "mandatory": r.choice([True, True, False])}}

# --- 3. product -------------------------------------------------------------
@family("product", ["description", "specs", "variants", "pricing", "compliance",
                    "accessories", "care", "comparison"], "entries")
def _(c, sub):
    r = c.r
    return {"header": {"sku": f"ART-{r.randint(10000,99999)}",
                       "name": f"{c.term('catalog')} {r.randint(100,900)}",
                       "section": sub, "updated": c.dat()},
            "record": lambda i: {
                "key": c.term("product"), "label": c.mening(2, 5),
                "value": r.choice([f"{r.randint(1,400)} mm", f"{c.kr(0.1,32)} kg",
                                   f"{r.randint(12,230)} V", f"{r.randint(1,36)} m"]),
                "detail": c.mening(8, 18) if sub in ("description", "care", "compliance") else None,
                "sortOrder": i + 1}}

# --- 4. receipt -------------------------------------------------------------
@family("receipt", ["retail", "restaurant", "fuel", "parking", "pharmacy",
                    "online", "refund", "donation"], "lines")
def _(c, sub):
    r = c.r
    return {"header": {"receiptNumber": f"KV-{r.randint(100000,999999)}", "type": sub,
                       "merchant": {"name": f"{c.stad()} {sub}", "orgNumber": "556677-8899",
                                    "address": c.gata(), "city": c.stad()},
                       "soldAt": c.tid(), "cashier": c.nam(),
                       "vatSummary": [{"rate": 25, "vatSek": c.kr(1, 900)},
                                      {"rate": 12, "vatSek": c.kr(0, 220)}]},
            "record": lambda i: {
                "line": i + 1, "article": c.term("receipt"),
                "quantity": r.randint(1, 6), "unitPriceSek": c.kr(5, 650),
                "vatRate": r.choice([25, 12, 6]), "discountSek": c.kr(0, 20)}}

# --- 5. ticket --------------------------------------------------------------
@family("ticket", ["train", "bus", "ferry", "concert", "cinema", "museum",
                   "conference", "season"], "segments")
def _(c, sub):
    r = c.r
    return {"header": {"ticketId": f"TKT-{r.randint(100000,999999)}", "kind": sub,
                       "holder": {"name": c.nam(), "birthYear": r.randint(1950, 2012)},
                       "issued": c.tid(), "validUntil": c.tid(2027),
                       "priceSek": c.kr(29, 1890), "transferable": r.choice([True, False])},
            "record": lambda i: {
                "leg": i + 1, "from": c.stad(), "to": c.stad(),
                "departure": c.tid(), "arrival": c.tid(),
                "seat": f"{r.randint(1,42)}{r.choice('ABCDEF')}",
                "label": c.term("ticket"),
                "gate": r.choice(["A", "B", "C", None])}}

# --- 6. certificate ---------------------------------------------------------
@family("certificate", ["training", "safety", "calibration", "origin", "quality",
                        "insurance", "membership", "vaccination"], "attestations")
def _(c, sub):
    r = c.r
    return {"header": {"certificateId": f"CERT-{r.randint(10000,99999)}", "kind": sub,
                       "subject": {"name": c.nam(), "reference": f"PN-{r.randint(1000,9999)}"},
                       "issuer": {"name": f"{c.stad()} AB", "accreditation": "SWEDAC 1234"},
                       "issued": c.dat(), "expires": c.dat(2029),
                       "signature": "".join(r.choice("0123456789abcdef") for _ in range(32))},
            "record": lambda i: {
                "clause": i + 1,
                "standard": f"{r.choice(['ISO','EN'])} {r.randint(1000,99999)}:{r.randint(2012,2026)}",
                "statement": c.mening(8, 18), "result": c.term("certificate"),
                "verifiedBy": c.nam()}}

# --- 7. schedule ------------------------------------------------------------
@family("schedule", ["timetable", "shift", "opening", "class", "maintenance",
                     "broadcast", "tournament", "delivery"], "slots")
def _(c, sub):
    r = c.r
    return {"header": {"scheduleFor": sub, "timezone": "Europe/Stockholm",
                       "week": r.randint(1, 52), "published": c.dat()},
            "record": lambda i: {
                "day": r.randint(1, 7),
                "start": f"{r.randint(5,22):02d}:{r.choice(['00','15','30','45'])}",
                "end": f"{r.randint(6,23):02d}:{r.choice(['00','15','30','45'])}",
                "title": c.term("schedule"), "resource": c.term("program"),
                "staff": c.nam() if r.random() < .6 else None}}

# --- 8. manual --------------------------------------------------------------
@family("manual", ["assembly", "safety", "troubleshooting", "cleaning", "firstuse",
                   "disposal", "firmware", "wiring"], "steps")
def _(c, sub):
    r = c.r
    return {"header": {"product": f"{c.term('catalog')} {r.randint(100,900)}",
                       "chapter": sub, "revision": f"{r.randint(1,9)}.{r.randint(0,9)}",
                       "language": c.lang, "pages": r.randint(2, 48)},
            "record": lambda i: {
                "step": i + 1,
                "text": c.prosa(1 if sub in ("firmware", "wiring") else 2),
                "warning": c.mening(6, 14) if r.random() < .25 else None,
                "tool": c.term("manual") if r.random() < .7 else None,
                "durationMinutes": r.randint(1, 45)}}

# --- 9. warranty ------------------------------------------------------------
@family("warranty", ["consumer", "commercial", "extended", "parts", "labour",
                     "exclusions", "claim", "transfer"], "clauses")
def _(c, sub):
    r = c.r
    return {"header": {"policyNumber": f"W-{r.randint(100000,999999)}", "scope": sub,
                       "product": f"ART-{r.randint(10000,99999)}",
                       "purchased": c.dat(r.randint(2022, 2026)),
                       "months": r.choice([12, 24, 36, 60]), "holder": c.nam()},
            "record": lambda i: {
                "section": f"{i + 1}", "heading": c.term("warranty"),
                "body": c.prosa(2)}}

# --- 10. inventory ----------------------------------------------------------
@family("inventory", ["stock", "count", "movement", "reorder", "serial",
                      "location", "shrinkage", "batch"], "items")
def _(c, sub):
    r = c.r
    return {"header": {"warehouse": f"{c.stad()} {r.randint(1,4)}", "view": sub,
                       "countedAt": c.tid(), "countedBy": c.nam()},
            "record": lambda i: {
                "sku": f"SKU-{10000 + i}", "name": c.term("inventory"),
                "shelf": f"{r.choice('ABCDE')}-{r.randint(1,40):02d}",
                "quantity": r.randint(0, 5000), "unitCostSek": c.kr(0.5, 890),
                "batch": f"B{r.randint(2024,2026)}-{r.randint(100,999)}" if sub == "batch" else None}}

# --- 11. invoice ------------------------------------------------------------
@family("invoice", ["standard", "credit", "proforma", "recurring", "reminder",
                    "selfbilling", "export", "partial"], "lines")
def _(c, sub):
    r = c.r
    return {"header": {"invoiceNumber": f"INV-2026-{r.randint(1000,9999)}", "kind": sub,
                       "issued": c.dat(), "due": c.dat(),
                       "seller": {"name": f"{c.stad()} AB", "orgNumber": "556677-8899",
                                  "address": {"street": c.gata(), "city": c.stad()}},
                       "buyer": {"name": c.nam(),
                                 "address": {"street": c.gata(), "city": c.stad()}},
                       "paymentTermsDays": r.choice([10, 20, 30, 60])},
            "record": lambda i: {
                "line": i + 1, "description": c.term("invoice"),
                "quantity": r.randint(1, 40), "unitPriceSek": c.kr(250, 1800),
                "vatRate": r.choice([25, 12, 6, 0]), "accountCode": r.randint(3000, 3999)}}

# --- 12. shipping -----------------------------------------------------------
@family("shipping", ["waybill", "customs", "pallet", "dangerous", "cold",
                     "returns", "pickup", "tracking"], "consignments")
def _(c, sub):
    r = c.r
    return {"header": {"manifestId": f"MAN-2026-{r.randint(1000,9999)}", "kind": sub,
                       "vehicle": {"registration": f"{r.choice('ABC')}{r.choice('DEF')}"
                                                   f"{r.choice('GHI')}{r.randint(10,99)}",
                                   "driver": c.nam()},
                       "departure": c.tid()},
            "record": lambda i: {
                "waybill": f"WB{700000 + i}",
                "receiver": {"name": c.nam(), "street": c.gata(), "city": c.stad()},
                "packages": r.randint(1, 12), "weightKg": round(r.uniform(.4, 980), 1),
                "service": c.term("shipping"),
                "unCode": f"UN{r.randint(1000,3500)}" if sub == "dangerous" else None}}

# --- 13. prescription -------------------------------------------------------
@family("prescription", ["medicine", "dosage", "renewal", "referral", "labresult",
                         "vaccination", "allergy", "discharge"], "entries")
def _(c, sub):
    r = c.r
    return {"header": {"recordId": f"RX-{r.randint(100000,999999)}", "kind": sub,
                       "patient": {"reference": f"PAT-{r.randint(10000,99999)}",
                                   "birthYear": r.randint(1935, 2020)},
                       "prescriber": c.nam(), "issued": c.dat()},
            "record": lambda i: {
                "item": i + 1,
                "substance": r.choice(["Paracetamol", "Ibuprofen", "Amoxicillin",
                                       "Levothyroxine", "Metformin", "Simvastatin"]),
                "strength": f"{r.choice([5,10,25,50,100,500])} mg",
                "form": c.term("prescription"), "dosage": c.mening(4, 10),
                "quantity": r.randint(10, 200),
                "icd10": r.choice(["J06.9", "M54.5", "I10", "E11.9", "R51", "Z00.0"])}}

# --- 14. credential ---------------------------------------------------------
@family("credential", ["idcard", "badge", "licence", "permit", "accesskey",
                       "studentid", "staffcard", "visitor"], "grants")
def _(c, sub):
    r = c.r
    return {"header": {"credentialId": f"CRD-{r.randint(100000,999999)}", "kind": sub,
                       "holder": {"name": c.nam(), "reference": f"ID-{r.randint(10000,99999)}"},
                       "issued": c.dat(), "expires": c.dat(2028), "revoked": False},
            "record": lambda i: {
                "resource": c.term("credential"),
                "level": r.randint(1, 4),
                "validFrom": c.dat(), "validTo": c.dat(2028),
                "note": c.mening(3, 8) if r.random() < .3 else None}}

# --- 15. form ---------------------------------------------------------------
@family("form", ["survey", "application", "consent", "registration", "feedback",
                 "incident", "order", "booking"], "fields")
def _(c, sub):
    r = c.r
    return {"header": {"formId": f"FRM-{r.randint(1000,9999)}", "kind": sub,
                       "title": c.mening(3, 7),
                       "version": f"{r.randint(1,5)}.{r.randint(0,9)}",
                       "submittedAt": c.tid() if r.random() < .5 else None},
            "record": lambda i: {
                "name": f"field_{i + 1}", "label": c.mening(2, 6),
                "type": r.choice(["text", "number", "select", "checkbox", "date", "scale"]),
                "required": r.choice([True, False]),
                "options": r.sample(c.termer("form"), r.randint(0, 4)),
                "value": r.choice([None, c.mening(1, 4), r.randint(1, 5)])}}

# --- 16. contract -----------------------------------------------------------
@family("contract", ["service", "lease", "employment", "nda", "purchase",
                     "sla", "termination", "amendment"], "clauses")
def _(c, sub):
    r = c.r
    return {"header": {"contractNumber": f"AVT-2026-{r.randint(100,999)}", "kind": sub,
                       "parties": [{"role": "a", "name": c.nam()},
                                   {"role": "b", "name": f"{c.stad()} AB"}],
                       "effectiveFrom": c.dat(), "effectiveTo": c.dat(2029),
                       "valueSek": c.kr(10000, 4_000_000)},
            "record": lambda i: {
                "number": f"{i + 1}", "heading": c.term("contract"),
                "body": c.prosa(2),
                "subClauses": [c.mening(8, 16) for _ in range(r.randint(0, 2))]}}

# --- 17. recipe -------------------------------------------------------------
@family("recipe", ["main", "dessert", "baking", "preserving", "drink",
                   "vegan", "glutenfree", "bulk"], "steps")
def _(c, sub):
    r = c.r
    return {"header": {"title": c.term("menu"), "category": sub,
                       "servings": r.randint(2, 40),
                       "prepMinutes": r.randint(5, 120), "cookMinutes": r.randint(0, 240),
                       "ingredients": [{"item": c.term("recipe"), "amount": r.randint(1, 800),
                                        "unit": r.choice(["g", "dl", "st", "msk"])}
                                       for _ in range(r.randint(5, 12))]},
            "record": lambda i: {
                "step": i + 1, "text": c.mening(10, 24),
                "minutes": r.randint(1, 60),
                "temperatureC": r.choice([None, 100, 175, 200, 225])}}

# --- 18. catalog ------------------------------------------------------------
@family("catalog", ["retail", "spareparts", "wholesale", "seasonal", "clearance",
                    "rental", "digital", "bundle"], "products")
def _(c, sub):
    r = c.r
    return {"header": {"catalogue": f"{c.stad()} {sub} 2026", "currency": c.valuta(),
                       "published": c.dat(), "validUntil": c.dat(2027)},
            "record": lambda i: {
                "sku": f"ART-{20000 + i}",
                "name": f"{c.term('catalog')} {r.randint(100,900)}",
                "priceSek": c.kr(99, 18900), "inStock": r.choice([True, True, False]),
                "description": c.mening(8, 18), "weightKg": round(r.uniform(.1, 32), 2)}}

# --- 19. report -------------------------------------------------------------
@family("report", ["annual", "incident", "audit", "progress", "environmental",
                   "financial", "inspection", "research"], "sections")
def _(c, sub):
    r = c.r
    return {"header": {"title": c.mening(3, 8), "kind": sub, "author": c.nam(),
                       "published": c.dat()},
            "record": lambda i: {
                "number": f"{i + 1}", "heading": c.term("report"),
                "paragraphs": [c.prosa(1) for _ in range(r.randint(1, 3))],
                "figures": r.randint(0, 3)}}

# --- 20. log ----------------------------------------------------------------
@family("log", ["access", "application", "audit", "security", "transaction",
                "maintenance", "driver", "temperature"], "entries")
def _(c, sub):
    r = c.r
    return {"header": {"source": sub, "host": "node-01", "from": c.tid(), "to": c.tid()},
            "record": lambda i: {
                "ts": c.tid(), "level": r.choice(["DEBUG", "INFO", "INFO", "WARN", "ERROR"]),
                "event": c.term("log"), "actor": c.nam(),
                "message": c.mening(4, 10), "durationMs": r.randint(0, 2400),
                "correlationId": "".join(r.choice("0123456789abcdef") for _ in range(16))}}

# --- 21. telemetry ----------------------------------------------------------
@family("telemetry", ["weather", "energy", "water", "airquality", "vibration",
                      "gps", "battery", "flow"], "samples")
def _(c, sub):
    r = c.r
    return {"header": {"deviceId": f"dev-{r.randint(1000,9999)}", "metric": sub,
                       "quantity": c.term("telemetry"),
                       "interval": r.choice(["PT1M", "PT5M", "PT1H"]),
                       "location": {"lat": round(r.uniform(62.3, 63.1), 4),
                                    "lon": round(r.uniform(17.6, 18.9), 4)}},
            "record": lambda i: {"t": 29400000 + i * 5,
                                 "v": round(r.uniform(-20, 120), 2),
                                 "q": r.choice(["ok", "ok", "ok", "est", "bad"])}}

# --- 22. route --------------------------------------------------------------
@family("route", ["hiking", "cycling", "driving", "boating", "ski",
                  "delivery", "patrol", "survey"], "waypoints")
def _(c, sub):
    r = c.r
    return {"header": {"routeName": f"{c.stad()} {sub}", "profile": sub,
                       "lengthKm": round(r.uniform(1, 120), 1),
                       "ascentM": r.randint(0, 2400)},
            "record": lambda i: {
                "seq": i + 1, "lat": round(r.uniform(62.3, 63.1), 5),
                "lon": round(r.uniform(17.6, 18.9), 5),
                "elevationM": r.randint(0, 340), "label": c.term("route"),
                "note": c.mening(3, 8) if r.random() < .2 else None}}

# --- 23. contact ------------------------------------------------------------
@family("contact", ["business", "personal", "emergency", "supplier", "customer",
                    "staff", "association", "support"], "contacts")
def _(c, sub):
    r = c.r
    return {"header": {"listName": sub, "owner": c.nam(), "updated": c.dat()},
            "record": lambda i: {
                "id": 2000 + i, "name": c.nam(), "role": c.term("contact"),
                "email": f"user{i}@example.{c.lang}", "phone": c.tel(),
                "city": c.stad(), "preferred": r.choice([True, False])}}

# --- 24. program ------------------------------------------------------------
@family("program", ["conference", "festival", "theatre", "sports", "church",
                    "school", "exhibition", "workshop"], "sessions")
def _(c, sub):
    r = c.r
    return {"header": {"event": f"{c.stad()} {sub} 2026", "venue": c.term("program"),
                       "city": c.stad(), "startDate": c.dat(), "endDate": c.dat()},
            "record": lambda i: {
                "slot": i + 1, "title": c.mening(2, 6), "speaker": c.nam(),
                "room": c.term("program"),
                "start": f"{r.randint(8,20):02d}:{r.choice(['00','30'])}",
                "durationMinutes": r.choice([20, 30, 45, 60, 90]),
                "abstract": c.mening(10, 22) if r.random() < .5 else None}}

# --- 25. checklist ----------------------------------------------------------
@family("checklist", ["preflight", "handover", "cleaning", "audit", "safety",
                      "opening", "closing", "install"], "checks")
def _(c, sub):
    r = c.r
    return {"header": {"checklistId": f"CHK-{r.randint(1000,9999)}", "kind": sub,
                       "performedBy": c.nam(), "performedAt": c.tid(),
                       "site": c.term("credential")},
            "record": lambda i: {
                "no": i + 1, "item": c.mening(3, 9), "status": c.term("checklist"),
                "comment": c.mening(4, 12) if r.random() < .2 else None,
                "photoRequired": r.choice([False, False, True])}}

# ================================================================== assembly
def alla_typer():
    return [f"{fam}-{sub}-{lang}"
            for fam in sorted(FAMILIES)
            for sub in FAMILIES[fam]["subtyper"]
            for lang in CODES]

def bygg(typnamn, storlek, r):
    fam, sub, lang = typnamn.rsplit("-", 2)
    spec = FAMILIES[fam]
    c = Ctx(lang, r)
    bitar = spec["fn"](c, sub)
    doc = dict(bitar["header"])
    doc["type"] = typnamn
    doc["lang"] = lang
    nyckel = spec["nyckel"]
    doc[nyckel] = []
    mal = SIZES[storlek]
    for i in range(20000):
        doc[nyckel].append(bitar["record"](i))
        if len(json.dumps(doc, ensure_ascii=False, indent=2).encode()) >= mal:
            break
    return doc

def skriv(doc, vag):
    vag.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf8")

def main():
    a = sys.argv[1:]
    typer = alla_typer()
    if not a or a[0] == "--list":
        print("\n".join(typer)); print(f"\n{len(typer)} types", file=sys.stderr); return
    if a[0] == "--one":
        storlek = a[2] if len(a) > 2 else "m"
        print(json.dumps(bygg(a[1], storlek, random.Random(a[1])), ensure_ascii=False, indent=2))
        return
    if a[0] == "--canonical":
        mal = Path(a[1]); mal.mkdir(parents=True, exist_ok=True)
        total = 0
        for t in typer:
            skriv(bygg(t, "m", random.Random(t)), mal / f"{t}.json")
            total += (mal / f"{t}.json").stat().st_size
        print(f"{len(typer)} files, {total:,} B -> {mal}"); return
    if a[0] == "--variants":
        antal, mal = int(a[1]), Path(a[2]); mal.mkdir(parents=True, exist_ok=True)
        for n, t in enumerate(typer):
            d = mal / t; d.mkdir(exist_ok=True)
            for i in range(antal):
                storlek = TRAIN_SIZES[i % len(TRAIN_SIZES)]
                skriv(bygg(t, storlek, random.Random(f"{t}#{i}")), d / f"{i:02d}-{storlek}.json")
            if n % 200 == 0: print(f"  {n}/{len(typer)}", file=sys.stderr)
        print(f"{len(typer)} types x {antal} variants -> {mal}"); return
    sys.exit(__doc__)

if __name__ == "__main__":
    main()
