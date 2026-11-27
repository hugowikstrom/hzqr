#!/usr/bin/env python3
"""Generate the 50 example JSON documents in this directory.

Every document is fictional. The point of the set is STRUCTURAL variety —
flat vs deeply nested, enum-heavy vs free text, integer vs float, few large
records vs many small ones — because that is what decides how well hzQR's
schema encoding and dictionary compression can do. Sizes span roughly
200 bytes to 100 kB.

Deterministic: each type seeds the RNG with its own name, so regenerating
produces byte-identical files.

    python3 generate.py            # write all 50
    python3 generate.py order-list # write one
"""

import json
import random
import sys
from pathlib import Path

HERE = Path(__file__).parent

# ----------------------------------------------------------------- word pools
FIRST = ["Anna", "Erik", "Maria", "Lars", "Karin", "Johan", "Eva", "Per", "Sara",
         "Nils", "Ingrid", "Olof", "Elin", "Gustav", "Linnea", "Axel", "Astrid",
         "Hugo", "Signe", "Emil", "Tove", "Birger", "Alva", "Sixten", "Maja"]
LAST = ["Andersson", "Johansson", "Karlsson", "Nilsson", "Eriksson", "Larsson",
        "Olsson", "Persson", "Svensson", "Gustafsson", "Pettersson", "Jonsson",
        "Lindgren", "Berg", "Sandberg", "Lundqvist", "Forsberg", "Holm"]
CITY = ["Härnösand", "Sundsvall", "Umeå", "Örnsköldsvik", "Sollefteå", "Kramfors",
        "Timrå", "Östersund", "Luleå", "Skellefteå", "Piteå", "Bollnäs"]
STREET = ["Storgatan", "Nybrogatan", "Skeppsbron", "Brunnshusgatan", "Köpmangatan",
          "Nattviksgatan", "Varvsgatan", "Kastellgatan", "Fiskaregatan"]
LOREM = ("tillsammans arbete projekt rapport möte beslut underlag förslag "
         "uppföljning planering resurser tidplan avstämning leverans kvalitet "
         "granskning åtgärd ansvarig status kommentar bilaga sammanfattning").split()

def name(r):      return f"{r.choice(FIRST)} {r.choice(LAST)}"
def email(r, n):  return n.lower().replace(" ", ".").translate(ÅÄÖ) + "@example.se"
def street(r):    return f"{r.choice(STREET)} {r.randint(1, 90)}"
def phone(r):     return f"+467{r.randint(0,9)}-{r.randint(100,999)} {r.randint(10,99)} {r.randint(10,99)}"
def date(r, y=2026): return f"{y}-{r.randint(1,12):02d}-{r.randint(1,28):02d}"
def stamp(r, y=2026):
    return f"{date(r, y)}T{r.randint(0,23):02d}:{r.randint(0,59):02d}:00Z"
def sentence(r, lo=5, hi=14):
    w = [r.choice(LOREM) for _ in range(r.randint(lo, hi))]
    return (" ".join(w)).capitalize() + "."

ÅÄÖ = str.maketrans({"å": "a", "ä": "a", "ö": "o", "Å": "A", "Ä": "A", "Ö": "O"})

# -------------------------------------------------------------- size control
def grow(doc, key, factory, target_bytes, r, cap=40000):
    """Append records until the pretty-printed document reaches target_bytes."""
    i = 0
    while i < cap:
        doc[key].append(factory(i, r))
        i += 1
        if i % 4 == 0 and len(json.dumps(doc, ensure_ascii=False, indent=2).encode()) >= target_bytes:
            break
    return doc

# =============================================================== the 50 types
# Each builder takes (r: random.Random) and returns the finished document.
BUILDERS = {}

def typ(namn, storlek):
    def dek(fn):
        BUILDERS[namn] = (fn, storlek)
        return fn
    return dek

# ---------------------------------------------------------- tiny (<1 kB)
@typ("app-config", 400)
def _(r):
    return {"appName": r.choice(["Nattviken Portal", "Nattviken Admin", "Nattviken Kiosk"]),
            "version": f"3.{r.randint(0,20)}.{r.randint(0,9)}",
            "environment": r.choice(["production", "staging", "development"]),
            "features": {"darkMode": r.choice([True, False]), "betaSearch": r.choice([True, False]),
                         "offlineCache": r.choice([True, False])},
            "limits": {"uploadMb": r.choice([10, 25, 50]), "sessionMinutes": r.choice([30, 60, 120]),
                       "retries": r.randint(1, 5)},
            "locale": "sv-SE", "timezone": "Europe/Stockholm"}

@typ("user-profile", 500)
def _(r):
    n = name(r)
    return {"id": 10427, "name": n, "email": email(r, n), "role": "editor",
            "active": True, "joined": date(r, 2024),
            "preferences": {"theme": "dark", "language": "sv", "emailDigest": "weekly"},
            "lastLogin": stamp(r)}

@typ("api-error", 300)
def _(r):
    return {"error": {"code": "VALIDATION_FAILED", "status": 422,
                      "message": "The request body did not pass validation.",
                      "fields": [{"field": "email", "issue": "malformed"},
                                 {"field": "age", "issue": "out_of_range"}],
                      "traceId": "4f8a2b1c9d3e4f5a", "timestamp": stamp(r)}}

@typ("feature-flags", 600)
def _(r):
    keys = ["new_checkout", "ai_summaries", "bulk_export", "dark_mode_v2",
            "realtime_sync", "legacy_import", "beta_scanner"]
    return {"environment": "production", "evaluatedAt": stamp(r),
            "flags": {k: {"enabled": r.choice([True, False]),
                          "rollout": r.choice([0, 5, 25, 50, 100])} for k in keys}}

