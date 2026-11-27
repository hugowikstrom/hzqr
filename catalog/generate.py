#!/usr/bin/env python3
"""Generate the hzQR type catalogue: 1000 real-world document types.

The catalogue is a standard library of the kinds of documents people actually
want to put behind a QR code — menus, payment instructions, product
descriptions, tickets, certificates, timetables, prescriptions, checklists and
so on. Each type gets its own trained dictionary, so a decoder can pick a
catalogue profile instead of requiring the sender to train one.

    25 families x 8 subtypes x 5 size classes = 1000 types

Names are `<family>-<subtype>-<size>`, e.g. `menu-winelist-m`,
`payment-swish-xs`, `manual-safety-xl`.

Deterministic: the RNG is seeded from the type name (and variant index), so
regenerating produces byte-identical output.

    python3 generate.py --list                  names only
    python3 generate.py --one menu-winelist-m   print one document
    python3 generate.py --canonical DIR         1000 files, one per type
    python3 generate.py --variants N DIR        N training variants per type

All content is fictional.
"""

import json
import random
import sys
from pathlib import Path

# ------------------------------------------------------------------ vocabulary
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
WORDS = ("tillsammans arbete projekt rapport underlag förslag uppföljning planering "
         "resurser tidplan avstämning leverans kvalitet granskning åtgärd ansvarig "
         "status kommentar bilaga sammanfattning villkor giltig gäller omfattar "
         "ingår undantag ersätter hantering förvaring användning").split()

def nam(r):    return f"{r.choice(FIRST)} {r.choice(LAST)}"
def gata(r):   return f"{r.choice(STREET)} {r.randint(1, 90)}"
def tel(r):    return f"+467{r.randint(0,9)}-{r.randint(100,999)} {r.randint(10,99)} {r.randint(10,99)}"
def dat(r, y=2026): return f"{y}-{r.randint(1,12):02d}-{r.randint(1,28):02d}"
def tid(r, y=2026): return f"{dat(r,y)}T{r.randint(0,23):02d}:{r.randint(0,59):02d}:00Z"
def mening(r, lo=5, hi=14):
    return (" ".join(r.choice(WORDS) for _ in range(r.randint(lo, hi)))).capitalize() + "."
def prosa(r, n=3):
    return " ".join(mening(r, 8, 20) for _ in range(n))
def kr(r, lo, hi): return round(r.uniform(lo, hi), 2)

SIZES = {"xs": 300, "s": 1200, "m": 4000, "l": 12000, "xl": 35000}

# ================================================================== families
# Each family: (subtypes, header(r, sub), record(r, i, sub), key)
# `record` returns one element of the repeating array named `key`; `header`
# returns the surrounding document. Size is reached by repeating records.
FAMILIES = {}

def family(namn, subtyper, nyckel):
    def dek(fn):
        FAMILIES[namn] = {"subtyper": subtyper, "nyckel": nyckel, "fn": fn}
        return fn
    return dek

# --- 1. menu ----------------------------------------------------------------
@family("menu", ["lunch", "dinner", "drinks", "winelist", "allergen", "buffet",
                 "takeaway", "tasting"], "items")
