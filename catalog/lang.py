#!/usr/bin/env python3
"""Vocabularies for the catalogue's five languages.

Everything here is fictional filler, not translation-quality copy. What matters
for dictionary training is that each language uses its own words, its own
function-word frequencies and its own orthography, because that is precisely
what a shared dictionary learns. Measured: a Swedish-trained dictionary gives a
50 % discount on Swedish text but only 20 % on English — more than half the
benefit is language-specific vocabulary.

LANGS maps a language code to:
    words   prose filler, weighted toward frequent function words
    first   given names
    last    family names
    city    place names
    street  street names (the generator appends a number)
    terms   per-family nouns, keyed by family name
    money   currency code and the symbol used in field names
"""

LANGS = {}

# --------------------------------------------------------------------- sv
LANGS["sv"] = {
    "words": ("och att det som för med av den till en är på de har inte om "
              "arbete projekt rapport underlag förslag uppföljning planering resurser "
              "tidplan avstämning leverans kvalitet granskning åtgärd ansvarig status "
              "villkor giltig gäller omfattar ingår undantag ersätter hantering förvaring").split(),
    "first": ["Anna", "Erik", "Maria", "Lars", "Karin", "Johan", "Eva", "Per", "Sara",
              "Nils", "Ingrid", "Olof", "Elin", "Gustav", "Linnea", "Axel", "Astrid"],
    "last": ["Andersson", "Johansson", "Karlsson", "Nilsson", "Eriksson", "Larsson",
             "Olsson", "Persson", "Svensson", "Gustafsson", "Pettersson", "Lindgren"],
    "city": ["Härnösand", "Sundsvall", "Umeå", "Örnsköldsvik", "Sollefteå", "Kramfors",
             "Timrå", "Östersund", "Luleå", "Skellefteå"],
    "street": ["Storgatan", "Nybrogatan", "Skeppsbron", "Brunnshusgatan", "Köpmangatan",
               "Nattviksgatan", "Varvsgatan", "Kastellgatan"],
    "money": ("SEK", "Sek"),
    "terms": {
        "allergen": ['gluten', 'laktos', 'nötter', 'ägg', 'fisk', 'selleri', 'soja', 'senap'],
        "menu": ["Pyttipanna", "Ärtsoppa", "Fisksoppa", "Köttbullar", "Pannbiff",
                 "Renfilé", "Löjromstoast", "Älggryta", "Torskrygg", "Lingondricka"],
        "payment": ["belopp", "mottagare", "meddelande", "förfallodatum", "referens"],
        "product": ["material", "vikt", "effekt", "spänning", "kapacitet", "mått", "garanti"],
        "receipt": ["Mjölk", "Bröd", "Kaffe", "Bensin 95", "P-avgift", "Alvedon", "Ost"],
        "ticket": ["Avgång", "Ankomst", "Plats", "Vagn", "Perrong", "Ombordstigning"],
        "certificate": ["godkänd", "godkänd med anmärkning", "utfärdad", "giltig", "behörighet"],
        "schedule": ["Avgång", "Pass", "Öppet", "Lektion", "Service", "Sändning", "Match"],
        "manual": ["insexnyckel", "skruvmejsel", "momentnyckel", "tång", "sexkantsnyckel"],
        "warranty": ["Omfattning", "Undantag", "Reklamation", "Ersättning", "Begränsning"],
        "inventory": ["Skruv", "Mutter", "Kabel", "Rör", "Hake", "Band", "Bricka"],
        "invoice": ["Konsulttimmar", "Licens", "Support", "Installation", "Utbildning"],
        "shipping": ["standard", "express", "farligt gods", "tempererat", "pall"],
        "prescription": ["tablett", "kapsel", "mixtur", "injektion", "salva"],
        "credential": ["Huvudentré", "Verkstad", "Serverrum", "Lager", "Kontor", "Garage"],
        "form": ["ja", "nej", "kanske", "vet ej", "annat", "delvis"],
        "contract": ["Omfattning", "Ersättning", "Sekretess", "Ansvar", "Uppsägning", "Tvist"],
        "recipe": ["smör", "mjöl", "potatis", "lök", "grädde", "salt", "socker", "ägg"],
        "catalog": ["Skruvdragare", "Borrmaskin", "Slipmaskin", "Mätdon", "Lyftblock"],
        "report": ["Bakgrund", "Syfte", "Metod", "Resultat", "Diskussion", "Slutsats"],
        "log": ["inloggning", "ändring", "radering", "fel", "varning", "omstart"],
        "telemetry": ["temperatur", "fukt", "tryck", "vind", "flöde", "spänning"],
        "route": ["Start", "Rastplats", "Utsiktspunkt", "Vadställe", "Mål", "Avtagsväg"],
        "contact": ["VD", "Inköp", "Teknik", "Ekonomi", "Jour", "Support"],
        "program": ["Stora salen", "Sal A", "Sal B", "Foajén", "Verkstaden"],
        "checklist": ["ok", "anmärkning", "ej tillämpligt", "åtgärdat", "uppskjutet"],
    },
}