@typ("geo-point", 250)
def _(r):
    return {"type": "Feature",
            "geometry": {"type": "Point",
                         "coordinates": [round(r.uniform(17.5, 18.4), 4),
                                         round(r.uniform(62.3, 63.1), 4)]},
            "properties": {"name": r.choice(["Nattviken", "Kattastrand", "Murberget",
                                             "Smitingen", "Älandsbro"]),
                           "municipality": "Härnösand",
                           "elevation": r.randint(0, 180),
                           "category": r.choice(["bay", "beach", "hill", "harbour", "island"])}}

@typ("webhook-event", 450)
def _(r):
    return {"id": "evt_9Xk2Lm", "type": "invoice.paid", "createdAt": stamp(r),
            "livemode": True, "data": {"invoiceId": "INV-2026-0442", "amountSek": 18750.00,
                                       "currency": "SEK", "customerId": 3311, "paid": True},
            "attempts": 1}

@typ("unit-conversions", 700)
def _(r):
    return {"base": "metric", "updated": date(r),
            "conversions": [{"from": "m", "to": "ft", "factor": 3.28084},
                            {"from": "kg", "to": "lb", "factor": 2.20462},
                            {"from": "l", "to": "gal", "factor": 0.264172},
                            {"from": "km", "to": "mi", "factor": 0.621371},
                            {"from": "c", "to": "f", "factor": 1.8, "offset": 32},
                            {"from": "ha", "to": "acre", "factor": 2.47105}]}

@typ("color-palette", 800)
def _(r):
    namn = ["hyperzip-blue", "ink", "paper", "fog", "moss", "amber", "rust", "slate"]
    hexar = ["#0785a9", "#111111", "#ffffff", "#d5d9dd", "#4f7a52", "#d9a441", "#a4452a", "#5a6570"]
    return {"name": "Nattviken", "version": 3,
            "colors": [{"token": n, "hex": h, "contrastAA": r.choice([True, False])}
                       for n, h in zip(namn, hexar)]}

# --------------------------------------------------------- small (1–5 kB)
@typ("invoice", 2500)
def _(r):
    kund = name(r)
    rader = [{"description": f"{r.choice(['Konsulttimmar','Licens','Support','Installation','Utbildning'])} {r.choice(['jan','feb','mar','apr'])}",
              "quantity": r.randint(1, 40), "unitPriceSek": round(r.uniform(250, 1800), 2),
              "vatRate": 25} for _ in range(r.randint(8, 14))]
    return {"invoiceNumber": "INV-2026-0442", "issued": date(r), "due": date(r),
            "seller": {"name": "Nattviken Teknik AB", "orgNumber": "556677-8899",
                       "address": {"street": street(r), "zip": "871 31", "city": "Härnösand"},
                       "vatNumber": "SE556677889901"},
            "buyer": {"name": kund, "email": email(r, kund),
                      "address": {"street": street(r), "zip": "852 29", "city": r.choice(CITY)}},
            "lines": rader,
            "totals": {"netSek": 48200.00, "vatSek": 12050.00, "grossSek": 60250.00},
            "paymentTerms": "30 dagar netto", "reference": "Projekt Nattviken 2026"}

@typ("recipe", 2000)
def _(r):
    return {"title": "Surströmmingsklämma med mandelpotatis",
            "servings": 4, "prepMinutes": 25, "cookMinutes": 0, "difficulty": "medium",
            "tags": ["norrländskt", "traditionellt", "fisk"],
            "ingredients": [{"item": "surströmming", "amount": 1, "unit": "burk"},
                            {"item": "tunnbröd", "amount": 4, "unit": "st"},
                            {"item": "mandelpotatis", "amount": 600, "unit": "g"},
                            {"item": "rödlök", "amount": 1, "unit": "st"},
                            {"item": "gräddfil", "amount": 2, "unit": "dl"},
                            {"item": "gräslök", "amount": 1, "unit": "knippe"},
                            {"item": "smör", "amount": 50, "unit": "g"}],
            "steps": [sentence(r, 10, 22) for _ in range(6)],
            "nutrition": {"kcal": 620, "proteinG": 28, "fatG": 24, "carbsG": 68}}

@typ("weather-forecast", 4000)
def _(r):
    doc = {"location": {"name": "Härnösand", "lat": 62.6323, "lon": 17.9389},
           "issued": stamp(r), "model": "HARMONIE-AROME", "hours": []}
    return grow(doc, "hours", lambda i, r: {
        "time": f"2026-11-{27 + i // 24:02d}T{i % 24:02d}:00:00Z",
        "temperatureC": round(r.uniform(-12, 4), 1),
        "windMs": round(r.uniform(0, 18), 1),
        "windDirection": r.choice(["N", "NE", "E", "SE", "S", "SW", "W", "NW"]),
        "precipitationMm": round(r.uniform(0, 4), 1),
        "symbol": r.choice(["clear", "cloudy", "snow", "sleet", "fog", "partly"]),
    }, 4000, r)

@typ("playlist", 3500)
def _(r):
    titlar = ["Nordlight", "Havsband", "Vinterdriva", "Skogsrå", "Midnattssol",
              "Isvak", "Fjällvind", "Brygga", "Norrsken", "Bottenhavet"]
    artister = ["Lost Connection", "Kolmila", "Ådalen Sound", "Fiskmås",
                "Granbarr", "Höga Kusten Trio"]
    doc = {"name": "Vinter 2026", "owner": name(r), "public": False,
           "created": date(r), "tracks": []}
    return grow(doc, "tracks", lambda i, r: {
        "position": i + 1, "title": f"{r.choice(titlar)} {r.choice(['', 'II', 'pt. 2', '(live)'])}".strip(),
        "artist": r.choice(artister), "durationSeconds": r.randint(118, 412),
        "bpm": r.randint(70, 160), "explicit": False,
        "addedAt": stamp(r), "playCount": r.randint(0, 840),
    }, 3500, r)