def _(r, sub):
    ratter = {"lunch": ["Pyttipanna", "Ärtsoppa", "Fisksoppa", "Köttbullar", "Pannbiff"],
              "dinner": ["Renfilé", "Löjromstoast", "Surströmmingsbricka", "Älggryta", "Torskrygg"],
              "drinks": ["Lingondricka", "Granskottssaft", "Kaffe", "Te", "Måste"],
              "winelist": ["Riesling Kabinett", "Chablis", "Barolo", "Rioja Reserva", "Chianti"],
              "allergen": ["Pyttipanna", "Fisksoppa", "Pannkakor", "Våfflor", "Gratäng"],
              "buffet": ["Sillbord", "Varmrätter", "Ostbricka", "Dessertbord", "Bröd"],
              "takeaway": ["Pizza Nattviken", "Kebabrulle", "Sallad", "Wok", "Burgare"],
              "tasting": ["Förrätt", "Mellanrätt", "Huvudrätt", "Ostar", "Dessert"]}[sub]
    return {
        "header": {"restaurant": "Krogen Nattviken", "menu": sub,
                   "validFrom": dat(r), "currency": "SEK",
                   "address": {"street": gata(r), "city": "Härnösand"}},
        "record": lambda i, r: {
            "no": i + 1, "name": f"{r.choice(ratter)} {r.choice(['', 'med rotfrukter', 'på Nattvikens vis', 'dagens'])}".strip(),
            "description": mening(r, 6, 14),
            "priceSek": kr(r, 65, 495),
            "allergens": r.sample(["gluten", "laktos", "nötter", "ägg", "fisk", "selleri"], r.randint(0, 3)),
            "vegetarian": r.choice([True, False]),
            **({"glass": kr(r, 95, 240), "vintage": r.randint(2008, 2024)} if sub == "winelist" else {}),
        }}

# --- 2. payment -------------------------------------------------------------
@family("payment", ["swish", "bankgiro", "iban", "invoice", "card", "crypto",
                    "installment", "autogiro"], "instructions")
def _(r, sub):
    return {
        "header": {"documentType": "payment-instruction", "method": sub,
                   "payee": {"name": "Nattviken Teknik AB", "orgNumber": "556677-8899",
                             "vatNumber": "SE556677889901"},
                   "reference": f"OCR{r.randint(10**9, 10**10-1)}",
                   "currency": "SEK", "issued": dat(r), "dueDate": dat(r),
                   "totalSek": kr(r, 120, 48000)},
        "record": lambda i, r: {
            "step": i + 1,
            "instruction": mening(r, 6, 16),
            "field": r.choice(["belopp", "mottagare", "meddelande", "förfallodatum", "OCR"]),
            "value": {"swish": f"123 {r.randint(100,999)} {r.randint(10,99)} {r.randint(10,99)}",
                      "bankgiro": f"{r.randint(100,999)}-{r.randint(1000,9999)}",
                      "iban": f"SE{r.randint(10,99)} 5000 0000 0583 {r.randint(1000,9999)} {r.randint(1000,9999)}",
                      "invoice": f"INV-2026-{r.randint(1000,9999)}",
                      "card": f"**** **** **** {r.randint(1000,9999)}",
                      "crypto": "".join(r.choice("0123456789abcdef") for _ in range(34)),
                      "installment": f"{r.randint(3,24)} månader",
                      "autogiro": f"{r.randint(100,999)}-{r.randint(1000,9999)}"}[sub],
            "mandatory": r.choice([True, True, False]),
        }}

# --- 3. product -------------------------------------------------------------
@family("product", ["description", "specs", "variants", "pricing", "compliance",
                    "accessories", "care", "comparison"], "entries")
def _(r, sub):
    return {
        "header": {"sku": f"ART-{r.randint(10000,99999)}",
                   "name": f"{r.choice(['Pro','Bas','Max','Mini'])} "
                           f"{r.choice(['Skruvdragare','Borrmaskin','Lyftblock','Mätdon'])} "
                           f"{r.randint(100,900)}",
                   "section": sub, "brand": "Nattviken", "updated": dat(r)},
        "record": lambda i, r: {
            "key": r.choice(["material", "vikt", "effekt", "spänning", "kapacitet", "mått",
                             "garanti", "ursprung", "certifiering", "färg"]),
            "label": mening(r, 2, 5),
            "value": r.choice([f"{r.randint(1,400)} mm", f"{kr(r,0.1,32)} kg",
                               f"{r.randint(12,230)} V", f"{r.randint(1,36)} mån",
                               r.choice(["stål", "aluminium", "polykarbonat", "gummi"])]),
            "detail": mening(r, 8, 18) if sub in ("description", "care", "compliance") else None,
            "sortOrder": i + 1,
        }}

# --- 4. receipt -------------------------------------------------------------
@family("receipt", ["retail", "restaurant", "fuel", "parking", "pharmacy",
                    "online", "refund", "donation"], "lines")