# --------------------------------------------------------------------- en
LANGS["en"] = {
    "words": ("and that it as for with of the to a is on they have not about "
              "work project report basis proposal follow-up planning resources "
              "schedule reconciliation delivery quality review action responsible "
              "status terms valid applies covers included exception replaces handling").split(),
    "first": ["Anna", "Eric", "Mary", "Lawrence", "Karen", "John", "Eve", "Peter",
              "Sarah", "Neil", "Ingrid", "Oliver", "Ellen", "Gustav", "Linda", "Axel"],
    "last": ["Anderson", "Johnson", "Carlson", "Nelson", "Erickson", "Larson",
             "Olson", "Peterson", "Swanson", "Gustafson", "Patterson", "Lindgren"],
    "city": ["Harnosand", "Sundsvall", "Umea", "Ornskoldsvik", "Solleftea", "Kramfors",
             "Timra", "Ostersund", "Lulea", "Skelleftea"],
    "street": ["High Street", "New Bridge Road", "Harbour Quay", "Wellhouse Street",
               "Merchant Street", "Nightbay Road", "Shipyard Street", "Castle Street"],
    "money": ("SEK", "Sek"),
    "terms": {
        "allergen": ['gluten', 'lactose', 'nuts', 'egg', 'fish', 'celery', 'soy', 'mustard'],
        "menu": ["Hash and eggs", "Pea soup", "Fish soup", "Meatballs", "Beef patty",
                 "Reindeer fillet", "Roe toast", "Elk stew", "Cod loin", "Lingonberry juice"],
        "payment": ["amount", "payee", "message", "due date", "reference"],
        "product": ["material", "weight", "power", "voltage", "capacity", "dimensions", "warranty"],
        "receipt": ["Milk", "Bread", "Coffee", "Petrol 95", "Parking fee", "Paracetamol", "Cheese"],
        "ticket": ["Departure", "Arrival", "Seat", "Coach", "Platform", "Boarding"],
        "certificate": ["approved", "approved with remarks", "issued", "valid", "authorisation"],
        "schedule": ["Departure", "Shift", "Open", "Lesson", "Service", "Broadcast", "Match"],
        "manual": ["hex key", "screwdriver", "torque wrench", "pliers", "spanner"],
        "warranty": ["Scope", "Exclusions", "Claims", "Compensation", "Limitation"],
        "inventory": ["Screw", "Nut", "Cable", "Pipe", "Hook", "Strap", "Washer"],
        "invoice": ["Consulting hours", "Licence", "Support", "Installation", "Training"],
        "shipping": ["standard", "express", "dangerous goods", "temperature controlled", "pallet"],
        "prescription": ["tablet", "capsule", "oral solution", "injection", "ointment"],
        "credential": ["Main entrance", "Workshop", "Server room", "Warehouse", "Office", "Garage"],
        "form": ["yes", "no", "maybe", "don't know", "other", "partly"],
        "contract": ["Scope", "Compensation", "Confidentiality", "Liability", "Termination", "Disputes"],
        "recipe": ["butter", "flour", "potato", "onion", "cream", "salt", "sugar", "egg"],
        "catalog": ["Drill driver", "Drilling machine", "Grinder", "Gauge", "Lifting block"],
        "report": ["Background", "Purpose", "Method", "Results", "Discussion", "Conclusion"],
        "log": ["login", "change", "deletion", "error", "warning", "restart"],
        "telemetry": ["temperature", "humidity", "pressure", "wind", "flow", "voltage"],
        "route": ["Start", "Rest area", "Viewpoint", "Ford", "Finish", "Junction"],
        "contact": ["CEO", "Purchasing", "Engineering", "Finance", "On call", "Support"],
        "program": ["Main hall", "Room A", "Room B", "Foyer", "Workshop"],
        "checklist": ["ok", "remark", "not applicable", "resolved", "deferred"],
    },
}