@typ("flight-booking", 2800)
def _(r):
    return {"bookingReference": "QR7K2M", "status": "confirmed", "booked": stamp(r),
            "passengers": [{"firstName": r.choice(FIRST), "lastName": r.choice(LAST),
                            "type": "adult", "seat": f"{r.randint(1,32)}{r.choice('ABCDEF')}",
                            "baggage": {"checkedKg": 23, "cabinKg": 8}} for _ in range(3)],
            "segments": [{"flightNumber": "SK1234", "carrier": "SAS",
                          "from": {"iata": "ADL", "name": "Höga Kusten Airport", "terminal": "1"},
                          "to": {"iata": "ARN", "name": "Stockholm Arlanda", "terminal": "4"},
                          "departure": stamp(r), "arrival": stamp(r),
                          "aircraft": "CRJ900", "durationMinutes": 65},
                         {"flightNumber": "SK2567", "carrier": "SAS",
                          "from": {"iata": "ARN", "name": "Stockholm Arlanda", "terminal": "5"},
                          "to": {"iata": "CPH", "name": "København Kastrup", "terminal": "3"},
                          "departure": stamp(r), "arrival": stamp(r),
                          "aircraft": "A320neo", "durationMinutes": 80}],
            "fare": {"baseSek": 2840.00, "taxesSek": 612.00, "totalSek": 3452.00,
                     "class": "economy", "refundable": False}}

@typ("bank-transactions", 5000)
def _(r):
    doc = {"account": {"iban": "SE45 5000 0000 0583 9825 7466", "currency": "SEK",
                       "holder": name(r), "type": "checking"},
           "period": {"from": "2026-10-01", "to": "2026-10-31"},
           "openingBalanceSek": 24150.42, "transactions": []}
    mott = ["ICA Kvantum", "Preem", "Systembolaget", "Apoteket", "Clas Ohlson",
            "SJ", "Spotify", "Hyra Nattviken Fastigheter", "Elnät Härnösand"]
    return grow(doc, "transactions", lambda i, r: {
        "id": f"TX{900000 + i}", "date": date(r), "counterparty": r.choice(mott),
        "amountSek": round(r.uniform(-4200, 800), 2),
        "category": r.choice(["groceries", "transport", "housing", "leisure", "health", "salary"]),
        "pending": False,
    }, 5000, r)

@typ("contact-list", 4500)
def _(r):
    doc = {"listName": "Leverantörer 2026", "owner": name(r), "updated": date(r), "contacts": []}
    return grow(doc, "contacts", lambda i, r: (lambda n: {
        "id": 2000 + i, "name": n, "company": f"{r.choice(['Nord','Höga Kusten','Ådalen','Botnia'])} "
                                              f"{r.choice(['Teknik','Bygg','Logistik','Data'])} AB",
        "email": email(r, n), "phone": phone(r),
        "city": r.choice(CITY), "tags": r.sample(["prio", "avtal", "ramavtal", "ny", "vilande"], 2),
    })(name(r)), 4500, r)

@typ("survey-response", 3000)
def _(r):
    fragor = ["Hur nöjd är du med leveransen?", "Hur upplevde du bemötandet?",
              "Skulle du rekommendera oss?", "Hur väl motsvarade produkten förväntningarna?",
              "Hur bedömer du priset?", "Hur enkelt var det att beställa?"]
    return {"surveyId": "SRV-2026-11", "title": "Kundnöjdhet kvartal 4",
            "respondent": {"id": 8812, "segment": "företag", "region": "Västernorrland"},
            "submitted": stamp(r), "completionSeconds": 184,
            "answers": [{"questionId": f"Q{i+1}", "question": q, "scale": "1-5",
                         "value": r.randint(1, 5), "comment": sentence(r) if r.random() < .5 else None}
                        for i, q in enumerate(fragor)],
            "npsScore": r.randint(0, 10)}

@typ("git-commits", 4800)
def _(r):
    doc = {"repository": "hugowikstrom/hzqr", "branch": "master", "commits": []}
    verb = ["Fix", "Add", "Refactor", "Document", "Speed up", "Simplify", "Harden"]
    obj = ["the Base45 decoder", "dictionary versioning", "the scanner loop",
           "profile export", "schema suggestion", "the C++ CLI", "error messages"]
    return grow(doc, "commits", lambda i, r: {
        "sha": "".join(r.choice("0123456789abcdef") for _ in range(40)),
        "author": {"name": name(r), "email": "dev@example.se"},
        "date": stamp(r), "message": f"{r.choice(verb)} {r.choice(obj)}",
        "filesChanged": r.randint(1, 9), "insertions": r.randint(1, 240), "deletions": r.randint(0, 120),
    }, 4800, r)

# -------------------------------------------------------- medium (5–20 kB)
@typ("sensor-readings", 12000)
def _(r):
    doc = {"stationId": "VXN-0412", "name": "Nattviken väderstation",
           "location": {"lat": 62.6323, "lon": 17.9389, "elevationM": 4},
           "interval": "PT10M", "unitSystem": "metric", "readings": []}
    return grow(doc, "readings", lambda i, r: {
        "t": f"2026-11-{20 + i // 144:02d}T{(i // 6) % 24:02d}:{(i % 6) * 10:02d}:00Z",
        "temperatureC": round(r.uniform(-14, 3), 2),
        "humidityPct": round(r.uniform(55, 99), 1),
        "pressureHpa": round(r.uniform(975, 1035), 1),
        "windMs": round(r.uniform(0, 21), 1),
        "batteryV": round(r.uniform(3.4, 4.2), 2),
    }, 12000, r)