def _(r, sub):
    return {
        "header": {"receiptNumber": f"KV-{r.randint(100000,999999)}", "type": sub,
                   "merchant": {"name": f"{r.choice(['ICA','Preem','Apoteket','Krogen'])} Nattviken",
                                "orgNumber": "556677-8899", "address": gata(r), "city": r.choice(CITY)},
                   "soldAt": tid(r), "cashier": nam(r),
                   "paymentMethod": r.choice(["kort", "swish", "kontant"]),
                   "vatSummary": [{"rate": 25, "vatSek": kr(r, 1, 900)},
                                  {"rate": 12, "vatSek": kr(r, 0, 220)}]},
        "record": lambda i, r: {
            "line": i + 1, "article": f"{r.choice(['Mjölk','Bröd','Kaffe','Bensin 95','P-avgift','Alvedon'])}",
            "quantity": r.randint(1, 6), "unitPriceSek": kr(r, 5, 650),
            "vatRate": r.choice([25, 12, 6]), "discountSek": kr(r, 0, 20),
        }}

# --- 5. ticket --------------------------------------------------------------
@family("ticket", ["train", "bus", "ferry", "concert", "cinema", "museum",
                   "conference", "season"], "segments")
def _(r, sub):
    return {
        "header": {"ticketId": f"TKT-{r.randint(100000,999999)}", "kind": sub,
                   "holder": {"name": nam(r), "birthYear": r.randint(1950, 2012)},
                   "issued": tid(r), "validUntil": tid(r, 2027),
                   "priceSek": kr(r, 29, 1890), "class": r.choice(["standard", "plus", "first"]),
                   "transferable": r.choice([True, False])},
        "record": lambda i, r: {
            "leg": i + 1,
            "from": r.choice(CITY), "to": r.choice(CITY),
            "departure": tid(r), "arrival": tid(r),
            "seat": f"{r.randint(1,42)}{r.choice('ABCDEF')}",
            "carrier": r.choice(["SJ", "Norrtåg", "Ybuss", "Destination Gotland"]),
            "gate": r.choice(["A", "B", "C", None]),
        }}

# --- 6. certificate ---------------------------------------------------------
@family("certificate", ["training", "safety", "calibration", "origin", "quality",
                        "insurance", "membership", "vaccination"], "attestations")
def _(r, sub):
    return {
        "header": {"certificateId": f"CERT-{r.randint(10000,99999)}", "kind": sub,
                   "subject": {"name": nam(r), "personalReference": f"PN-{r.randint(1000,9999)}"},
                   "issuer": {"name": "Nattviken Certifiering AB", "accreditation": "SWEDAC 1234"},
                   "issued": dat(r), "expires": dat(r, 2029),
                   "signature": "".join(r.choice("0123456789abcdef") for _ in range(32))},
        "record": lambda i, r: {
            "clause": i + 1,
            "standard": f"{r.choice(['ISO','EN','SS-EN'])} {r.randint(1000,99999)}:{r.randint(2012,2026)}",
            "statement": mening(r, 8, 18),
            "result": r.choice(["godkänd", "godkänd", "godkänd med anmärkning"]),
            "verifiedBy": nam(r),
        }}

# --- 7. schedule ------------------------------------------------------------
@family("schedule", ["timetable", "shift", "opening", "class", "maintenance",
                     "broadcast", "tournament", "delivery"], "slots")
def _(r, sub):
    return {
        "header": {"scheduleFor": sub, "owner": "Nattviken", "timezone": "Europe/Stockholm",
                   "week": r.randint(1, 52), "published": dat(r)},
        "record": lambda i, r: {
            "day": r.choice(["mån", "tis", "ons", "tors", "fre", "lör", "sön"]),
            "start": f"{r.randint(5,22):02d}:{r.choice(['00','15','30','45'])}",
            "end": f"{r.randint(6,23):02d}:{r.choice(['00','15','30','45'])}",
            "title": r.choice(["Avgång", "Pass", "Öppet", "Lektion", "Service", "Sändning", "Match"]),
            "resource": r.choice(["Sal A", "Spår 2", "Verkstad", "Kaj 1", "Studio"]),
            "staff": nam(r) if r.random() < .6 else None,
        }}