# --------------------------------------------------------------------- de
LANGS["de"] = {
    "words": ("und dass es als für mit von der die zu ein ist auf sie haben nicht über "
              "Arbeit Projekt Bericht Grundlage Vorschlag Nachverfolgung Planung Ressourcen "
              "Zeitplan Abstimmung Lieferung Qualität Prüfung Maßnahme verantwortlich Status "
              "Bedingungen gültig gilt umfasst enthalten Ausnahme ersetzt Handhabung").split(),
    "first": ["Anna", "Erik", "Maria", "Lars", "Karin", "Johann", "Eva", "Peter",
              "Sara", "Niels", "Ingrid", "Olaf", "Elin", "Gustav", "Lena", "Axel"],
    "last": ["Andersson", "Johansson", "Karlsson", "Nilsson", "Müller", "Schmidt",
             "Schneider", "Fischer", "Weber", "Meyer", "Wagner", "Becker"],
    "city": ["Härnösand", "Sundsvall", "Umeå", "Örnsköldsvik", "Sollefteå", "Kramfors",
             "Timrå", "Östersund", "Luleå", "Skellefteå"],
    "street": ["Hauptstraße", "Neubrückenweg", "Hafenkai", "Brunnenhausstraße",
               "Kaufmannstraße", "Nachtbuchtweg", "Werftstraße", "Kastellstraße"],
    "money": ("SEK", "Sek"),
    "terms": {
        "allergen": ['Gluten', 'Laktose', 'Nüsse', 'Ei', 'Fisch', 'Sellerie', 'Soja', 'Senf'],
        "menu": ["Bauernfrühstück", "Erbsensuppe", "Fischsuppe", "Fleischbällchen",
                 "Frikadelle", "Rentierfilet", "Rogenbrot", "Elchragout", "Kabeljaurücken",
                 "Preiselbeersaft"],
        "payment": ["Betrag", "Empfänger", "Verwendungszweck", "Fälligkeit", "Referenz"],
        "product": ["Material", "Gewicht", "Leistung", "Spannung", "Kapazität", "Maße", "Garantie"],
        "receipt": ["Milch", "Brot", "Kaffee", "Benzin 95", "Parkgebühr", "Paracetamol", "Käse"],
        "ticket": ["Abfahrt", "Ankunft", "Sitzplatz", "Wagen", "Bahnsteig", "Einstieg"],
        "certificate": ["bestanden", "bestanden mit Anmerkung", "ausgestellt", "gültig", "Befugnis"],
        "schedule": ["Abfahrt", "Schicht", "Geöffnet", "Unterricht", "Wartung", "Sendung", "Spiel"],
        "manual": ["Inbusschlüssel", "Schraubendreher", "Drehmomentschlüssel", "Zange",
                   "Maulschlüssel"],
        "warranty": ["Umfang", "Ausschlüsse", "Reklamation", "Entschädigung", "Beschränkung"],
        "inventory": ["Schraube", "Mutter", "Kabel", "Rohr", "Haken", "Gurt", "Scheibe"],
        "invoice": ["Beratungsstunden", "Lizenz", "Support", "Installation", "Schulung"],
        "shipping": ["Standard", "Express", "Gefahrgut", "temperaturgeführt", "Palette"],
        "prescription": ["Tablette", "Kapsel", "Lösung", "Injektion", "Salbe"],
        "credential": ["Haupteingang", "Werkstatt", "Serverraum", "Lager", "Büro", "Garage"],
        "form": ["ja", "nein", "vielleicht", "weiß nicht", "sonstiges", "teilweise"],
        "contract": ["Umfang", "Vergütung", "Vertraulichkeit", "Haftung", "Kündigung",
                     "Streitigkeiten"],
        "recipe": ["Butter", "Mehl", "Kartoffel", "Zwiebel", "Sahne", "Salz", "Zucker", "Ei"],
        "catalog": ["Akkuschrauber", "Bohrmaschine", "Schleifmaschine", "Messgerät", "Hebezug"],
        "report": ["Hintergrund", "Zweck", "Methode", "Ergebnisse", "Diskussion", "Fazit"],
        "log": ["Anmeldung", "Änderung", "Löschung", "Fehler", "Warnung", "Neustart"],
        "telemetry": ["Temperatur", "Feuchte", "Druck", "Wind", "Durchfluss", "Spannung"],
        "route": ["Start", "Rastplatz", "Aussichtspunkt", "Furt", "Ziel", "Abzweigung"],
        "contact": ["Geschäftsführung", "Einkauf", "Technik", "Finanzen", "Bereitschaft", "Support"],
        "program": ["Großer Saal", "Raum A", "Raum B", "Foyer", "Werkstatt"],
        "checklist": ["ok", "Anmerkung", "nicht zutreffend", "behoben", "verschoben"],
    },
}