@typ("order-list", 16000)
def _(r):
    PROD = ["skruv M6", "bricka 12mm", "mutter M8", "vinkeljärn", "träskruv 4x40",
            "distans 10mm", "spännband", "karbinhake", "vajerlås", "lyftögla"]
    doc = {"schemaVersion": "1.2", "exportedBy": "nattviken-erp", "records": []}
    return grow(doc, "records", lambda i, r: {
        "orderId": f"ORD-2026-{100000 + i}",
        "customer": {"name": name(r), "city": r.choice(CITY), "customerNumber": r.randint(10000, 99999)},
        "status": r.choice(["pending", "confirmed", "shipped", "delivered", "cancelled"]),
        "createdAt": stamp(r),
        "lines": [{"sku": f"SKU-{r.randint(1000,9999)}", "description": r.choice(PROD),
                   "quantity": r.randint(1, 200), "unitPriceSek": round(r.uniform(1, 500), 2)}
                  for _ in range(r.randint(1, 4))],
        "totalSek": round(r.uniform(50, 20000), 2), "priority": r.choice([True, False]),
    }, 16000, r)

@typ("inventory", 14000)
def _(r):
    kat = ["fästelement", "verktyg", "elmateriel", "vvs", "skydd", "förbrukning"]
    doc = {"warehouse": "Nattviken Lager 1", "countedAt": stamp(r),
           "countedBy": name(r), "items": []}
    return grow(doc, "items", lambda i, r: {
        "sku": f"SKU-{10000 + i}", "name": f"{r.choice(['Skruv','Mutter','Kabel','Rör','Hake','Band'])} "
                                           f"{r.choice(['M6','M8','1.5mm²','22mm','stor','4m'])}",
        "category": r.choice(kat), "shelf": f"{r.choice('ABCDE')}-{r.randint(1,40):02d}",
        "quantity": r.randint(0, 5000), "reorderLevel": r.randint(10, 500),
        "unitCostSek": round(r.uniform(0.5, 890), 2),
        "supplierId": r.randint(100, 180), "lastCounted": date(r),
    }, 14000, r)

@typ("employee-directory", 13000)
def _(r):
    avd = ["Utveckling", "Produktion", "Ekonomi", "Försäljning", "Logistik", "Support"]
    doc = {"company": "Nattviken Teknik AB", "generated": date(r), "employees": []}
    return grow(doc, "employees", lambda i, r: (lambda n: {
        "employeeId": 1000 + i, "name": n, "email": email(r, n),
        "department": r.choice(avd),
        "title": r.choice(["Ingenjör", "Tekniker", "Projektledare", "Säljare", "Controller", "Montör"]),
        "employmentType": r.choice(["tillsvidare", "visstid", "konsult"]),
        "startDate": date(r, r.randint(2012, 2026)),
        "office": r.choice(CITY), "phone": phone(r),
        "manager": r.choice([None, 1001, 1002, 1003]),
    })(name(r)), 13000, r)

@typ("log-entries", 18000)
def _(r):
    doc = {"service": "hzqr", "host": "aix-pro", "entries": []}
    msgs = ["request completed", "profile loaded", "dictionary cache miss",
            "payload decoded", "rate limit applied", "upstream timeout",
            "sandbox process killed", "configuration reloaded"]
    return grow(doc, "entries", lambda i, r: {
        "ts": stamp(r), "level": r.choice(["DEBUG", "INFO", "INFO", "INFO", "WARN", "ERROR"]),
        "logger": r.choice(["http", "profiles", "codec", "sandbox"]),
        "message": r.choice(msgs), "durationMs": r.randint(0, 2400),
        "requestId": "".join(r.choice("0123456789abcdef") for _ in range(16)),
    }, 18000, r)

@typ("chat-messages", 11000)
def _(r):
    deltagare = [name(r) for _ in range(5)]
    doc = {"conversationId": "conv_4471", "title": "Projekt Nattviken",
           "participants": deltagare, "messages": []}
    return grow(doc, "messages", lambda i, r: {
        "id": i + 1, "from": r.choice(deltagare), "sentAt": stamp(r),
        "text": sentence(r, 4, 18),
        "edited": r.choice([False, False, False, True]),
        "reactions": r.sample(["👍", "🎉", "👀", "❤️"], r.randint(0, 2)),
    }, 11000, r)

@typ("product-catalog", 19000)
def _(r):
    doc = {"catalog": "Nattviken Industri 2026", "currency": "SEK",
           "published": date(r), "products": []}
    return grow(doc, "products", lambda i, r: {
        "sku": f"ART-{20000 + i}",
        "name": f"{r.choice(['Pro','Bas','Max','Mini'])} {r.choice(['Skruvdragare','Borrmaskin','Slipmaskin','Mätdon','Lyftblock'])} "
                f"{r.randint(100, 900)}",
        "description": sentence(r, 8, 20),
        "category": r.choice(["handverktyg", "elverktyg", "mätteknik", "lyft", "skydd"]),
        "priceSek": round(r.uniform(99, 18900), 2),
        "vatRate": 25, "inStock": r.choice([True, True, False]),
        "weightKg": round(r.uniform(0.1, 32), 2),
        "dimensions": {"lengthMm": r.randint(50, 900), "widthMm": r.randint(40, 500),
                       "heightMm": r.randint(30, 400)},
        "warrantyMonths": r.choice([12, 24, 36]),
    }, 19000, r)

@typ("calendar-events", 9000)
def _(r):
    doc = {"calendar": "Nattviken drift", "timezone": "Europe/Stockholm", "events": []}
    return grow(doc, "events", lambda i, r: {
        "uid": f"evt-{5000 + i}@example.se",
        "summary": r.choice(["Avstämning", "Leveransmöte", "Service", "Besiktning",
                             "Planering", "Utbildning", "Backup-fönster"]),
        "start": stamp(r), "end": stamp(r),
        "location": r.choice(["Mötesrum Vågen", "Teams", "Verkstaden", "Kundplats"]),
        "attendees": [email(r, name(r)) for _ in range(r.randint(1, 4))],
        "recurring": r.choice([False, False, True]),
        "status": r.choice(["confirmed", "tentative"]),
    }, 9000, r)