# --- 8. manual --------------------------------------------------------------
@family("manual", ["assembly", "safety", "troubleshooting", "cleaning", "firstuse",
                   "disposal", "firmware", "wiring"], "steps")
def _(r, sub):
    return {
        "header": {"product": f"Nattviken {r.choice(['Pump','Panel','Sensor','Lyft'])} "
                              f"{r.randint(100,900)}",
                   "chapter": sub, "revision": f"{r.randint(1,9)}.{r.randint(0,9)}",
                   "language": "sv", "pages": r.randint(2, 48)},
        "record": lambda i, r: {
            "step": i + 1,
            "text": prosa(r, 1 if sub in ("firmware", "wiring") else 2),
            "warning": mening(r, 6, 14) if r.random() < .25 else None,
            "tool": r.choice(["insexnyckel 4 mm", "skruvmejsel", "momentnyckel", None]),
            "durationMinutes": r.randint(1, 45),
        }}

# --- 9. warranty ------------------------------------------------------------
@family("warranty", ["consumer", "commercial", "extended", "parts", "labour",
                     "exclusions", "claim", "transfer"], "clauses")
def _(r, sub):
    return {
        "header": {"policyNumber": f"W-{r.randint(100000,999999)}", "scope": sub,
                   "product": f"ART-{r.randint(10000,99999)}",
                   "purchased": dat(r, r.randint(2022, 2026)),
                   "months": r.choice([12, 24, 36, 60]), "holder": nam(r)},
        "record": lambda i, r: {
            "section": f"{i + 1}",
            "heading": r.choice(["Omfattning", "Undantag", "Reklamation", "Ersättning",
                                 "Begränsning", "Överlåtelse"]),
            "body": prosa(r, 2),
            "appliesTo": r.sample(["privatperson", "företag", "offentlig", "export"], r.randint(1, 3)),
        }}

# --- 10. inventory ----------------------------------------------------------
@family("inventory", ["stock", "count", "movement", "reorder", "serial",
                      "location", "shrinkage", "batch"], "items")
def _(r, sub):
    return {
        "header": {"warehouse": f"Nattviken Lager {r.randint(1,4)}", "view": sub,
                   "countedAt": tid(r), "countedBy": nam(r)},
        "record": lambda i, r: {
            "sku": f"SKU-{10000 + i}",
            "name": f"{r.choice(['Skruv','Mutter','Kabel','Rör','Hake','Band'])} "
                    f"{r.choice(['M6','M8','1.5mm²','22mm','4m'])}",
            "shelf": f"{r.choice('ABCDE')}-{r.randint(1,40):02d}",
            "quantity": r.randint(0, 5000), "unitCostSek": kr(r, 0.5, 890),
            "batch": f"B{r.randint(2024,2026)}-{r.randint(100,999)}" if sub == "batch" else None,
        }}

# --- 11. invoice ------------------------------------------------------------
@family("invoice", ["standard", "credit", "proforma", "recurring", "reminder",
                    "selfbilling", "export", "partial"], "lines")
def _(r, sub):
    kund = nam(r)
    return {
        "header": {"invoiceNumber": f"INV-2026-{r.randint(1000,9999)}", "kind": sub,
                   "issued": dat(r), "due": dat(r),
                   "seller": {"name": "Nattviken Teknik AB", "orgNumber": "556677-8899",
                              "address": {"street": gata(r), "zip": "871 31", "city": "Härnösand"}},
                   "buyer": {"name": kund, "address": {"street": gata(r), "city": r.choice(CITY)}},
                   "paymentTerms": f"{r.choice([10,20,30,60])} dagar netto"},
        "record": lambda i, r: {
            "line": i + 1,
            "description": f"{r.choice(['Konsulttimmar','Licens','Support','Installation'])} "
                           f"{r.choice(['jan','feb','mar','apr','maj'])}",
            "quantity": r.randint(1, 40), "unitPriceSek": kr(r, 250, 1800),
            "vatRate": r.choice([25, 12, 6, 0]), "accountCode": r.randint(3000, 3999),
        }}