# --------------------------------------------------------------------- fr
LANGS["fr"] = {
    "words": ("et que il comme pour avec de la le à un est sur ils ont pas sur "
              "travail projet rapport base proposition suivi planification ressources "
              "calendrier rapprochement livraison qualité examen mesure responsable statut "
              "conditions valide applique couvre inclus exception remplace traitement").split(),
    "first": ["Anne", "Éric", "Marie", "Laurent", "Karine", "Jean", "Ève", "Pierre",
              "Sara", "Nicolas", "Ingrid", "Olivier", "Hélène", "Gustave", "Line", "Axel"],
    "last": ["Andersson", "Johansson", "Martin", "Bernard", "Dubois", "Thomas",
             "Robert", "Richard", "Petit", "Durand", "Leroy", "Moreau"],
    "city": ["Härnösand", "Sundsvall", "Umeå", "Örnsköldsvik", "Sollefteå", "Kramfors",
             "Timrå", "Östersund", "Luleå", "Skellefteå"],
    "street": ["Grande Rue", "Rue du Pont Neuf", "Quai du Port", "Rue de la Fontaine",
               "Rue des Marchands", "Rue de la Baie", "Rue du Chantier", "Rue du Château"],
    "money": ("SEK", "Sek"),
    "terms": {
        "allergen": ['gluten', 'lactose', 'fruits à coque', 'œuf', 'poisson', 'céleri', 'soja', 'moutarde'],
        "menu": ["Hachis parmentier", "Soupe de pois", "Soupe de poisson", "Boulettes",
                 "Steak haché", "Filet de renne", "Toast aux œufs de poisson", "Ragoût d'élan",
                 "Dos de cabillaud", "Jus d'airelles"],
        "payment": ["montant", "bénéficiaire", "message", "échéance", "référence"],
        "product": ["matériau", "poids", "puissance", "tension", "capacité", "dimensions",
                    "garantie"],
        "receipt": ["Lait", "Pain", "Café", "Essence 95", "Stationnement", "Paracétamol",
                    "Fromage"],
        "ticket": ["Départ", "Arrivée", "Place", "Voiture", "Quai", "Embarquement"],
        "certificate": ["conforme", "conforme avec réserve", "délivré", "valide", "habilitation"],
        "schedule": ["Départ", "Poste", "Ouvert", "Cours", "Entretien", "Diffusion", "Match"],
        "manual": ["clé Allen", "tournevis", "clé dynamométrique", "pince", "clé plate"],
        "warranty": ["Portée", "Exclusions", "Réclamation", "Indemnisation", "Limitation"],
        "inventory": ["Vis", "Écrou", "Câble", "Tube", "Crochet", "Sangle", "Rondelle"],
        "invoice": ["Heures de conseil", "Licence", "Assistance", "Installation", "Formation"],
        "shipping": ["standard", "express", "marchandises dangereuses", "température dirigée",
                     "palette"],
        "prescription": ["comprimé", "gélule", "solution buvable", "injection", "pommade"],
        "credential": ["Entrée principale", "Atelier", "Salle serveur", "Entrepôt", "Bureau",
                       "Garage"],
        "form": ["oui", "non", "peut-être", "ne sait pas", "autre", "en partie"],
        "contract": ["Portée", "Rémunération", "Confidentialité", "Responsabilité", "Résiliation",
                     "Litiges"],
        "recipe": ["beurre", "farine", "pomme de terre", "oignon", "crème", "sel", "sucre", "œuf"],
        "catalog": ["Visseuse", "Perceuse", "Ponceuse", "Instrument de mesure", "Palan"],
        "report": ["Contexte", "Objectif", "Méthode", "Résultats", "Discussion", "Conclusion"],
        "log": ["connexion", "modification", "suppression", "erreur", "avertissement",
                "redémarrage"],
        "telemetry": ["température", "humidité", "pression", "vent", "débit", "tension"],
        "route": ["Départ", "Aire de repos", "Point de vue", "Gué", "Arrivée", "Embranchement"],
        "contact": ["Direction", "Achats", "Technique", "Finances", "Astreinte", "Assistance"],
        "program": ["Grande salle", "Salle A", "Salle B", "Foyer", "Atelier"],
        "checklist": ["ok", "remarque", "sans objet", "corrigé", "reporté"],
    },
}