@typ("medical-record", 8000)
def _(r):
    doc = {"patient": {"id": "PAT-99214", "initials": "A.J.", "birthYear": 1978,
                       "bloodType": "A+", "allergies": ["penicillin"]},
           "clinic": "Härnösands vårdcentral", "exported": stamp(r), "encounters": []}
    return grow(doc, "encounters", lambda i, r: {
        "encounterId": f"ENC-{3000 + i}", "date": date(r, r.randint(2020, 2026)),
        "type": r.choice(["besök", "telefon", "provtagning", "recept"]),
        "clinician": f"Dr. {r.choice(LAST)}",
        "icd10": r.choice(["J06.9", "M54.5", "I10", "E11.9", "R51", "Z00.0"]),
        "notes": sentence(r, 8, 18),
        "vitals": {"systolic": r.randint(105, 165), "diastolic": r.randint(62, 98),
                   "pulse": r.randint(48, 102), "temperatureC": round(r.uniform(36.1, 39.4), 1)},
    }, 8000, r)

@typ("shipping-manifest", 12000)
def _(r):
    doc = {"manifestId": "MAN-2026-1127", "carrier": "Botnia Frakt AB",
           "vehicle": {"registration": "ABC12X", "type": "lastbil", "driver": name(r)},
           "departure": stamp(r), "consignments": []}
    return grow(doc, "consignments", lambda i, r: {
        "waybill": f"WB{700000 + i}",
        "receiver": {"name": name(r), "street": street(r), "zip": f"{r.randint(800,990)} {r.randint(10,99)}",
                     "city": r.choice(CITY)},
        "packages": r.randint(1, 12), "weightKg": round(r.uniform(0.4, 980), 1),
        "volumeM3": round(r.uniform(0.01, 8.4), 3),
        "service": r.choice(["standard", "express", "farligt gods", "tempererat"]),
        "delivered": r.choice([True, False]),
    }, 12000, r)

@typ("geojson-route", 15000)
def _(r):
    lat, lon = 62.6323, 17.9389
    coords = []
    doc = {"type": "FeatureCollection", "name": "Höga Kusten-leden etapp 3", "features": []}
    while len(json.dumps(doc, ensure_ascii=False, indent=2).encode()) < 15000:
        for _ in range(60):
            lat += r.uniform(-0.004, 0.006); lon += r.uniform(-0.005, 0.005)
            coords.append([round(lon, 5), round(lat, 5)])
        doc["features"] = [{"type": "Feature",
                            "geometry": {"type": "LineString", "coordinates": coords},
                            "properties": {"trail": "Höga Kusten-leden", "difficulty": "medium",
                                           "lengthKm": round(len(coords) * 0.08, 1)}}]
    return doc

@typ("iot-telemetry", 17000)
def _(r):
    enheter = [f"dev-{1000+i}" for i in range(8)]
    doc = {"fleet": "nattviken-iot", "protocol": "LoRaWAN", "messages": []}
    return grow(doc, "messages", lambda i, r: {
        "deviceId": r.choice(enheter), "receivedAt": stamp(r),
        "fPort": r.randint(1, 10), "rssi": r.randint(-120, -40), "snr": round(r.uniform(-18, 11), 1),
        "payload": {"temperatureC": round(r.uniform(-20, 28), 1),
                    "humidityPct": round(r.uniform(20, 99), 1),
                    "batteryPct": r.randint(5, 100)},
        "gateway": r.choice(["gw-nattviken", "gw-murberget", "gw-hamnen"]),
    }, 17000, r)

@typ("access-log", 20000)
def _(r):
    vagar = ["/", "/scan", "/demo", "/api/encode", "/api/decode", "/api/analys",
             "/api/profiler", "/r/K2M9PX4T", "/style.css", "/app.js"]
    doc = {"server": "hzqr.nattviken.com", "format": "combined-json", "requests": []}
    return grow(doc, "requests", lambda i, r: {
        "ts": stamp(r), "ip": f"{r.randint(1,223)}.{r.randint(0,255)}.{r.randint(0,255)}.{r.randint(1,254)}",
        "method": r.choice(["GET"] * 7 + ["POST"] * 3),
        "path": r.choice(vagar), "status": r.choice([200] * 8 + [304, 404, 429, 500]),
        "bytes": r.randint(120, 68000), "durationMs": r.randint(1, 980),
        "userAgent": r.choice(["Mozilla/5.0 (Android 14; Mobile)", "Mozilla/5.0 (iPhone; iOS 18)",
                               "Mozilla/5.0 (X11; Linux x86_64)", "curl/8.5.0"]),
    }, 20000, r)

@typ("translation-strings", 11000)
def _(r):
    nycklar = ["encode", "decode", "manage", "analyze", "profile", "dictionary", "payload",
               "scanner", "camera", "download", "delete", "extend", "create", "error",
               "success", "loading", "cancel", "confirm", "settings", "help"]
    doc = {"project": "hzqr", "sourceLocale": "en", "locales": ["sv", "en", "fi", "no"],
           "strings": []}
    i = 0
    while len(json.dumps(doc, ensure_ascii=False, indent=2).encode()) < 11000:
        k = f"{r.choice(nycklar)}.{r.choice(['title','label','hint','error','button'])}.{i}"
        doc["strings"].append({"key": k,
                               "en": sentence(r, 2, 6), "sv": sentence(r, 2, 6),
                               "fi": sentence(r, 2, 6), "no": sentence(r, 2, 6),
                               "context": r.choice(["ui", "email", "api", "docs"])})
        i += 1
    return doc