# --- 12. shipping -----------------------------------------------------------
@family("shipping", ["waybill", "customs", "pallet", "dangerous", "cold",
                     "returns", "pickup", "tracking"], "consignments")
def _(r, sub):
    return {
        "header": {"manifestId": f"MAN-2026-{r.randint(1000,9999)}", "kind": sub,
                   "carrier": r.choice(["Botnia Frakt AB", "PostNord", "DHL", "Schenker"]),
                   "vehicle": {"registration": f"{r.choice('ABC')}{r.choice('DEF')}{r.choice('GHI')}"
                                               f"{r.randint(10,99)}{r.choice('XYZ')}",
                               "driver": nam(r)},
                   "departure": tid(r)},
        "record": lambda i, r: {
            "waybill": f"WB{700000 + i}",
            "receiver": {"name": nam(r), "street": gata(r), "city": r.choice(CITY),
                         "zip": f"{r.randint(800,990)} {r.randint(10,99)}"},
            "packages": r.randint(1, 12), "weightKg": round(r.uniform(.4, 980), 1),
            "service": r.choice(["standard", "express", "farligt gods", "tempererat"]),
            "unCode": f"UN{r.randint(1000,3500)}" if sub == "dangerous" else None,
        }}

# --- 13. prescription -------------------------------------------------------
@family("prescription", ["medicine", "dosage", "renewal", "referral", "labresult",
                         "vaccination", "allergy", "discharge"], "entries")
def _(r, sub):
    return {
        "header": {"recordId": f"RX-{r.randint(100000,999999)}", "kind": sub,
                   "patient": {"reference": f"PAT-{r.randint(10000,99999)}",
                               "initials": f"{r.choice('AEKLMS')}.{r.choice('BHJNP')}.",
                               "birthYear": r.randint(1935, 2020)},
                   "clinic": "Härnösands vårdcentral", "prescriber": f"Dr. {r.choice(LAST)}",
                   "issued": dat(r)},
        "record": lambda i, r: {
            "item": i + 1,
            "substance": r.choice(["Paracetamol", "Ibuprofen", "Amoxicillin", "Levotyroxin",
                                   "Metformin", "Simvastatin"]),
            "strength": f"{r.choice([5,10,25,50,100,500])} mg",
            "form": r.choice(["tablett", "kapsel", "mixtur", "injektion"]),
            "dosage": mening(r, 4, 10),
            "quantity": r.randint(10, 200),
            "icd10": r.choice(["J06.9", "M54.5", "I10", "E11.9", "R51", "Z00.0"]),
        }}

# --- 14. credential ---------------------------------------------------------
@family("credential", ["idcard", "badge", "licence", "permit", "accesskey",
                       "studentid", "staffcard", "visitor"], "grants")
def _(r, sub):
    return {
        "header": {"credentialId": f"CRD-{r.randint(100000,999999)}", "kind": sub,
                   "holder": {"name": nam(r), "reference": f"ID-{r.randint(10000,99999)}",
                              "photoHash": "".join(r.choice("0123456789abcdef") for _ in range(16))},
                   "issuer": "Nattviken Teknik AB", "issued": dat(r), "expires": dat(r, 2028),
                   "revoked": False},
        "record": lambda i, r: {
            "resource": r.choice(["Huvudentré", "Verkstad", "Serverrum", "Lager", "Kontor",
                                  "Laboratorium", "Garage"]),
            "level": r.choice(["läs", "skriv", "full", "eskorterad"]),
            "validFrom": dat(r), "validTo": dat(r, 2028),
            "schedule": r.choice(["dygnet runt", "kontorstid", "vardagar 06-18"]),
        }}