# --------------------------------------------------------------------- es
LANGS["es"] = {
    "words": ("y que es como para con de la el a un está en ellos tienen no sobre "
              "trabajo proyecto informe base propuesta seguimiento planificación recursos "
              "calendario conciliación entrega calidad revisión medida responsable estado "
              "condiciones válido aplica cubre incluido excepción sustituye tratamiento").split(),
    "first": ["Ana", "Erik", "María", "Lars", "Carina", "Juan", "Eva", "Pedro",
              "Sara", "Nicolás", "Ingrid", "Oliverio", "Elena", "Gustavo", "Lina", "Axel"],
    "last": ["Andersson", "Johansson", "García", "Rodríguez", "Martínez", "López",
             "González", "Pérez", "Sánchez", "Ramírez", "Torres", "Flores"],
    "city": ["Härnösand", "Sundsvall", "Umeå", "Örnsköldsvik", "Sollefteå", "Kramfors",
             "Timrå", "Östersund", "Luleå", "Skellefteå"],
    "street": ["Calle Mayor", "Calle del Puente Nuevo", "Muelle del Puerto",
               "Calle de la Fuente", "Calle de los Mercaderes", "Calle de la Bahía",
               "Calle del Astillero", "Calle del Castillo"],
    "money": ("SEK", "Sek"),
    "terms": {
        "allergen": ['gluten', 'lactosa', 'frutos secos', 'huevo', 'pescado', 'apio', 'soja', 'mostaza'],
        "menu": ["Picadillo con huevo", "Sopa de guisantes", "Sopa de pescado", "Albóndigas",
                 "Filete ruso", "Solomillo de reno", "Tosta de huevas", "Estofado de alce",
                 "Lomo de bacalao", "Zumo de arándanos"],
        "payment": ["importe", "beneficiario", "concepto", "vencimiento", "referencia"],
        "product": ["material", "peso", "potencia", "tensión", "capacidad", "dimensiones",
                    "garantía"],
        "receipt": ["Leche", "Pan", "Café", "Gasolina 95", "Aparcamiento", "Paracetamol",
                    "Queso"],
        "ticket": ["Salida", "Llegada", "Asiento", "Coche", "Andén", "Embarque"],
        "certificate": ["apto", "apto con observaciones", "expedido", "válido", "habilitación"],
        "schedule": ["Salida", "Turno", "Abierto", "Clase", "Mantenimiento", "Emisión",
                     "Partido"],
        "manual": ["llave Allen", "destornillador", "llave dinamométrica", "alicates",
                   "llave fija"],
        "warranty": ["Alcance", "Exclusiones", "Reclamación", "Compensación", "Limitación"],
        "inventory": ["Tornillo", "Tuerca", "Cable", "Tubo", "Gancho", "Correa", "Arandela"],
        "invoice": ["Horas de consultoría", "Licencia", "Soporte", "Instalación", "Formación"],
        "shipping": ["estándar", "exprés", "mercancías peligrosas", "temperatura controlada",
                     "palé"],
        "prescription": ["comprimido", "cápsula", "solución oral", "inyección", "pomada"],
        "credential": ["Entrada principal", "Taller", "Sala de servidores", "Almacén",
                       "Oficina", "Garaje"],
        "form": ["sí", "no", "quizás", "no sabe", "otro", "en parte"],
        "contract": ["Alcance", "Retribución", "Confidencialidad", "Responsabilidad",
                     "Resolución", "Controversias"],
        "recipe": ["mantequilla", "harina", "patata", "cebolla", "nata", "sal", "azúcar",
                   "huevo"],
        "catalog": ["Atornillador", "Taladro", "Lijadora", "Instrumento de medida", "Polipasto"],
        "report": ["Antecedentes", "Objetivo", "Método", "Resultados", "Discusión",
                   "Conclusión"],
        "log": ["inicio de sesión", "cambio", "borrado", "error", "aviso", "reinicio"],
        "telemetry": ["temperatura", "humedad", "presión", "viento", "caudal", "tensión"],
        "route": ["Inicio", "Área de descanso", "Mirador", "Vado", "Meta", "Desvío"],
        "contact": ["Dirección", "Compras", "Ingeniería", "Finanzas", "Guardia", "Soporte"],
        "program": ["Sala principal", "Sala A", "Sala B", "Vestíbulo", "Taller"],
        "checklist": ["ok", "observación", "no aplicable", "resuelto", "aplazado"],
    },
}

CODES = list(LANGS)