# ---------------------------------------------------------- large (20–100 kB)
@typ("customer-database", 45000)
def _(r):
    doc = {"exported": stamp(r), "source": "nattviken-crm", "version": 4, "customers": []}
    return grow(doc, "customers", lambda i, r: (lambda n: {
        "customerId": 30000 + i, "name": n, "email": email(r, n), "phone": phone(r),
        "type": r.choice(["private", "company", "municipal"]),
        "address": {"street": street(r), "zip": f"{r.randint(800,990)} {r.randint(10,99)}",
                    "city": r.choice(CITY), "country": "SE"},
        "registered": date(r, r.randint(2015, 2026)),
        "segment": r.choice(["A", "B", "C"]),
        "creditLimitSek": r.choice([0, 25000, 50000, 100000, 250000]),
        "active": r.choice([True, True, True, False]),
        "lastOrder": date(r), "totalOrders": r.randint(0, 420),
        "lifetimeValueSek": round(r.uniform(0, 1_400_000), 2),
    })(name(r)), 45000, r)

@typ("transaction-ledger", 60000)
def _(r):
    konton = ["1910 Kassa", "1930 Bank", "2440 Leverantörsskulder", "3010 Försäljning",
              "4010 Inköp", "5010 Lokalhyra", "6210 Telefon", "7510 Arbetsgivaravgifter"]
    doc = {"fiscalYear": 2026, "company": "Nattviken Teknik AB", "currency": "SEK",
           "entries": []}
    return grow(doc, "entries", lambda i, r: {
        "voucher": f"V{r.choice('ABCDEF')}{1000 + i}", "date": date(r),
        "description": sentence(r, 3, 7),
        "lines": [{"account": r.choice(konton), "debitSek": round(r.uniform(0, 42000), 2),
                   "creditSek": 0.0} for _ in range(2)],
        "reconciled": r.choice([True, True, False]),
    }, 60000, r)

@typ("sensor-archive", 90000)
def _(r):
    doc = {"stationId": "VXN-0412", "archivePeriod": {"from": "2026-10-01", "to": "2026-10-31"},
           "interval": "PT5M", "samples": []}
    return grow(doc, "samples", lambda i, r: {
        "t": 29400000 + i * 5,
        "temp": round(r.uniform(-14, 8), 2), "hum": round(r.uniform(40, 100), 1),
        "pres": round(r.uniform(970, 1040), 1), "wind": round(r.uniform(0, 24), 1),
        "gust": round(r.uniform(0, 34), 1), "rain": round(r.uniform(0, 6), 1),
    }, 90000, r)

@typ("forest-inventory", 55000)
def _(r):
    doc = {"property": "Nattviken 2:14", "municipality": "Härnösand",
           "surveyed": date(r), "surveyor": name(r), "totalHectares": 142.6, "stands": []}
    return grow(doc, "stands", lambda i, r: {
        "standId": f"A{100 + i}", "hectares": round(r.uniform(0.3, 12.4), 2),
        "dominantSpecies": r.choice(["gran", "tall", "björk", "asp", "blandskog"]),
        "ageYears": r.randint(2, 130), "volumeM3skPerHa": r.randint(0, 480),
        "siteIndex": f"{r.choice('GT')}{r.randint(16, 32)}",
        "treatmentProposal": r.choice(["gallring", "slutavverkning", "röjning", "ingen åtgärd",
                                       "återväxtkontroll"]),
        "treatmentYear": r.randint(2026, 2041),
        "coordinates": [round(r.uniform(17.8, 18.1), 5), round(r.uniform(62.5, 62.8), 5)],
        "notes": sentence(r, 4, 12) if r.random() < .3 else None,
    }, 55000, r)

@typ("municipal-budget", 40000)
def _(r):
    namnd = ["Kommunstyrelsen", "Socialnämnden", "Barn- och utbildningsnämnden",
             "Samhällsnämnden", "Kulturnämnden", "Arbetslivsnämnden"]
    doc = {"municipality": "Härnösands kommun", "year": 2027, "currency": "SEK",
           "unit": "tkr", "lines": []}
    return grow(doc, "lines", lambda i, r: {
        "board": r.choice(namnd),
        "programArea": r.choice(["Förskola", "Grundskola", "Äldreomsorg", "LSS", "Gata och park",
                                 "Bibliotek", "Räddningstjänst", "IT", "Näringsliv"]),
        "accountGroup": r.choice(["Personal", "Lokaler", "Köpt verksamhet", "Material", "Bidrag"]),
        "budget2027": r.randint(-420000, 820000),
        "outcome2026": r.randint(-410000, 800000),
        "deviation": r.randint(-42000, 42000),
        "comment": sentence(r, 5, 12) if r.random() < .25 else None,
    }, 40000, r)

@typ("library-catalog", 50000)
def _(r):
    doc = {"library": "Sambiblioteket Härnösand", "exported": date(r), "records": []}
    return grow(doc, "records", lambda i, r: {
        "isbn": f"978-91-{r.randint(1000,9999)}-{r.randint(100,999)}-{r.randint(0,9)}",
        "title": f"{r.choice(['Boken om','Resan till','Sagan om','Handbok i','Minnen från'])} "
                 f"{r.choice(['Nattviken','Höga Kusten','Ådalen','norrskenet','havet','skogen'])}",
        "author": name(r), "publisher": r.choice(["Norrlands Förlag", "Bottenhavet Press", "Ådalen Bok"]),
        "year": r.randint(1962, 2026), "language": r.choice(["sv", "sv", "sv", "en", "fi"]),
        "dewey": f"{r.randint(0,9)}{r.randint(0,9)}{r.randint(0,9)}.{r.randint(10,99)}",
        "copies": r.randint(1, 8), "availableCopies": r.randint(0, 5),
        "shelf": f"{r.choice('HKL')}{r.randint(10,99)}",
        "loansThisYear": r.randint(0, 142),
    }, 50000, r)