# --- 15. form ---------------------------------------------------------------
@family("form", ["survey", "application", "consent", "registration", "feedback",
                 "incident", "order", "booking"], "fields")
def _(r, sub):
    return {
        "header": {"formId": f"FRM-{r.randint(1000,9999)}", "kind": sub,
                   "title": mening(r, 3, 7), "version": f"{r.randint(1,5)}.{r.randint(0,9)}",
                   "submittedAt": tid(r) if r.random() < .5 else None},
        "record": lambda i, r: {
            "name": f"field_{i + 1}",
            "label": mening(r, 2, 6),
            "type": r.choice(["text", "number", "select", "checkbox", "date", "scale"]),
            "required": r.choice([True, False]),
            "options": r.sample(["ja", "nej", "kanske", "vet ej", "annat"], r.randint(0, 4)),
            "value": r.choice([None, mening(r, 1, 4), r.randint(1, 5), True]),
        }}

# --- 16. contract -----------------------------------------------------------
@family("contract", ["service", "lease", "employment", "nda", "purchase",
                     "sla", "termination", "amendment"], "clauses")
def _(r, sub):
    return {
        "header": {"contractNumber": f"AVT-2026-{r.randint(100,999)}", "kind": sub,
                   "parties": [{"role": "beställare", "name": nam(r)},
                               {"role": "leverantör", "name": "Nattviken Teknik AB"}],
                   "effectiveFrom": dat(r), "effectiveTo": dat(r, 2029),
                   "governingLaw": "svensk rätt", "valueSek": kr(r, 10000, 4_000_000)},
        "record": lambda i, r: {
            "number": f"{i + 1}",
            "heading": r.choice(["Omfattning", "Ersättning", "Sekretess", "Ansvar",
                                 "Uppsägning", "Force majeure", "Tvist"]),
            "body": prosa(r, 2),
            "subClauses": [mening(r, 8, 16) for _ in range(r.randint(0, 2))],
        }}

# --- 17. recipe -------------------------------------------------------------
@family("recipe", ["main", "dessert", "baking", "preserving", "drink",
                   "vegan", "glutenfree", "bulk"], "steps")
def _(r, sub):
    return {
        "header": {"title": f"{r.choice(['Surströmming','Palt','Kams','Mandelpotatis','Hjortron'])} "
                            f"{r.choice(['på Nattvikens vis','klassisk','enkel'])}",
                   "category": sub, "servings": r.randint(2, 40),
                   "prepMinutes": r.randint(5, 120), "cookMinutes": r.randint(0, 240),
                   "ingredients": [{"item": r.choice(["smör", "mjöl", "potatis", "lök", "grädde",
                                                      "salt", "socker", "ägg"]),
                                    "amount": r.randint(1, 800),
                                    "unit": r.choice(["g", "dl", "st", "msk", "tsk"])}
                                   for _ in range(r.randint(5, 12))]},
        "record": lambda i, r: {
            "step": i + 1, "text": mening(r, 10, 24),
            "minutes": r.randint(1, 60), "temperatureC": r.choice([None, 100, 175, 200, 225]),
        }}

# --- 18. catalog ------------------------------------------------------------
@family("catalog", ["retail", "spareparts", "wholesale", "seasonal", "clearance",
                    "rental", "digital", "bundle"], "products")
def _(r, sub):
    return {
        "header": {"catalogue": f"Nattviken {sub.capitalize()} 2026", "currency": "SEK",
                   "published": dat(r), "validUntil": dat(r, 2027)},
        "record": lambda i, r: {
            "sku": f"ART-{20000 + i}",
            "name": f"{r.choice(['Pro','Bas','Max'])} "
                    f"{r.choice(['Skruvdragare','Borrmaskin','Slipmaskin','Mätdon'])} {r.randint(100,900)}",
            "priceSek": kr(r, 99, 18900), "inStock": r.choice([True, True, False]),
            "description": mening(r, 8, 18),
            "weightKg": round(r.uniform(.1, 32), 2),
        }}

# --- 19. report -------------------------------------------------------------
@family("report", ["annual", "incident", "audit", "progress", "environmental",
                   "financial", "inspection", "research"], "sections")
def _(r, sub):
    return {
        "header": {"title": f"{sub.capitalize()}rapport {r.randint(2024,2026)}",
                   "author": nam(r), "organisation": "Nattviken Teknik AB",
                   "published": dat(r), "classification": r.choice(["öppen", "intern"])},
        "record": lambda i, r: {
            "number": f"{i + 1}",
            "heading": r.choice(["Bakgrund", "Syfte", "Metod", "Resultat", "Diskussion",
                                 "Slutsats", "Rekommendation"]),
            "paragraphs": [prosa(r, 1) for _ in range(r.randint(1, 3))],
            "figures": r.randint(0, 3),
        }}

# --- 20. log ----------------------------------------------------------------
@family("log", ["access", "application", "audit", "security", "transaction",
                "maintenance", "driver", "temperature"], "entries")
def _(r, sub):
    return {
        "header": {"source": f"nattviken-{sub}", "host": "aix-pro", "format": "json-lines",
                   "from": tid(r), "to": tid(r)},
        "record": lambda i, r: {
            "ts": tid(r), "level": r.choice(["DEBUG", "INFO", "INFO", "WARN", "ERROR"]),
            "actor": r.choice([nam(r), "system", "cron"]),
            "message": mening(r, 4, 10),
            "durationMs": r.randint(0, 2400),
            "correlationId": "".join(r.choice("0123456789abcdef") for _ in range(16)),
        }}

# --- 21. telemetry ----------------------------------------------------------
@family("telemetry", ["weather", "energy", "water", "airquality", "vibration",
                      "gps", "battery", "flow"], "samples")
def _(r, sub):
    return {
        "header": {"deviceId": f"dev-{r.randint(1000,9999)}", "metric": sub,
                   "interval": r.choice(["PT1M", "PT5M", "PT10M", "PT1H"]),
                   "unit": r.choice(["C", "kWh", "l/s", "µg/m3", "mm/s", "V"]),
                   "location": {"lat": round(r.uniform(62.3, 63.1), 4),
                                "lon": round(r.uniform(17.6, 18.9), 4)}},
        "record": lambda i, r: {
            "t": 29400000 + i * 5,
            "v": round(r.uniform(-20, 120), 2),
            "q": r.choice(["ok", "ok", "ok", "est", "bad"]),
        }}

# --- 22. route --------------------------------------------------------------
@family("route", ["hiking", "cycling", "driving", "boating", "ski",
                  "delivery", "patrol", "survey"], "waypoints")
def _(r, sub):
    return {
        "header": {"routeName": f"{r.choice(['Höga Kusten','Nattviken','Murberget','Skuleskogen'])} "
                                f"{sub}", "profile": sub,
                   "lengthKm": round(r.uniform(1, 120), 1),
                   "ascentM": r.randint(0, 2400), "difficulty": r.choice(["lätt", "medel", "svår"])},
        "record": lambda i, r: {
            "seq": i + 1,
            "lat": round(r.uniform(62.3, 63.1), 5), "lon": round(r.uniform(17.6, 18.9), 5),
            "elevationM": r.randint(0, 340),
            "note": mening(r, 3, 8) if r.random() < .2 else None,
        }}

# --- 23. contact ------------------------------------------------------------
@family("contact", ["business", "personal", "emergency", "supplier", "customer",
                    "staff", "association", "support"], "contacts")
def _(r, sub):
    return {
        "header": {"listName": f"{sub.capitalize()}kontakter", "owner": nam(r),
                   "updated": dat(r), "organisation": "Nattviken Teknik AB"},
        "record": lambda i, r: (lambda n: {
            "id": 2000 + i, "name": n,
            "role": r.choice(["VD", "Inköp", "Teknik", "Ekonomi", "Jour", "Support"]),
            "email": n.lower().replace(" ", ".").translate(AAO) + "@example.se",
            "phone": tel(r), "city": r.choice(CITY),
            "preferred": r.choice([True, False]),
        })(nam(r))}