@typ("race-results", 35000)
def _(r):
    doc = {"event": "Höga Kusten Trail 2026", "distanceKm": 42.2, "date": date(r),
           "weather": {"temperatureC": 6, "conditions": "mulet"}, "results": []}
    return grow(doc, "results", lambda i, r: {
        "position": i + 1, "bib": r.randint(1, 900), "name": name(r),
        "club": r.choice(["Härnösands OK", "Sundsvalls FK", "Umeå Löparklubb", "Obunden",
                          "Ådalens IF", "Lost Connection FK"]),
        "category": r.choice(["M21", "M35", "M45", "M55", "K21", "K35", "K45"]),
        "finishTime": f"{r.randint(2,7):02d}:{r.randint(0,59):02d}:{r.randint(0,59):02d}",
        "splits": [f"{r.randint(0,3):02d}:{r.randint(0,59):02d}:{r.randint(0,59):02d}" for _ in range(4)],
        "status": r.choice(["finished"] * 12 + ["dnf", "dns"]),
    }, 35000, r)

@typ("power-meter-series", 75000)
def _(r):
    doc = {"meterId": "735999100000000042", "address": street(r) + ", Härnösand",
           "resolution": "PT1H", "unit": "kWh", "series": []}
    return grow(doc, "series", lambda i, r: {
        "hour": f"2026-{1 + i // 720:02d}-{1 + (i // 24) % 28:02d}T{i % 24:02d}:00:00Z",
        "consumptionKwh": round(r.uniform(0.2, 9.8), 3),
        "productionKwh": round(r.uniform(0, 4.2), 3),
        "spotPriceOrePerKwh": round(r.uniform(-4, 412), 1),
        "quality": r.choice(["measured"] * 20 + ["estimated"]),
    }, 75000, r)

@typ("fishing-log", 30000)
def _(r):
    doc = {"logbook": "Bottenhavet 2026", "vessel": {"name": "Nattvinden", "callSign": "SKXY",
                                                      "lengthM": 9.4, "homePort": "Härnösand"},
           "catches": []}
    return grow(doc, "catches", lambda i, r: {
        "haulId": i + 1, "date": date(r),
        "gear": r.choice(["nät", "bur", "trål", "ryssja"]),
        "position": {"lat": round(r.uniform(62.3, 63.1), 4), "lon": round(r.uniform(17.6, 18.9), 4)},
        "depthM": r.randint(4, 86), "waterTempC": round(r.uniform(0.8, 18.4), 1),
        "species": r.choice(["strömming", "siklöja", "abborre", "gädda", "lax", "sik", "gös"]),
        "weightKg": round(r.uniform(0.4, 340), 1),
        "discardKg": round(r.uniform(0, 22), 1),
        "notes": sentence(r, 3, 9) if r.random() < .2 else None,
    }, 30000, r)

@typ("building-permits", 42000)
def _(r):
    doc = {"municipality": "Härnösands kommun", "register": "bygglov", "year": 2026, "cases": []}
    return grow(doc, "cases", lambda i, r: {
        "caseNumber": f"BYGG-2026-{1000 + i}",
        "property": f"{r.choice(['Nattviken','Murberget','Kattastrand','Själand'])} "
                    f"{r.randint(1,40)}:{r.randint(1,60)}",
        "applicant": name(r),
        "type": r.choice(["nybyggnad", "tillbyggnad", "rivning", "fasadändring",
                          "marklov", "eldstad", "attefall"]),
        "areaM2": r.randint(6, 640),
        "received": date(r), "decided": date(r) if r.random() < .8 else None,
        "decision": r.choice(["beviljat", "beviljat", "beviljat", "avslag", "återkallat", None]),
        "handlingOfficer": name(r),
        "feeSek": r.randint(1800, 86000),
        "appealed": r.choice([False] * 9 + [True]),
    }, 42000, r)

@typ("vehicle-fleet", 38000)
def _(r):
    doc = {"operator": "Nattviken Logistik AB", "reportDate": date(r), "vehicles": []}
    return grow(doc, "vehicles", lambda i, r: {
        "registration": f"{r.choice('ABCDEFGH')}{r.choice('ABCDEFGH')}{r.choice('ABCDEFGH')}"
                        f"{r.randint(10,99)}{r.choice('XYZ123')}",
        "make": r.choice(["Volvo", "Scania", "Mercedes", "MAN", "Toyota"]),
        "model": r.choice(["FH16", "R450", "Sprinter", "TGX", "Hilux"]),
        "year": r.randint(2012, 2026),
        "fuel": r.choice(["diesel", "diesel", "el", "hvo", "hybrid"]),
        "odometerKm": r.randint(1200, 940000),
        "nextServiceKm": r.randint(1000, 40000),
        "inspectionDue": date(r, 2027),
        "driver": name(r) if r.random() < .7 else None,
        "status": r.choice(["i drift", "i drift", "verkstad", "avställd"]),
        "costs": {"fuelSekYtd": round(r.uniform(4000, 380000), 2),
                  "serviceSekYtd": round(r.uniform(0, 92000), 2)},
    }, 38000, r)

@typ("school-grades", 33000)
def _(r):
    amnen = ["Matematik", "Svenska", "Engelska", "Historia", "Biologi", "Fysik", "Kemi",
             "Idrott och hälsa", "Slöjd", "Musik", "Teknik", "Geografi"]
    doc = {"school": "Murbergsskolan", "term": "HT2026", "exported": date(r), "students": []}
    return grow(doc, "students", lambda i, r: {
        "studentId": f"ELEV-{4000 + i}", "name": name(r),
        "class": f"{r.randint(7,9)}{r.choice('ABC')}",
        "grades": [{"subject": a, "grade": r.choice(["A", "B", "C", "D", "E", "F"]),
                    "teacher": name(r)} for a in r.sample(amnen, 6)],
        "attendancePct": round(r.uniform(72, 100), 1),
    }, 33000, r)