# --- 24. program ------------------------------------------------------------
@family("program", ["conference", "festival", "theatre", "sports", "church",
                    "school", "exhibition", "workshop"], "sessions")
def _(r, sub):
    return {
        "header": {"event": f"Nattviken {sub.capitalize()} {r.randint(2026,2027)}",
                   "venue": r.choice(["Sambiblioteket", "Teatern", "Idrottshallen", "Murberget"]),
                   "city": "Härnösand", "startDate": dat(r), "endDate": dat(r)},
        "record": lambda i, r: {
            "slot": i + 1,
            "title": mening(r, 2, 6),
            "speaker": nam(r), "room": r.choice(["Stora salen", "Sal A", "Sal B", "Foajén"]),
            "start": f"{r.randint(8,20):02d}:{r.choice(['00','30'])}",
            "durationMinutes": r.choice([20, 30, 45, 60, 90]),
            "abstract": mening(r, 10, 22) if r.random() < .5 else None,
        }}

# --- 25. checklist ----------------------------------------------------------
@family("checklist", ["preflight", "handover", "cleaning", "audit", "safety",
                      "opening", "closing", "install"], "checks")
def _(r, sub):
    return {
        "header": {"checklistId": f"CHK-{r.randint(1000,9999)}", "kind": sub,
                   "performedBy": nam(r), "performedAt": tid(r),
                   "site": r.choice(["Verkstaden", "Lager 1", "Kontoret", "Kaj 2"]),
                   "signedOff": r.choice([True, False])},
        "record": lambda i, r: {
            "no": i + 1,
            "item": mening(r, 3, 9),
            "status": r.choice(["ok", "ok", "ok", "anmärkning", "ej tillämpligt"]),
            "comment": mening(r, 4, 12) if r.random() < .2 else None,
            "photoRequired": r.choice([False, False, True]),
        }}

AAO = str.maketrans({"å": "a", "ä": "a", "ö": "o", "Å": "A", "Ä": "A", "Ö": "O"})

# ================================================================== assembly
def alla_typer():
    namn = []
    for fam in sorted(FAMILIES):
        for sub in FAMILIES[fam]["subtyper"]:
            for storlek in SIZES:
                namn.append(f"{fam}-{sub}-{storlek}")
    return namn

def bygg(typnamn, r):
    fam, sub, storlek = typnamn.rsplit("-", 2)
    spec = FAMILIES[fam]
    bitar = spec["fn"](r, sub)
    doc = dict(bitar["header"])
    doc["type"] = typnamn
    nyckel = spec["nyckel"]
    doc[nyckel] = []
    mal = SIZES[storlek]
    factory = bitar["record"]
    i = 0
    while i < 20000:
        doc[nyckel].append(factory(i, r))
        i += 1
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
        print(json.dumps(bygg(a[1], random.Random(a[1])), ensure_ascii=False, indent=2)); return
    if a[0] == "--canonical":
        mal = Path(a[1]); mal.mkdir(parents=True, exist_ok=True)
        total = 0
        for t in typer:
            doc = bygg(t, random.Random(t))
            skriv(doc, mal / f"{t}.json")
            total += (mal / f"{t}.json").stat().st_size
        print(f"{len(typer)} files, {total:,} B -> {mal}"); return
    if a[0] == "--variants":
        antal, mal = int(a[1]), Path(a[2]); mal.mkdir(parents=True, exist_ok=True)
        for n, t in enumerate(typer):
            d = mal / t; d.mkdir(exist_ok=True)
            for i in range(antal):
                skriv(bygg(t, random.Random(f"{t}#{i}")), d / f"{i:02d}.json")
            if n % 100 == 0: print(f"  {n}/{len(typer)}", file=sys.stderr)
        print(f"{len(typer)} types x {antal} variants -> {mal}"); return
    sys.exit(__doc__)

if __name__ == "__main__":
    main()