@typ("air-quality-series", 70000)
def _(r):
    doc = {"station": "Härnösand Centrum", "parameters": ["pm25", "pm10", "no2", "o3"],
           "unit": "µg/m3", "interval": "PT1H", "observations": []}
    return grow(doc, "observations", lambda i, r: {
        "t": f"2026-{1 + i // 720:02d}-{1 + (i // 24) % 28:02d}T{i % 24:02d}:00:00Z",
        "pm25": round(r.uniform(0.4, 28), 1), "pm10": round(r.uniform(1, 46), 1),
        "no2": round(r.uniform(0.5, 62), 1), "o3": round(r.uniform(2, 98), 1),
        "flag": r.choice(["valid"] * 24 + ["calibration", "missing"]),
    }, 70000, r)

@typ("ticket-system", 52000)
def _(r):
    doc = {"project": "Nattviken Support", "exported": stamp(r), "tickets": []}
    return grow(doc, "tickets", lambda i, r: {
        "key": f"SUP-{2000 + i}",
        "summary": sentence(r, 4, 10),
        "reporter": name(r), "assignee": name(r) if r.random() < .8 else None,
        "status": r.choice(["open", "in progress", "waiting", "resolved", "closed"]),
        "priority": r.choice(["low", "normal", "normal", "high", "critical"]),
        "labels": r.sample(["scanner", "api", "print", "mobile", "regression", "docs"], r.randint(0, 3)),
        "created": stamp(r), "updated": stamp(r),
        "comments": [{"author": name(r), "at": stamp(r), "body": sentence(r, 6, 16)}
                     for _ in range(r.randint(0, 3))],
        "timeSpentMinutes": r.randint(0, 1400),
    }, 52000, r)

@typ("nested-org-chart", 25000)
def _(r):
    def gren(djup, bredd):
        nod = {"name": name(r),
               "title": r.choice(["VD", "Chef", "Teamledare", "Ingenjör", "Tekniker", "Assistent"]),
               "costCenter": f"CC{r.randint(100,999)}",
               "headcount": r.randint(1, 40)}
        if djup > 0:
            nod["reports"] = [gren(djup - 1, bredd) for _ in range(bredd)]
        return nod
    return {"company": "Nattviken Teknik AB", "asOf": date(r), "root": gren(4, 3)}

@typ("sparse-matrix", 28000)
def _(r):
    doc = {"description": "Glesmatris, koordinatformat", "rows": 500, "cols": 500,
           "nonZero": 0, "entries": []}
    doc = grow(doc, "entries", lambda i, r: {
        "row": r.randint(0, 499), "col": r.randint(0, 499), "value": round(r.uniform(-1, 1), 6),
    }, 28000, r)
    doc["nonZero"] = len(doc["entries"])
    return doc

@typ("time-series-flat", 32000)
def _(r):
    """Deliberately minimal keys — the near-best case for raw compression."""
    doc = {"metric": "cpu.load1", "host": "aix-pro", "step": 60, "points": []}
    return grow(doc, "points", lambda i, r: [29400000 + i, round(r.uniform(0.02, 7.4), 3)], 32000, r)

@typ("high-entropy-ids", 26000)
def _(r):
    """Random identifiers — the worst case: almost nothing to compress."""
    hexa = "0123456789abcdef"
    doc = {"note": "Slumpmässiga identifierare, avsiktligt svårpackade", "tokens": []}
    return grow(doc, "tokens", lambda i, r: {
        "uuid": "-".join("".join(r.choice(hexa) for _ in range(n)) for n in (8, 4, 4, 4, 12)),
        "checksum": "".join(r.choice(hexa) for _ in range(64)),
    }, 26000, r)

@typ("long-form-text", 36000)
def _(r):
    doc = {"title": "Utredning om digital distribution", "author": name(r),
           "published": date(r), "sections": []}
    return grow(doc, "sections", lambda i, r: {
        "heading": f"{i + 1}. {r.choice(['Bakgrund','Syfte','Metod','Resultat','Diskussion','Slutsats','Bilaga'])}",
        "paragraphs": [" ".join(sentence(r, 10, 24) for _ in range(r.randint(2, 5)))
                       for _ in range(r.randint(2, 4))],
    }, 36000, r)

# ===================================================================== main
def main():
    argv = sys.argv[1:]
    # --variants N DIR: write N variants of each type into DIR/<type>/ instead.
    # Variants share structure but not content, which is exactly what a
    # dictionary should be trained on.
    if argv and argv[0] == "--variants":
        antal, mal = int(argv[1]), Path(argv[2])
        for namn in sorted(BUILDERS):
            fn, _ = BUILDERS[namn]
            d = mal / namn
            d.mkdir(parents=True, exist_ok=True)
            for i in range(antal):
                doc = fn(random.Random(f"{namn}#{i}"))
                (d / f"{i:02d}.json").write_text(
                    json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
            print(f"{namn:28} {antal} varianter")
        return
    valda = argv or sorted(BUILDERS)
    okand = [v for v in valda if v not in BUILDERS]
    if okand:
        sys.exit(f"unknown type(s): {', '.join(okand)}\nknown: {', '.join(sorted(BUILDERS))}")
    total = 0
    for namn in valda:
        fn, _ = BUILDERS[namn]
        r = random.Random(namn)          # deterministiskt per typ
        doc = fn(r)
        text = json.dumps(doc, ensure_ascii=False, indent=2) + "\n"
        (HERE / f"{namn}.json").write_text(text, encoding="utf8")
        total += len(text.encode())
        print(f"{namn + '.json':28} {len(text.encode()):>8,} B")
    print(f"{'':28} {'-' * 8}\n{len(valda)} files{'':16} {total:>8,} B")

if __name__ == "__main__":
    main()
